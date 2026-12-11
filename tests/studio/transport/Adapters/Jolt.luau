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
	const jolt = provider(name)
	if RunService:IsServer() then
		const channel = jolt.Server(adapterName)
		return {
			Send = function(player, value) channel:Fire(assert(player), makeValue(value)) end,
			Listen = function(callback) channel:Connect(onServer(callback)) end,
		}
	end
	const channel = jolt.Client(adapterName)
	return {
		Send = function(_, value) channel:Fire(makeValue(value)) end,
		Listen = function(callback) channel:Connect(onClient(callback)) end,
	}
end
