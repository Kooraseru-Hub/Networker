--!strict

const NativeBuffer = require("@game/ReplicatedStorage/Networker/Internal/NativeBuffer")
const ValidateCodec = require("@game/ReplicatedStorage/Networker/Internal/Codec")
const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")
const Values = require("@game/ReplicatedStorage/Networker/Internal/Value")

type Key = Values.Key
type Value = Values.Value

return function(): boolean
	-- Both pre-frozen built-in codecs and mutable custom codecs must load.
	const frozen = table.freeze({ Measure = Codecs.u8.Measure, Write = Codecs.u8.Write, Read = Codecs.u8.Read })
	assert(rawequal(ValidateCodec(frozen, "Frozen"), frozen))
	const mutable = table.clone(frozen)
	assert(rawequal(ValidateCodec(mutable, "Mutable"), mutable))
	assert(table.isfrozen(mutable))

	-- Native and fallback selection must match the actual runtime capabilities.
	const native = buffer :: NativeBuffer.VectorBuffer
	const nativeRead2, nativeWrite2 = native.readvectorf32x2, native.writevectorf32x2
	const nativeRead3, nativeWrite3 = native.readvectorf32x3, native.writevectorf32x3
	assert(NativeBuffer.HasNative2 == (type(nativeRead2) == "function" and type(nativeWrite2) == "function"))
	assert(NativeBuffer.HasNative3 == (type(nativeRead3) == "function" and type(nativeWrite3) == "function"))
	if nativeRead2 then assert(rawequal(NativeBuffer.readvectorf32x2, nativeRead2)) end
	if nativeWrite2 then assert(rawequal(NativeBuffer.writevectorf32x2, nativeWrite2)) end
	if nativeRead3 then assert(rawequal(NativeBuffer.readvectorf32x3, nativeRead3)) end
	if nativeWrite3 then assert(rawequal(NativeBuffer.writevectorf32x3, nativeWrite3)) end

	-- Validate both vector layouts against scalar wire bytes, including offsets.
	const value = Vector3.new(-123.25, 0.03125, 1024.5)
	const actual = buffer.create(16)
	const expected = buffer.create(16)
	buffer.writef32(expected, 4, value.X)
	buffer.writef32(expected, 8, value.Y)
	NativeBuffer.writevectorf32x2(actual, 4, value)
	assert(buffer.tostring(actual) == buffer.tostring(expected))
	assert(NativeBuffer.readvectorf32x2(actual, 4) == Vector3.new(value.X, value.Y, 0))
	buffer.writef32(expected, 12, value.Z)
	NativeBuffer.writevectorf32x3(actual, 4, value)
	assert(buffer.tostring(actual) == buffer.tostring(expected))
	assert(NativeBuffer.readvectorf32x3(actual, 4) == value)

	const dynamic = CreateSerializer(Codecs)
	assert(dynamic.Decode(dynamic.Encode(nil)) == nil)

	-- Dynamic table keys retain their scalar tags and exact payload bytes.
	const stringKey = buffer.create(11)
	buffer.writeu8(stringKey, 0, 1)
	buffer.writeu16(stringKey, 1, 1)
	buffer.writeu8(stringKey, 3, 6)
	buffer.writeu16(stringKey, 4, 3)
	buffer.writestring(stringKey, 6, "key")
	buffer.writeu8(stringKey, 9, 3)
	buffer.writeu8(stringKey, 10, 1)
	assert(buffer.tostring(dynamic.Encode({ key = true })) == buffer.tostring(stringKey))

	const numberKey = buffer.create(14)
	buffer.writeu8(numberKey, 0, 1)
	buffer.writeu16(numberKey, 1, 1)
	buffer.writeu8(numberKey, 3, 2)
	buffer.writef64(numberKey, 4, 1.5)
	buffer.writeu8(numberKey, 12, 3)
	assert(buffer.tostring(dynamic.Encode({ [1.5] = false })) == buffer.tostring(numberKey))

	-- A custom scalar tag can decode to a valid key regardless of its declared runtime kind.
	const customCodecs = table.clone(Codecs)
	customCodecs.Key = ValidateCodec({
		Kind = "custom-key",
		Tag = 255,
		Measure = Codecs.u8.Measure,
		Write = Codecs.u8.Write,
		Read = Codecs.u8.Read,
	}, "Key")
	const customDynamic = CreateSerializer(table.freeze(customCodecs))
	const customKey = buffer.create(7)
	buffer.writeu8(customKey, 0, 1)
	buffer.writeu16(customKey, 1, 1)
	buffer.writeu8(customKey, 3, 255)
	buffer.writeu8(customKey, 4, 7)
	buffer.writeu8(customKey, 5, 3)
	buffer.writeu8(customKey, 6, 1)
	const customResult = customDynamic.Decode(customKey)
	assert(type(customResult) == "table" and customResult[7] == true)

	-- Table keys must remain scalar and unique. A nil table entry is malformed.
	const duplicate = buffer.create(11)
	buffer.copy(duplicate, 0, customKey)
	buffer.writeu16(duplicate, 1, 2)
	buffer.copy(duplicate, 7, customKey, 3, 4)
	assert(not pcall(customDynamic.Decode, duplicate))
	buffer.writeu8(customKey, 3, 1)
	assert(not pcall(customDynamic.Decode, customKey))
	buffer.writeu8(customKey, 3, 255)
	buffer.writeu8(customKey, 5, 0)
	assert(not pcall(customDynamic.Decode, customKey))

	-- A table at the depth limit may be empty but cannot contain another entry.
	local function nestedTable(depth: number): Value
		local entries: { [Key]: Value } = {}
		if depth > 0 then
			entries[1] = nestedTable(depth - 1)
		end
		return entries
	end
	assert(dynamic.Decode(dynamic.Encode(nestedTable(16))) ~= nil)
	assert(not pcall(dynamic.Encode, nestedTable(17)))
	const nested = dynamic.Decode(dynamic.Encode({ ["items"] = { [1] = "first", [3] = true } }))
	assert(type(nested) == "table")
	const items = nested["items"]
	assert(type(items) == "table" and items[1] == "first" and items[2] == nil and items[3] == true)
	const input = { Target = 25, Position = Vector3.new(1, 2, 3), Alive = true, Name = "test" }
	const decoded = dynamic.Decode(dynamic.Encode(input))
	assert(type(decoded) == "table")
	const decodedFields = decoded
	assert(decodedFields.Target == input.Target and decodedFields.Position == input.Position)
	assert(decodedFields.Alive == input.Alive and decodedFields.Name == input.Name)

	const explicit = CreateSerializer(Codecs, { Target = Codecs.u16, Amount = Codecs.f32 })
	const encoded = explicit.Encode({ Target = 65535, Amount = 25.5 })
	assert(buffer.len(encoded) == 6)
	const result = explicit.Decode(encoded)
	assert(type(result) == "table")
	const resultFields = result
	assert(resultFields.Target == 65535 and resultFields.Amount == 25.5)
	assert(not pcall(explicit.Encode, { Target = 65536, Amount = 25.5 }))
	assert(not pcall(dynamic.Decode, buffer.create(0)))

	-- A named schema snapshots field membership while retaining mutable custom codec methods.
	const mutableCodec = {
		Measure = Codecs.u8.Measure,
		Write = Codecs.u8.Write,
		Read = Codecs.u8.Read,
	}
	const schema: { [string]: ValidateCodec.Codec } = { Count = mutableCodec }
	const named = CreateSerializer(Codecs, schema)
	schema.Count = Codecs.u16
	mutableCodec.Write = function(data: buffer, offset: number, count: Value): number
		assert(type(count) == "number")
		return Codecs.u8.Write(data, offset, count + 1)
	end
	const customBytes = named.Encode({ Count = 3 })
	assert(buffer.len(customBytes) == 1 and buffer.readu8(customBytes, 0) == 4)

	-- Conflicting dynamic identities are still rejected for named serializers.
	const conflicting = table.clone(Codecs)
	conflicting.Other = Codecs.f64
	assert(not pcall(CreateSerializer, table.freeze(conflicting), { Count = Codecs.u8 }))

	-- Finite f32 values and nonfinite wire encodings retain their original behavior.
	const floatBytes = buffer.create(4)
	buffer.writeu32(floatBytes, 0, 0x7F7FFFFF)
	const largest = Codecs.f32.Read(floatBytes, 0)
	assert(largest == 3.4028234663852886e38)
	for _, bits in {0x7F800000, 0xFF800000, 0x7FC00000} do
		buffer.writeu32(floatBytes, 0, bits)
		assert(not pcall(Codecs.f32.Read, floatBytes, 0))
	end

	const malformed = buffer.create(1)
	buffer.writeu8(malformed, 0, 255)
	assert(not pcall(dynamic.Decode, malformed))
	return true
end
