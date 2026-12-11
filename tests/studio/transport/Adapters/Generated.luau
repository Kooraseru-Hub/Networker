--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const provider = context.provider
	const network = provider(name)
	if RunService:IsServer() then
		return {
			Send = function(player, value) network.Pong.Fire(assert(player), value) end,
			Listen = function(callback) network.Ping.On(callback) end,
		}
	end
	return {
		Send = function(_, value) network.Ping.Fire(value) end,
		Listen = function(callback)
			network.Pong.On(function(value: number) callback(nil, value) end)
		end,
	}
end
