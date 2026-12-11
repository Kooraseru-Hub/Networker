--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const network = context.provider(context.name)
	const ping = if context.mixed then network.MixedPing else network.Ping
	const pong = if context.mixed then network.MixedPong else network.Pong
	if RunService:IsServer() then
		return {
			Send = function(player, value) pong.Fire(assert(player), context.makeValue(value)) end,
			Listen = function(callback) ping.On(context.onServer(callback)) end,
		}
	end
	return {
		Send = function(_, value) ping.Fire(context.makeValue(value)) end,
		Listen = function(callback) pong.On(context.onClient(callback)) end,
	}
end
