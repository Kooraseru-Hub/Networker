--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)

return function(context: Types.Context): Types.Wire
	const name = context.name
	const mixed = context.mixed
	const adapterName = context.adapterName
	const provider = context.provider
	const remoteWire = context.remoteWire
	const quick = provider(name)
	const data = quick.Data
	const schema = if mixed then {sequence = data.NumberU32, label = data.String,
		active = data.Boolean, position = data.Vector3F32, data = data.Buffer} else data.NumberU32
	return remoteWire(quick:register(adapterName, schema))
end
