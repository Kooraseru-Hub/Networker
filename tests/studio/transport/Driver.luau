-- tests/studio/transport/Driver.luau
--!strict
--!nolint DeprecatedApi

-- version() identifies the engine build used to collect the measurements.

const HttpService = game:GetService("HttpService")
const Players = game:GetService("Players")
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")
const Stats = game:GetService("Stats")
const load: (ModuleScript) -> any = require
const libraries: {string} = load(assert(script.Parent:FindFirstChild("TransportLibraries")) :: ModuleScript)
const execution: {blocks: {{string}}, samples: number, warmup: number, bursts: {number}, reliableGroup: number, reliableSpacing: number, unreliable: {string}} =
	load(assert(script.Parent:FindFirstChild("TransportSchedule")) :: ModuleScript)

type Wire = {
	Send: (Player?, number) -> (),
	Listen: ((Player?, number) -> ()) -> (),
}

type RemoteStyle = {
	FireClient: (RemoteStyle, Player, number) -> (),
	FireServer: (RemoteStyle, number) -> (),
	OnServerEvent: {Connect: (any, (Player?, number) -> ()) -> ()},
	OnClientEvent: {Connect: (any, (number) -> ()) -> ()},
}

local endpointName = "TransportBenchmark"

--- Adapt libraries with Roblox-style event methods without bypassing their transport.
local function remoteWire(event: RemoteStyle): Wire
	if RunService:IsServer() then
		return {
			Send = function(player, value) event:FireClient(assert(player), value) end,
			Listen = function(callback) event.OnServerEvent:Connect(callback) end,
		}
	end
	return {
		Send = function(_, value) event:FireServer(value) end,
		Listen = function(callback)
			event.OnClientEvent:Connect(function(value) callback(nil, value) end)
		end,
	}
end

local function provider(name: string): any
	return load(assert(Storage:FindFirstChild(name)) :: ModuleScript)
end

--- Mount the normal reliable networking path on either side of the playtest.
local function open(name: string, useUnreliable: boolean?): Wire
	const missing = Storage:FindFirstChild(name .. "FixtureError")
	if missing and missing:IsA("ModuleScript") then
		error(load(missing))
	end

	if name == "NetworkerBase" or name == "NetworkerCandidate" then
		const package = assert(Storage:FindFirstChild(name)) :: ModuleScript
		const networker = load(package)
		-- Equal-length names prevent both revisions claiming the same reliable endpoint.
		const endpointSuffix = if name == "NetworkerBase" then "-A" else "-B"
		const create = if useUnreliable then networker.UnreliableEvent else networker.Event
		const family = if useUnreliable then "TransportBenchmarkUnreliable" else "TransportBenchmark"
		const endpoint = create(family .. endpointSuffix)
		return {
			Send = function(player: Player?, value: number)
				if player then endpoint:Send(player, value) else endpoint:Send(value, nil) end
			end,
			Listen = function(callback)
				endpoint:Connect(function(first: unknown, second: unknown)
					if typeof(first) == "Instance" and (first :: Instance):IsA("Player") and type(second) == "number" then
						callback(first :: Player, second)
					elseif type(first) == "number" then
						callback(nil, first)
					end
				end)
			end,
		}
	end

	if name == "RobloxRemoteEvent" then
		const remoteName = if useUnreliable then "TransportBenchmarkNativeUnreliable" else "TransportBenchmarkNative"
		if RunService:IsServer() then
			const remote = if useUnreliable then Instance.new("UnreliableRemoteEvent") else Instance.new("RemoteEvent")
			remote.Name = remoteName
			remote.Parent = Storage
			const send = if remote:IsA("RemoteEvent")
				then function(player: Player?, value: number) remote:FireClient(assert(player), value) end
				else function(player: Player?, value: number) remote:FireClient(assert(player), value) end
			return {
				Send = send,
				Listen = function(callback)
					remote.OnServerEvent:Connect(function(player: Player, value: unknown)
						if type(value) == "number" then callback(player, value) end
					end)
				end,
			}
		end
		const remote = assert(Storage:WaitForChild(remoteName, 5))
		assert(remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent"), "native baseline has wrong remote type")
		const send = if remote:IsA("RemoteEvent")
			then function(_: Player?, value: number) remote:FireServer(value) end
			else function(_: Player?, value: number) remote:FireServer(value) end
		return {
			Send = send,
			Listen = function(callback)
				remote.OnClientEvent:Connect(function(value: unknown)
					if type(value) == "number" then callback(nil, value) end
				end)
			end,
		}
	end

	if name == "Remo" then
		const group = assert(Storage:FindFirstChild("RemoFixture"))
		const package = assert(group:FindFirstChild("Remo")) :: ModuleScript
		if RunService:IsServer() then
			const container = Instance.new("Configuration")
			container.Name = "container"
			container.Parent = package
		else
			assert(package:WaitForChild("container", 5), "Remo container did not replicate")
		end
		const Remo = load(package)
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
		const fixture = assert(Storage:FindFirstChild("CommFixture"))
		const Comm = load(assert(fixture:FindFirstChild("Comm")) :: ModuleScript)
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
		const package = assert(Storage:FindFirstChild("RoExpress")) :: ModuleScript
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
		const RoExpress = load(package)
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

	if name == "QuickNet" then
		const quick = provider(name)
		return remoteWire(quick:register(endpointName, quick.Data.NumberU32))
	end

	if name == "BitNet" then
		const bitnet = provider(name)({})
		return remoteWire(bitnet.event({Args = bitnet.types.tuple(bitnet.types.u32)}))
	end

	if name == "Jolt" then
		const jolt = provider(name)
		if RunService:IsServer() then
			const channel = jolt.Server(endpointName)
			return {
				Send = function(player, value) channel:Fire(assert(player), value) end,
				Listen = function(callback) channel:Connect(callback) end,
			}
		end
		const channel = jolt.Client(endpointName)
		return {
			Send = function(_, value) channel:Fire(value) end,
			Listen = function(callback)
				channel:Connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "ByteNet" or name == "ByteNetMax" then
		const library = provider(name)
		const namespace = library.defineNamespace(endpointName, function()
			const packets = {Echo = library.definePacket({value = library.uint32, reliabilityType = "reliable"})}
			return if name == "ByteNetMax" then {packets = packets} else packets
		end)
		const packet = assert(if name == "ByteNetMax" then namespace.packets.Echo else namespace.Echo)
		return {
			Send = function(player, value)
				if player then packet.sendTo(value, player) else packet.send(value) end
			end,
			Listen = function(callback)
				packet.listen(function(value: number, player: Player?) callback(player, value) end)
			end,
		}
	end

	if name == "Satset" then
		const library = provider(name)
		library.start()
		const packet = library.definePacket({name = endpointName, schema = {sequence = library.Types.u32}})
		return {
			Send = function(player, value)
				const data = {sequence = value}
				if player then packet:fireClient(player, data) else packet:fireServer(data) end
			end,
			Listen = function(callback)
				packet:listen(function(data: {sequence: number}, player: Player?) callback(player, data.sequence) end)
			end,
		}
	end

	if name == "Warp" then
		const library = provider(name)
		if RunService:IsServer() then
			const server = library.Server()
			server.reg_namespaces({endpointName})
			return {
				Send = function(player, value) server.Fire(endpointName, true, assert(player), value) end,
				Listen = function(callback) server.Connect(endpointName, callback) end,
			}
		end
		const client = library.Client()
		client.awaitReady()
		return {
			Send = function(_, value) client.Fire(endpointName, true, value) end,
			Listen = function(callback)
				const connection = client.Connect(endpointName, function(value: number) callback(nil, value) end)
				assert(connection.Connected, "Warp benchmark endpoint did not replicate")
			end,
		}
	end

	if name == "Zap" or name == "Blink" or name == "BlinkBlox" then
		const network = provider(name)
		if RunService:IsServer() then
			return {
				Send = function(player, value) network.Pong.Fire(assert(player), value) end,
				Listen = function(callback) network.Ping.On(callback) end,
			}
		end
		return {
			Send = function(_, value) network.Ping.Fire(value) end,
			Listen = function(callback)
				network.Pong.On(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "BridgeNet2" then
		const bridge = provider(name).ReferenceBridge(endpointName)
		if RunService:IsServer() then
			return {
				Send = function(player, value) bridge:Fire(assert(player), value) end,
				Listen = function(callback) bridge:Connect(callback) end,
			}
		end
		return {
			Send = function(_, value) bridge:Fire(value) end,
			Listen = function(callback)
				bridge:Connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "Packet" then
		const packet = provider(name)
		const endpoint = packet(endpointName, packet.NumberU32)
		if RunService:IsServer() then
			return {
				Send = function(player, value) endpoint:FireClient(assert(player), value) end,
				Listen = function(callback) endpoint.OnServerEvent:Connect(callback) end,
			}
		end
		return {
			Send = function(_, value) endpoint:Fire(value) end,
			Listen = function(callback)
				endpoint.OnClientEvent:Connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "FlameworkNetworking" then
		const server = RunService:IsServer()
		const incoming, outgoing = if server then "Ping" else "Pong", if server then "Pong" else "Ping"
		const event = provider(name)("NetworkerBenchmarkFlamework")
		const function isU32(value: unknown): boolean
			return type(value) == "number" and value >= 0 and value <= 4294967295 and value % 1 == 0
		end
		const metadata = {
			incomingIds = {incoming}, outgoingIds = {outgoing}, namespaceIds = {},
			incomingUnreliable = {}, outgoingUnreliable = {},
			incoming = {[incoming] = {{isU32}}}, namespaces = {},
		}
		if server then
			const handler = event:createServer({}, metadata)
			return {
				Send = function(player, value) handler.Pong:fire(assert(player), value) end,
				Listen = function(callback) handler.Ping:connect(callback) end,
			}
		end
		const handler = event:createClient({}, metadata)
		return {
			Send = function(_, value) handler.Ping:fire(value) end,
			Listen = function(callback)
				handler.Pong:connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "RbxNet" then
		const net = provider(name)
		const endpoints = net.CreateDefinitions({
			BenchmarkPing = net.Definitions.ClientToServerEvent(),
			BenchmarkPong = net.Definitions.ServerToClientEvent(),
		})
		if RunService:IsServer() then
			const ping, pong = endpoints.Server:Get("BenchmarkPing"), endpoints.Server:Get("BenchmarkPong")
			return {
				Send = function(player, value) pong:SendToPlayer(assert(player), value) end,
				Listen = function(callback) ping:Connect(callback) end,
			}
		end
		const ping, pong = endpoints.Client:Get("BenchmarkPing"), endpoints.Client:Get("BenchmarkPong")
		return {
			Send = function(_, value) ping:SendToServer(value) end,
			Listen = function(callback)
				pong:Connect(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "Netty" then
		const netty = provider(name).Netty
		if RunService:IsServer() then
			const server = netty.Server
			return {
				Send = function(player, value) server.FireClient(assert(player), endpointName, value) end,
				Listen = function(callback)
					server.RegisterEvent(endpointName, callback)
					server.Start()
				end,
			}
		end
		const client = netty.Client
		return {
			Send = function(_, value) client.FireServer(endpointName, value) end,
			Listen = function(callback)
				client.RegisterEvent(endpointName, function(value: number) callback(nil, value) end)
				client.Start()
			end,
		}
	end

	if name == "VirtualNet" then
		const library = provider(name)
		const packet = library.packet(endpointName, "u32", {lane = "reliable"})
		if RunService:IsServer() then
			return {
				Send = function(player, value) packet.send(assert(player), value) end,
				Listen = function(callback) packet.on(callback) end,
			}
		end
		return {
			Send = function(_, value) packet.send(value) end,
			Listen = function(callback)
				packet.on(function(value: number) callback(nil, value) end)
			end,
		}
	end

	if name == "NetRay" then
		const library = provider(name)
		if RunService:IsServer() then
			const event = library:RegisterEvent(endpointName)
			return {
				Send = function(player, value) event:FireClient(assert(player), {sequence = value}) end,
				Listen = function(callback)
					event:OnEvent(function(player: Player, data: {sequence: number}) callback(player, data.sequence) end)
				end,
			}
		end
		const event = assert(library:GetEvent(endpointName))
		return {
			Send = function(_, value) event:FireServer({sequence = value}) end,
			Listen = function(callback)
				event:OnEvent(function(data: {sequence: number}) callback(nil, data.sequence) end)
			end,
		}
	end

	assert(name == "Red", "Unknown transport adapter")
	-- Red's public Event API carries the same numeric payload as Networker.
	const group = assert(Storage:FindFirstChild("RedFixture"))
	const Red = load(assert(group:FindFirstChild("Red")) :: ModuleScript)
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

local startAttribute = "NetworkerTransportStart"
local startRemoteName = "NetworkerTransportStartRequest"

local function start()
	assert(RunService:IsStudio() and RunService:IsRunning() and not RunService:IsRunMode(),
		"Start a Studio Test playtest with a client before running this command")
	assert(not Storage:GetAttribute(startAttribute), "Restart the playtest before collecting another benchmark")
	if RunService:IsServer() and not RunService:IsClient() then
		assert(#Players:GetPlayers() == 1, "The reliable RTT benchmark requires exactly one connected client")
		Storage:SetAttribute(startAttribute, HttpService:GenerateGUID(false))
		return
	end
	assert(RunService:IsClient() and Players.LocalPlayer, "Run this in the Studio Client Command Bar")
	const request = Storage:WaitForChild(startRemoteName, 10)
	assert(request and request:IsA("RemoteEvent"), "Studio server did not initialize the benchmark start request")
	request:FireServer()
end

local function awaitStart(): string
	while true do
		const session = Storage:GetAttribute(startAttribute)
		if type(session) == "string" then return session end
		Storage:GetAttributeChangedSignal(startAttribute):Wait()
	end
end

--- Install the echo on its own delivery lane and report initialization failures independently.
local function installEcho(name: string, unreliable: boolean?)
	const key = if unreliable then name .. "Unreliable" else name
	const ok, problem = pcall(function()
		const wire = open(name, unreliable)
		wire.Listen(function(player, value)
			if player and #Players:GetPlayers() == 1 then wire.Send(player, value) end
		end)
		Storage:SetAttribute("TransportReady" .. key, true)
	end)
	if not ok then Storage:SetAttribute("TransportFailed" .. key, tostring(problem)) end
end

--- Initialize BridgeNet2 before a player joins so its pinned PlayerAdded handler can register the inbound queue.
local function prepareBridgeNet2()
	assert(#Players:GetPlayers() == 0, "BridgeNet2 must initialize before the client joins")
	provider("BridgeNet2")
end

local function server()
	assert(RunService:IsStudio() and RunService:IsServer(), "Studio server required")
	const request = Instance.new("RemoteEvent")
	request.Name = startRemoteName
	request.OnServerEvent:Connect(function(player: Player)
		const players = Players:GetPlayers()
		if RunService:IsRunning() and not RunService:IsRunMode() and #players == 1 and players[1] == player
			and not Storage:GetAttribute(startAttribute) then
			Storage:SetAttribute(startAttribute, HttpService:GenerateGUID(false))
		end
	end)
	const bridgeOk, bridgeError = pcall(prepareBridgeNet2)
	if not bridgeOk then Storage:SetAttribute("TransportFailedBridgeNet2", tostring(bridgeError)) end
	request.Parent = Storage
	awaitStart()
	for _, name in libraries do
		if name == "BridgeNet2" and not bridgeOk then continue end
		task.spawn(installEcho, name, false)
	end
	for _, name in execution.unreliable do
		task.spawn(installEcho, name, true)
	end
end

type Burst = {first: number, size: number, count: number, completedAt: number?, seen: { [number]: boolean }}
type BurstResult = {messages: number, echoed: number, seconds: number, status: string}
type Receiver = { wire: Wire, received: number, receivedAt: number, burst: Burst? }

--- Open each client adapter once after the matching server adapter is listening.
local function connect(name: string, unreliable: boolean?): Receiver
	const key = if unreliable then name .. "Unreliable" else name
	const deadline = os.clock() + 15
	while not Storage:GetAttribute("TransportReady" .. key) do
		assert(not Storage:GetAttribute("TransportFailed" .. key), tostring(Storage:GetAttribute("TransportFailed" .. key)))
		assert(os.clock() < deadline, "server adapter did not become ready")
		task.wait()
	end

	const state: Receiver = {wire = open(name, unreliable), received = 0, receivedAt = 0}
	state.wire.Listen(function(_, value)
		state.received = value
		state.receivedAt = os.clock()
		const burst = state.burst
		if not burst or value < burst.first or value >= burst.first + burst.size or burst.seen[value] then return end
		burst.seen[value] = true
		burst.count += 1
		if burst.count == burst.size then burst.completedAt = state.receivedAt end
	end)
	return state
end

--- Send one value at a time and retain measured end-to-end round-trip times.
local function measure(state: Receiver, trial: number, measured: number): {number}
	const samples: {number} = {}
	for index = 1, measured + execution.warmup do
		const sequence = trial * 100 + index
		task.wait(1 / 25)
		const started = os.clock()
		state.wire.Send(nil, sequence)
		while state.received ~= sequence do
			assert(os.clock() - started < 3, "timed out waiting for echo")
			task.wait()
		end
		if index > execution.warmup then
			const elapsed = (state.receivedAt - started) * 1e6
			assert(elapsed > 0, "non-positive round-trip time")
			table.insert(samples, math.max(1, math.round(elapsed)))
		end
	end

	return samples
end

--- Measure completed reliable echoes in a fixed burst and retain missing echoes or adapter exceptions.
local function measureBurst(state: Receiver, first: number, size: number, timeout: number, paced: boolean?): BurstResult
	const burst: Burst = {first = first, size = size, count = 0, seen = {}}
	state.burst = burst
	task.wait()
	if paced then task.wait(execution.reliableSpacing) end
	const started = os.clock()
	const ok = pcall(function()
		for offset = 0, size - 1 do
			if paced and offset > 0 and offset % execution.reliableGroup == 0 then
				task.wait(execution.reliableSpacing)
			end
			state.wire.Send(nil, first + offset)
		end
		const lastSent = os.clock()
		while not burst.completedAt and os.clock() - lastSent < timeout do task.wait() end
	end)
	const elapsed = (burst.completedAt or os.clock()) - started
	state.burst = nil
	return {messages = size, echoed = burst.count, seconds = elapsed,
		status = if not ok then "adapter-error" elseif burst.completedAt then "measured" else "incomplete"}
end

type TrialOutcome = { ok: boolean, result: {number} | string }

--- Keep a yielding package from preventing independent trials on the other adapters.
local function runTrial(action: () -> {number}): TrialOutcome
	const state: { outcome: TrialOutcome? } = {}
	const worker = task.spawn(function()
		const ok, value = pcall(action)
		state.outcome = if ok then {ok = true, result = value} else {ok = false, result = tostring(value)}
	end)
	const deadline = os.clock() + 60
	while not state.outcome and os.clock() < deadline do
		task.wait()
	end
	const outcome = state.outcome
	if outcome then return outcome end
	if coroutine.status(worker) == "suspended" then task.cancel(worker) end
	return {ok = false, result = "adapter exceeded the Studio trial deadline"}
end

--- Collect every requested burst, with a bounded wait on both reliability modes.
local function measureBursts(state: Receiver?, trial: number, timeout: number, paced: boolean?): {BurstResult}
	const results: {BurstResult} = {}
	for index, size in execution.bursts do
		const finished = runTrial(function()
			assert(state)
			results[index] = measureBurst(state, 1000 + trial * 1000 + index * 100, size, timeout, paced)
			return {}
		end)
		if not finished.ok then
			if state then state.burst = nil end
			results[index] = {messages = size, echoed = 0, seconds = 0,
				status = if state then "adapter-timeout" else "adapter-unavailable"}
		end
	end
	return results
end

--- Warm up outside the measured blocks and retain failures independently.
local function client()
	assert(RunService:IsStudio() and RunService:IsClient() and Players.LocalPlayer, "Studio client required")
	const fixture = load(assert(Storage:FindFirstChild("TransportFixtureIdentity")) :: ModuleScript)
	if not Storage:GetAttribute(startAttribute) then start() end
	const session = awaitStart()
	const engine = version()
	print("NETWORKER_TRANSPORT_START " .. fixture .. " " .. session)
	const failures: { [string]: string } = {}
	const connections: { [string]: Receiver } = {}
	const unreliableConnections: { [string]: Receiver } = {}
	for _, name in execution.blocks[1] do
		const outcome = runTrial(function()
			const state = connect(name)
			connections[name] = state
			return measure(state, 0, 0)
		end)
		if not outcome.ok then failures[name] = tostring(outcome.result):sub(1, 1000) end
	end

	for _, name in execution.unreliable do
		runTrial(function()
			const state = connect(name, true)
			unreliableConnections[name] = state
			measureBurst(state, 900, 4, 1)
			return {}
		end)
	end

	const started = os.clock()
	for trial, block in execution.blocks do
		for position, name in block do
			const previous = failures[name]
			if previous and trial ~= 1 then continue end
			local frames, totalDelta, maxDelta = 0, 0, 0
			const memoryBefore = gcinfo()
			const engineBefore = if Stats.MemoryTrackingEnabled then Stats:GetTotalMemoryUsageMb() else nil
			const observed = RunService.Heartbeat:Connect(function(delta)
				frames += 1
				totalDelta += delta
				maxDelta = math.max(maxDelta, delta)
			end)
			const outcome = if previous then {ok = false, result = previous}
				else runTrial(function() return measure(connections[name], trial, execution.samples) end)
			observed:Disconnect()
			const context = {position = position, elapsed = os.clock() - started,
				frames = frames, frameTotal = totalDelta, frameMax = maxDelta,
				memoryBefore = memoryBefore, memoryAfter = gcinfo(),
				engineMemoryBefore = engineBefore,
				engineMemoryAfter = if Stats.MemoryTrackingEnabled then Stats:GetTotalMemoryUsageMb() else nil,
				heartbeatSeconds = Stats.HeartbeatTime}
			if outcome.ok then
				const bursts = measureBursts(connections[name], trial, 3, true)
				const unreliable = if table.find(execution.unreliable, name)
					then measureBursts(unreliableConnections[name], trial, 1) else nil
				emit({id = name, trial = trial, fixture = fixture, session = session, engine = engine,
					values = outcome.result, context = context, bursts = bursts, unreliable = unreliable})
			else
				const detail = tostring(outcome.result):sub(1, 1000)
				failures[name] = detail
				emit({id = name, trial = trial, fixture = fixture, session = session, engine = engine,
					error = detail, context = context})
			end
		end
	end
	print("NETWORKER_TRANSPORT_COMPLETE " .. session)
end

return {server = server, client = client, start = start}
