--!strict

local Types = require(script.Parent.Parent.FanoutTypes)
const benchmark: Types.Definition = {
	Name = "personalized",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {offer = context.personalized, clientDriven = false}
	end,
}
return benchmark
