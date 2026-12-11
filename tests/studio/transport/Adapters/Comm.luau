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
	const fixture = assert(Storage:FindFirstChild("CommFixture"))
	const Comm = load(assert(fixture:FindFirstChild("Comm")) :: ModuleScript)
	if RunService:IsServer() then
		const comm = Comm.ServerComm.new(fixture, adapterName)
		const signal = comm:CreateSignal("Echo")
		return {
			Send = function(player, value) signal:Fire(assert(player), makeValue(value)) end,
			Listen = function(callback) signal:Connect(onServer(callback)) end,
		}
	end
	const comm = Comm.ClientComm.new(fixture, false, adapterName)
	const signal = comm:GetSignal("Echo")
	return {
		Send = function(_, value) signal:Fire(makeValue(value)) end,
		Listen = function(callback)
			signal:Connect(onClient(callback))
		end,
	}
end
