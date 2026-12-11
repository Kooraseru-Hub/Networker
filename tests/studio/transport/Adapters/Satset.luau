--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
-- Satset has no buffer type in the pinned revision. Use its own
-- variable-length binary string field; restore the original buffer on receipt.
local started = false

return function(context: Types.Context): Types.Wire
	const library = context.provider(context.name)
	if not started then
		library.start()
		started = true
	end
	const types = library.Types
	const schema = if context.mixed then {sequence = types.u32, label = types.string16,
		active = types.bool, position = types.Vector3, data = types.string16} else {sequence = types.u32}
	const packet = library.definePacket({name = context.adapterName, schema = schema})
	return {
		Send = function(player, value)
			local payload: any = {sequence = value}
			if context.mixed then
				payload = context.mixedPayload(value)
				payload.data = buffer.tostring(payload.data)
			end
			if player then packet:fireClient(player, payload) else packet:fireServer(payload) end
		end,
		Listen = function(callback)
			packet:listen(function(payload: any, player: Player?)
				if not context.mixed then callback(player, payload.sequence); return end
				if type(payload.data) ~= "string" then return end
				payload.data = buffer.fromstring(payload.data)
				const value = context.readMixed(payload)
				if value then callback(player, value) end
			end)
		end,
	}
end
