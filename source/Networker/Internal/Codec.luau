-- source/Networker/Internal/Codec.luau
--!strict

const Values = require("./Value")
type Value = Values.Value

export type Codec = {
	read Kind: string?,
	read Tag: number?,
	read Measure: (Value) -> number,
	read Write: (buffer, number, Value) -> number,
	read Read: (buffer, number) -> (Value, number),
}

--- Validates the structural boundary of an installed, trusted codec module.
return function(value: Codec, name: string): Codec
	if type(value) ~= "table" then
		error(`Codec "{name}" must return a table`, 2)
	end

	const candidate = value
	if type(candidate.Measure) ~= "function" or type(candidate.Write) ~= "function" or type(candidate.Read) ~= "function" then
		error(`Codec "{name}" must implement Measure, Write and Read`, 2)
	end

	const kind, tag = candidate.Kind, candidate.Tag
	-- Dynamic codecs declare a runtime kind and a wire tag together; tags 0 and 1 are reserved for nil and tables.
	if kind ~= nil or tag ~= nil then
		if type(kind) ~= "string" or type(tag) ~= "number" or tag % 1 ~= 0 or tag < 2 or tag > 255 then
			error(`Codec "{name}" must declare a runtime kind and an integer tag from 2 to 255`, 2)
		end
	end

	-- Function signatures cannot be inspected at runtime; the installed code is trusted.
	if not table.isfrozen(candidate) then
		table.freeze(candidate)
	end
	return candidate
end
