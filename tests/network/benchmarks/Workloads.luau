--!strict

export type Payload = { read [string | number]: number | Vector3 | boolean }
type SingleBuffer = { read Encode: (Payload) -> buffer, read Decode: (buffer) -> unknown, read HasSideChannel: nil }
type SideChannel = {
	read Encode: (Payload) -> (buffer, buffer?),
	read Decode: (buffer, buffer?) -> unknown,
	read HasSideChannel: true,
}
export type Serializer = SingleBuffer | SideChannel

const counts: { number } = { 256, 2048, 8192 }
const trials = 8
const workloads: { string } = { "repetitive", "mixed" }

--- Creates equivalent payloads before timing either serialization mode.
local function workload(count: number, mixed: boolean): { Payload }
	const inputs: { Payload } = {}
	const random = Random.new(42)

	for index = 1, count do
		inputs[index] = {
			Target = if mixed then random:NextInteger(0, 65535) + 16777216.125 else 25,
			Position = if mixed then Vector3.new(random:NextInteger(-1024, 1024) + 0.03125, random:NextInteger(-1024, 1024) + 0.03125, random:NextInteger(-1024, 1024) + 0.03125) else Vector3.new(1, 2, 3),
			Alive = if mixed then index % 2 == 0 else true,
		}
	end

	return inputs
end

--- Times encode and decode independently, then validates every decoded field.
local function measure(serializer: Serializer, inputs: { Payload }): (number, number, number)
	const encoded: { buffer } = table.create(#inputs, buffer.create(0))
	const sideChannels: { buffer? } = {}
	const decoded: { unknown } = table.create(#inputs, false :: unknown)

	const encodeStart = os.clock()
	if serializer.HasSideChannel then
		for index, payload in inputs do
			encoded[index], sideChannels[index] = serializer.Encode(payload)
		end
	else
		for index, payload in inputs do
			encoded[index] = serializer.Encode(payload)
		end
	end
	const encodeSeconds = os.clock() - encodeStart

	const decodeStart = os.clock()
	if serializer.HasSideChannel then
		for index, data in encoded do
			decoded[index] = serializer.Decode(data, sideChannels[index])
		end
	else
		for index, data in encoded do
			decoded[index] = serializer.Decode(data)
		end
	end
	const decodeSeconds = os.clock() - decodeStart

	-- Validation and byte accounting are intentionally outside measured loops.
	local bytes = 0
	for index, original in inputs do
		const value = decoded[index]
		assert(type(value) == "table")
		const fields = value :: { [string]: unknown }
		assert(fields.Target == original.Target)
		assert(fields.Position == original.Position)
		assert(fields.Alive == original.Alive)
		bytes += buffer.len(encoded[index])
		const side = sideChannels[index]
		if side then bytes += buffer.len(side) end
	end

	return encodeSeconds, decodeSeconds, bytes
end

type CodecTypes = typeof(require("@game/ReplicatedStorage/Networker/Internal/Codecs"))
type Factory = typeof(require("@game/ReplicatedStorage/Networker/Internal/Serialization"))
type Metrics = { [string]: number }
const load = require

--- Resolves the exact injected package, not a copy in the saved place.
local function childModule(parent: Instance, name: string): ModuleScript
	const child = parent:FindFirstChild(name)
	assert(child and child:IsA("ModuleScript"), "Missing Networker module " .. name)
	return child
end

type NativeService = {
	read SerializeValue: (NativeService, unknown, EnumItem) -> buffer,
	read DeserializeValue: (NativeService, buffer, EnumItem) -> unknown,
}
type Fields = { [string | number]: unknown }

--- The pinned analyzer can predate newly released engine enums.
local function binaryFormat(): EnumItem
	const enums = (Enum :: unknown) :: { read SerializationFormat: { read Binary: EnumItem } }
	return enums.SerializationFormat.Binary
end

--- Reports bounded diagnostic categories without forwarding arbitrary engine logs.
local function probeError(stage: number, err: unknown): (nil, number, number)
	const message = string.lower(tostring(err))
	const category = if string.find(message, "not a valid member", 1, true) or string.find(message, "not available", 1, true) then 1
		elseif string.find(message, "permission", 1, true) or string.find(message, "security", 1, true) or string.find(message, "capability", 1, true) or string.find(message, "identity", 1, true) then 2
		elseif string.find(message, "argument", 1, true) or string.find(message, "format", 1, true) then 3
		else 4
	print("Native serializer probe failed at stage", stage, message)
	return nil, stage, category
end

--- Uses the documented binary format explicitly; no substitute codec is timed.
local function nativeSerializer(): (Serializer?, number, number)
	const available, service = pcall(function(): NativeService
		return (game:GetService("SerializationService") :: unknown) :: NativeService
	end)
	if not available then return probeError(1, service) end
	const formatOk, format = pcall(function(): EnumItem
		return binaryFormat()
	end)
	if not formatOk then return probeError(2, format) end
	const accessible, encoded = pcall(function(): buffer
		return service:SerializeValue(true, format)
	end)
	if not accessible then return probeError(3, encoded) end
	if typeof(encoded) ~= "buffer" then return nil, 3, 5 end
	const decoded, value = pcall(function(): unknown
		return service:DeserializeValue(encoded, format)
	end)
	if not decoded then return probeError(4, value) end
	if value ~= true then return nil, 4, 5 end
	return table.freeze({
		Encode = function(payload: Payload): buffer
			return service:SerializeValue(payload, format)
		end,
		Decode = function(data: buffer): unknown
			return service:DeserializeValue(data, format)
		end,
	}), 0, 0
end

--- Compares both keys and values, not just the expected fields.
local function equal(left: unknown, right: unknown): boolean
	if typeof(left) == "buffer" and typeof(right) == "buffer" then
		return buffer.tostring(left) == buffer.tostring(right)
	end
	if type(left) ~= "table" or type(right) ~= "table" then return left == right end
	const a, b = left :: Fields, right :: Fields
	for key, value in a do
		if not equal(value, b[key]) then return false end
	end
	for key in b do
		if a[key] == nil then return false end
	end
	return true
end

--- Records compatibility and error behavior outside all measured loops.
local function probeNative(record: (string, string) -> ())
	const service = (game:GetService("SerializationService") :: unknown) :: NativeService
	const format = binaryFormat()
	const shared = { Value = 17 }
	const cases: { [string]: unknown } = {
		["scalar-f64"] = 16777216.125,
		["nested-array"] = { { 1, "two", true }, { Vector3.new(1, 2, 3) } },
		["nested-dictionary"] = { Nested = { Flag = true, Position = Vector3.new(1, 2, 3) } },
		["datatypes"] = { CFrame.new(1, 2, 3), Color3.new(0.25, 0.5, 0.75), Enum.Material.Neon },
		["buffer"] = buffer.fromstring("Networker"),
		["mixed-keys"] = { 1, Flag = true },
		["sparse-keys"] = { [1] = 1, [4] = 4 },
		["numeric-keys"] = { [1.5] = "fraction", [9] = "integer" },
		["shared-table"] = { shared, shared },
	}
	for name, input in cases do
		const ok, result = pcall(function(): unknown
			return service:DeserializeValue(service:SerializeValue(input, format), format)
		end)
		const status = if not ok then "rejected" elseif equal(input, result) then "preserved" else "changed"
		record(name, status)
	end

	const valid = service:SerializeValue({ Value = 42, Label = "Networker" }, format)
	const truncated = buffer.create(buffer.len(valid) - 1)
	buffer.copy(truncated, 0, valid, 0, buffer.len(truncated))
	const malformed: { [string]: buffer } = {
		["empty-buffer"] = buffer.create(0),
		["truncated-buffer"] = truncated,
	}
	for name, data in malformed do
		const ok = pcall(service.DeserializeValue, service, data, format)
		record(name, if ok then "accepted" else "rejected")
	end

	const cycle: Fields = {}
	cycle.Self = cycle
	local deep: unknown = true
	for _ = 1, 102 do
		deep = { Next = deep }
	end
	const unsupported: { [string]: unknown } = {
		["cyclic-table"] = cycle,
		["instance"] = game,
		["depth-limit"] = deep,
		["size-limit"] = string.rep("x", 4 * 1024 * 1024 + 1),
		["entry-limit"] = table.create(250001, true),
	}
	for name, input in unsupported do
		const ok = pcall(service.SerializeValue, service, input, format)
		record(name, if ok then "accepted" else "rejected")
	end
end

--- Measures matching precision and semantics, rotating mode order each trial.
local function runMatrix(subject: ModuleScript, firstTrial: number, trialCount: number, metrics: Metrics?): boolean
	const internal = subject:FindFirstChild("Internal")
	assert(internal, "Missing Networker internals")
	const Codecs: CodecTypes = load(childModule(internal, "Codecs"))
	const CreateSerializer: Factory = load(childModule(internal, "Serialization"))
	const dynamic = CreateSerializer(Codecs)
	const explicit = CreateSerializer(Codecs, {
		Target = Codecs.f64,
		Position = Codecs.vector3,
		Alive = Codecs.boolean,
	})
	const modes: { [string]: Serializer } = { dynamic = dynamic, explicit = explicit }
	const native, stage, category = nativeSerializer()
	if metrics then
		metrics["native.probe_stage"] = stage
		metrics["native.probe_category"] = category
	end
	if native then
		modes.native = native
		if metrics then metrics["native.available"] = 1 end
		print("NETWORKER_NATIVE MEASURED")
		probeNative(function(name: string, status: string)
			print(string.format("NETWORKER_NATIVE_COMPAT %s %s", name, status))
			if metrics then
				-- Categorical observation, not a timing: rejected=0, changed=1, preserved/accepted=2.
				metrics["compat." .. name] = if status == "rejected" then 0 elseif status == "changed" then 1 else 2
			end
		end)
	else
		if metrics then metrics["native.available"] = 0 end
		print("NETWORKER_NATIVE UNAVAILABLE")
	end

	for _, workloadName in workloads do
		for _, count in counts do
			const inputs = workload(count, workloadName == "mixed")
			measure(dynamic, inputs)
			measure(explicit, inputs)
			if native then measure(native, inputs) end

			for trial = firstTrial, firstTrial + trialCount - 1 do
				const order: { string } = if trial % 2 == 0 then { "explicit", "dynamic" } else { "dynamic", "explicit" }
				if native then
					table.insert(order, (trial - 1) % 3 + 1, "native")
				end
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = measure(modes[mode], inputs)
					assert(mode ~= "explicit" or bytes == count * 21, "Explicit schema size changed")
					if metrics then
						const prefix = string.format("%s.%d.%s.t%d.", workloadName, count, mode, trial - firstTrial + 1)
						metrics[prefix .. "encode_ns"] = encodeSeconds * 1e9 / count
						metrics[prefix .. "decode_ns"] = decodeSeconds * 1e9 / count
						metrics[prefix .. "bytes"] = bytes / count
					else
						print(string.format("NETWORKER_SERIALIZATION %s %d %d %s %.9f %.9f %d", workloadName, count, trial, mode, encodeSeconds, decodeSeconds, bytes))
					end
				end
				task.wait()
			end
		end
	end

	print("NETWORKER_SERIALIZATION COMPLETE")
	return true
end

--- Measures four matrix trials per isolated PR task, preserving individual observations.
local function runCandidate(subject: ModuleScript, trial: number): Metrics
	assert(trial == 1 or trial == 2, "Expected two candidate engine tasks")
	const metrics: Metrics = {}
	assert(runMatrix(subject, (trial - 1) * 4 + 1, 4, metrics))
	-- Three modes × six workload/count cases × four trials × three metrics,
	-- plus sixteen compatibility probes, availability and two diagnostic values.
	local count = 0
	for _ in metrics do count += 1 end
	assert(count == (if metrics["native.available"] == 1 then 235 else 147), "Incomplete candidate matrix")
	return metrics
end

--- Retains the existing source matrix log contract.
local function runSource(): boolean
	const subject = game:GetService("ReplicatedStorage"):FindFirstChild("Networker")
	assert(subject and subject:IsA("ModuleScript"), "Missing Networker source fixture")
	return runMatrix(subject, 1, trials, nil)
end

return table.freeze({
	Counts = counts,
	Trials = trials,
	Names = workloads,
	Create = workload,
	Measure = measure,
	Run = runCandidate,
	RunSource = runSource,
})
