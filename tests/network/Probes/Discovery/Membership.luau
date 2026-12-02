--!strict

const Network = require("@game/ReplicatedStorage/Networker")
type Keys = keyof<typeof(Network)>
const reliable: Keys = "Event"
const unreliable: Keys = "UnreliableEvent"
const typesKey: Keys = "Types"

return function()
	return reliable, unreliable, typesKey
end
