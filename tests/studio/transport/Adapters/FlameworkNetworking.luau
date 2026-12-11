--!strict

local Types = require(script.Parent.Parent.TransportAdapterTypes)
const RunService = game:GetService("RunService")

return function(context: Types.Context): Types.Wire
	const name = context.name
	const mixed = context.mixed
	const adapterName = context.adapterName
	const provider = context.provider
	const readSequence = context.readSequence
	const makeValue = context.makeValue
	const onServer = context.onServer
	const onClient = context.onClient
	const server = RunService:IsServer()
	const incoming, outgoing = if server then "Ping" else "Pong", if server then "Pong" else "Ping"
	const event = provider(name)("NetworkerBenchmarkFlamework" .. adapterName)
	const function isU32(value: unknown): boolean
		const sequence = readSequence(value, mixed)
		return sequence ~= nil and sequence >= 0 and sequence <= 4294967295 and sequence % 1 == 0
	end
	const metadata = {
		incomingIds = {incoming}, outgoingIds = {outgoing}, namespaceIds = {},
		incomingUnreliable = {}, outgoingUnreliable = {},
		incoming = {[incoming] = {{isU32}}}, namespaces = {},
	}
	if server then
		const handler = event:createServer({}, metadata)
		return {
			Send = function(player, value) handler.Pong:fire(assert(player), makeValue(value)) end,
			Listen = function(callback) handler.Ping:connect(onServer(callback)) end,
		}
	end
	const handler = event:createClient({}, metadata)
	return {
		Send = function(_, value) handler.Ping:fire(makeValue(value)) end,
		Listen = function(callback)
			handler.Pong:connect(onClient(callback))
		end,
	}
end
