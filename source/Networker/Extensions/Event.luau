-- source/Networker/Extensions/Event.luau
--!strict

const CreateEvent = require("@NetworkerInternal/Event")

--- Declares a reliable event with optional configuration.
return function(name: string, configuration: CreateEvent.Configuration?): CreateEvent.Endpoint
	return CreateEvent(true, name, configuration)
end
