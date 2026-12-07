-- source/Networker/Extensions/UnreliableEvent.luau
--!strict

const CreateEvent = require("@NetworkerInternal/Event")

--- Declares a unreliable event with optional configuration.
return function(name: string, configuration: CreateEvent.Configuration?): CreateEvent.Endpoint
	return CreateEvent(false, name, configuration)
end
