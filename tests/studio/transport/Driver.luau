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

local AdapterTypes = require(script.Parent.TransportAdapterTypes)
type Wire = AdapterTypes.Wire

const adapters = load(assert(script.Parent:FindFirstChild("TransportAdapterIndex")) :: ModuleScript)
const adapterContext = load(assert(script.Parent:FindFirstChild("TransportAdapterContext")) :: ModuleScript)
const adapterFolder = assert(script.Parent:FindFirstChild("Adapters"))
const diagnostic = script.Parent:FindFirstChild("TransportDiagnostic") ~= nil

--- Scope the actual public adapter call and callback independently. These
--- labels include fixture payload construction/validation where applicable.
local function diagnosticWire(name: string, wire: Wire): Wire
	const sendLabel = name .. " adapter send"
	const callbackLabel = name .. " adapter callback"
	return {
		Send = function(player, value)
			const category = debug.getmemorycategory()
			debug.setmemorycategory(sendLabel)
			debug.profilebegin(sendLabel)
			const ok, problem = pcall(wire.Send, player, value)
			debug.profileend()
			debug.setmemorycategory(category)
			if not ok then error(problem, 0) end
		end,
		Listen = function(callback)
			wire.Listen(function(player, value)
				const category = debug.getmemorycategory()
				debug.setmemorycategory(callbackLabel)
				debug.profilebegin(callbackLabel)
				const ok, problem = pcall(callback, player, value)
				debug.profileend()
				debug.setmemorycategory(category)
				if not ok then error(problem, 0) end
			end)
		end,
	}
end

--- Resolve a declared capability to a lazy adapter module.
local function open(name: string, useUnreliable: boolean?, mixed: boolean?): Wire
	const missing = Storage:FindFirstChild(name .. "FixtureError")
	if missing and missing:IsA("ModuleScript") then error(load(missing)) end
	const spec = assert(adapters[name], "Unknown transport adapter")
	assert(not useUnreliable or spec.unreliable, "Unreliable lane not declared")
	assert(not mixed or spec.mixed, "Mixed lane not declared")
	const adapter = load(assert(adapterFolder:FindFirstChild(spec.module)) :: ModuleScript)
	const wire: Wire = adapter(adapterContext.context(name, useUnreliable, mixed))
	return if diagnostic then diagnosticWire(name, wire) else wire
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
		print(string.format("%s %s %d %d/%d %d %s %s END",
			if diagnostic then "NETWORKER_DIAGNOSTIC_CHUNK" else "NETWORKER_TRANSPORT_CHUNK", tostring(value.session), emitted, index, count, #encoded, checksum, hex))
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
	adapterContext.provider("BridgeNet2")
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
	const bridgeOk, bridgeError = pcall(function()
		if table.find(libraries, "BridgeNet2") then prepareBridgeNet2() end
	end)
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

local WorkloadTypes = require(script.Parent.TransportWorkloadTypes)

local Runner = require(script.Parent.BenchmarkRunner)

--- Warm up outside the measured blocks and retain failures independently.
local function client()
	assert(RunService:IsStudio() and RunService:IsClient() and Players.LocalPlayer, "Studio client required")
	const fixture = load(assert(Storage:FindFirstChild("TransportFixtureIdentity")) :: ModuleScript)
	-- Wait for every workload before starting the session or its server deadlines.
	const folder = script.Parent:WaitForChild("Benchmarks", 30)
	assert(folder and folder:IsA("Folder"), "Missing transport benchmark folder")
	const workloads = Runner.Discover(folder)
	if not Storage:GetAttribute(startAttribute) then start() end
	const session = awaitStart()
	const engine = version()
	print((if diagnostic then "NETWORKER_DIAGNOSTIC_START " else "NETWORKER_TRANSPORT_START ") .. fixture .. " " .. session)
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
			const rtt: WorkloadTypes.Evidence = {}
			if not previous then
				Runner.Run(workloads, {measure = function()
					const outcome = runTrial(function() return measure(connections[name], trial, execution.samples) end)
					return if outcome.ok then {values = outcome.result} else {rttError = tostring(outcome.result):sub(1, 500)}
				end}, rtt, "rtt")
			end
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
			const mixedState = mixedConnections[name]
			const contextForWorkload: WorkloadTypes.Context = {
				profile = execution.profile, refinements = execution.refinements,
				hasUnreliable = table.find(execution.unreliable, name) ~= nil,
				hasMixed = table.find(execution.mixed, name) ~= nil,
				bursts = function(lane)
					if lane == "unreliable" then return measureBursts(unreliableState, trial) end
					if lane == "mixed" then return measureBursts(mixedState, trial, true) end
					return measureBursts(state, trial)
				end,
				loads = function(lane)
					const target = if lane == "unreliable" then unreliableState elseif lane == "mixed" then mixedState else state
					return measureLoads(target, trial, lane)
				end,
				refine = function(rows) return refineCapacity(state, trial, rows) end,
				downstream = function() return measureDownstream(mixedState, name, trial) end,
			}
			const record: {[string]: any} = {id = name, trial = trial, fixture = fixture, session = session, engine = engine,
				values = rtt.values, rttError = rtt.rttError, context = context,
				setupSeconds = if trial == 1 then state.setupSeconds else nil, initializationProbe = probe}
			Runner.Run(workloads, contextForWorkload, record)
			emit(record)
		end
	end
	print((if diagnostic then "NETWORKER_DIAGNOSTIC_COMPLETE " else "NETWORKER_TRANSPORT_COMPLETE ") .. session)
end

return {server = server, client = client, start = start}
