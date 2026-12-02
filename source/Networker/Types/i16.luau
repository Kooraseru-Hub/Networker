-- source/Networker/Types/i16.luau
--!strict

return table.freeze({
	Measure = function(value: unknown): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < -32768 or value > 32767 then
			error("Invalid i16 value", 2)
		end
		return 2
	end,

	Write = function(data: buffer, offset: number, value: unknown): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < -32768 or value > 32767 then
			error("Invalid i16 value", 2)
		end
		buffer.writei16(data, offset, value)
		return offset + 2
	end,

	Read = function(data: buffer, offset: number): (unknown, number)
		return buffer.readi16(data, offset), offset + 2
	end,
})
