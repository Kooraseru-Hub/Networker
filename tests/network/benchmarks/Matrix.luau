--!strict

const NativeBuffer = require("@game/ReplicatedStorage/Networker/Internal/NativeBuffer")
const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

--- Runs paired vector primitive trials with identical input and output sizes.
local function run(): boolean
	if not NativeBuffer.HasNative3 then
		print("NETWORKER_VECTOR UNAVAILABLE")
		print("NETWORKER_MATRIX COMPLETE")
		return true
	end

	const count = 10000
	const input: { Vector3 } = table.create(count, Vector3.zero)
	const random = Random.new(42)
	for index = 1, count do
		input[index] = Vector3.new(random:NextInteger(-1024, 1024), random:NextInteger(-1024, 1024), random:NextInteger(-1024, 1024))
	end
	const native = buffer.create(count * 12)
	const scalar = buffer.create(count * 12)

	const function measure(useNative: boolean): number
		const data = if useNative then native else scalar
		const started = os.clock()
		if useNative then
			for index, value in input do
				NativeBuffer.writevectorf32x3(data, (index - 1) * 12, value)
			end
		else
			for index, value in input do
				const offset = (index - 1) * 12
				buffer.writef32(data, offset, value.X)
				buffer.writef32(data, offset + 4, value.Y)
				buffer.writef32(data, offset + 8, value.Z)
			end
		end
		return os.clock() - started
	end

	measure(false)
	measure(true)
	for trial = 1, 20 do
		local nativeTime: number = 0
		local scalarTime: number = 0
		if trial % 2 == 0 then
			nativeTime = measure(true)
			scalarTime = measure(false)
		else
			scalarTime = measure(false)
			nativeTime = measure(true)
		end
		assert(buffer.tostring(native) == buffer.tostring(scalar))
		assert(type(nativeTime) == "number" and type(scalarTime) == "number")
		print(string.format("NETWORKER_VECTOR %d %d %.9f %.9f", trial, count, nativeTime, scalarTime))
	end

	const serializer = CreateSerializer(Codecs, { Position = Codecs.vector3 })
	assert(buffer.len(serializer.Encode({ Position = input[1] })) == 12)
	print("NETWORKER_MATRIX COMPLETE")
	return true
end

return table.freeze({ Run = run })
