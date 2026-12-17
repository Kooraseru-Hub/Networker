--!strict

const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

const Workloads = require("./Workloads")
type Serializer = Workloads.Serializer
type NativeService = {
	read SerializeValue: (NativeService, unknown) -> buffer,
	read DeserializeValue: (NativeService, buffer) -> unknown,
}
type Fields = { [string | number]: unknown }

--- Detects service availability without substituting a fallback implementation.
local function nativeSerializer(): Serializer?
	const available, service = pcall(function(): NativeService
		const candidate = (game:GetService("SerializationService") :: unknown) :: NativeService
		assert(type(candidate.SerializeValue) == "function" and type(candidate.DeserializeValue) == "function")
		return candidate
	end)
	if not available then return nil end
	const accessible, encoded = pcall(service.SerializeValue, service, true)
	if not accessible then return nil end
	assert(typeof(encoded) == "buffer")
	const decoded, value = pcall(service.DeserializeValue, service, encoded)
	if not decoded then return nil end
	assert(value == true, "Native scalar round trip changed")
	return table.freeze({
		Encode = function(payload: Workloads.Payload): buffer
			return service:SerializeValue(payload)
		end,
		Decode = function(data: buffer): unknown
			return service:DeserializeValue(data)
		end,
	})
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
local function probeNative()
	const service = (game:GetService("SerializationService") :: unknown) :: NativeService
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
			return service:DeserializeValue(service:SerializeValue(input))
		end)
		const status = if not ok then "rejected" elseif equal(input, result) then "preserved" else "changed"
		print(string.format("NETWORKER_NATIVE_COMPAT %s %s", name, status))
	end

	const valid = service:SerializeValue({ Value = 42, Label = "Networker" })
	const truncated = buffer.create(buffer.len(valid) - 1)
	buffer.copy(truncated, 0, valid, 0, buffer.len(truncated))
	const malformed: { [string]: buffer } = {
		["empty-buffer"] = buffer.create(0),
		["truncated-buffer"] = truncated,
	}
	for name, data in malformed do
		const ok = pcall(service.DeserializeValue, service, data)
		print(string.format("NETWORKER_NATIVE_COMPAT %s %s", name, if ok then "accepted" else "rejected"))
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
		const ok = pcall(service.SerializeValue, service, input)
		print(string.format("NETWORKER_NATIVE_COMPAT %s %s", name, if ok then "accepted" else "rejected"))
	end
end

--- Measures matching precision and semantics, rotating mode order each trial.
local function run(): boolean
	const dynamic = CreateSerializer(Codecs)
	const explicit = CreateSerializer(Codecs, {
		Target = Codecs.f64,
		Position = Codecs.vector3,
		Alive = Codecs.boolean,
	})
	const modes: { [string]: Serializer } = { dynamic = dynamic, explicit = explicit }
	const native = nativeSerializer()
	if native then
		modes.native = native
		print("NETWORKER_NATIVE MEASURED")
		probeNative()
	else
		print("NETWORKER_NATIVE UNAVAILABLE")
	end

	for _, workloadName in Workloads.Names do
		for _, count in Workloads.Counts do
			const inputs = Workloads.Create(count, workloadName == "mixed")
			Workloads.Measure(dynamic, inputs)
			Workloads.Measure(explicit, inputs)
			if native then Workloads.Measure(native, inputs) end

			for trial = 1, Workloads.Trials do
				const order: { string } = if trial % 2 == 0 then { "explicit", "dynamic" } else { "dynamic", "explicit" }
				if native then
					table.insert(order, (trial - 1) % 3 + 1, "native")
				end
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = Workloads.Measure(modes[mode], inputs)
					print(string.format("NETWORKER_SERIALIZATION %s %d %d %s %.9f %.9f %d", workloadName, count, trial, mode, encodeSeconds, decodeSeconds, bytes))
				end
				task.wait()
			end
		end
	end

	print("NETWORKER_SERIALIZATION COMPLETE")
	return true
end

return table.freeze({ Run = run })
