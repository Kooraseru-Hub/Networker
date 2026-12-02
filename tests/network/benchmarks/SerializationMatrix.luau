--!strict

const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

type Serializer = CreateSerializer.Serializer
type Payload = { Target: number, Position: Vector3, Alive: boolean }

const counts: { number } = { 256, 2048, 8192 }
const trials = 8
const workloads: { string } = { "repetitive", "mixed" }

--- Creates equivalent payloads before timing either serialization mode.
local function workload(count: number, mixed: boolean): { Payload }
	const inputs: { Payload } = {}
	const random = Random.new(42)

	for index = 1, count do
		inputs[index] = {
			Target = if mixed then random:NextInteger(0, 65535) else 25,
			Position = if mixed then Vector3.new(random:NextInteger(-1024, 1024), random:NextInteger(-1024, 1024), random:NextInteger(-1024, 1024)) else Vector3.new(1, 2, 3),
			Alive = if mixed then index % 2 == 0 else true,
		}
	end

	return inputs
end

--- Times encode and decode independently, then validates every decoded field.
local function measure(serializer: Serializer, inputs: { Payload }): (number, number, number)
	const encoded: { buffer } = table.create(#inputs, buffer.create(0))
	const decoded: { unknown } = table.create(#inputs, false :: unknown)

	const encodeStart = os.clock()
	for index, payload in inputs do
		encoded[index] = serializer.Encode(payload)
	end
	const encodeSeconds = os.clock() - encodeStart

	const decodeStart = os.clock()
	for index, data in encoded do
		decoded[index] = serializer.Decode(data)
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
	end

	return encodeSeconds, decodeSeconds, bytes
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

	for _, workloadName in workloads do
		for _, count in counts do
			const inputs = workload(count, workloadName == "mixed")
			measure(dynamic, inputs)
			measure(explicit, inputs)

			for trial = 1, trials do
				const order: { string } = if trial % 2 == 0 then { "explicit", "dynamic" } else { "dynamic", "explicit" }
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = measure(modes[mode], inputs)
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
