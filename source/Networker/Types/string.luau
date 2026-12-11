-- source/Networker/Types/string.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Kind = "string",
	Tag = 6,

	Measure = function(value: Value): number
		if type(value) ~= "string" then
			error("Expected a string of at most 65535 bytes", 2)
		end
		const length = #value
		if length > 65535 then error("Expected a string of at most 65535 bytes", 2) end
		return 2 + length
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "string" then
			error("Expected a string of at most 65535 bytes", 2)
		end
		const length = #value
		if length > 65535 then error("Expected a string of at most 65535 bytes", 2) end
		buffer.writeu16(data, offset, length)
		buffer.writestring(data, offset + 2, value)
		return offset + 2 + length
	end,

	Read = function(data: buffer, offset: number): (string, number)
		const length = buffer.readu16(data, offset)
		return buffer.readstring(data, offset + 2, length), offset + 2 + length
	end,
})
