--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")

return function(context: Types.Context): Types.Wire
	const adapterName = context.adapterName
	const load = context.load
	const makeValue = context.makeValue
	const onServer = context.onServer
	const onClient = context.onClient
	const group = assert(Storage:FindFirstChild("RemoFixture"))
	const package = assert(group:FindFirstChild("Remo")) :: ModuleScript
	if RunService:IsServer() and not package:FindFirstChild("container") then
		const container = Instance.new("Configuration")
		container.Name = "container"
		container.Parent = package
	else
		assert(package:WaitForChild("container", 5), "Remo container did not replicate")
	end
	const Remo = load(package)
	const endpoint = Remo.createRemotes({[adapterName] = Remo.remote()})[adapterName]
	if RunService:IsServer() then
		return {
			Send = function(player, value) endpoint:fire(assert(player), makeValue(value)) end,
			Listen = function(callback) endpoint:connect(onServer(callback)) end,
		}
	end
	return {
		Send = function(_, value) endpoint:fire(makeValue(value)) end,
		Listen = function(callback)
			endpoint:connect(onClient(callback))
		end,
	}
end
