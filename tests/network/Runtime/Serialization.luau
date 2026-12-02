--!strict

const ValidateCodec = require("@game/ReplicatedStorage/Networker/Internal/Codec")
const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

return function(): boolean
	-- Both pre-frozen built-in codecs and mutable custom codecs must load.
	const frozen = table.freeze({ Measure = Codecs.u8.Measure, Write = Codecs.u8.Write, Read = Codecs.u8.Read })
	assert(rawequal(ValidateCodec(frozen, "Frozen"), frozen))
	const mutable = table.clone(frozen)
	assert(rawequal(ValidateCodec(mutable, "Mutable"), mutable))
	assert(table.isfrozen(mutable))

	const dynamic = CreateSerializer(Codecs)
	const input = { Target = 25, Position = Vector3.new(1, 2, 3), Alive = true, Name = "test" }
	const decoded = dynamic.Decode(dynamic.Encode(input))
	assert(type(decoded) == "table")
	const decodedFields = decoded :: { [string]: unknown }
	assert(decodedFields.Target == input.Target and decodedFields.Position == input.Position)
	assert(decodedFields.Alive == input.Alive and decodedFields.Name == input.Name)

	const explicit = CreateSerializer(Codecs, { Target = Codecs.u16, Amount = Codecs.f32 })
	const encoded = explicit.Encode({ Target = 65535, Amount = 25.5 })
	assert(buffer.len(encoded) == 6)
	const result = explicit.Decode(encoded)
	assert(type(result) == "table")
	const resultFields = result :: { [string]: unknown }
	assert(resultFields.Target == 65535 and resultFields.Amount == 25.5)
	assert(not pcall(explicit.Encode, { Target = 65536, Amount = 25.5 }))
	assert(not pcall(dynamic.Decode, buffer.create(0)))

	const malformed = buffer.create(1)
	buffer.writeu8(malformed, 0, 255)
	assert(not pcall(dynamic.Decode, malformed))
	return true
end
