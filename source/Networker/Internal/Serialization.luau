-- source/Networker/Internal/Serialization.luau
--!strict

const ValidateCodec = require("./Codec")
type Codec = ValidateCodec.Codec
type Schema = { [string]: Codec }

export type Serializer = {
	read Encode: (unknown) -> buffer,
	read Decode: (buffer) -> unknown,
}

const MAX_BYTES = 65535
const MAX_DEPTH = 16
const MAX_ENTRIES = 4096

--- Constructs a serializer from the installed codecs and optional named schema.
return function(codecs: { [string]: Codec }, schema: Schema?): Serializer
	const byKind: { [string]: Codec } = {}
	const byTag: { [number]: Codec } = {}

	for name, codec in codecs do
		const kind, tag = codec.Kind, codec.Tag
		if kind == nil or tag == nil then
			continue
		end

		if byKind[kind] or byTag[tag] then
			error(`Conflicting dynamic codec "{name}"`, 2)
		end

		byKind[kind], byTag[tag] = codec, codec
	end

	const fields: { string } = {}
	if schema then
		for name in schema do
			table.insert(fields, name)
		end
		table.sort(fields)
	end
	const namedSchema = if schema then table.freeze(table.clone(schema)) else nil

	--- Measures supported values while enforcing a bounded recursion and packet size.
	local function measure(value: unknown, depth: number): number
		if depth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
		if value == nil then return 1 end

		if type(value) == "table" then
			const entries = value :: { [unknown]: unknown }
			local size, count = 3, 0
			for key, item in entries do
				if type(key) ~= "string" and type(key) ~= "number" then error("Unsupported table key", 2) end
				count += 1
				if count > MAX_ENTRIES then error("Too many table entries", 2) end
				size += measure(key, depth + 1) + measure(item, depth + 1)
				if size > MAX_BYTES then error("Payload exceeds size limit", 2) end
			end
			return size
		end

		const codec = byKind[typeof(value)]
		if not codec then error(`Unsupported dynamic type: {typeof(value)}`, 2) end
		return 1 + codec.Measure(value)
	end

	--- Writes a dynamic value using a stable codec tag or structural table encoding.
	local function write(data: buffer, offset: number, value: unknown): number
		if value == nil then
			buffer.writeu8(data, offset, 0)
			return offset + 1
		end

		if type(value) == "table" then
			const entries = value :: { [unknown]: unknown }
			buffer.writeu8(data, offset, 1)
			const start = offset + 1
			offset += 3
			local count = 0
			for key, item in entries do
				offset = write(data, offset, key)
				offset = write(data, offset, item)
				count += 1
			end
			buffer.writeu16(data, start, count)
			return offset
		end

		const codec = byKind[typeof(value)]
		const tag = codec.Tag
		if tag == nil then error("Missing dynamic codec tag", 2) end
		buffer.writeu8(data, offset, tag)
		return codec.Write(data, offset + 1, value)
	end

	--- Reads one dynamic value; bounds violations fail before user callbacks run.
	local function read(data: buffer, offset: number, depth: number): (unknown, number)
		if depth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
		const tag = buffer.readu8(data, offset)
		offset += 1
		if tag == 0 then return nil, offset end

		if tag == 1 then
			const count = buffer.readu16(data, offset)
			if count > MAX_ENTRIES then error("Too many table entries", 2) end
			offset += 2
			const entries: { [unknown]: unknown } = {}
			for _ = 1, count do
				const key, nextOffset = read(data, offset, depth + 1)
				if type(key) ~= "string" and type(key) ~= "number" then error("Invalid table key", 2) end
				if entries[key] ~= nil then error("Duplicate table key", 2) end
				const value, endOffset = read(data, nextOffset, depth + 1)
				if value == nil then error("Invalid nil table entry", 2) end
				entries[key], offset = value, endOffset
			end
			return entries, offset
		end

		const codec = byTag[tag]
		if not codec then error(`Unknown dynamic codec tag {tag}`, 2) end
		return codec.Read(data, offset)
	end

	--- Encodes a value into a precisely sized buffer.
	local function encode(value: unknown): buffer
		local size = 0
		if namedSchema then
			if type(value) ~= "table" then error("Expected a named payload table", 2) end
			const entries = value :: { [string]: unknown }
			for key in entries do
				if not namedSchema[key] then error(`Unexpected schema field {key}`, 2) end
			end
			for _, key in fields do
				size += namedSchema[key].Measure(entries[key])
			end
		else
			size = measure(value, 0)
		end

		if size < 0 or size > MAX_BYTES or size % 1 ~= 0 then error("Invalid encoded payload size", 2) end
		const data = buffer.create(size)
		local offset = 0
		if namedSchema then
			const entries = value :: { [string]: unknown }
			for _, key in fields do
				offset = namedSchema[key].Write(data, offset, entries[key])
			end
		else
			offset = write(data, 0, value)
		end
		if offset ~= size then error("Codec measurement mismatch", 2) end
		return data
	end

	--- Decodes exactly one complete payload, rejecting trailing data.
	local function decode(data: buffer): unknown
		if buffer.len(data) > MAX_BYTES then error("Payload exceeds size limit", 2) end
		local value: unknown
		local offset = 0
		if namedSchema then
			const entries: { [string]: unknown } = {}
			for _, key in fields do
				entries[key], offset = namedSchema[key].Read(data, offset)
			end
			value = entries
		else
			value, offset = read(data, 0, 0)
		end
		if offset ~= buffer.len(data) then error("Invalid payload length", 2) end
		return value
	end

	return table.freeze({ Encode = encode, Decode = decode })
end
