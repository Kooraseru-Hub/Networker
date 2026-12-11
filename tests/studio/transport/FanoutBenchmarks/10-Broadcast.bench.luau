--!strict

local Types = require(script.Parent.Parent.FanoutTypes)
const benchmark: Types.Definition = {
	Name = "broadcast",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {offer = context.broadcast, clientDriven = false}
	end,
}
return benchmark
