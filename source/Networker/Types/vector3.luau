-- source/Networker/Types/vector3.luau
--!strict

return table.freeze({
	Kind = "Vector3",
	Tag = 4,
	Measure = function(value: unknown): number
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 value", 2)
		end
		return 12
	end,

	Write = function(data: buffer, offset: number, value: unknown): number
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 value", 2)
		end
		buffer.writevectorf32x3(data, offset, value)
		return offset + 12
	end,

	Read = function(data: buffer, offset: number): (unknown, number)
		const value = buffer.readvectorf32x3(data, offset)
		if typeof(value) ~= "Vector3" or not math.isfinite(value.X) or not math.isfinite(value.Y) or not math.isfinite(value.Z) then
			error("Invalid vector3 encoding", 2)
		end
		return value, offset + 12
	end,
})
