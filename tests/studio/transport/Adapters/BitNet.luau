--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)

-- Event IDs must be declared in the same order on both peers.
local bitNetEvents: {scalar: any, mixed: any}? = nil

return function(context: Types.Context): Types.Wire
	const name = context.name
	const mixed = context.mixed
	const provider = context.provider
	const remoteWire = context.remoteWire
	if not bitNetEvents then
		const bitnet = provider(name)({})
		const types = bitnet.types
		const scalar = bitnet.event({Args = types.tuple(types.u32)})
		const record = types.struct({sequence = types.u32, label = types.string,
			active = types.bool, position = types.vec3, data = types.buffer})
		const rich = bitnet.event({Args = types.tuple(record)})
		bitNetEvents = {scalar = scalar, mixed = rich}
	end
	const events = assert(bitNetEvents)
	return remoteWire(if mixed then events.mixed else events.scalar)
end
