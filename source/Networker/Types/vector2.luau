-- source/Networker/Types/vector2.luau
--!strict

const Values = require("@NetworkerInternal/Value")
const NativeBuffer = require("@NetworkerInternal/NativeBuffer")

type Value = Values.Value

return table.freeze({
	Kind = "Vector2",
	Tag = 5,
	Measure = function(value: Value): number
		if typeof(value) ~= "Vector2" or not math.isfinite(value.X) or not math.isfinite(value.Y) then
			error("Invalid vector2 value", 2)
		end
		return 8
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if typeof(value) ~= "Vector2" or not math.isfinite(value.X) or not math.isfinite(value.Y) then
			error("Invalid vector2 value", 2)
		end
		NativeBuffer.writevectorf32x2(data, offset, Vector3.new(value.X, value.Y, 0))
		return offset + 8
	end,

	Read = function(data: buffer, offset: number): (Vector2, number)
		const value = NativeBuffer.readvectorf32x2(data, offset)
		return Vector2.new(value.X, value.Y), offset + 8
	end,
})
