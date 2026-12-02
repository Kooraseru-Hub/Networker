-- source/Networker/init.luau
--!strict

const Discover = require("@self/Internal/Discovery")
const Codecs = require("@self/Internal/Codecs")
const ValidateCodec = require("@self/Internal/Codec")
const CreateEvent = require("@self/Internal/Event")

export type EventConfiguration = CreateEvent.Configuration
export type EventEndpoint = CreateEvent.Endpoint
export type Codec = ValidateCodec.Codec
export type Extension = (string, EventConfiguration?) -> EventEndpoint

--- Derives read-only API membership from analyzer-visible child ModuleScripts.
type function Members(parent, class, value)
	const result = types.newtable()
	if not parent:is("extern") then
		error("Expected an analyzer-visible Instance")
	end

	-- Only analyzer-visible ModuleScript children contribute to the public API.
	for key, property in parent:properties() do
		if not key:is("singleton") or key:value() == "Parent" then
			continue
		end

		local current = property.read
		while current and current:is("extern") do
			if current == class then
				result:setreadproperty(key, value)
				break
			end
			current = current:readparent()
		end
	end

	return result
end

export type API = Members<typeof(script.Extensions), ModuleScript, Extension> & {
	read Types: Members<typeof(script.Types), ModuleScript, Codec>,
}

--- Validates the callable boundary of an installed event extension.
local function validate(value: unknown, name: string): Extension
	if name == "Types" then error("Types is reserved", 2) end
	if type(value) ~= "function" then error(`Extension "{name}" must return a function`, 2) end
	-- The analyzer cannot resolve heterogeneous dynamically required exports.
	return value :: Extension
end

const extensions = Discover(script.Extensions, validate)
const api: { [string]: unknown } = { Types = Codecs }
for name, extension in extensions do
	api[name] = extension
end

-- Runtime membership has been checked against the same owning directories.
return (table.freeze(api) :: unknown) :: API
