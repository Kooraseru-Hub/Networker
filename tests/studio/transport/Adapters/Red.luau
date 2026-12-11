--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")
const Storage = game:GetService("ReplicatedStorage")

return function(context: Types.Context): Types.Wire
	const mixed = context.mixed
	const adapterName = context.adapterName
	const load = context.load
	const readSequence = context.readSequence
	const makeValue = context.makeValue
	const onServer = context.onServer
	const onClient = context.onClient
	-- Red's public Event API carries the same numeric payload as Networker.
	const group = assert(Storage:FindFirstChild("RedFixture"))
	const Red = load(assert(group:FindFirstChild("Red")) :: ModuleScript)
	const event = Red.Event(adapterName, function(value: unknown): unknown
		assert(readSequence(value, mixed) ~= nil)
		return value
	end)
	if RunService:IsServer() then
		const endpoint = event:Server()
		return {
			Send = function(player, value) endpoint:Fire(assert(player), makeValue(value)) end,
			Listen = function(callback) endpoint:On(onServer(callback)) end,
		}
	end

	const endpoint = event:Client()
	return {
		Send = function(_, value) endpoint:Fire(makeValue(value)) end,
		Listen = function(callback)
			endpoint:On(onClient(callback))
		end,
	}
end
