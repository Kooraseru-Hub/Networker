--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Reliable load",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {loads = context.loads(nil)}
	end,
}
return benchmark
