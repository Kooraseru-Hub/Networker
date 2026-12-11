--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

-- Netty fixes its event IDs at Start(). Register both lanes before starting.
local lanes: {[string]: (Player?, unknown) -> ()} = {}
local initialized = false

return function(context: Types.Context): Types.Wire
	const netty = context.provider(context.name).Netty
	const server = RunService:IsServer()
	const side = if server then netty.Server else netty.Client
	if not initialized then
		for _, id in {context.endpointName, context.endpointName .. "Mixed"} do
			if server then
				side.RegisterEvent(id, function(player: Player, value: unknown)
					const callback = lanes[id]
					if callback then callback(player, value) end
				end)
			else
				side.RegisterEvent(id, function(value: unknown)
					const callback = lanes[id]
					if callback then callback(nil, value) end
				end)
			end
		end
		side.Start()
		initialized = true
	end
	return {
		Send = function(player, value)
			const payload = context.makeValue(value)
			if server then side.FireClient(assert(player), context.adapterName, payload)
			else side.FireServer(context.adapterName, payload) end
		end,
		Listen = function(callback)
			lanes[context.adapterName] = function(player, payload)
				const sequence = context.readSequence(payload, context.mixed)
				if sequence then callback(player, sequence) end
			end
		end,
	}
end
