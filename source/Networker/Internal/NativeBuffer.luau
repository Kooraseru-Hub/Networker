-- source/Networker/Internal/NativeBuffer.luau
--!strict

type ReadVector = (buffer, number) -> Vector3
type WriteVector = (buffer, number, Vector3) -> ()

export type VectorBuffer = typeof(buffer) & {
	read readvectorf32x2: ReadVector?,
	read readvectorf32x3: ReadVector?,
	read writevectorf32x2: WriteVector?,
	read writevectorf32x3: WriteVector?,
}

-- The pinned analyzer does not describe these optional runtime members.
-- Extend the known library type with optional members; resolve each operation once.
const native = buffer :: VectorBuffer
const read2, write2 = native.readvectorf32x2, native.writevectorf32x2
const read3, write3 = native.readvectorf32x3, native.writevectorf32x3

--- Reads two contiguous f32 components, with a zero Z component.
local function readScalar2(data: buffer, offset: number): Vector3
	return Vector3.new(buffer.readf32(data, offset), buffer.readf32(data, offset + 4), 0)
end

--- Reads three contiguous f32 components.
local function readScalar3(data: buffer, offset: number): Vector3
	return Vector3.new(buffer.readf32(data, offset), buffer.readf32(data, offset + 4), buffer.readf32(data, offset + 8))
end

--- Writes two contiguous f32 components.
local function writeScalar2(data: buffer, offset: number, value: Vector3): ()
	buffer.writef32(data, offset, value.X)
	buffer.writef32(data, offset + 4, value.Y)
end

--- Writes three contiguous f32 components.
local function writeScalar3(data: buffer, offset: number, value: Vector3): ()
	buffer.writef32(data, offset, value.X)
	buffer.writef32(data, offset + 4, value.Y)
	buffer.writef32(data, offset + 8, value.Z)
end

return table.freeze({
	HasNative2 = type(read2) == "function" and type(write2) == "function",
	HasNative3 = type(read3) == "function" and type(write3) == "function",
	readvectorf32x2 = read2 or readScalar2,
	writevectorf32x2 = write2 or writeScalar2,
	readvectorf32x3 = read3 or readScalar3,
	writevectorf32x3 = write3 or writeScalar3,
})
