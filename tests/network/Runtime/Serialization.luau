--!strict

const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

return function(): boolean
	const dynamic = CreateSerializer(Codecs)
	const input = { Target = 25, Position = Vector3.new(1, 2, 3), Alive = true, Name = "test" }
	const decoded = dynamic.Decode(dynamic.Encode(input))
	assert(type(decoded) == "table")
	assert(decoded.Target == input.Target and decoded.Position == input.Position)
	assert(decoded.Alive == input.Alive and decoded.Name == input.Name)

	const explicit = CreateSerializer(Codecs, { Target = Codecs.u16, Amount = Codecs.f32 })
	const encoded = explicit.Encode({ Target = 65535, Amount = 25.5 })
	assert(buffer.len(encoded) == 6)
	const result = explicit.Decode(encoded)
	assert(type(result) == "table" and result.Target == 65535 and result.Amount == 25.5)
	assert(not pcall(explicit.Encode, { Target = 65536, Amount = 25.5 }))
	assert(not pcall(dynamic.Decode, buffer.create(0)))

	const malformed = buffer.create(1)
	buffer.writeu8(malformed, 0, 255)
	assert(not pcall(dynamic.Decode, malformed))
	return true
end
