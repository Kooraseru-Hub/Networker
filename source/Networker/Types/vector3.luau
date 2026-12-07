-- source/Networker/Types/vector3.luau
--!strict

const Values = require("@NetworkerInternal/Value")
const NativeBuffer = require("@NetworkerInternal/NativeBuffer")

type Value = Values.Value

return table.freeze({
	Kind = "Vector3",
	Tag = 4,
	Measure = function(value: Value): number
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 value", 2)
		end
		return 12
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 value", 2)
		end
		NativeBuffer.writevectorf32x3(data, offset, value)
		return offset + 12
	end,

	Read = function(data: buffer, offset: number): (Vector3, number)
		const value = NativeBuffer.readvectorf32x3(data, offset)
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 encoding", 2)
		end
		return value, offset + 12
	end,
})
