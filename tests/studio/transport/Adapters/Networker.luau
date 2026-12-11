--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const Storage = game:GetService("ReplicatedStorage")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const useUnreliable = context.useUnreliable
	const mixed = context.mixed
	const load = context.load
	const mixedPayload = context.mixedPayload
	const readSequence = context.readSequence
	const moduleName, replacements = string.gsub(name, "Schema$", "")
	const named = replacements > 0
	const package = assert(Storage:FindFirstChild(moduleName)) :: ModuleScript
	const networker = load(package)

	-- Use distinct endpoint names of the same length across revisions and serializer modes.
	const sourceRevision = moduleName == "NetworkerBase"
	const endpointSuffix = if named then (if sourceRevision then "-C" else "-D") elseif sourceRevision then "-A" else "-B"
	const create = if useUnreliable then networker.UnreliableEvent else networker.Event
	const family = if useUnreliable then "TransportBenchmarkUnreliable" elseif mixed then "TransportBenchmarkMixed" else "TransportBenchmark"
	local config
	if named then
		const codecs = networker.Types
		const schema = if mixed then {
			sequence = codecs.u32,
			label = codecs.string,
			active = codecs.boolean,
			position = codecs.vector3,
			data = codecs.buffer,
		} else {sequence = codecs.u32}
		config = {Schema = schema}
	end
	const endpoint = create(family .. endpointSuffix, config)
	return {
		Send = function(player: Player?, value: number)
			const payload = if mixed then mixedPayload(value) elseif named then {sequence = value} else value
			if player then endpoint:Send(player, payload) else endpoint:Send(payload, nil) end
		end,
		Listen = function(callback)
			local function sequence(payload: unknown): number?
				if named and not mixed then
					if type(payload) ~= "table" then return nil end
					const record = payload :: { [string]: unknown }
					return readSequence(record.sequence)
				end
				return readSequence(payload, mixed)
			end
			endpoint:Connect(function(first: unknown, second: unknown)
				if typeof(first) == "Instance" and (first :: Instance):IsA("Player") then
					const value = sequence(second)
					if value then callback(first :: Player, value) end
				else
					const value = sequence(first)
					if value then callback(nil, value) end
				end
			end)
		end,
	}
end
