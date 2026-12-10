--!strict

const Storage = game:GetService("ReplicatedStorage")
const Workloads = require("./Workloads")

type Serializer = Workloads.Serializer
type Codecs = typeof(require("@game/ReplicatedStorage/Networker/Internal/Codecs"))
type Factory = typeof(require("@game/ReplicatedStorage/Networker/Internal/Serialization"))
const loadDynamic = require
type Schema = { [string]: unknown }
type WarpBuffer = {
	read Schema: {
		read f64: unknown,
		read vector3f32: unknown,
		read boolean: unknown,
		read struct: (Schema) -> unknown,
	},
	read createWriter: () -> unknown,
	read reset: (unknown) -> (),
	read compilePacker: (unknown) -> (unknown, unknown) -> (),
	read compileReader: (unknown) -> (buffer, number) -> (unknown, number),
	read build: (unknown) -> buffer,
}
type SatsetStruct = {
	read getSize: (unknown) -> number,
	read write: (buffer, number, unknown) -> (),
	read read: (buffer, number) -> unknown,
}
type Satset = {
	read Types: { read f64: unknown, read Vector3: unknown, read bool: unknown },
	read struct: (Schema) -> SatsetStruct,
}
const loadModule: (ModuleScript) -> unknown = require

--- Resolve a package from the ephemeral fixture without introducing a production dependency.
local function locate(parent: Instance, name: string): ModuleScript
	const moduleScript = parent:FindFirstChild(name)
	assert(moduleScript and moduleScript:IsA("ModuleScript"))
	return moduleScript
end

--- Use Warp's compiled explicit codec with reusable writer and independently owned output.
local function warp(root: Instance): Serializer
	const exported = loadModule(locate(root, "Warp"))
	assert(type(exported) == "table")
	const library = exported :: { [string]: unknown }
	assert(type(library.Buffer) == "table")
	const native = (library.Buffer :: unknown) :: WarpBuffer
	const schema = native.Schema.struct({
		Target = native.Schema.f64,
		Position = native.Schema.vector3f32,
		Alive = native.Schema.boolean,
	})
	const writer = native.createWriter()
	const pack = native.compilePacker(schema)
	const unpack = native.compileReader(schema)

	return table.freeze({
		Encode = function(value: unknown): buffer
			native.reset(writer)
			pack(writer, value)
			return native.build(writer)
		end,

		Decode = function(data: buffer): unknown
			const value, cursor = unpack(data, 0)
			assert(cursor == buffer.len(data))
			return value
		end,
	})
end

--- Use Satset's public struct codec with an independently allocated output buffer.
local function satset(root: Instance): Serializer
	const exported = loadModule(locate(root, "Satset"))
	assert(type(exported) == "table")
	const native = (exported :: unknown) :: Satset
	const schema = native.struct({
		Target = native.Types.f64,
		Position = native.Types.Vector3,
		Alive = native.Types.bool,
	})

	return table.freeze({
		Encode = function(value: unknown): buffer
			const data = buffer.create(schema.getSize(value))
			schema.write(data, 0, value)
			return data
		end,

		Decode = function(data: buffer): unknown
			return schema.read(data, 0)
		end,
	})
end

--- Use QuickNet's exact f64, Vector3 f32, and boolean codecs with owned output.
local function quickNet(root: Instance): Serializer
	const packageRoot = locate(root, "QuickNet")
	const enums = loadModule(locate(packageRoot, "Enums")) :: { read NumberF64: number, read Vector3F32: number, read Boolean: number }
	type Encode = (buffer, number, number, unknown) -> number
	type Decode = (buffer, number, number) -> (unknown, number)
	const serialize = loadModule(locate(packageRoot, "Serialize")) :: { read encode: { [number]: Encode }, read decode: { [number]: Decode } }
	const encodeNumber = serialize.encode[enums.NumberF64]
	const encodeVector = serialize.encode[enums.Vector3F32]
	const encodeBoolean = serialize.encode[enums.Boolean]
	const decodeNumber = serialize.decode[enums.NumberF64]
	const decodeVector = serialize.decode[enums.Vector3F32]
	const decodeBoolean = serialize.decode[enums.Boolean]

	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			const data = buffer.create(21)
			const first = encodeNumber(data, 0, enums.NumberF64, value.Target)
			const second = encodeVector(data, first, enums.Vector3F32, value.Position)
			encodeBoolean(data, first + second, enums.Boolean, value.Alive)
			return data
		end,
		Decode = function(data: buffer): unknown
			const target, first = decodeNumber(data, 0, enums.NumberF64)
			const position, second = decodeVector(data, first, enums.Vector3F32)
			const alive = decodeBoolean(data, first + second, enums.Boolean)
			return {Target = target, Position = position, Alive = alive}
		end,
	})
end

--- Compile VirtualNet's explicit object with the same field widths.
local function virtualNet(root: Instance): Serializer
	const packageRoot = locate(root, "VirtualNet")
	const schema = assert(packageRoot:FindFirstChild("Schema"))
	const wire = assert(packageRoot:FindFirstChild("Wire"))
	const types = loadModule(locate(schema, "Types")) :: { read object: ({ [string]: string }) -> unknown }
	const codec = loadModule(locate(wire, "Codec")) :: {
		read compile: (unknown) -> unknown,
		read encodeOne: (unknown, Workloads.Payload) -> buffer,
		read decodeOne: (unknown, buffer, number) -> unknown,
	}
	const object = assert(codec.compile(types.object({Target = "f64", Position = "vector3f32", Alive = "boolean8"})))
	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			return codec.encodeOne(object, value)
		end,
		Decode = function(data: buffer): unknown
			return codec.decodeOne(object, data, 0)
		end,
	})
end

--- Measure the released RoExpress stream schema at the same payload precision.
local function roExpress(root: Instance): Serializer
	const packageRoot = locate(root, "RoExpress")
	const stream = assert(packageRoot:FindFirstChild("Stream"))
	type Schema = {
		read Pack: (Schema, Workloads.Payload) -> buffer,
		read Unpack: (Schema, buffer) -> unknown,
	}
	const factory = loadModule(locate(stream, "Schema")) :: {read New: ({{string}}) -> Schema}
	const schema = factory.New({{"Target", "f64"}, {"Position", "Vector3"}, {"Alive", "bool"}})
	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			return schema:Pack(value)
		end,
		Decode = function(data: buffer): unknown
			return schema:Unpack(data)
		end,
	})
end

--- Use the upstream NetRay cursor and uncompressed fixed-width schema types.
local function netRay(root: Instance): Serializer
	const packageRoot = locate(root, "NetRay")
	const types = assert(packageRoot:FindFirstChild("Types"))
	type Cursor = { read Truncate: (Cursor) -> buffer, read Clear: (Cursor) -> () }
	type TypeCodec = { read Read: (Cursor) -> unknown, read Write: (Cursor, unknown) -> () }
	const cursor = loadModule(locate(types, "Cursor")) :: (buffer?) -> Cursor
	const target = loadModule(locate(types, "NumberF64")) :: TypeCodec
	const position = loadModule(locate(types, "Vector3F32")) :: TypeCodec
	const alive = loadModule(locate(types, "Boolean8")) :: TypeCodec
	const writer = cursor(buffer.create(21))
	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			writer:Clear()
			target.Write(writer, value.Target)
			position.Write(writer, value.Position)
			alive.Write(writer, value.Alive)
			return writer:Truncate()
		end,
		Decode = function(data: buffer): unknown
			const reader = cursor(data)
			return {Target = target.Read(reader), Position = position.Read(reader), Alive = alive.Read(reader)}
		end,
	})
end

--- Use the original ByteNet writer API with private backing storage.
local function byteNet(root: Instance, name: string): Serializer
	const packageRoot = locate(root, name)
	const types = assert(packageRoot:FindFirstChild("dataTypes"))
	const process = assert(packageRoot:FindFirstChild("process"))
	type Channel = { buff: buffer, cursor: number, size: number, references: { unknown } }
	const writer = loadModule(locate(process, "bufferWriter")) :: {
		read load: (Channel) -> (),
		read export: () -> Channel,
	}
	const struct = loadModule(locate(types, "struct")) :: ({ [string]: unknown }) -> {
		read write: (Workloads.Payload) -> (),
		read read: (buffer, number) -> (unknown, number),
	}
	const numberType = loadModule(locate(types, "float64")) :: () -> unknown
	const vectorType = loadModule(locate(types, "vec3")) :: () -> unknown
	const boolType = loadModule(locate(types, "bool")) :: () -> unknown
	const schema = struct({Target = numberType(), Position = vectorType(), Alive = boolType()})
	const channel: Channel = {buff = buffer.create(256), cursor = 0, size = 256, references = {}}
	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			channel.cursor = 0
			writer.load(channel)
			schema.write(value)
			const written = writer.export()
			const data = buffer.create(written.cursor)
			buffer.copy(data, 0, written.buff, 0, written.cursor)
			return data
		end,
		Decode = function(data: buffer): unknown
			const value, size = schema.read(data, 0)
			assert(size == buffer.len(data))
			return value
		end,
	})
end

--- Use Jolt's dynamic buffer API, including its writer and reader pools.
local function jolt(root: Instance): Serializer
	const packageRoot = locate(root, "Jolt")
	const utils = assert(packageRoot:FindFirstChild("Utils"))
	const buffers = loadModule(locate(utils, "Buffers")) :: {
		read CreateWriter: () -> unknown,
		read WriteAny: (unknown, Workloads.Payload) -> (),
		read Finalize: (unknown) -> (buffer, { Instance }?),
		read FreeWriter: (unknown) -> (),
		read CreateReader: (buffer) -> unknown,
		read ReadAny: (unknown) -> unknown,
		read FreeReader: (unknown) -> (),
	}

	return table.freeze({
		Encode = function(value: Workloads.Payload): buffer
			const writer = buffers.CreateWriter()
			buffers.WriteAny(writer, value)
			const data, references = buffers.Finalize(writer)
			buffers.FreeWriter(writer)
			assert(references == nil)
			return data
		end,
		Decode = function(data: buffer): unknown
			const reader = buffers.CreateReader(data)
			const value = buffers.ReadAny(reader)
			buffers.FreeReader(reader)
			return value
		end,
	})
end

--- Measure BitNet’s struct codec with its original packed boolean side channel.
local function bitNet(root: Instance): Serializer
	const packageRoot = locate(root, "BitNet")
	type WriteContext = { buffer: buffer, cursor: number, refCount: number }
	type ReadContext = { bools: buffer, amount: number, value: number }
	const bin = loadModule(locate(packageRoot, "bin")) :: {
		read new: () -> WriteContext,
		read flushBools: (WriteContext) -> (),
		read snapshot: (WriteContext) -> buffer,
		read snapshotBools: (WriteContext) -> buffer?,
		read flush: (WriteContext) -> (),
	}
	const codec = loadModule(locate(packageRoot, "codec")) :: { read types: {
		read f64: unknown, read vec3: unknown, read bool: unknown,
		read struct: ({ [string]: unknown }) -> {
			read size: number,
			read write: (buffer, number, Workloads.Payload, WriteContext) -> number,
			read read: (buffer, number, ReadContext) -> (unknown, number),
		},
	} }
	const types = codec.types
	const schema = types.struct({ Target = types.f64, Position = types.vec3, Alive = types.bool })
	const writer = bin.new()

	return table.freeze({
		HasSideChannel = true :: true,
		Encode = function(value: Workloads.Payload): (buffer, buffer?)
			writer.cursor = schema.write(writer.buffer, 0, value, writer)
			assert(writer.cursor == schema.size and writer.refCount == 0)
			bin.flushBools(writer)
			const data, bools = bin.snapshot(writer), bin.snapshotBools(writer)
			bin.flush(writer)
			return data, bools
		end,
		Decode = function(data: buffer, bools: buffer?): unknown
			const side = assert(bools)
			const context: ReadContext = {bools = side, amount = 0, value = 256}
			const value, offset = schema.read(data, 0, context)
			assert(offset == buffer.len(data) and context.amount == buffer.len(side))
			return value
		end,
	})
end

--- Compare exact decoded values and record the total bytes for each codec.
local function run(name: string, fixture: Instance?, trialCount: number?): boolean
	const factory: ((Instance) -> Serializer)? = if name == "Warp" then warp
		elseif name == "Satset" then satset
		elseif name == "QuickNet" then quickNet
		elseif name == "VirtualNet" then virtualNet
		elseif name == "NetRay" then netRay
		elseif name == "RoExpress" then roExpress
		elseif name == "Jolt" then jolt
		elseif name == "BitNet" then bitNet
		else nil
	const root = fixture or Storage
	const internal = locate(root, "Networker"):FindFirstChild("Internal")
	assert(internal)
	const codecs: Codecs = loadDynamic(locate(internal, "Codecs"))
	const create: Factory = loadDynamic(locate(internal, "Serialization"))
	const dynamic = name == "Jolt"
	const baseline = create(codecs, if dynamic then nil else { Target = codecs.f64, Position = codecs.vector3, Alive = codecs.boolean })
	local competitor: Serializer
	if name == "ByteNet" or name == "ByteNetMax" then
		competitor = byteNet(root, name)
	else
		assert(factory, "Unknown competitor fixture")
		competitor = factory(root)
	end
	const modes: { [string]: Serializer } = { Networker = baseline, Rival = competitor }

	for _, workloadName in Workloads.Names do
		for _, count in Workloads.Counts do
			const inputs = Workloads.Create(count, workloadName == "mixed")
			Workloads.Measure(baseline, inputs)
			Workloads.Measure(competitor, inputs)

			for trial = 1, trialCount or Workloads.Trials do
				const order: { string } = if trial % 2 == 0 then { "Rival", "Networker" } else { "Networker", "Rival" }
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = Workloads.Measure(modes[mode], inputs)
					assert(dynamic or bytes == count * 21)
					print(string.format("NETWORKER_CODEC %s %s %d %d %s %.9f %.9f %d", name, workloadName, count, trial, mode, encodeSeconds, decodeSeconds, bytes))
				end
				task.wait()
			end
		end
	end

	print("NETWORKER_CODEC COMPLETE " .. name)
	return true
end

return table.freeze({ Run = run })
