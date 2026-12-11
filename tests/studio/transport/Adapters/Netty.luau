--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const endpointName = context.endpointName
	const provider = context.provider
	const netty = provider(name).Netty
	if RunService:IsServer() then
		const server = netty.Server
		return {
			Send = function(player, value) server.FireClient(assert(player), endpointName, value) end,
			Listen = function(callback)
				server.RegisterEvent(endpointName, callback)
				server.Start()
			end,
		}
	end
	const client = netty.Client
	return {
		Send = function(_, value) client.FireServer(endpointName, value) end,
		Listen = function(callback)
			client.RegisterEvent(endpointName, function(value: number) callback(nil, value) end)
			client.Start()
		end,
	}
end
