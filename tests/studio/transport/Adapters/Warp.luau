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
	const library = provider(name)
	if RunService:IsServer() then
		const server = library.Server()
		server.reg_namespaces({adapterName})
		return {
			Send = function(player, value) server.Fire(adapterName, true, assert(player), makeValue(value)) end,
			Listen = function(callback) server.Connect(adapterName, onServer(callback)) end,
		}
	end
	const client = library.Client()
	client.awaitReady()
	return {
		Send = function(_, value) client.Fire(adapterName, true, makeValue(value)) end,
		Listen = function(callback)
			const connection = client.Connect(adapterName, onClient(callback))
			assert(connection.Connected, "Warp benchmark endpoint did not replicate")
		end,
	}
end
