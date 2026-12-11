--!strict

type Field = number | Vector3 | boolean | string
type Codec = { read Measure: (Field) -> number, read Write: (buffer, number, Field) -> number, read Read: (buffer, number) -> (Field, number) }
type Codecs = { [string]: Codec }
type Key = string | number
type Value = Field | { [Key]: Value }
type Serializer = {
	read Encode: (Value) -> buffer,
	read Decode: (buffer) -> Value,
}

type Factory = (Codecs, Codecs?) -> Serializer

const COUNT = 2048
const load = require

--- Resolves a module from the paired subject, never from the saved place.
local function childModule(parent: Instance, name: string): ModuleScript
	const child = parent:FindFirstChild(name)
	assert(child and child:IsA("ModuleScript"), "Missing paired Networker module " .. name)
	return child
end

--- Makes repeatable mixed records before either codec is timed.
local function workload(trial: number): { Value }
	const inputs: { Value } = {}
	const random = Random.new(42 + trial)
	for index = 1, COUNT do
		inputs[index] = {
			Target = 16777216.125 + random:NextInteger(0, 65535),
			Position = Vector3.new(random:NextInteger(-1024, 1024) + 0.03125, random:NextInteger(-1024, 1024) + 0.03125, random:NextInteger(-1024, 1024) + 0.03125),
			Alive = index % 2 == 0,
		}
	end
	return inputs
end

--- Keep the logical payloads identical within each pair while varying key shape and reuse.
local function dynamicInputs(inputs: { Value }, shape: string): { Value }
	const records: { Value } = {}
	for index, input in inputs do
		assert(type(input) == "table")
		const target, position, alive = input.Target, input.Position, input.Alive
		if shape == "numeric-repeated" then
			records[index] = { [1] = target, [3] = position, [5] = alive }
		elseif shape == "numeric-unique" then
			const key = index * 8
			records[index] = { [key + 1] = target, [key + 3] = position, [key + 5] = alive }
		elseif shape == "string-unique" then
			records[index] = { ["Target" .. index] = target, ["Position" .. index] = position, ["Alive" .. index] = alive }
		elseif shape == "mixed-flat" then
			records[index] = { [1] = target, Position = position, [3] = alive }
		else
			records[index] = { [1] = target, Position = { [2] = position, Alive = alive } }
		end
	end
	return records
end

--- Validate nested values and reject extra keys outside the timing window.
local function equal(left: Value, right: Value): boolean
	if type(left) ~= "table" or type(right) ~= "table" then return left == right end
	for key, value in left do
		if not equal(value, right[key]) then return false end
	end
	for key in right do
		if left[key] == nil then return false end
	end
	return true
end

--- Times warmed encode and decode separately and checks every decoded record.
local function measure(serializer: Serializer, inputs: { Value }, expectedBytes: number?): (number, number, number)
	for index = 1, 64 do
		serializer.Decode(serializer.Encode(inputs[index]))
	end
	const encoded: { buffer } = {}
	const decoded: { Value } = {}
	const startEncode = os.clock()
	for index, payload in inputs do
		encoded[index] = serializer.Encode(payload)
	end
	const encodeTime = os.clock() - startEncode

	const startDecode = os.clock()
	for index, bytes in encoded do
		decoded[index] = serializer.Decode(bytes)
	end
	const decodeTime = os.clock() - startDecode

	-- Validate value equality and record size outside the timed loops.
	local bytes = 0
	for index, payload in inputs do
		const actual = decoded[index]
		assert(equal(actual, payload), "Decoded payload changed")
		const n = buffer.len(encoded[index])
		assert(not expectedBytes or n == expectedBytes)
		bytes += n
	end
	return encodeTime * 1e9 / COUNT, decodeTime * 1e9 / COUNT, bytes / COUNT
end

--- Times combined serialization on prebuilt strings in nested arrays and checks every round trip.
local function measureRoundTrip(serializer: Serializer, size: number, trial: number): number
	const inputs: { Value } = {}
	for index = 1, COUNT do
		const payload = string.rep(string.char(32 + (trial + index) % 90), size)
		inputs[index] = { index, { payload, index % 2 == 0 } }
	end
	for index = 1, 64 do
		serializer.Decode(serializer.Encode(inputs[index]))
	end

	const decoded: { Value } = {}
	const start = os.clock()
	for index, payload in inputs do
		decoded[index] = serializer.Decode(serializer.Encode(payload))
	end
	const elapsed = os.clock() - start

	for index, payload in inputs do
		assert(equal(decoded[index], payload), "Combined round trip changed a nested array")
	end
	return elapsed * 1e9 / COUNT
end

--- Prebuild payloads with distinct serialization costs before measuring either revision.
local function additionalInputs(shape: string, trial: number): { Value }
	const inputs: { Value } = {}
	const random = Random.new(137 + trial)
	for index = 1, COUNT do
		if shape == "scalar" then
			inputs[index] = {index % 256}
		elseif shape == "booleans" then
			const fields: { [Key]: Value } = {}
			for field = 1, 64 do
				fields[field] = random:NextInteger(0, 1) == 1
			end
			inputs[index] = fields
		else
			const bytes: {string} = {}
			for byte = 1, 64 + index % 128 do
				bytes[byte] = string.char(random:NextInteger(32, 126))
			end
			inputs[index] = {index, table.concat(bytes)}
		end
	end
	return inputs
end

--- Measures cold root import and both owned serializers in the paired task.
local function run(subject: ModuleScript, trial: number): { [string]: number }
	const start = os.clock()
	const network = load(subject)
	const cold = (os.clock() - start) * 1e6

	-- Resolve internals from this exact revision, not from the place fixture.
	const internal = subject:FindFirstChild("Internal")
	assert(internal)
	const codecs: Codecs = load(childModule(internal, "Codecs"))
	const create: Factory = load(childModule(internal, "Serialization"))
	assert(type(network) == "table" and network.Types == codecs and type(create) == "function")
	const inputs = workload(trial)
	const dynamic = create(codecs)
	const dynamicEncode, dynamicDecode, dynamicBytes = measure(dynamic, inputs)
	const explicitEncode, explicitDecode, explicitBytes = measure(
		create(codecs, { Target = codecs.f64, Position = codecs.vector3, Alive = codecs.boolean }), inputs, 21
	)

	const metrics: { [string]: number } = {
		["import.cold_us"] = cold,
		["dynamic.encode_ns"] = dynamicEncode,
		["dynamic.decode_ns"] = dynamicDecode,
		["dynamic.bytes"] = dynamicBytes,
		["explicit.encode_ns"] = explicitEncode,
		["explicit.decode_ns"] = explicitDecode,
		["explicit.bytes"] = explicitBytes,
	}
	for _, shape in {"numeric-repeated", "numeric-unique", "string-unique", "mixed-flat", "mixed-nested"} do
		const encode, decode, bytes = measure(dynamic, dynamicInputs(inputs, shape))
		const prefix = "dynamic." .. shape .. "."
		metrics[prefix .. "encode_ns"] = encode
		metrics[prefix .. "decode_ns"] = decode
		metrics[prefix .. "bytes"] = bytes
	end
	for _, shape in {"scalar", "booleans", "changing-string"} do
		const encode, decode, bytes = measure(dynamic, additionalInputs(shape, trial))
		const prefix = "dynamic." .. shape .. "."
		metrics[prefix .. "encode_ns"] = encode
		metrics[prefix .. "decode_ns"] = decode
		metrics[prefix .. "bytes"] = bytes
	end
	for _, size in {16, 1024} do
		metrics["dynamic.roundtrip-" .. size .. ".ns"] = measureRoundTrip(dynamic, size, trial)
	end
	return metrics
end

return table.freeze({ Run = run })
