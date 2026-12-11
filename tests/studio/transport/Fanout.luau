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
const workloads = {"broadcast", "personalized", "concurrent"}
const clients = 4
const frames = 120
const perFrame = 4
const messages = frames * perFrame
const controlName = "NetworkerFanoutControl"

type Receive = (Player?, unknown) -> ()
type Lane = {
	listen: (Receive) -> (),
	send: (Player?, number) -> (),
	broadcast: (number) -> (),
}
type Counts = {distinct: number, duplicates: number, seen: {[number]: boolean}}

--- Mount equivalent reliable native and Networker endpoints.
local function lane(id: string): Lane
	if id == native then
		local remote: RemoteEvent
		if RunService:IsServer() then
			remote = Instance.new("RemoteEvent")
			remote.Name = native
			remote.Parent = Storage
		else
			remote = Storage:WaitForChild(native) :: RemoteEvent
		end
		return {
			send = function(player, value)
				if player then remote:FireClient(player, value) else remote:FireServer(value) end
			end,
			broadcast = function(value) remote:FireAllClients(value) end,
			listen = function(receive)
				if RunService:IsServer() then
					remote.OnServerEvent:Connect(receive)
				else
					remote.OnClientEvent:Connect(function(value) receive(nil, value) end)
				end
			end,
		}
	end
	const package = Storage:WaitForChild(id) :: ModuleScript
	const endpoint = load(package).Event("Fanout" .. id)
	return {
		send = function(player, value)
			if player then endpoint:Send(player, value) else endpoint:Send(value, nil) end
		end,
		broadcast = function(value) endpoint:SendAll(value) end,
		listen = function(receive)
			endpoint:Connect(function(first: unknown, value: unknown)
				if typeof(first) == "Instance" and first:IsA("Player") then receive(first, value)
				else receive(nil, first) end
			end)
		end,
	}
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
	const ready: {[Player]: boolean} = {}
	const prepared: {[Player]: number} = {}
	const reports: {[Player]: {number}} = {}
	const observed: {[Player]: Counts} = {}
	local block, active, finished = 0, "", 0
	const slots: {[Player]: number} = {}
	const control = Instance.new("RemoteEvent")
	control.Name = controlName
	for _, id in ids do
		const wire = lane(id)
		wires[id] = wire
		wire.listen(function(player, value)
			if not player or active ~= id then return end
			const counts, slot = observed[player], slots[player]
			if counts and slot then observe(counts, value, block * 10000 + slot * 1000) end
		end)
	end
	control.OnServerEvent:Connect(function(player: Player, action: unknown, index: unknown, sent: unknown, dup: unknown)
		if action == "ready" then ready[player] = true end
		if index ~= block or not slots[player] then return end
		if action == "prepared" then prepared[player] = block end
		if action == "finished" and not reports[player] and type(sent) == "number" and sent % 1 == 0 and sent >= 0
			and sent <= messages and type(dup) == "number" and dup % 1 == 0 and dup >= 0 then
			reports[player] = {sent, dup}
			finished += 1
		end
	end)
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
	for _, workload in workloads do
		for _, id in ids do
			block += 1
			finished = 0
			table.clear(reports)
			table.clear(observed)
			const first = block * 10000
			for slot, player in roster do
				observed[player] = {distinct = 0, duplicates = 0, seen = {}}
				const offset = if workload == "broadcast" then 0 else slot * 1000
				control:FireClient(player, "prepare", block, id, workload, first + offset)
			end
			await(function()
				for _, player in roster do
					if prepared[player] ~= block then return false end
				end
				return true
			end)
			active = id
			const started = os.clock()
			local calls, maxFrame = 0, 0
			if workload == "concurrent" then
				control:FireAllClients("send", block)
				await(function() return finished == clients end)
			else
				for frame = 0, frames - 1 do
					maxFrame = math.max(maxFrame, RunService.Heartbeat:Wait())
					for offset = 0, perFrame - 1 do
						const sequence = first + frame * perFrame + offset
						if workload == "broadcast" then wires[id].broadcast(sequence); calls += 1
						else
							for slot, player in roster do wires[id].send(player, sequence + slot * 1000); calls += 1 end
						end
					end
				end
			end
			const offerSeconds = os.clock() - started
			task.wait(2)
			active = ""
			control:FireAllClients("finish", block)
			await(function() return finished == clients end)
			const received, duplicates = {}, {}
			for slot, player in roster do
				const report, counts = reports[player], observed[player]
				received[slot] = if workload == "concurrent" then counts.distinct else report[1]
				duplicates[slot] = if workload == "concurrent" then counts.duplicates else report[2]
			end
			print("NETWORKER_FANOUT " .. HttpService:JSONEncode({
				fixture = fixture, session = session, block = block, library = id, workload = workload,
				engine = version(), clients = clients, plannedPerClient = messages, received = received,
				duplicates = duplicates, serverCalls = calls, offerSeconds = offerSeconds, serverMaxFrameSeconds = maxFrame,
			}))
		end
	end
	print("NETWORKER_FANOUT_COMPLETE " .. session)
end

--- Keep a passive receiving window or concurrently send the same paced workload.
local function client()
	assert(RunService:IsStudio() and RunService:IsClient())
	const control = Storage:WaitForChild(controlName) :: RemoteEvent
	const wires: {[string]: Lane} = {}
	local selected, direction, block, first = "", "", 0, 0
	local counts: Counts = {distinct = 0, duplicates = 0, seen = {}}
	for _, id in ids do
		const wire = lane(id)
		wires[id] = wire
		wire.listen(function(_, value)
			if selected == id and direction ~= "concurrent" then observe(counts, value, first) end
		end)
	end
	control.OnClientEvent:Connect(function(action: string, index: number, id: string?, mode: string?, sequence: number?)
		if action == "prepare" then
			block, selected, direction, first = index, assert(id), assert(mode), assert(sequence)
			counts = {distinct = 0, duplicates = 0, seen = {}}
			control:FireServer("prepared", block)
		elseif action == "send" and index == block then
			for frame = 0, frames - 1 do
				RunService.Heartbeat:Wait()
				for offset = 0, perFrame - 1 do wires[selected].send(nil, first + frame * perFrame + offset) end
			end
			control:FireServer("finished", block, messages, 0)
		elseif action == "finish" and index == block and direction ~= "concurrent" then
			selected = ""
			control:FireServer("finished", block, counts.distinct, counts.duplicates)
		end
	end)
	control:FireServer("ready")
end

return {server = server, client = client}
