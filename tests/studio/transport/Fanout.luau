-- tests/studio/transport/Fanout.luau
--!strict
--!nolint DeprecatedApi

const Players = game:GetService("Players")
const Storage = game:GetService("ReplicatedStorage")
const RunService = game:GetService("RunService")
const HttpService = game:GetService("HttpService")
const load: (ModuleScript) -> any = require
const native = "RobloxRemoteEvent"
const ids = {native, "NetworkerBase", "NetworkerCandidate"}
local Runner = require(script.Parent.BenchmarkRunner)
local FanoutTypes = require(script.Parent.FanoutTypes)
const clients = 4
const frames = 120
const perFrame = 4
const messages = frames * perFrame
const requests = 16
const endpointCount = 16
const controlName = "NetworkerFanoutControl"

type Receive = (Player?, unknown) -> ()
type Lane = {
	listen: (Receive) -> (),
	send: (Player?, number) -> (),
	broadcast: (number) -> (),
}
type Counts = {distinct: number, duplicates: number, seen: {[number]: boolean}}

--- Build the same entity update for native and Networker routing comparisons.
local function entity(sequence: number): {[string]: number | string | boolean | Vector3}
	return {sequence = sequence, label = "entity", active = sequence % 2 == 0,
		position = Vector3.new(sequence % 256, 0.5, -2)}
end

--- Validate each entity field before recording a delivery.
local function entitySequence(payload: unknown): number?
	if type(payload) ~= "table" then return nil end
	const row = payload :: {[string]: unknown}
	const sequence = row.sequence
	if type(sequence) ~= "number" or sequence % 1 ~= 0 or row.label ~= "entity" or
		row.active ~= (sequence % 2 == 0) or row.position ~= Vector3.new(sequence % 256, 0.5, -2) then return nil end
	return sequence
end

--- Mount equivalent reliable native and Networker endpoints.
local function lane(id: string, suffix: string?): Lane
	const endpointName = id .. (suffix or "")
	if id == native then
		local remote: RemoteEvent
		if RunService:IsServer() then
			remote = Instance.new("RemoteEvent")
			remote.Name = endpointName
			remote.Parent = Storage
		else
			remote = Storage:WaitForChild(endpointName) :: RemoteEvent
		end
		return {
			send = function(player, value)
				if player then remote:FireClient(player, entity(value)) else remote:FireServer(entity(value)) end
			end,
			broadcast = function(value) remote:FireAllClients(entity(value)) end,
			listen = function(receive)
				if RunService:IsServer() then
					remote.OnServerEvent:Connect(function(player, value) receive(player, entitySequence(value)) end)
				else
					remote.OnClientEvent:Connect(function(value) receive(nil, entitySequence(value)) end)
				end
			end,
		}
	end
	const package = Storage:WaitForChild(id) :: ModuleScript
	const endpoint = load(package).Event("Fanout" .. endpointName)
	return {
		send = function(player, value)
			if player then endpoint:Send(player, entity(value)) else endpoint:Send(entity(value), nil) end
		end,
		broadcast = function(value) endpoint:SendAll(entity(value)) end,
		listen = function(receive)
			endpoint:Connect(function(first: unknown, value: unknown)
				if typeof(first) == "Instance" and first:IsA("Player") then receive(first, entitySequence(value))
				else receive(nil, entitySequence(first)) end
			end)
		end,
	}
end

--- Resolve the endpoint index from the offered message, independent of player slot.
local function endpointFor(value: number): number
	return value % 1000 % endpointCount + 1
end

--- Count distinct valid sequences for the designated peer and block.
local function observe(counts: Counts, value: unknown, first: number)
	if type(value) ~= "number" or value % 1 ~= 0 or value < first or value >= first + messages then return end
	if counts.seen[value] then counts.duplicates += 1
	else
		counts.seen[value] = true
		counts.distinct += 1
	end
end

--- Wait for a bounded control phase and reject disconnected or stalled playtests.
local function await(condition: () -> boolean)
	const deadline = os.clock() + 30
	while not condition() do
		assert(os.clock() < deadline, "Fanout control phase timed out")
		task.wait()
	end
end

--- Run each mode on four real Studio clients and emit compact per-block evidence.
local function server()
	assert(RunService:IsStudio() and RunService:IsServer())
	const wires: {[string]: Lane} = {}
	const endpoints: {[string]: {Lane}} = {}
	const ready: {[Player]: boolean} = {}
	const prepared: {[Player]: number} = {}
	const reports: {[Player]: {number}} = {}
	const observed: {[Player]: Counts} = {}
	local block, active, finished = 0, "", 0
	local mode = ""
	const slots: {[Player]: number} = {}
	const control = Instance.new("RemoteEvent")
	control.Name = controlName
	for _, id in ids do
		const wire = lane(id)
		wires[id] = wire
		wire.listen(function(player, value)
			if not player or active ~= id then return end
			const counts, slot = observed[player], slots[player]
			if not counts or not slot then return end
			const first = block * 10000 + slot * 1000
			if mode == "request" then
				if type(value) == "number" and value % 1 == 0 and value >= first and value < first + requests then
					wire.send(player, value)
				end
			else
				observe(counts, value, first)
			end
		end)
	end
	for _, id in ids do
		const group: {Lane} = {}
		for index = 1, endpointCount do
			group[index] = lane(id, "_" .. tostring(index))
		end
		endpoints[id] = group
	end
	control.OnServerEvent:Connect(function(player: Player, action: unknown, index: unknown, sent: unknown, dup: unknown, elapsed: unknown)
		if action == "ready" then ready[player] = true end
		if index ~= block or not slots[player] then return end
		if action == "prepared" then prepared[player] = block end
		if action == "finished" and not reports[player] and type(sent) == "number" and sent % 1 == 0 and sent >= 0
			and sent <= messages and type(dup) == "number" and dup % 1 == 0 and dup >= 0 then
			reports[player] = {sent, dup, if type(elapsed) == "number" and elapsed > 0 and elapsed < 30 then elapsed else 0}
			finished += 1
		end
	end)
	const request = Instance.new("RemoteFunction")
	request.Name = "FanoutRequest"
	request.OnServerInvoke = function(player: Player, payload: unknown): unknown
		const slot = slots[player]
		const value = entitySequence(payload)
		if not slot or mode ~= "request" or active ~= native or type(value) ~= "number" then return nil end
		const first = block * 10000 + slot * 1000
		if value % 1 ~= 0 or value < first or value >= first + requests then return nil end
		return payload
	end
	request.Parent = Storage
	control.Parent = Storage
	await(function()
		const roster = Players:GetPlayers()
		if #roster ~= clients then return false end
		for _, player in roster do
			if not ready[player] then return false end
		end
		return true
	end)
	const roster = Players:GetPlayers()
	for slot, player in roster do slots[player] = slot end
	const fixture = load(Storage:WaitForChild("FanoutIdentity") :: ModuleScript)
	const session = HttpService:GenerateGUID(false)
	const workloads = Runner.Discover(assert(script.Parent:FindFirstChild("FanoutBenchmarks")))
	for _, definition in workloads do
		const workload = definition.Name
		for _, id in ids do
			block += 1
			finished = 0
			table.clear(reports)
			table.clear(observed)
			const first = block * 10000
			for slot, player in roster do
				observed[player] = {distinct = 0, duplicates = 0, seen = {}}
				const offset = if workload == "broadcast" or workload == "many-endpoints" then 0 else slot * 1000
				control:FireClient(player, "prepare", block, id, workload, first + offset)
			end
			await(function()
				for _, player in roster do
					if prepared[player] ~= block then return false end
				end
				return true
			end)
			active, mode = id, workload
			const started = os.clock()
			local calls, maxFrame, submissionSeconds = 0, 0, 0
			const observeFrame = RunService.Heartbeat:Connect(function(delta)
				maxFrame = math.max(maxFrame, delta)
			end)
			const operations: FanoutTypes.Context = {
				broadcast = function(sequence)
					wires[id].broadcast(sequence)
					return 1
				end,
				manyEndpoints = function(sequence)
					endpoints[id][endpointFor(sequence)].broadcast(sequence)
					return 1
				end,
				personalized = function(sequence)
					for slot, player in roster do wires[id].send(player, sequence + slot * 1000) end
					return #roster
				end,
			}
			const plan: Runner.Evidence = {}
			Runner.Run({definition}, operations, plan)
			if plan.clientDriven then
				control:FireAllClients("send", block)
				await(function() return finished == clients end)
			else
				for frame = 0, frames - 1 do
					RunService.Heartbeat:Wait()
					const submissionStart = os.clock()
					debug.profilebegin("Networker benchmark: submit entity batch")
					for offset = 0, perFrame - 1 do
						const sequence = first + frame * perFrame + offset
						calls += plan.offer(sequence)
					end
					debug.profileend()
					submissionSeconds += os.clock() - submissionStart
				end
			end
			observeFrame:Disconnect()
			const offerSeconds = os.clock() - started
			task.wait(2)
			active = ""
			control:FireAllClients("finish", block)
			await(function() return finished == clients end)
			const received, duplicates, requestSeconds = {}, {}, {}
			for slot, player in roster do
				const report, counts = reports[player], observed[player]
				received[slot] = if workload == "concurrent" then counts.distinct else report[1]
				duplicates[slot] = if workload == "concurrent" then counts.duplicates else report[2]
				if workload == "request" then requestSeconds[slot] = report[3] end
			end
			print("NETWORKER_FANOUT " .. HttpService:JSONEncode({
				fixture = fixture, session = session, block = block, library = id, workload = workload,
				engine = version(), clients = clients, plannedPerClient = if workload == "request" then requests else messages, received = received,
				requestSeconds = if workload == "request" then requestSeconds else nil,
				duplicates = duplicates, serverCalls = calls, offerSeconds = offerSeconds, serverMaxFrameSeconds = maxFrame,
				submissionSeconds = if calls > 0 then submissionSeconds else nil,
			}))
		end
	end
	print("NETWORKER_FANOUT_COMPLETE " .. session)
end

--- Keep a passive receiving window or concurrently send the same paced workload.
local function client()
	assert(RunService:IsStudio() and RunService:IsClient())
	const control = Storage:WaitForChild(controlName) :: RemoteEvent
	const request = Storage:WaitForChild("FanoutRequest") :: RemoteFunction
	const wires: {[string]: Lane} = {}
	local selected, direction, block, first = "", "", 0, 0
	local counts: Counts = {distinct = 0, duplicates = 0, seen = {}}
	for _, id in ids do
		const wire = lane(id)
		wires[id] = wire
		wire.listen(function(_, value)
			if selected == id and direction ~= "concurrent" and direction ~= "many-endpoints" then observe(counts, value, first) end
		end)
	end
	for _, id in ids do
		for index = 1, endpointCount do
			const wire = lane(id, "_" .. tostring(index))
			wire.listen(function(_, value)
				if selected == id and direction == "many-endpoints" and type(value) == "number" and endpointFor(value) == index then
					observe(counts, value, first)
				end
			end)
		end
	end
	control.OnClientEvent:Connect(function(action: string, index: number, id: string?, mode: string?, sequence: number?)
		if action == "prepare" then
			block, selected, direction, first = index, assert(id), assert(mode), assert(sequence)
			counts = {distinct = 0, duplicates = 0, seen = {}}
			control:FireServer("prepared", block)
		elseif action == "send" and index == block and direction == "request" then
			local completed, elapsed = 0, 0
			for offset = 0, requests - 1 do
				const requestId = first + offset
				const started = os.clock()
				if selected == native then
					if entitySequence(request:InvokeServer(entity(requestId))) ~= requestId then break end
				else
					wires[selected].send(nil, requestId)
					while not counts.seen[requestId] and os.clock() - started < 1 do task.wait() end
					if not counts.seen[requestId] then break end
				end
				completed += 1
				elapsed += os.clock() - started
			end
			control:FireServer("finished", block, completed, counts.duplicates, elapsed)
		elseif action == "send" and index == block then
			for frame = 0, frames - 1 do
				RunService.Heartbeat:Wait()
				for offset = 0, perFrame - 1 do wires[selected].send(nil, first + frame * perFrame + offset) end
			end
			control:FireServer("finished", block, messages, 0)
		elseif action == "finish" and index == block and direction ~= "concurrent" and direction ~= "request" then
			selected = ""
			control:FireServer("finished", block, counts.distinct, counts.duplicates)
		end
	end)
	control:FireServer("ready")
end

return {server = server, client = client}
