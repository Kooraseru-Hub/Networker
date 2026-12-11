--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const library = context.provider(context.name)
	const schema = if context.mixed then {sequence = "u32", label = "string", active = "bool",
		position = "vec3", data = "buffer"} else "u32"
	const packet = library.packet(context.adapterName, schema, {lane = "reliable"})
	if RunService:IsServer() then
		return {
			Send = function(player, value) packet.send(assert(player), context.makeValue(value)) end,
			Listen = function(callback) packet.on(context.onServer(callback)) end,
		}
	end
	return {
		Send = function(_, value) packet.send(context.makeValue(value)) end,
		Listen = function(callback) packet.on(context.onClient(callback)) end,
	}
end
