-- source/Networker/Types/f64.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Kind = "number",
	Tag = 2,
	Measure = function(value: Value): number
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 value", 2)
		end
		return 8
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 value", 2)
		end
		buffer.writef64(data, offset, value)
		return offset + 8
	end,

	Read = function(data: buffer, offset: number): (number, number)
		const value = buffer.readf64(data, offset)
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 encoding", 2)
		end
		return value, offset + 8
	end,
})
