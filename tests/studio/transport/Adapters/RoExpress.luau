--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")

return function(context: Types.Context): Types.Wire
	const load = context.load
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
	const RoExpress = load(package)
	const stream = RoExpress("Stream")
	const channel = stream.Channel("TransportBenchmark", stream.Schema.New({{"sequence", "u32"}}),
		{reliable = true})
	stream.Init()
	return {
		Send = function(player, value)
			const payload = {sequence = value}
			if player then channel:SendTo(player, payload) else channel:Send(payload) end
		end,
		Listen = function(callback)
			channel:On(function(payload: {sequence: number}, player: Player?)
				callback(player, payload.sequence)
			end)
		end,
	}
end
