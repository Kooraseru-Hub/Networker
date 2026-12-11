--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")

-- Stream requires all channels to be defined before the single Init call.
local channels: {scalar: any, mixed: any}? = nil
return function(context: Types.Context): Types.Wire
	if not channels then
		const package = assert(Storage:FindFirstChild("RoExpress")) :: ModuleScript
		if RunService:IsServer() then
			const reliable = Instance.new("RemoteEvent")
			reliable.Name = "RoExpressRemote"
			reliable.Parent = package
			const unreliable = Instance.new("UnreliableRemoteEvent")
			unreliable.Name = "RoExpressUnreliable"
			unreliable.Parent = package
		else
			assert(package:WaitForChild("RoExpressRemote", 5))
			assert(package:WaitForChild("RoExpressUnreliable", 5))
		end
		const stream = context.load(package)("Stream")
		const scalar = stream.Channel(context.endpointName, stream.Schema.New({{"sequence", "u32"}}), {reliable = true})
		-- The pinned Stream schema sizes variable fields as strings. Use its
		-- binary-safe string serializer rather than adding a custom codec.
		const rich = stream.Channel(context.endpointName .. "Mixed", stream.Schema.New({
			{"sequence", "u32"}, {"label", "string"}, {"active", "bool"}, {"position", "Vector3"}, {"data", "string"},
		}), {reliable = true})
		stream.Init()
		channels = {scalar = scalar, mixed = rich}
	end
	const pair = assert(channels)
	const channel = if context.mixed then pair.mixed else pair.scalar
	return {
		Send = function(player, value)
			local payload: any = {sequence = value}
			if context.mixed then
				payload = context.mixedPayload(value)
				payload.data = buffer.tostring(payload.data)
			end
			if player then channel:SendTo(player, payload) else channel:Send(payload) end
		end,
		Listen = function(callback)
			channel:On(function(payload: any, player: Player?)
				if not context.mixed then callback(player, payload.sequence); return end
				if type(payload.data) ~= "string" then return end
				payload.data = buffer.fromstring(payload.data)
				const value = context.readMixed(payload)
				if value then callback(player, value) end
			end)
		end,
	}
end
