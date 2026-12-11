--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const packet = context.provider(context.name)
	-- Any is Packet's own dynamic codec for the buffer field, not an
	-- externally serialized blob. The other fields retain fixed schemas.
	const schema = if context.mixed then {sequence = packet.NumberU32, label = packet.String,
		active = packet.Boolean8, position = packet.Vector3F32, data = packet.Any} else packet.NumberU32
	const endpoint = packet(context.adapterName, schema)
	if RunService:IsServer() then
		return {
			Send = function(player, value) endpoint:FireClient(assert(player), context.makeValue(value)) end,
			Listen = function(callback) endpoint.OnServerEvent:Connect(context.onServer(callback)) end,
		}
	end
	return {
		Send = function(_, value) endpoint:Fire(context.makeValue(value)) end,
		Listen = function(callback) endpoint.OnClientEvent:Connect(context.onClient(callback)) end,
	}
end
