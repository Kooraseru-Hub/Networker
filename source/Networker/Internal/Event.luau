-- source/Networker/Internal/Event.luau
--!strict

const ReplicatedStorage = game:GetService("ReplicatedStorage")
const RunService = game:GetService("RunService")
const Players = game:GetService("Players")

const Values = require("./Value")
const Codecs = require("./Codecs")
const ValidateCodec = require("./Codec")
const CreateSerializer = require("./Serialization")

type Value = Values.Value

export type Configuration = {
	Schema: { [string]: ValidateCodec.Codec }?,
}

export type Connection = {
	read Disconnect: (self: Connection) -> (),
}

export type Endpoint = {
	read Send: (self: Endpoint, first: Player | Value, second: Value) -> (),
	read SendAll: (self: Endpoint, payload: Value) -> (),
	read SendExcept: (self: Endpoint, player: Player, payload: Value) -> (),
	read SendList: (self: Endpoint, players: { Player }, payload: Value) -> (),
	read Connect: (self: Endpoint, callback: (Player | Value, Value?) -> ()) -> Connection,
}

type Receiver = (Player?, buffer) -> ()
type Remote = RemoteEvent | UnreliableRemoteEvent
type Lane = {
	Remote: Remote,
	Receivers: { [string]: Receiver },
}

const server = RunService:IsServer()
const lanes: { [string]: Lane } = {}
const reliableEndpoints: { [string]: Endpoint } = {}
const unreliableEndpoints: { [string]: Endpoint } = {}

--- Resolves a transport lane only when a corresponding endpoint is constructed.
local function getLane(reliable: boolean): Lane
	const name = if reliable then "Reliable" else "Unreliable"
	const existing = lanes[name]
	if existing then return existing end

	local folder = ReplicatedStorage:FindFirstChild("NetworkerTransport")

	-- The server owns transport creation; clients wait for the replicated folder.
	if not folder then
		if server then
			const created = Instance.new("Folder")
			created.Name = "NetworkerTransport"
			created.Parent = ReplicatedStorage
			folder = created
		else
			folder = ReplicatedStorage:WaitForChild("NetworkerTransport")
		end
	end

	-- Reject a conflicting instance before resolving the delivery lane.
	if not folder or not folder:IsA("Folder") then error("Invalid NetworkerTransport folder", 2) end

	local remote = folder:FindFirstChild(name)

	-- Create only the remote required by this endpoint's delivery guarantee.
	if not remote then
		if server then
			const created = if reliable then Instance.new("RemoteEvent") else Instance.new("UnreliableRemoteEvent")
			created.Name = name
			created.Parent = folder
			remote = created
		else
			remote = folder:WaitForChild(name)
		end
	end

	-- Verify the replicated instance implements the requested delivery guarantee.
	if not remote or (not remote:IsA("RemoteEvent") and not remote:IsA("UnreliableRemoteEvent")) then
		error(`Invalid transport lane "{name}"`, 2)
	end
	if remote:IsA("RemoteEvent") ~= reliable then error("Transport reliability mismatch", 2) end

	const receivers: { [string]: Receiver } = {}
	const lane: Lane = { Remote = remote, Receivers = receivers }
	lanes[name] = lane

	-- Reject unsolicited names and malformed argument shapes before decoding.
	if server then
		remote.OnServerEvent:Connect(function(player: Player, endpoint, payload)
			if type(endpoint) ~= "string" or type(payload) ~= "buffer" then return end
			const receive = receivers[endpoint]
			if receive then receive(player, payload) end
		end)
	else
		remote.OnClientEvent:Connect(function(endpoint, payload)
			if type(endpoint) ~= "string" or type(payload) ~= "buffer" then return end
			const receive = receivers[endpoint]
			if receive then receive(nil, payload) end
		end)
	end

	return lane
end

--- Binds a concrete remote and endpoint name outside the send path.
local function bindTransport(remote: Remote, name: string)
	if remote:IsA("RemoteEvent") then
		const reliable = remote
		return {
			ToClient = function(player: Player, data: buffer) reliable:FireClient(player, name, data) end,
			ToServer = function(data: buffer) reliable:FireServer(name, data) end,
			ToAll = function(data: buffer) reliable:FireAllClients(name, data) end,
		}
	end

	const unreliable = remote
	return {
		ToClient = function(player: Player, data: buffer) unreliable:FireClient(player, name, data) end,
		ToServer = function(data: buffer) unreliable:FireServer(name, data) end,
		ToAll = function(data: buffer) unreliable:FireAllClients(name, data) end,
	}
end

--- Rejects SendAll outside the server realm.
local function rejectSendAll(): ()
	error("SendAll is server-only", 2)
end

--- Rejects SendExcept outside the server realm.
local function rejectSendExcept(): ()
	error("SendExcept is server-only", 2)
end

--- Rejects SendList outside the server realm.
local function rejectSendList(): ()
	error("SendList is server-only", 2)
end

--- Constructs an endpoint with a single serializer and the requested delivery guarantee.
return function(reliable: boolean, name: string, configuration: Configuration?): Endpoint
	const nameLength = #name
	if nameLength == 0 or nameLength > 128 then error("Expected an endpoint name of 1–128 bytes", 2) end
	const endpoints = if reliable then reliableEndpoints else unreliableEndpoints
	if endpoints[name] then error(`Endpoint "{name}" is already declared`, 2) end

	const serializer = CreateSerializer(Codecs, if configuration then configuration.Schema else nil)
	const lane = getLane(reliable)
	const remote = lane.Remote

	const transport = bindTransport(remote, name)
	const callbacks: { [Connection]: (Player | Value, Value?) -> () } = {}
	const budget = 900 - nameLength

	--- Serializes one payload and enforces the unreliable byte budget.
	local function encode(payload: Value): buffer
		const data = serializer.Encode(payload)
		if not reliable and buffer.len(data) > budget then
			error("Unreliable payload exceeds Networker's conservative byte budget", 2)
		end
		return data
	end

	--- Delivers decoded payloads asynchronously with the existing callback arguments.
	lane.Receivers[name] = function(player: Player?, payload: buffer)
		if next(callbacks) == nil then return end
		if not reliable and buffer.len(payload) > budget then return end
		const ok, value = pcall(serializer.Decode, payload)
		if not ok then return end

		const first = player or value
		const second = if player then value else nil
		for _, callback in callbacks do
			task.spawn(callback, first, second)
		end
	end

	--- Sends from the client or server using the realm-specific payload arguments.
	const send = if server
		then function(_: Endpoint, first: Player | Value, second: Value): ()
			if type(first) == "table" or typeof(first) ~= "Instance" or not first:IsA("Player") then
				error("Server Send requires a Player followed by the payload", 2)
			end
			transport.ToClient(first, encode(second))
		end
		else function(_: Endpoint, first: Player | Value): ()
			if typeof(first) == "Instance" then error("Cannot encode an Instance", 2) end
			transport.ToServer(encode(first))
		end

	--- Broadcasts one encoded payload to every connected player.
	local function sendAll(_: Endpoint, payload: Value): ()
		transport.ToAll(encode(payload))
	end

	--- Sends one encoded payload to all players except the specified player.
	local function sendExcept(_: Endpoint, player: Player, payload: Value): ()
		const data = encode(payload)
		for _, recipient in Players:GetPlayers() do
			if recipient ~= player then transport.ToClient(recipient, data) end
		end
	end

	--- Sends one encoded payload to the supplied list of players.
	local function sendList(_: Endpoint, players: { Player }, payload: Value): ()
		const data = encode(payload)
		for _, player in players do
			transport.ToClient(player, data)
		end
	end

	local function disconnect(connection: Connection): ()
		callbacks[connection] = nil
	end

	--- Subscribes a callback and returns an independently disconnectable handle.
	local function connect(_: Endpoint, callback: (Player | Value, Value?) -> ()): Connection
		const connection: Connection = table.freeze({
			Disconnect = disconnect,
		})
		callbacks[connection] = callback
		return connection
	end

	const endpoint: Endpoint = table.freeze({
		Send = send,
		SendAll = if server then sendAll else rejectSendAll,
		SendExcept = if server then sendExcept else rejectSendExcept,
		SendList = if server then sendList else rejectSendList,
		Connect = connect,
	})
	endpoints[name] = endpoint
	return endpoint
end
