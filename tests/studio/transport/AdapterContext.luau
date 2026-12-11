--!strict

local Types = require(script.Parent.TransportAdapterTypes)
type Wire = Types.Wire
type MixedPayload = Types.MixedPayload
const Storage = game:GetService("ReplicatedStorage")
const RunService = game:GetService("RunService")
const load: (ModuleScript) -> any = require
local endpointName = "TransportBenchmark"

local function provider(name: string): any
	return load(assert(Storage:FindFirstChild(name)) :: ModuleScript)
end

const smallData, largeData = buffer.create(32), buffer.create(4096)
const banner = "networker-fixture"
for index = 0, buffer.len(largeData) - 1 do
	const value = (index * 37 + 19) % 251
	buffer.writeu8(largeData, index, value)
	if index < buffer.len(smallData) then buffer.writeu8(smallData, index, value) end
end

--- Share the generated payload bytes between sender and validation without allocating a second record.
local function mixedBuffer(sequence: number): buffer
	const offset = sequence % 100000
	return if offset >= 4000 and offset < 4004 then largeData else smallData
end

--- Construct identical typed values for the native and Networker mixed-payload lanes.
local function mixedPayload(sequence: number): MixedPayload
	return {sequence = sequence, label = banner, active = sequence % 2 == 0,
		position = Vector3.new(sequence % 256, 0.5, -2), data = mixedBuffer(sequence)}
end

--- Check every mixed record field and buffer byte before counting delivery.
local function readMixed(value: unknown): number?
	if type(value) ~= "table" then return nil end
	const record = value :: { [string]: unknown }
	const sequence = record.sequence
	if type(sequence) ~= "number" or sequence % 1 ~= 0 or sequence < 1 then return nil end
	const expected = mixedBuffer(sequence)
	const data = record.data
	if record.label ~= banner or record.active ~= (sequence % 2 == 0)
		or record.position ~= Vector3.new(sequence % 256, 0.5, -2)
		or typeof(data) ~= "buffer" or buffer.len(data) ~= buffer.len(expected) then return nil end
	for offset = 0, buffer.len(expected) - 4, 4 do
		if buffer.readu32(data, offset) ~= buffer.readu32(expected, offset) then return nil end
	end
	return sequence
end

--- Resolve transport sequence IDs without substituting either wire representation.
local function readSequence(value: unknown, mixed: boolean?): number?
	if mixed then return readMixed(value) end
	return if type(value) == "number" then value else nil
end

local function context(name: string, useUnreliable: boolean?, mixed: boolean?): Types.Context
	const adapterName = if mixed then endpointName .. "Mixed" else endpointName
	local function makeValue(value: number): number | MixedPayload
		return if mixed then mixedPayload(value) else value
	end
	local function onServer(callback: (Player?, number) -> ()): (Player, unknown) -> ()
		return function(player, value)
			const sequence = readSequence(value, mixed)
			if sequence then callback(player, sequence) end
		end
	end
	local function onClient(callback: (Player?, number) -> ()): (unknown) -> ()
		return function(value)
			const sequence = readSequence(value, mixed)
			if sequence then callback(nil, sequence) end
		end
	end

	--- Use the actual public event for both scalar and schema-defined records.
	local function remoteWire(event: any): Wire
		if RunService:IsServer() then
			return {
				Send = function(player, value) event:FireClient(assert(player), makeValue(value)) end,
				Listen = function(callback) event.OnServerEvent:Connect(onServer(callback)) end,
			}
		end
		return {
			Send = function(_, value) event:FireServer(makeValue(value)) end,
			Listen = function(callback) event.OnClientEvent:Connect(onClient(callback)) end,
		}
	end

	return {name = name, useUnreliable = useUnreliable, mixed = mixed, adapterName = adapterName,
		endpointName = endpointName, provider = provider, load = load, mixedPayload = mixedPayload,
		readMixed = readMixed, readSequence = readSequence, makeValue = makeValue,
		onServer = onServer, onClient = onClient, remoteWire = remoteWire}
end

return {context = context, provider = provider}
