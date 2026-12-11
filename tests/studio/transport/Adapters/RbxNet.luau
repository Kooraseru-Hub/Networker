--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const adapterName = context.adapterName
	const provider = context.provider
	const makeValue = context.makeValue
	const onServer = context.onServer
	const onClient = context.onClient
	const net = provider(name)
	const endpoints = net.CreateDefinitions({
		[adapterName .. "Ping"] = net.Definitions.ClientToServerEvent(),
		[adapterName .. "Pong"] = net.Definitions.ServerToClientEvent(),
	})
	if RunService:IsServer() then
		const ping, pong = endpoints.Server:Get(adapterName .. "Ping"), endpoints.Server:Get(adapterName .. "Pong")
		return {
			Send = function(player, value) pong:SendToPlayer(assert(player), makeValue(value)) end,
			Listen = function(callback) ping:Connect(onServer(callback)) end,
		}
	end
	const ping, pong = endpoints.Client:Get(adapterName .. "Ping"), endpoints.Client:Get(adapterName .. "Pong")
	return {
		Send = function(_, value) ping:SendToServer(makeValue(value)) end,
		Listen = function(callback)
			pong:Connect(onClient(callback))
		end,
	}
end
