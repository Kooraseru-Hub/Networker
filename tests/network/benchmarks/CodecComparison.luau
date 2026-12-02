--!strict

const Storage = game:GetService("ReplicatedStorage")
const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")
const Workloads = require("./Workloads")

type Serializer = CreateSerializer.Serializer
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
local function load(name: string): unknown
	const moduleScript = Storage:FindFirstChild(name)
	assert(moduleScript and moduleScript:IsA("ModuleScript"))
	return loadModule(moduleScript)
end

--- Use Warp's compiled explicit codec with reusable writer and independently owned output.
local function warp(): Serializer
	const exported = load("Warp")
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
local function satset(): Serializer
	const exported = load("Satset")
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

--- Compare owned payloads at identical numeric precision and size, never transport throughput.
local function run(name: string): boolean
	const factory = if name == "Warp" then warp elseif name == "Satset" then satset else nil
	assert(factory)
	const baseline = CreateSerializer(Codecs, { Target = Codecs.f64, Position = Codecs.vector3, Alive = Codecs.boolean })
	const competitor = factory()
	const modes: { [string]: Serializer } = { Networker = baseline, Rival = competitor }

	for _, workloadName in Workloads.Names do
		for _, count in Workloads.Counts do
			const inputs = Workloads.Create(count, workloadName == "mixed")
			Workloads.Measure(baseline, inputs)
			Workloads.Measure(competitor, inputs)

			for trial = 1, Workloads.Trials do
				const order: { string } = if trial % 2 == 0 then { "Rival", "Networker" } else { "Networker", "Rival" }
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = Workloads.Measure(modes[mode], inputs)
					assert(bytes == count * 21)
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
