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
const execution: {profile: string, refinements: number, blocks: {{string}}, samples: number, warmup: number, bursts: {number}, loadRates: {number}, loadSeconds: number,
	mixedLoadRate: number, maxSendsPerFrame: number, drainSeconds: number, quietSeconds: number, unreliable: {string}, mixed: {string}} =
	load(assert(script.Parent:FindFirstChild("TransportSchedule")) :: ModuleScript)

type Wire = {
	Send: (Player?, number) -> (),
	Listen: ((Player?, number) -> ()) -> (),
}

local endpointName = "TransportBenchmark"

-- BitNet assigns event IDs by declaration order. Mount both schemas once on
-- each peer, irrespective of when their respective measurement lanes open.
local bitNetEvents: {scalar: any, mixed: any}? = nil

local function provider(name: string): any
	return load(assert(Storage:FindFirstChild(name)) :: ModuleScript)
end

type MixedPayload = {sequence: number, label: string, active: boolean, position: Vector3, data: buffer}
const smallData, largeData = buffer.create(32), buffer.create(4096)
const banner = "networker-fixture"
for index = 0, buffer.len(largeData) - 1 do
	const value = (index * 37 + 19) % 251
	buffer.writeu8(largeData, index, value)
	if index < buffer.len(smallData) then buffer.writeu8(smallData, index, value) end
end

--- Share the generated payload bytes between sender and validation without allocating a second record.
local function mixedBuffer(sequence: number): buffer
	const offset = sequence % 100000
	return if offset >= 4000 and offset < 4004 then largeData else smallData
end

--- Construct identical typed values for the native and Networker mixed-payload lanes.
local function mixedPayload(sequence: number): MixedPayload
	return {sequence = sequence, label = banner, active = sequence % 2 == 0,
		position = Vector3.new(sequence % 256, 0.5, -2), data = mixedBuffer(sequence)}
end

--- Check every mixed record field and buffer byte before counting delivery.
local function readMixed(value: unknown): number?
	if type(value) ~= "table" then return nil end
	const record = value :: { [string]: unknown }
	const sequence = record.sequence
	if type(sequence) ~= "number" or sequence % 1 ~= 0 or sequence < 1 then return nil end
	const expected = mixedBuffer(sequence)
	const data = record.data
	if record.label ~= banner or record.active ~= (sequence % 2 == 0)
		or record.position ~= Vector3.new(sequence % 256, 0.5, -2)
		or typeof(data) ~= "buffer" or buffer.len(data) ~= buffer.len(expected) then return nil end
	for offset = 0, buffer.len(expected) - 4, 4 do
		if buffer.readu32(data, offset) ~= buffer.readu32(expected, offset) then return nil end
	end
	return sequence
end

--- Resolve transport sequence IDs without substituting either wire representation.
local function readSequence(value: unknown, mixed: boolean?): number?
	if mixed then return readMixed(value) end
	return if type(value) == "number" then value else nil
end

--- Mount the normal reliable networking path on either side of the playtest.
local function open(name: string, useUnreliable: boolean?, mixed: boolean?): Wire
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
		const family = if useUnreliable then "TransportBenchmarkUnreliable" elseif mixed then "TransportBenchmarkMixed" else "TransportBenchmark"
		const endpoint = create(family .. endpointSuffix)
		return {
			Send = function(player: Player?, value: number)
				const payload = if mixed then mixedPayload(value) else value
				if player then endpoint:Send(player, payload) else endpoint:Send(payload, nil) end
			end,
			Listen = function(callback)
				endpoint:Connect(function(first: unknown, second: unknown)
					if typeof(first) == "Instance" and (first :: Instance):IsA("Player") then
						const value = readSequence(second, mixed)
						if value then callback(first :: Player, value) end
					else
						const value = readSequence(first, mixed)
						if value then callback(nil, value) end
					end
				end)
			end,
		}
	end

	if name == "RobloxRemoteEvent" then
		const remoteName = if useUnreliable then "TransportBenchmarkNativeUnreliable" elseif mixed then "TransportBenchmarkNativeMixed" else "TransportBenchmarkNative"
		if RunService:IsServer() then
			const remote = if useUnreliable then Instance.new("UnreliableRemoteEvent") else Instance.new("RemoteEvent")
			remote.Name = remoteName
			remote.Parent = Storage
			const send = if remote:IsA("RemoteEvent")
				then function(player: Player?, value: number) remote:FireClient(assert(player), if mixed then mixedPayload(value) else value) end
				else function(player: Player?, value: number) remote:FireClient(assert(player), value) end
			return {
				Send = send,
				Listen = function(callback)
					remote.OnServerEvent:Connect(function(player: Player, value: unknown)
						const sequence = readSequence(value, mixed)
						if sequence then callback(player, sequence) end
					end)
				end,
			}
		end
		const remote = assert(Storage:WaitForChild(remoteName, 5))
		assert(remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent"), "native baseline has wrong remote type")
		const send = if remote:IsA("RemoteEvent")
			then function(_: Player?, value: number) remote:FireServer(if mixed then mixedPayload(value) else value) end
			else function(_: Player?, value: number) remote:FireServer(value) end
		return {
			Send = send,
			Listen = function(callback)
				remote.OnClientEvent:Connect(function(value: unknown)
					const sequence = readSequence(value, mixed)
					if sequence then callback(nil, sequence) end
				end)
			end,
		}
	end

	const adapterName = if mixed then endpointName .. "Mixed" else endpointName
	local function makeValue(value: number): number | MixedPayload
		return if mixed then mixedPayload(value) else value
	end
	local function onServer(callback: (Player?, number) -> ()): (Player, unknown) -> ()
		return function(player, value)
			const sequence = readSequence(value, mixed)
			if sequence then callback(player, sequence) end
		end
	end
	local function onClient(callback: (Player?, number) -> ()): (unknown) -> ()
		return function(value)
			const sequence = readSequence(value, mixed)
			if sequence then callback(nil, sequence) end
		end
	end

	if name == "Remo" then
		const group = assert(Storage:FindFirstChild("RemoFixture"))
		const package = assert(group:FindFirstChild("Remo")) :: ModuleScript
		if RunService:IsServer() and not package:FindFirstChild("container") then
			const container = Instance.new("Configuration")
			container.Name = "container"
			container.Parent = package
		else
			assert(package:WaitForChild("container", 5), "Remo container did not replicate")
		end
		const Remo = load(package)
		const endpoint = Remo.createRemotes({[adapterName] = Remo.remote()})[adapterName]
		if RunService:IsServer() then
			return {
				Send = function(player, value) endpoint:fire(assert(player), makeValue(value)) end,
				Listen = function(callback) endpoint:connect(onServer(callback)) end,
			}
		end
		return {
			Send = function(_, value) endpoint:fire(makeValue(value)) end,
			Listen = function(callback)
				endpoint:connect(onClient(callback))
			end,
		}
	end

	if name == "Comm" then
		const fixture = assert(Storage:FindFirstChild("CommFixture"))
		const Comm = load(assert(fixture:FindFirstChild("Comm")) :: ModuleScript)
		if RunService:IsServer() then
			const comm = Comm.ServerComm.new(fixture, adapterName)
			const signal = comm:CreateSignal("Echo")
			return {
				Send = function(player, value) signal:Fire(assert(player), makeValue(value)) end,
				Listen = function(callback) signal:Connect(onServer(callback)) end,
			}
		end
		const comm = Comm.ClientComm.new(fixture, false, adapterName)
		const signal = comm:GetSignal("Echo")
		return {
			Send = function(_, value) signal:Fire(makeValue(value)) end,
			Listen = function(callback)
				signal:Connect(onClient(callback))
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

	--- Use the actual public event for both scalar and schema-defined records.
	local function remoteWire(event: any): Wire
		if RunService:IsServer() then
			return {
				Send = function(player, value) event:FireClient(assert(player), makeValue(value)) end,
				Listen = function(callback) event.OnServerEvent:Connect(onServer(callback)) end,
			}
		end
		return {
			Send = function(_, value) event:FireServer(makeValue(value)) end,
			Listen = function(callback) event.OnClientEvent:Connect(onClient(callback)) end,
		}
	end

	if name == "QuickNet" then
		const quick = provider(name)
		const data = quick.Data
		const schema = if mixed then {sequence = data.NumberU32, label = data.String,
			active = data.Boolean, position = data.Vector3F32, data = data.Buffer} else data.NumberU32
		return remoteWire(quick:register(adapterName, schema))
	end

	if name == "BitNet" then
		if not bitNetEvents then
			const bitnet = provider(name)({})
			const types = bitnet.types
			const scalar = bitnet.event({Args = types.tuple(types.u32)})
			const record = types.struct({sequence = types.u32, label = types.string,
				active = types.bool, position = types.vec3, data = types.buffer})
			const rich = bitnet.event({Args = types.tuple(record)})
			bitNetEvents = {scalar = scalar, mixed = rich}
		end
		const events = assert(bitNetEvents)
		return remoteWire(if mixed then events.mixed else events.scalar)
	end

	if name == "Jolt" then
		const jolt = provider(name)
		if RunService:IsServer() then
			const channel = jolt.Server(adapterName)
			return {
				Send = function(player, value) channel:Fire(assert(player), makeValue(value)) end,
				Listen = function(callback) channel:Connect(onServer(callback)) end,
			}
		end
		const channel = jolt.Client(adapterName)
		return {
			Send = function(_, value) channel:Fire(makeValue(value)) end,
			Listen = function(callback) channel:Connect(onClient(callback)) end,
		}
	end

	if name == "ByteNet" or name == "ByteNetMax" then
		const library = provider(name)
		const namespace = library.defineNamespace(adapterName, function()
			const schema = if mixed then library.struct({sequence = library.uint32, label = library.string,
				active = library.bool, position = library.vec3, data = library.buff}) else library.uint32
			const packets = {Echo = library.definePacket({value = schema, reliabilityType = "reliable"})}
			return if name == "ByteNetMax" then {packets = packets} else packets
		end)
		const packet = assert(if name == "ByteNetMax" then namespace.packets.Echo else namespace.Echo)
		return {
			Send = function(player, value)
				const payload = makeValue(value)
				if player then packet.sendTo(payload, player) else packet.send(payload) end
			end,
			Listen = function(callback)
				packet.listen(function(payload: unknown, player: Player?)
					const value = readSequence(payload, mixed)
					if value then callback(player, value) end
				end)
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
			server.reg_namespaces({adapterName})
			return {
				Send = function(player, value) server.Fire(adapterName, true, assert(player), makeValue(value)) end,
				Listen = function(callback) server.Connect(adapterName, onServer(callback)) end,
			}
		end
		const client = library.Client()
		client.awaitReady()
		return {
			Send = function(_, value) client.Fire(adapterName, true, makeValue(value)) end,
			Listen = function(callback)
				const connection = client.Connect(adapterName, onClient(callback))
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
		const bridge = provider(name).ReferenceBridge(adapterName)
		if RunService:IsServer() then
			return {
				Send = function(player, value) bridge:Fire(assert(player), makeValue(value)) end,
				Listen = function(callback) bridge:Connect(onServer(callback)) end,
			}
		end
		return {
			Send = function(_, value) bridge:Fire(makeValue(value)) end,
			Listen = function(callback)
				bridge:Connect(onClient(callback))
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
		const event = provider(name)("NetworkerBenchmarkFlamework" .. adapterName)
		const function isU32(value: unknown): boolean
			const sequence = readSequence(value, mixed)
			return sequence ~= nil and sequence >= 0 and sequence <= 4294967295 and sequence % 1 == 0
		end
		const metadata = {
			incomingIds = {incoming}, outgoingIds = {outgoing}, namespaceIds = {},
			incomingUnreliable = {}, outgoingUnreliable = {},
			incoming = {[incoming] = {{isU32}}}, namespaces = {},
		}
		if server then
			const handler = event:createServer({}, metadata)
			return {
				Send = function(player, value) handler.Pong:fire(assert(player), makeValue(value)) end,
				Listen = function(callback) handler.Ping:connect(onServer(callback)) end,
			}
		end
		const handler = event:createClient({}, metadata)
		return {
			Send = function(_, value) handler.Ping:fire(makeValue(value)) end,
			Listen = function(callback)
				handler.Pong:connect(onClient(callback))
			end,
		}
	end

	if name == "RbxNet" then
		const net = provider(name)
		const endpoints = net.CreateDefinitions({
			[adapterName .. "Ping"] = net.Definitions.ClientToServerEvent(),
			[adapterName .. "Pong"] = net.Definitions.ServerToClientEvent(),
		})
		if RunService:IsServer() then
			const ping, pong = endpoints.Server:Get(adapterName .. "Ping"), endpoints.Server:Get(adapterName .. "Pong")
			return {
				Send = function(player, value) pong:SendToPlayer(assert(player), makeValue(value)) end,
				Listen = function(callback) ping:Connect(onServer(callback)) end,
			}
		end
		const ping, pong = endpoints.Client:Get(adapterName .. "Ping"), endpoints.Client:Get(adapterName .. "Pong")
		return {
			Send = function(_, value) ping:SendToServer(makeValue(value)) end,
			Listen = function(callback)
				pong:Connect(onClient(callback))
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
			const event = library:RegisterEvent(adapterName)
			return {
				Send = function(player, value) event:FireClient(assert(player), if mixed then mixedPayload(value) else {sequence = value}) end,
				Listen = function(callback)
					event:OnEvent(function(player: Player, data: {sequence: number})
						const value = if mixed then readMixed(data) else data.sequence
						if value then callback(player, value) end end)
				end,
			}
		end
		const event = assert(library:GetEvent(adapterName))
		return {
			Send = function(_, value) event:FireServer(if mixed then mixedPayload(value) else {sequence = value}) end,
			Listen = function(callback)
				event:OnEvent(function(data: {sequence: number})
					const value = if mixed then readMixed(data) else data.sequence
					if value then callback(nil, value) end end)
			end,
		}
	end

	assert(name == "Red", "Unknown transport adapter")
	-- Red's public Event API carries the same numeric payload as Networker.
	const group = assert(Storage:FindFirstChild("RedFixture"))
	const Red = load(assert(group:FindFirstChild("Red")) :: ModuleScript)
	const event = Red.Event(adapterName, function(value: unknown): unknown
		assert(readSequence(value, mixed) ~= nil)
		return value
	end)
	if RunService:IsServer() then
		const endpoint = event:Server()
		return {
			Send = function(player, value) endpoint:Fire(assert(player), makeValue(value)) end,
			Listen = function(callback) endpoint:On(onServer(callback)) end,
		}
	end

	const endpoint = event:Client()
	return {
		Send = function(_, value) endpoint:Fire(makeValue(value)) end,
		Listen = function(callback)
			endpoint:On(onClient(callback))
		end,
	}
end

-- Disk CreatorOutput records can be truncated to 1022 bytes including the log prefix.
-- Hex frames keep UTF-8 bytes and line boundaries independent of logger escaping.
-- Framing happens after the measured workload, never inside a timed send or echo.
local emitted = 0
const evidenceChunkBytes = 320

--- Emit bounded, sequenced chunks with an Adler-32 integrity check per record.
local function emit(value: { [string]: unknown })
	const encoded = HttpService:JSONEncode(value)
	assert(#encoded <= 32000, "Transport evidence record exceeds framing limit")
	local a, b = 1, 0
	for i = 1, #encoded do
		a = (a + string.byte(encoded, i)) % 65521
		b = (b + a) % 65521
	end
	const checksum = string.format("%04x%04x", b, a)
	const count = math.ceil(#encoded / evidenceChunkBytes)
	emitted += 1
	for index = 1, count do
		const bytes = encoded:sub((index - 1) * evidenceChunkBytes + 1, index * evidenceChunkBytes)
		const hex = string.gsub(bytes, ".", function(character)
			return string.format("%02x", string.byte(character))
		end)
		print(string.format("NETWORKER_TRANSPORT_CHUNK %s %d %d/%d %d %s %s END",
			tostring(value.session), emitted, index, count, #encoded, checksum, hex))
	end
end

local startAttribute = "NetworkerTransportStart"
local startRemoteName = "NetworkerTransportStartRequest"
local adapterStartAttribute = "NetworkerTransportAdaptersRequested"
local native = "RobloxRemoteEvent"
const downstreamName = "NetworkerTransportDownstream"
const mixedServerWires: { [string]: Wire } = {}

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

--- Keep connection state and readiness attributes distinct by workload lane.
local function laneKey(name: string, unreliable: boolean?, mixed: boolean?): string
	return if unreliable then name .. "Unreliable" elseif mixed then name .. "Mixed" else name
end

--- Install the echo on its own delivery lane and report initialization failures independently.
local function installEcho(name: string, unreliable: boolean?, mixed: boolean?)
	const key = laneKey(name, unreliable, mixed)
	const ok, problem = pcall(function()
		const wire = open(name, unreliable, mixed)
		if mixed then mixedServerWires[name] = wire end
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

--- Limit paced offers against a common elapsed-time quota and frame cap.
local function dueBy(now: number, started: number, rate: number, planned: number, sent: number): number
	return math.min(planned, math.floor((now - started) * rate), sent + execution.maxSendsPerFrame)
end

type DownstreamOffer = {sent: number, seconds: number, callSeconds: number, maxFrameSeconds: number, ok: boolean}

--- Send a mixed stream in one direction with a fixed rate and a bounded worker.
local function sendDownstream(wire: Wire, player: Player, first: number): DownstreamOffer
	const rate = execution.mixedLoadRate
	const planned = execution.loadSeconds * rate
	const started = os.clock()
	const deadline = started + execution.loadSeconds
	local sent, calls, maxFrame = 0, 0, 0
	local outcome: DownstreamOffer? = nil
	const worker = task.spawn(function()
		const ok = pcall(function()
			while true do
				const delta = RunService.Heartbeat:Wait()
				const now = os.clock()
				if now >= deadline then break end
				maxFrame = math.max(maxFrame, delta)
				const batchStarted = os.clock()
				for offset = sent, dueBy(now, started, rate, planned, sent) - 1 do
					if os.clock() >= deadline then break end
					sent += 1
					wire.Send(player, first + offset)
				end
				calls += os.clock() - batchStarted
			end
		end)
		outcome = {sent = sent, seconds = os.clock() - started, callSeconds = calls, maxFrameSeconds = maxFrame, ok = ok}
	end)
	while not outcome and os.clock() < deadline + 1 do task.wait() end
	if outcome then return outcome end
	task.cancel(worker)
	return {sent = sent, seconds = os.clock() - started, callSeconds = calls, maxFrameSeconds = maxFrame, ok = false}
end

--- Admit each source-profile downstream block once from the active Studio client.
local function installDownstream()
	const control = Instance.new("RemoteFunction")
	control.Name = downstreamName
	local running = false
	const requested: { [string]: boolean } = {}
	control.OnServerInvoke = function(player: Player, name: unknown, trial: unknown): DownstreamOffer?
		if running or not RunService:IsRunning() or #Players:GetPlayers() ~= 1 or
			type(name) ~= "string" or type(trial) ~= "number" or trial % 1 ~= 0 or trial < 1 or trial > #execution.blocks then return nil end
		const wire = mixedServerWires[name]
		const key = name .. ":" .. tostring(trial)
		if not wire or requested[key] then return nil end
		requested[key] = true
		running = true
		const offer = sendDownstream(wire, player, trial * 100000 + 80000)
		running = false
		return offer
	end
	control.Parent = Storage
end

local function server()
	assert(RunService:IsStudio() and RunService:IsServer(), "Studio server required")
	const request = Instance.new("RemoteEvent")
	request.Name = startRemoteName
	request.OnServerEvent:Connect(function(player: Player, command: unknown)
		const players = Players:GetPlayers()
		if not RunService:IsRunning() or RunService:IsRunMode() or #players ~= 1 or players[1] ~= player then return end
		if not Storage:GetAttribute(startAttribute) then
			Storage:SetAttribute(startAttribute, HttpService:GenerateGUID(false))
		elseif command == "initialize-adapters" then
			Storage:SetAttribute(adapterStartAttribute, true)
		end
	end)
	const bridgeOk, bridgeError = pcall(prepareBridgeNet2)
	if not bridgeOk then Storage:SetAttribute("TransportFailedBridgeNet2", tostring(bridgeError)) end
	request.Parent = Storage
	if execution.profile == "source" then installDownstream() end

	-- Leave the reliable native lane alone for the startup interference probe.
	awaitStart()
	task.spawn(installEcho, native, false, false)
	const deadline = os.clock() + 75
	while not Storage:GetAttribute(adapterStartAttribute) and os.clock() < deadline do task.wait() end
	for _, name in libraries do
		if name == native or (name == "BridgeNet2" and not bridgeOk) then continue end
		task.spawn(installEcho, name, false, false)
	end
	for _, name in execution.unreliable do
		task.spawn(installEcho, name, true, false)
	end
	for _, name in execution.mixed do
		task.spawn(installEcho, name, false, true)
	end
end

type Burst = {
	first: number, size: number, count: number, sent: number, seen: { [number]: boolean },
	completedAt: number?, firstAt: number?, lastDistinctAt: number?, lastAt: number?, highest: number, duplicates: number, reordered: number,
	windowEnd: number, inWindow: number,
	probeStarts: { [number]: number }, probeSamples: {number}, probeSent: number,
}
type BurstResult = {
	messages: number, echoed: number, seconds: number, status: string,
	sent: number, duplicates: number, reordered: number, submissionSeconds: number,
	firstEchoSeconds: number?, lastEchoSeconds: number?, drainSeconds: number?,
}
type Traffic = {beforeSendKBps: number, beforeReceiveKBps: number, samples: number,
	sendKBpsTotal: number, receiveKBpsTotal: number}
type LoadResult = {
	rate: number, planned: number, sent: number, echoed: number, inWindow: number,
	duplicates: number, reordered: number, activeSeconds: number, drainSeconds: number,
	submissionSeconds: number, frames: number, maxFrameSeconds: number, status: string,
	firstEchoSeconds: number?, lastEchoSeconds: number?, probeSamples: {number}?, probeSent: number?,
	traffic: Traffic?, frameTotalSeconds: number?, heapStartKiB: number?, heapPeakKiB: number?, heapAfterDrainKiB: number?,
}
type Receiver = { wire: Wire, received: number, receivedAt: number, burst: Burst?, setupSeconds: number }

--- Open each client adapter once after the matching server adapter is listening.
local function connect(name: string, unreliable: boolean?, mixed: boolean?): Receiver
	const key = laneKey(name, unreliable, mixed)
	const deadline = os.clock() + 15
	while not Storage:GetAttribute("TransportReady" .. key) do
		assert(not Storage:GetAttribute("TransportFailed" .. key), tostring(Storage:GetAttribute("TransportFailed" .. key)))
		assert(os.clock() < deadline, "server adapter did not become ready")
		task.wait()
	end

	const started = os.clock()
	const state: Receiver = {wire = open(name, unreliable, mixed), received = 0, receivedAt = 0, setupSeconds = 0}
	state.wire.Listen(function(_, value)
		state.received = value
		state.receivedAt = os.clock()
		const burst = state.burst
		if not burst or value < burst.first or value >= burst.first + burst.sent or value % 1 ~= 0 then return end
		burst.lastAt = state.receivedAt
		if burst.seen[value] then
			burst.duplicates += 1
			return
		end
		burst.reordered += if value < burst.highest then 1 else 0
		burst.highest = math.max(value, burst.highest)
		burst.seen[value] = true
		burst.count += 1
		burst.firstAt = burst.firstAt or state.receivedAt
		burst.lastDistinctAt = state.receivedAt
		const probeStart = burst.probeStarts[value]
		if probeStart then
			table.insert(burst.probeSamples, math.max(1, math.round((state.receivedAt - probeStart) * 1e6)))
		end
		if state.receivedAt <= burst.windowEnd then burst.inWindow += 1 end
		if burst.count == burst.size then burst.completedAt = state.receivedAt end
	end)
	state.setupSeconds = os.clock() - started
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

--- Collect window counters using sequence IDs that cannot overlap with other workloads.
local function beginWindow(state: Receiver, first: number, size: number, windowEnd: number): Burst
	const burst: Burst = {first = first, size = size, count = 0, sent = 0, seen = {}, highest = first - 1,
		duplicates = 0, reordered = 0, windowEnd = windowEnd, inWindow = 0,
		probeStarts = {}, probeSamples = {}, probeSent = 0}
	state.burst = burst
	return burst
end

--- Wait for outstanding echoes and a quiet interval, subject to the fixed drain deadline.
local function drain(burst: Burst)
	const started = os.clock()
	while os.clock() - started < execution.drainSeconds do
		if burst.count == burst.sent and os.clock() - math.max(started, burst.lastAt or started) >= execution.quietSeconds then
			break
		end
		task.wait()
	end
end

--- Submit one contiguous batch, then retain all echoes arriving within the bounded drain.
local function measureBurst(state: Receiver, first: number, size: number): BurstResult
	task.wait()
	const burst = beginWindow(state, first, size, math.huge)
	const started = os.clock()
	const ok = pcall(function()
		for offset = 0, size - 1 do
			burst.sent += 1
			state.wire.Send(nil, first + offset)
		end
	end)
	const submission = os.clock() - started
	const drainStarted = os.clock()
	drain(burst)
	const ended = os.clock()
	const elapsed = (burst.completedAt or ended) - started
	state.burst = nil
	return {messages = size, echoed = burst.count, seconds = elapsed, sent = burst.sent,
		duplicates = burst.duplicates, reordered = burst.reordered, submissionSeconds = submission,
		firstEchoSeconds = if burst.firstAt then burst.firstAt - started else nil,
		lastEchoSeconds = if burst.lastDistinctAt then burst.lastDistinctAt - started else nil,
		drainSeconds = ended - drainStarted,
		status = if not ok then "adapter-error" elseif burst.completedAt then "measured" else "incomplete"}
end

--- Offer traffic on Heartbeat against a wall-clock quota. Record under-offer when the sender cannot keep up.
local function measureLoad(state: Receiver, first: number, rate: number): LoadResult
	task.wait()
	const started = os.clock()
	const deadline = started + execution.loadSeconds
	const planned = math.floor(rate * execution.loadSeconds)
	const burst = beginWindow(state, first, planned, deadline)
	local frames, maxFrame, frameTotal, submission = 0, 0, 0, 0
	local nextProbeAt, nextTrafficAt = started, started
	const traffic: Traffic = {beforeSendKBps = Stats.DataSendKbps, beforeReceiveKBps = Stats.DataReceiveKbps,
		samples = 0, sendKBpsTotal = 0, receiveKBpsTotal = 0}
	const heapStart = gcinfo()
	local heapPeak = heapStart
	const ok = pcall(function()
		while true do
			const delta = RunService.Heartbeat:Wait()
			const now = os.clock()
			if now >= deadline then break end
			frames += 1
			maxFrame = math.max(maxFrame, delta)
			frameTotal += delta
			heapPeak = math.max(heapPeak, gcinfo())
			if now >= nextTrafficAt then
				traffic.samples += 1
				traffic.sendKBpsTotal += Stats.DataSendKbps
				traffic.receiveKBpsTotal += Stats.DataReceiveKbps
				nextTrafficAt = now + 0.2
			end
			const due = dueBy(now, started, rate, planned, burst.sent)
			const batchStarted = os.clock()
			for offset = burst.sent, due - 1 do
				const sendTime = os.clock()
				if sendTime >= deadline then break end
				const sequence = first + offset
				if sendTime >= nextProbeAt then
					burst.probeStarts[sequence] = sendTime
					burst.probeSent += 1
					nextProbeAt = sendTime + 0.2
				end
				burst.sent += 1
				state.wire.Send(nil, sequence)
			end
			submission += os.clock() - batchStarted
		end
	end)
	const drainStarted = os.clock()
	drain(burst)
	state.burst = nil
	return {rate = rate, planned = planned, sent = burst.sent, echoed = burst.count, inWindow = burst.inWindow,
		duplicates = burst.duplicates, reordered = burst.reordered, activeSeconds = drainStarted - started,
		drainSeconds = os.clock() - drainStarted, submissionSeconds = submission, frames = frames,
		maxFrameSeconds = maxFrame, frameTotalSeconds = frameTotal,
		firstEchoSeconds = if burst.firstAt then burst.firstAt - started else nil,
		lastEchoSeconds = if burst.lastDistinctAt then burst.lastDistinctAt - started else nil,
		probeSamples = burst.probeSamples, probeSent = burst.probeSent, traffic = traffic, heapStartKiB = heapStart,
		heapPeakKiB = heapPeak, heapAfterDrainKiB = gcinfo(), status = if ok then "observed" else "adapter-error"}
end

type TrialOutcome = { ok: boolean, result: {number} | string }

--- Keep a yielding package from preventing independent trials on the other adapters.
local function runTrial(action: () -> {number}, timeout: number?): TrialOutcome
	const state: { outcome: TrialOutcome? } = {}
	const worker = task.spawn(function()
		const ok, value = pcall(action)
		state.outcome = if ok then {ok = true, result = value} else {ok = false, result = tostring(value)}
	end)
	const deadline = os.clock() + (timeout or 60)
	while not state.outcome and os.clock() < deadline do
		task.wait()
	end
	const outcome = state.outcome
	if outcome then return outcome end
	if coroutine.status(worker) == "suspended" then task.cancel(worker) end
	return {ok = false, result = "adapter exceeded the Studio trial deadline"}
end

--- Collect every workload independently, with disjoint sequence ranges for late traffic.
local function measureBursts(state: Receiver?, trial: number, mixed: boolean?): {BurstResult}
	const results: {BurstResult} = {}
	const sizes: {number} = if mixed then {4, 16} else execution.bursts
	for index, size in sizes do
		const finished = runTrial(function()
			assert(state)
			const slot = if mixed then index + 3 else index
			results[index] = measureBurst(state, trial * 100000 + slot * 1000, size)
			return {}
		end, 10)
		if not finished.ok then
			if state then state.burst = nil end
			results[index] = {messages = size, echoed = 0, seconds = 0, sent = 0,
				duplicates = 0, reordered = 0, submissionSeconds = 0, firstEchoSeconds = nil, lastEchoSeconds = nil,
				drainSeconds = nil, status = if state then "adapter-timeout" else "adapter-unavailable"}
		end
	end
	return results
end

--- Sweep the same target rates independently for each adapter and reliability mode.
local function measureLoads(state: Receiver?, trial: number, lane: string?): {LoadResult}
	const results: {LoadResult} = {}
	const rates: {number} = if lane == "mixed" then {execution.mixedLoadRate}
		elseif lane == "recovery" then {execution.loadRates[1]} else execution.loadRates
	for index, rate in rates do
		const finished = runTrial(function()
			assert(state)
			const offset = if lane == "mixed" then 6000 elseif lane == "recovery" then 60000 else index * 10000
			results[index] = measureLoad(state, trial * 100000 + offset, rate)
			return {}
		end, execution.loadSeconds + execution.drainSeconds + 3)
		if not finished.ok then
			if state then state.burst = nil end
			results[index] = {rate = rate, planned = rate * execution.loadSeconds, sent = 0,
				echoed = 0, inWindow = 0, duplicates = 0, reordered = 0, activeSeconds = 0,
				drainSeconds = 0, submissionSeconds = 0, frames = 0, maxFrameSeconds = 0,
				firstEchoSeconds = nil, lastEchoSeconds = nil, frameTotalSeconds = nil, traffic = nil,
				heapStartKiB = nil, heapPeakKiB = nil, heapAfterDrainKiB = nil, probeSamples = nil, probeSent = nil,
				status = if state then "adapter-timeout" else "adapter-unavailable"}
		end
	end
	return results
end

--- Classify the observed load against the source report budgets.
local function capacityOutcome(row: LoadResult): string
	if row.status ~= "observed" or row.sent < row.planned * 0.95 then return "unqualified" end
	const samples, sent = row.probeSamples, row.probeSent
	if row.inWindow < row.sent * 0.99 or row.echoed ~= row.sent or row.duplicates ~= 0
		or row.maxFrameSeconds > 0.05 or not samples or not sent or sent < 1 or #samples ~= sent then return "failed" end
	for _, sample in samples do
		if sample > 100000 then return "failed" end
	end
	return "passed"
end

--- Narrow a passing-to-failing bracket without assuming an under-offered test failed.
local function refineCapacity(state: Receiver, trial: number, loads: {LoadResult}): {LoadResult}
	const results: {LoadResult} = {}
	local low, high = 0, 0
	for _, row in loads do
		const outcome = capacityOutcome(row)
		if outcome ~= "passed" then
			if outcome == "failed" then high = row.rate end
			break
		end
		low = row.rate
	end
	for index = 1, execution.refinements do
		if low == 0 or high - low < 2 then break end
		const rate = math.floor((low + high) / 2)
		const outcome = runTrial(function()
			results[index] = measureLoad(state, trial * 100000 + 60000 + index * 8000, rate)
			return {}
		end, execution.loadSeconds + execution.drainSeconds + 3)
		if not outcome.ok then
			state.burst = nil
			break
		end
		const status = capacityOutcome(results[index])
		if status == "passed" then low = rate
		elseif status == "failed" then high = rate
		else break end
	end
	return results
end

type DownstreamResult = {status: string, planned: number, sent: number?, received: number?,
	duplicates: number?, reordered: number?, seconds: number?, callSeconds: number?, maxServerFrameSeconds: number?,
	maxClientFrameSeconds: number?, drainSeconds: number?}

--- Observe delivery without echoing measured data or comparing clocks across processes.
local function measureDownstream(state: Receiver?, name: string, trial: number): DownstreamResult
	const planned = execution.loadSeconds * execution.mixedLoadRate
	if not state then return {status = "adapter-unavailable", planned = planned} end
	const control = Storage:FindFirstChild(downstreamName)
	if not control or not control:IsA("RemoteFunction") then return {status = "adapter-unavailable", planned = planned} end
	const burst = beginWindow(state, trial * 100000 + 80000, planned, math.huge)
	burst.sent = planned
	local maxFrame: number = 0
	const observer = RunService.Heartbeat:Connect(function(delta) maxFrame = math.max(maxFrame, delta) end)
	local transfer: DownstreamResult? = nil
	const result = runTrial(function()
		const offer: DownstreamOffer? = control:InvokeServer(name, trial)
		assert(offer, "server refused downstream block")
		burst.sent = offer.sent
		const drainStart = os.clock()
		drain(burst)
		transfer = {status = if offer.ok then "observed" else "adapter-error", planned = planned,
			sent = offer.sent, received = burst.count, seconds = offer.seconds, callSeconds = offer.callSeconds,
			duplicates = burst.duplicates, reordered = burst.reordered, maxServerFrameSeconds = offer.maxFrameSeconds,
			maxClientFrameSeconds = maxFrame, drainSeconds = os.clock() - drainStart}
		return {}
	end, execution.loadSeconds + execution.drainSeconds + 4)
	observer:Disconnect()
	state.burst = nil
	if result.ok then return assert(transfer) end
	return {status = "adapter-timeout", planned = planned}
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
	const mixedConnections: { [string]: Receiver } = {}
	-- Probe the native lane before and after opening the competitor endpoints.
	const before = runTrial(function()
		const state = connect(native)
		connections[native] = state
		return measure(state, 0, execution.samples)
	end, 30)
	const request = assert(Storage:FindFirstChild(startRemoteName))
	assert(request:IsA("RemoteEvent"), "missing benchmark start control")
	request:FireServer("initialize-adapters")

	for _, name in execution.blocks[1] do
		if connections[name] then continue end
		const outcome = runTrial(function()
			connections[name] = connect(name)
			return {}
		end)
		if not outcome.ok then failures[name] = tostring(outcome.result):sub(1, 1000) end
	end

	for _, name in execution.unreliable do
		runTrial(function()
			const state = connect(name, true)
			unreliableConnections[name] = state
			measureBurst(state, 900, 4)
			return {}
		end)
	end
	for _, name in execution.mixed do
		runTrial(function()
			const state = connect(name, false, true)
			mixedConnections[name] = state
			measureBurst(state, 900, 4)
			measureBurst(state, 4000, 4)
			return {}
		end)
	end

	-- Use the existing native endpoint so the second probe changes only the session context.
	const after = runTrial(function()
		const state = assert(connections[native])
		return measure(state, 17, execution.samples)
	end, 30)
	const initializationProbe = {
		before = if before.ok then before.result else nil,
		after = if after.ok then after.result else nil,
		beforeError = if before.ok then nil else tostring(before.result):sub(1, 300),
		afterError = if after.ok then nil else tostring(after.result):sub(1, 300),
	}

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
			const probe = if name == native and trial == 1 then initializationProbe else nil
			if previous then
				emit({id = name, trial = trial, fixture = fixture, session = session, engine = engine,
					error = previous, context = context, initializationProbe = probe})
				continue
			end
			const state = connections[name]
			const unreliableState = unreliableConnections[name]
			const hasUnreliable = table.find(execution.unreliable, name) ~= nil
			const bursts = measureBursts(state, trial)
			const loads = measureLoads(state, trial)
			const refinements = if execution.refinements > 0 then refineCapacity(state, trial, loads) else nil
			const recoveryLoad = if execution.profile == "source" then measureLoads(state, trial, "recovery")[1] else nil
			const unreliable = if hasUnreliable then measureBursts(unreliableState, trial) else nil
			const unreliableLoads = if hasUnreliable then measureLoads(unreliableState, trial) else nil
			const hasMixed = table.find(execution.mixed, name) ~= nil
			const mixedBursts = if hasMixed then measureBursts(mixedConnections[name], trial, true) else nil
			const mixedLoads = if hasMixed then measureLoads(mixedConnections[name], trial, "mixed") else nil
			emit({id = name, trial = trial, fixture = fixture, session = session, engine = engine,
				values = if outcome.ok then outcome.result else nil,
				rttError = if outcome.ok then nil else tostring(outcome.result):sub(1, 500), context = context,
				setupSeconds = if trial == 1 then state.setupSeconds else nil, initializationProbe = probe,
				bursts = bursts, loads = loads, refinements = refinements, recoveryLoad = recoveryLoad, unreliable = unreliable, unreliableLoads = unreliableLoads, mixedBursts = mixedBursts, mixedLoads = mixedLoads,
				downstream = if execution.profile == "source" and hasMixed
					then measureDownstream(mixedConnections[name], name, trial) else nil})
		end
	end
	print("NETWORKER_TRANSPORT_COMPLETE " .. session)
end

return {server = server, client = client, start = start}
