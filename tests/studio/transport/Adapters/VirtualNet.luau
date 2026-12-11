--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const endpointName = context.endpointName
	const provider = context.provider
	const library = provider(name)
	const packet = library.packet(endpointName, "u32", {lane = "reliable"})
	if RunService:IsServer() then
		return {
			Send = function(player, value) packet.send(assert(player), value) end,
			Listen = function(callback) packet.on(callback) end,
		}
	end
	return {
		Send = function(_, value) packet.send(value) end,
		Listen = function(callback)
			packet.on(function(value: number) callback(nil, value) end)
		end,
	}
end
