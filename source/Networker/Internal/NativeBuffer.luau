-- source/Networker/Internal/NativeBuffer.luau
--!strict

-- The pinned Luau LSP predates Roblox's native vector buffer API. Describe
-- only the documented additions at this boundary; retain native operations.
type VectorBuffer = {
	read readvectorf32x2: (buffer, number) -> Vector3,
	read readvectorf32x3: (buffer, number) -> Vector3,
	read writevectorf32x2: (buffer, number, Vector3) -> (),
	read writevectorf32x3: (buffer, number, Vector3) -> (),
}

const native = (buffer :: unknown) :: VectorBuffer

assert(type(native.readvectorf32x2) == "function" and type(native.readvectorf32x3) == "function")
assert(type(native.writevectorf32x2) == "function" and type(native.writevectorf32x3) == "function")

return native
