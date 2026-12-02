--!strict

const Codecs = require("@game/ReplicatedStorage/Networker/Internal/Codecs")
const CreateSerializer = require("@game/ReplicatedStorage/Networker/Internal/Serialization")

type Serializer = CreateSerializer.Serializer
const Workloads = require("./Workloads")

--- Measures matching precision and semantics, rotating mode order each trial.
local function run(): boolean
	const dynamic = CreateSerializer(Codecs)
	const explicit = CreateSerializer(Codecs, {
		Target = Codecs.f64,
		Position = Codecs.vector3,
		Alive = Codecs.boolean,
	})
	const modes: { [string]: Serializer } = { dynamic = dynamic, explicit = explicit }

	for _, workloadName in Workloads.Names do
		for _, count in Workloads.Counts do
			const inputs = Workloads.Create(count, workloadName == "mixed")
			Workloads.Measure(dynamic, inputs)
			Workloads.Measure(explicit, inputs)

			for trial = 1, Workloads.Trials do
				const order: { string } = if trial % 2 == 0 then { "explicit", "dynamic" } else { "dynamic", "explicit" }
				for _, mode in order do
					const encodeSeconds, decodeSeconds, bytes = Workloads.Measure(modes[mode], inputs)
					print(string.format("NETWORKER_SERIALIZATION %s %d %d %s %.9f %.9f %d", workloadName, count, trial, mode, encodeSeconds, decodeSeconds, bytes))
				end
				task.wait()
			end
		end
	end

	print("NETWORKER_SERIALIZATION COMPLETE")
	return true
end

return table.freeze({ Run = run })
