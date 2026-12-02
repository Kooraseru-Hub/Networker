-- source/Networker/Types/f64.luau
--!strict

return table.freeze({
	Kind = "number",
	Tag = 2,
	Measure = function(value: unknown): number
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 value", 2)
		end
		return 8
	end,

	Write = function(data: buffer, offset: number, value: unknown): number
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 value", 2)
		end
		buffer.writef64(data, offset, value)
		return offset + 8
	end,

	Read = function(data: buffer, offset: number): (unknown, number)
		const value = buffer.readf64(data, offset)
		if type(value) ~= "number" or not math.isfinite(value) then
			error("Invalid f64 encoding", 2)
		end
		return value, offset + 8
	end,
})
