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
	const package = assert(Storage:FindFirstChild(name)) :: ModuleScript
	const networker = load(package)
	-- Equal-length names prevent both revisions claiming the same reliable endpoint.
	const endpointSuffix = if name == "NetworkerBase" then "-A" else "-B"
	const create = if useUnreliable then networker.UnreliableEvent else networker.Event
	const family = if useUnreliable then "TransportBenchmarkUnreliable" elseif mixed then "TransportBenchmarkMixed" else "TransportBenchmark"
	const endpoint = create(family .. endpointSuffix)
	return {
		Send = function(player: Player?, value: number)
			const payload = if mixed then mixedPayload(value) else value
			if player then endpoint:Send(player, payload) else endpoint:Send(payload, nil) end
		end,
		Listen = function(callback)
			endpoint:Connect(function(first: unknown, second: unknown)
				if typeof(first) == "Instance" and (first :: Instance):IsA("Player") then
					const value = readSequence(second, mixed)
					if value then callback(first :: Player, value) end
				else
					const value = readSequence(first, mixed)
					if value then callback(nil, value) end
				end
			end)
		end,
	}
end
