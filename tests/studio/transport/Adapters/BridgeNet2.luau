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
	const bridge = provider(name).ReferenceBridge(adapterName)
	if RunService:IsServer() then
		return {
			Send = function(player, value) bridge:Fire(assert(player), makeValue(value)) end,
			Listen = function(callback) bridge:Connect(onServer(callback)) end,
		}
	end
	return {
		Send = function(_, value) bridge:Fire(makeValue(value)) end,
		Listen = function(callback)
			bridge:Connect(onClient(callback))
		end,
	}
end
