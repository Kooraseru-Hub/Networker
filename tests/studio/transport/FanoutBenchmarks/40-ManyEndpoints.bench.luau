--!strict

local Types = require(script.Parent.Parent.FanoutTypes)
const benchmark: Types.Definition = {
	Name = "many-endpoints",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {offer = context.manyEndpoints, clientDriven = false}
	end,
}
return benchmark
