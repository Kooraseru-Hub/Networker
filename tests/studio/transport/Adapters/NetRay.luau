--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const mixed = context.mixed
	const adapterName = context.adapterName
	const provider = context.provider
	const mixedPayload = context.mixedPayload
	const readMixed = context.readMixed
	const library = provider(name)
	if RunService:IsServer() then
		const event = library:RegisterEvent(adapterName)
		return {
			Send = function(player, value) event:FireClient(assert(player), if mixed then mixedPayload(value) else {sequence = value}) end,
			Listen = function(callback)
				event:OnEvent(function(player: Player, data: {sequence: number})
					const value = if mixed then readMixed(data) else data.sequence
					if value then callback(player, value) end end)
			end,
		}
	end
	const event = assert(library:GetEvent(adapterName))
	return {
		Send = function(_, value) event:FireServer(if mixed then mixedPayload(value) else {sequence = value}) end,
		Listen = function(callback)
			event:OnEvent(function(data: {sequence: number})
				const value = if mixed then readMixed(data) else data.sequence
				if value then callback(nil, value) end end)
		end,
	}
end
