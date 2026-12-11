--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)

return function(context: Types.Context): Types.Wire
	const name = context.name
	const mixed = context.mixed
	const adapterName = context.adapterName
	const provider = context.provider
	const readSequence = context.readSequence
	const makeValue = context.makeValue
	const library = provider(name)
	const namespace = library.defineNamespace(adapterName, function()
		const schema = if mixed then library.struct({sequence = library.uint32, label = library.string,
			active = library.bool, position = library.vec3, data = library.buff}) else library.uint32
		const packets = {Echo = library.definePacket({value = schema, reliabilityType = "reliable"})}
		return if name == "ByteNetMax" then {packets = packets} else packets
	end)
	const packet = assert(if name == "ByteNetMax" then namespace.packets.Echo else namespace.Echo)
	return {
		Send = function(player, value)
			const payload = makeValue(value)
			if player then packet.sendTo(payload, player) else packet.send(payload) end
		end,
		Listen = function(callback)
			packet.listen(function(payload: unknown, player: Player?)
				const value = readSequence(payload, mixed)
				if value then callback(player, value) end
			end)
		end,
	}
end
