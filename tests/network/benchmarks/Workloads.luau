--!strict

const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")
type Serializer = CreateSerializer.Serializer

export type Payload = { Target: number, Position: Vector3, Alive: boolean }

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

return table.freeze({
	Counts = counts,
	Trials = trials,
	Names = workloads,
	Create = workload,
	Measure = measure,
})
