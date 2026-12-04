-- source/Networker/init.luau
--!strict

const Discover = require("@self/Internal/Discovery")
const Codecs = require("@self/Internal/Codecs")
const Values = require("@self/Internal/Value")
const ValidateCodec = require("@self/Internal/Codec")
const CreateEvent = require("@self/Internal/Event")

export type Value = Values.Value
export type PayloadTable = Values.Table
export type EventConfiguration = CreateEvent.Configuration
export type EventEndpoint = CreateEvent.Endpoint
export type Codec = ValidateCodec.Codec
export type Extension = (string, EventConfiguration?) -> EventEndpoint

type CodecMap = { [string]: Codec }

export type API = {
	read Event: Extension,
	read UnreliableEvent: Extension,
	read Types: CodecMap,
	read [string]: Extension | CodecMap,
}

--- Validates the callable boundary of an installed event extension.
local function validate(value: Extension, name: string): Extension
	if name == "Types" then error("Types is reserved", 2) end
	if type(value) ~= "function" then error(`Extension "{name}" must return a function`, 2) end
	-- The analyzer cannot resolve heterogeneous dynamically required exports.
	return value
end

const extensions = Discover(script.Extensions, validate)
const event, unreliableEvent = extensions.Event, extensions.UnreliableEvent
if not event or not unreliableEvent then error("Missing a built-in Networker extension", 2) end
const api = {
	Event = event,
	UnreliableEvent = unreliableEvent,
	Types = Codecs,
}

-- Include optional installed extensions while retaining typed built-in members.
for name, extension in extensions do
	api[name] = extension
end

-- Runtime membership has been checked against the same owning directories.
return table.freeze(api)
