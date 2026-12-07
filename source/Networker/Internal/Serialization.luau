-- source/Networker/Internal/Serialization.luau
--!strict

-- A source-only change to exercise the PR benchmark workflow.

const Values = require("./Value")
const ValidateCodec = require("./Codec")

type Value = Values.Value
type Key = Values.Key

type Codec = ValidateCodec.Codec
type Schema = { [string]: Codec }

export type Serializer = {
	read Encode: (Value) -> buffer,
	read Decode: (buffer) -> Value,
}

const MAX_BYTES = 65535
const MAX_DEPTH = 16
const MAX_ENTRIES = 4096

--- Constructs a serializer from the installed codecs and optional named schema.
return function(codecs: { [string]: Codec }, schema: Schema?): Serializer
	const byKind: { [string]: Codec } = {}
	const byTag: { [number]: Codec } = {}

	-- Build unambiguous runtime-kind and wire-tag lookups from installed codecs.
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

	-- Canonicalize schema fields once so both peers use the same field order.
	const fields: { string } = {}

	-- Sort named fields so independently initialized peers encode them in the same order.
	if schema then
		for name in schema do
			table.insert(fields, name)
		end
		table.sort(fields)
	end

	-- Snapshot the schema so later caller mutations cannot change the active codec layout.
	const namedSchema = if schema then table.freeze(table.clone(schema)) else nil

	--- Measures supported values while enforcing a bounded recursion and packet size.
	local function measure(value: Value, depth: number): number
		if depth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
		if value == nil then return 1 end

		-- Measure nested tables recursively, bounding their entry count and encoded size.
		if type(value) == "table" then
			const entries = value
			local size, count = 3, 0
			const childDepth = depth + 1
			for key, item in entries do
				const keyKind = type(key)
				if keyKind ~= "string" and keyKind ~= "number" then error("Unsupported table key", 2) end
				count += 1
				if count > MAX_ENTRIES then error("Too many table entries", 2) end
				if childDepth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
				const keyCodec = byKind[keyKind]
				if not keyCodec then error(`Unsupported dynamic type: {keyKind}`, 2) end
				size += 1 + keyCodec.Measure(key) + measure(item, childDepth)
				if size > MAX_BYTES then error("Payload exceeds size limit", 2) end
			end
			return size
		end

		-- Scalar values use the installed codec selected by their runtime kind.
		const codec = byKind[typeof(value)]
		if not codec then error(`Unsupported dynamic type: {typeof(value)}`, 2) end
		return 1 + codec.Measure(value)
	end

	--- Writes a dynamic value using a stable codec tag or structural table encoding.
	local function write(data: buffer, offset: number, value: Value): number
		if value == nil then
			buffer.writeu8(data, offset, 0)
			return offset + 1
		end

		-- Reserve the table header before writing entries and backfill the count afterward.
		if type(value) == "table" then
			const entries = value
			buffer.writeu8(data, offset, 1)
			const start = offset + 1
			offset += 3
			local count = 0

			-- Keys can only use scalar codecs, as checked during measurement.
			for key, item in entries do
				const keyCodec = byKind[type(key)]
				const tag = keyCodec.Tag
				if tag == nil then error("Missing dynamic codec tag", 2) end
				buffer.writeu8(data, offset, tag)
				offset = keyCodec.Write(data, offset + 1, key)
				offset = write(data, offset, item)
				count += 1
			end

			buffer.writeu16(data, start, count)
			return offset
		end

		-- Scalar payloads carry the codec's stable tag before the encoded value.
		const codec = byKind[typeof(value)]
		const tag = codec.Tag
		if tag == nil then error("Missing dynamic codec tag", 2) end
		buffer.writeu8(data, offset, tag)
		return codec.Write(data, offset + 1, value)
	end

	--- Reads one dynamic value; bounds violations fail before user callbacks run.
	local function read(data: buffer, offset: number, depth: number): (Value, number)
		if depth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
		const tag = buffer.readu8(data, offset)
		offset += 1
		if tag == 0 then return nil, offset end

		-- Reconstruct table entries only after validating their count and keys.
		if tag == 1 then
			const count = buffer.readu16(data, offset)
			if count > MAX_ENTRIES then error("Too many table entries", 2) end
			offset += 2
			const entries: { [Key]: Value } = {}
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

		-- Resolve scalar tags against installed codecs rather than accepting unrecognized encodings.
		const codec = byTag[tag]
		if not codec then error(`Unknown dynamic codec tag {tag}`, 2) end
		return codec.Read(data, offset)
	end

	--- Encodes a value into a precisely sized buffer.
	local function encode(value: Value): buffer
		local size = 0

		-- Measure and validate the payload before allocating the output buffer.
		if namedSchema then
			if type(value) ~= "table" then error("Expected a named payload table", 2) end
			const entries = value
			for key in entries do
				if type(key) ~= "string" or not namedSchema[key] then error(`Unexpected schema field {key}`, 2) end
			end
			for _, key in fields do
				size += namedSchema[key].Measure(entries[key])
			end
		else
			size = measure(value, 0)
		end

		-- Allocate exactly the measured size, then write fields in canonical order or use dynamic encoding.
		if size < 0 or size > MAX_BYTES or size % 1 ~= 0 then error("Invalid encoded payload size", 2) end
		const data = buffer.create(size)
		local offset = 0

		-- Explicit schemas omit dynamic tags and field names.
		if namedSchema then
			if type(value) ~= "table" then error("Expected a named payload table", 2) end
			const entries = value
			for _, key in fields do
				offset = namedSchema[key].Write(data, offset, entries[key])
			end
		else
			offset = write(data, 0, value)
		end

		-- Require codecs to write exactly the number of bytes they measured.
		if offset ~= size then error("Codec measurement mismatch", 2) end
		return data
	end

	--- Decodes exactly one complete payload, rejecting trailing data.
	local function decode(data: buffer): Value
		if buffer.len(data) > MAX_BYTES then error("Payload exceeds size limit", 2) end
		local value: Value
		local offset = 0

		-- Decode using the same field order and codec selection as the encoder.
		if namedSchema then
			const entries: { [Key]: Value } = {}
			for _, key in fields do
				entries[key], offset = namedSchema[key].Read(data, offset)
			end
			value = entries
		else
			value, offset = read(data, 0, 0)
		end

		-- Reject trailing bytes so each buffer contains exactly one payload.
		if offset ~= buffer.len(data) then error("Invalid payload length", 2) end
		return value
	end

	return table.freeze({ Encode = encode, Decode = decode })
end
