--!strict

type Field = number | Vector3 | boolean
type Codec = { read Measure: (Field) -> number, read Write: (buffer, number, Field) -> number, read Read: (buffer, number) -> (Field, number) }
type Codecs = { [string]: Codec }
type Payload = { Target: number, Position: Vector3, Alive: boolean }
type Serializer = {
	read Encode: (Payload) -> buffer,
	read Decode: (buffer) -> { [string]: number | Vector3 | boolean },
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
local function workload(trial: number): { Payload }
	const inputs: { Payload } = {}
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

--- Times warmed encode and decode separately and checks every decoded record.
local function measure(serializer: Serializer, inputs: { Payload }, expectedBytes: number?): (number, number, number)
	serializer.Decode(serializer.Encode(inputs[1]))
	const encoded: { buffer } = {}
	const decoded: { { [string]: number | Vector3 | boolean } } = {}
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
		assert(actual.Target == payload.Target and actual.Position == payload.Position and actual.Alive == payload.Alive)
		const n = buffer.len(encoded[index])
		assert(not expectedBytes or n == expectedBytes)
		bytes += n
	end
	return encodeTime * 1e9 / COUNT, decodeTime * 1e9 / COUNT, bytes / COUNT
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
	const dynamicEncode, dynamicDecode, dynamicBytes = measure(create(codecs), inputs)
	const explicitEncode, explicitDecode, explicitBytes = measure(
		create(codecs, { Target = codecs.f64, Position = codecs.vector3, Alive = codecs.boolean }), inputs, 21
	)

	return {
		["import.cold_us"] = cold,
		["dynamic.encode_ns"] = dynamicEncode,
		["dynamic.decode_ns"] = dynamicDecode,
		["dynamic.bytes"] = dynamicBytes,
		["explicit.encode_ns"] = explicitEncode,
		["explicit.decode_ns"] = explicitDecode,
		["explicit.bytes"] = explicitBytes,
	}
end

return table.freeze({ Run = run })
