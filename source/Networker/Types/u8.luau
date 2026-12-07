-- source/Networker/Types/u8.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Measure = function(value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 255 then
			error("Invalid u8 value", 2)
		end
		return 1
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 255 then
			error("Invalid u8 value", 2)
		end
		buffer.writeu8(data, offset, value)
		return offset + 1
	end,

	Read = function(data: buffer, offset: number): (number, number)
		return buffer.readu8(data, offset), offset + 1
	end,
})
