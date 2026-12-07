-- source/Networker/Types/f32.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Measure = function(value: Value): number
		if type(value) ~= "number" or not math.isfinite(value) or math.abs(value) > 3.4028234663852886e38 then
			error("Invalid f32 value", 2)
		end
		return 4
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "number" or not math.isfinite(value) or math.abs(value) > 3.4028234663852886e38 then
			error("Invalid f32 value", 2)
		end
		buffer.writef32(data, offset, value)
		return offset + 4
	end,

	Read = function(data: buffer, offset: number): (number, number)
		const value = buffer.readf32(data, offset)
		if type(value) ~= "number" or not math.isfinite(value) or math.abs(value) > 3.4028234663852886e38 then
			error("Invalid f32 encoding", 2)
		end
		return value, offset + 4
	end,
})
