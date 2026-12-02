-- source/Networker/Types/u32.luau
--!strict

return table.freeze({
	Measure = function(value: unknown): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 4294967295 then
			error("Invalid u32 value", 2)
		end
		return 4
	end,

	Write = function(data: buffer, offset: number, value: unknown): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 4294967295 then
			error("Invalid u32 value", 2)
		end
		buffer.writeu32(data, offset, value)
		return offset + 4
	end,

	Read = function(data: buffer, offset: number): (unknown, number)
		return buffer.readu32(data, offset), offset + 4
	end,
})
