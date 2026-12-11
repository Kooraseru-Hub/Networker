--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const endpointName = context.endpointName
	const provider = context.provider
	const packet = provider(name)
	const endpoint = packet(endpointName, packet.NumberU32)
	if RunService:IsServer() then
		return {
			Send = function(player, value) endpoint:FireClient(assert(player), value) end,
			Listen = function(callback) endpoint.OnServerEvent:Connect(callback) end,
		}
	end
	return {
		Send = function(_, value) endpoint:Fire(value) end,
		Listen = function(callback)
			endpoint.OnClientEvent:Connect(function(value: number) callback(nil, value) end)
		end,
	}
end
