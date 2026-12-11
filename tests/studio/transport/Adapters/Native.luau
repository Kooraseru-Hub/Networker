--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")

return function(context: Types.Context): Types.Wire
	const useUnreliable = context.useUnreliable
	const mixed = context.mixed
	const mixedPayload = context.mixedPayload
	const readSequence = context.readSequence
	const remoteName = if useUnreliable then "TransportBenchmarkNativeUnreliable" elseif mixed then "TransportBenchmarkNativeMixed" else "TransportBenchmarkNative"
	if RunService:IsServer() then
		const remote = if useUnreliable then Instance.new("UnreliableRemoteEvent") else Instance.new("RemoteEvent")
		remote.Name = remoteName
		remote.Parent = Storage
		const send = if remote:IsA("RemoteEvent")
			then function(player: Player?, value: number) remote:FireClient(assert(player), if mixed then mixedPayload(value) else value) end
			else function(player: Player?, value: number) remote:FireClient(assert(player), value) end
		return {
			Send = send,
			Listen = function(callback)
				remote.OnServerEvent:Connect(function(player: Player, value: unknown)
					const sequence = readSequence(value, mixed)
					if sequence then callback(player, sequence) end
				end)
			end,
		}
	end
	const remote = assert(Storage:WaitForChild(remoteName, 5))
	assert(remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent"), "native baseline has wrong remote type")
	const send = if remote:IsA("RemoteEvent")
		then function(_: Player?, value: number) remote:FireServer(if mixed then mixedPayload(value) else value) end
		else function(_: Player?, value: number) remote:FireServer(value) end
	return {
		Send = send,
		Listen = function(callback)
			remote.OnClientEvent:Connect(function(value: unknown)
				const sequence = readSequence(value, mixed)
				if sequence then callback(nil, sequence) end
			end)
		end,
	}
end
