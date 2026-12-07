-- source/Networker/Types/u32.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Measure = function(value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 4294967295 then
			error("Invalid u32 value", 2)
		end
		return 4
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "number" or value % 1 ~= 0 or value < 0 or value > 4294967295 then
			error("Invalid u32 value", 2)
		end
		buffer.writeu32(data, offset, value)
		return offset + 4
	end,

	Read = function(data: buffer, offset: number): (number, number)
		return buffer.readu32(data, offset), offset + 4
	end,
})
