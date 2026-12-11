--!strict

local Types = require(script.Parent.Parent.FanoutTypes)
const benchmark: Types.Definition = {
	Name = "concurrent",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {clientDriven = true}
	end,
}
return benchmark
