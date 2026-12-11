--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)

return function(context: Types.Context): Types.Wire
	const endpointName = context.endpointName
	const provider = context.provider
	const library = provider(name)
	library.start()
	const packet = library.definePacket({name = endpointName, schema = {sequence = library.Types.u32}})
	return {
		Send = function(player, value)
			const data = {sequence = value}
			if player then packet:fireClient(player, data) else packet:fireServer(data) end
		end,
		Listen = function(callback)
			packet:listen(function(data: {sequence: number}, player: Player?) callback(player, data.sequence) end)
		end,
	}
end
