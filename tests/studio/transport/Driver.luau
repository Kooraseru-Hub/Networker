-- tests/studio/transport/Driver.luau
--!strict

const HttpService = game:GetService("HttpService")
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")
const libraries = {"Networker", "Red", "Remo", "Comm", "RoExpress"}

type Wire = {
	Send: (Player?, number) -> (),
	Listen: ((Player?, number) -> ()) -> (),
}

--- Mount the normal reliable networking path on either side of the playtest.
local function open(name: string): Wire
	const missing = Storage:FindFirstChild(name .. "FixtureError")
	if missing and missing:IsA("ModuleScript") then
		error(require(missing))
	end

	if name == "Networker" then
		const Networker = require(Storage.Networker)
		const endpoint = Networker.Event("TransportBenchmark")
		return {
			Send = function(player, value)
				if player then endpoint:Send(player, value) else endpoint:Send(value, nil) end
			end,
			Listen = function(callback)
				endpoint:Connect(function(first, second)
					if typeof(first) == "Instance" and first:IsA("Player") and type(second) == "number" then
						callback(first, second)
					elseif type(first) == "number" then
						callback(nil, first)
					end
				end)
			end,
		}
	end

	if name == "Remo" then
		const package = Storage.RemoFixture.Remo
		if RunService:IsServer() then
			const container = Instance.new("Configuration")
			container.Name = "container"
			container.Parent = package
		else
			assert(package:WaitForChild("container", 5), "Remo container did not replicate")
		end
		const Remo = require(package)
		const endpoint = Remo.createRemotes({TransportBenchmark = Remo.remote()}).TransportBenchmark
		if RunService:IsServer() then
			return {
				Send = function(player, value) endpoint:fire(assert(player), value) end,
				Listen = function(callback) endpoint:connect(callback) end,
			}
		end
		return {
			Send = function(_, value) endpoint:fire(value) end,
			Listen = function(callback)
				endpoint:connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "Comm" then
		const fixture = Storage.CommFixture
		const Comm = require(fixture.Comm)
		if RunService:IsServer() then
			const comm = Comm.ServerComm.new(fixture, "TransportBenchmark")
			const signal = comm:CreateSignal("Echo")
			return {
				Send = function(player, value) signal:Fire(assert(player), value) end,
				Listen = function(callback) signal:Connect(callback) end,
			}
		end
		const comm = Comm.ClientComm.new(fixture, false, "TransportBenchmark")
		const signal = comm:GetSignal("Echo")
		return {
			Send = function(_, value) signal:Fire(value) end,
			Listen = function(callback)
				signal:Connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "RoExpress" then
		const package = Storage.RoExpress
		if RunService:IsServer() then
			const reliable = Instance.new("RemoteEvent")
			reliable.Name = "RoExpressRemote"
			reliable.Parent = package
			const unreliable = Instance.new("UnreliableRemoteEvent")
			unreliable.Name = "RoExpressUnreliable"
			unreliable.Parent = package
		else
			assert(package:WaitForChild("RoExpressRemote", 5))
			assert(package:WaitForChild("RoExpressUnreliable", 5))
		end
		const RoExpress = require(package)
		const stream = RoExpress("Stream")
		const channel = stream.Channel("TransportBenchmark", stream.Schema.New({{"sequence", "u32"}}),
			{reliable = true})
		stream.Init()
		return {
			Send = function(player, value)
				const payload = {sequence = value}
				if player then channel:SendTo(player, payload) else channel:Send(payload) end
			end,
			Listen = function(callback)
				channel:On(function(payload: {sequence: number}, player: Player?)
					callback(player, payload.sequence)
				end)
			end,
		}
	end

	-- Red's public Event API carries the same numeric payload as Networker.
	const Red = require(Storage.RedFixture.Red)
	const event = Red.Event("TransportBenchmark", function(value: unknown): number
		assert(type(value) == "number")
		return value
	end)
	if RunService:IsServer() then
		const endpoint = event:Server()
		return {
			Send = function(player, value) endpoint:Fire(assert(player), value) end,
			Listen = function(callback) endpoint:On(callback) end,
		}
	end

	const endpoint = event:Client()
	return {
		Send = function(_, value) endpoint:Fire(value) end,
		Listen = function(callback)
			endpoint:On(function(value: number) callback(nil, value) end)
		end,
	}
end

--- Emit labelled samples and failures for the report importer.
local function emit(value: { [string]: unknown })
	print("NETWORKER_TRANSPORT " .. HttpService:JSONEncode(value))
end

--- Echo each payload through the same library, without a side-channel acknowledgement.
local function server()
	for _, name in libraries do
		task.spawn(function()
			const ok, problem = pcall(function()
				const wire = open(name)
				wire.Listen(function(player, value)
					wire.Send(assert(player), value)
				end)
				Storage:SetAttribute("TransportReady" .. name, true)
			end)
			if not ok then
				Storage:SetAttribute("TransportFailed" .. name, tostring(problem))
			end
		end)
	end
end

type Receiver = { wire: Wire, received: number, receivedAt: number }

--- Open each client adapter once after the matching server adapter is listening.
local function connect(name: string): Receiver
	const deadline = os.clock() + 15
	while not Storage:GetAttribute("TransportReady" .. name) do
		assert(not Storage:GetAttribute("TransportFailed" .. name), tostring(Storage:GetAttribute("TransportFailed" .. name)))
		assert(os.clock() < deadline, "server adapter did not become ready")
		task.wait()
	end

	const state: Receiver = {wire = open(name), received = 0, receivedAt = 0}
	state.wire.Listen(function(_, value)
		state.received = value
		state.receivedAt = os.clock()
	end)
	return state
end

--- Send one value at a time and record the median end-to-end round-trip time.
local function measure(state: Receiver, trial: number): number

	const samples: {number} = {}
	for index = 1, 40 do
		const sequence = trial * 100 + index
		task.wait(1 / 25)
		const started = os.clock()
		state.wire.Send(nil, sequence)
		while state.received ~= sequence do
			assert(os.clock() - started < 3, "timed out waiting for echo")
			task.wait()
		end
		if index > 8 then table.insert(samples, (state.receivedAt - started) * 1e6) end
	end

	table.sort(samples)
	return (samples[16] + samples[17]) / 2
end

--- Alternate order and keep failures independent of the other adapter.
local function client()
	const failed: { [string]: boolean } = {}
	const connections: { [string]: Receiver } = {}
	for trial = 1, 8 do
		for index = 1, #libraries do
			const name = libraries[if trial % 2 == 1 then index else #libraries - index + 1]
			if failed[name] then continue end
			const ok, result = pcall(function()
				const state = connections[name] or connect(name)
				connections[name] = state
				return measure(state, trial)
			end)
			if ok then
				emit({library = name, trial = trial, engine = version(), roundTripUs = result, samples = 32})
			else
				failed[name] = true
				emit({library = name, trial = trial, engine = version(), error = tostring(result)})
			end
		end
	end
end

return {server = server, client = client}
