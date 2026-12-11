-- source/Networker/Types/buffer.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Kind = "buffer",
	Tag = 7,

	Measure = function(value: Value): number
		if type(value) ~= "buffer" then
			error("Expected a buffer of at most 65535 bytes", 2)
		end
		const length = buffer.len(value)
		if length > 65535 then error("Expected a buffer of at most 65535 bytes", 2) end
		return 2 + length
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "buffer" then
			error("Expected a buffer of at most 65535 bytes", 2)
		end
		const length = buffer.len(value)
		if length > 65535 then error("Expected a buffer of at most 65535 bytes", 2) end
		buffer.writeu16(data, offset, length)
		buffer.copy(data, offset + 2, value)
		return offset + 2 + length
	end,

	Read = function(data: buffer, offset: number): (buffer, number)
		const length = buffer.readu16(data, offset)
		if offset + 2 + length > buffer.len(data) then
			error("Truncated buffer", 2)
		end
		const value = buffer.create(length)
		buffer.copy(value, 0, data, offset + 2, length)
		return value, offset + 2 + length
	end,
})
