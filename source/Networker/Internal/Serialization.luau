-- source/Networker/Internal/Serialization.luau
--!strict

const Values = require("./Value")
const ValidateCodec = require("./Codec")

type Value = Values.Value
type Key = Values.Key

type Codec = ValidateCodec.Codec
type Schema = { [string]: Codec }
type Registries = {
	read ByKind: { [string]: Codec },
	read ByTag: { [number]: Codec },
}

type Field = {
	read Name: string,
	read Measure: (Value) -> number,
	read Write: (buffer, number, Value) -> number,
	read Read: (buffer, number) -> (Value, number),
}

export type Serializer = {
	read Encode: (Value) -> buffer,
	read Decode: (buffer) -> Value,
}

const MAX_BYTES = 65535
const MAX_DEPTH = 16
const MAX_ENTRIES = 4096

const registries: { [{ [string]: Codec }]: Registries } = setmetatable({}, { __mode = "k" })

--- Validates dynamic codec identities and shares lookups for immutable inventories.
local function getRegistries(codecs: { [string]: Codec }): Registries
	const cached = registries[codecs]
	if cached then return cached end

	local cacheable = table.isfrozen(codecs) and getmetatable(codecs) == nil
	const byKind: { [string]: Codec } = {}
	const byTag: { [number]: Codec } = {}

	-- Build unambiguous runtime-kind and wire-tag lookups from installed codecs.
	for name, codec in codecs do
		cacheable = cacheable and table.isfrozen(codec) and getmetatable(codec) == nil
		const kind, tag = codec.Kind, codec.Tag
		if kind == nil or tag == nil then
			continue
		end

		if byKind[kind] or byTag[tag] then
			error(`Conflicting dynamic codec "{name}"`, 2)
		end

		byKind[kind], byTag[tag] = codec, codec
	end

	-- Publish only fully validated lookup tables.
	const result: Registries = {
		ByKind = table.freeze(byKind),
		ByTag = table.freeze(byTag),
	}
	if cacheable then registries[codecs] = result end
	return result
end

--- Allocates an output buffer after checking the common codec size bound.
local function allocate(size: number): buffer
	if size < 0 or size > MAX_BYTES or size % 1 ~= 0 then error("Invalid encoded payload size", 2) end
	return buffer.create(size)
end

--- Pre-resolves stable field functions and keeps method lookup live for custom mutable codecs.
local function compileField(name: string, codec: Codec): Field
	if table.isfrozen(codec) and getmetatable(codec) == nil then
		return { Name = name, Measure = codec.Measure, Write = codec.Write, Read = codec.Read }
	end
	return {
		Name = name,
		Measure = function(value: Value): number
			return codec.Measure(value)
		end,
		Write = function(data: buffer, offset: number, value: Value): number
			return codec.Write(data, offset, value)
		end,
		Read = function(data: buffer, offset: number): (Value, number)
			return codec.Read(data, offset)
		end,
	}
end

--- Builds the named-payload path with canonical field order and a snapshot of schema membership.
local function createNamed(schema: Schema): Serializer
	const names: { string } = {}
	for name in schema do
		table.insert(names, name)
	end
	table.sort(names)

	const namedSchema = table.freeze(table.clone(schema))
	const fields: { Field } = {}
	for index, name in names do
		fields[index] = compileField(name, namedSchema[name])
	end

	--- Validates fields before allocating and writes them in the same order used by the decoder.
	local function encode(value: Value): buffer
		if type(value) ~= "table" then error("Expected a named payload table", 2) end
		for key in value do
			if type(key) ~= "string" or not namedSchema[key] then error(`Unexpected schema field {key}`, 2) end
		end

		local size = 0
		for _, field in fields do
			size += field.Measure(value[field.Name])
		end

		const data = allocate(size)
		local offset = 0
		for _, field in fields do
			offset = field.Write(data, offset, value[field.Name])
		end
		if offset ~= size then error("Codec measurement mismatch", 2) end
		return data
	end

	--- Reads canonical fields and rejects oversized packets and trailing bytes.
	local function decode(data: buffer): Value
		const size = buffer.len(data)
		if size > MAX_BYTES then error("Payload exceeds size limit", 2) end
		const entries: { [Key]: Value } = {}
		local offset = 0
		for _, field in fields do
			entries[field.Name], offset = field.Read(data, offset)
		end
		if offset ~= size then error("Invalid payload length", 2) end
		return entries
	end

	return table.freeze({ Encode = encode, Decode = decode })
end

--- Builds the tagged-payload path from the validated codec lookups.
local function createDynamic(lookup: Registries): Serializer
	const byKind, byTag = lookup.ByKind, lookup.ByTag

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
		const kind = typeof(value)
		const codec = byKind[kind]
		if not codec then error(`Unsupported dynamic type: {kind}`, 2) end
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

	--- Reads a key through the installed scalar tag, including custom codecs that return keys.
	local function readKey(data: buffer, offset: number): (Key, number)
		const tag = buffer.readu8(data, offset)
		if tag <= 1 then error("Invalid table key", 2) end
		const codec = byTag[tag]
		if not codec then error(`Unknown dynamic codec tag {tag}`, 2) end
		const key, nextOffset = codec.Read(data, offset + 1)
		if type(key) ~= "string" and type(key) ~= "number" then error("Invalid table key", 2) end
		return key, nextOffset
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
			const childDepth = depth + 1
			if count > 0 and childDepth > MAX_DEPTH then error("Maximum nesting depth exceeded", 2) end
			for _ = 1, count do
				const key, nextOffset = readKey(data, offset)
				if entries[key] ~= nil then error("Duplicate table key", 2) end
				const value, endOffset = read(data, nextOffset, childDepth)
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

	--- Encodes tagged tables recursively and resolves a root scalar's codec once.
	local function encode(value: Value): buffer
		if value == nil then return buffer.create(1) end

		-- Measure and bound the entire table before allocating or writing any bytes.
		if type(value) == "table" then
			const size = measure(value, 0)
			const data = allocate(size)
			if write(data, 0, value) ~= size then error("Codec measurement mismatch", 2) end
			return data
		end

		-- Scalar payloads carry a single tag followed by their codec bytes.
		const kind = typeof(value)
		const codec = byKind[kind]
		if not codec then error(`Unsupported dynamic type: {kind}`, 2) end
		const size = 1 + codec.Measure(value)
		const data = allocate(size)
		-- Read the tag after measurement so mutable custom codecs retain their call order.
		const tag = codec.Tag
		if tag == nil then error("Missing dynamic codec tag", 2) end
		buffer.writeu8(data, 0, tag)
		if codec.Write(data, 1, value) ~= size then error("Codec measurement mismatch", 2) end
		return data
	end

	--- Decodes exactly one tagged payload within the packet size limit.
	local function decode(data: buffer): Value
		const size = buffer.len(data)
		if size > MAX_BYTES then error("Payload exceeds size limit", 2) end
		const value, offset = read(data, 0, 0)
		if offset ~= size then error("Invalid payload length", 2) end
		return value
	end

	return table.freeze({ Encode = encode, Decode = decode })
end

--- Validates the installed codecs even when the serializer uses a named schema.
return function(codecs: { [string]: Codec }, schema: Schema?): Serializer
	const lookup = getRegistries(codecs)
	if schema then return createNamed(schema) end
	return createDynamic(lookup)
end
