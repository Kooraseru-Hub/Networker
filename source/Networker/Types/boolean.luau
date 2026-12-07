-- source/Networker/Types/boolean.luau
--!strict

const Values = require("@NetworkerInternal/Value")
type Value = Values.Value

return table.freeze({
	Kind = "boolean",
	Tag = 3,
	Measure = function(value: Value): number
		if type(value) ~= "boolean" then
			error("Invalid boolean value", 2)
		end
		return 1
	end,

	Write = function(data: buffer, offset: number, value: Value): number
		if type(value) ~= "boolean" then
			error("Invalid boolean value", 2)
		end
		buffer.writeu8(data, offset, if value then 1 else 0)
		return offset + 1
	end,

	Read = function(data: buffer, offset: number): (boolean, number)
		const encoded = buffer.readu8(data, offset)
		if encoded > 1 then
			error("Invalid boolean encoding", 2)
		end
		return encoded == 1, offset + 1
	end,
})
