-- source/Networker/Types/i8.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Measure = function(value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < -128 or value > 127 then
			error("Invalid i8 value", 2)
		end
		return 1
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < -128 or value > 127 then
			error("Invalid i8 value", 2)
		end
		buffer.writei8(data, offset, value)
		return offset + 1
	end,

	Read = function(data: buffer, offset: number): (number, number)
		return buffer.readi8(data, offset), offset + 1
	end,
})
