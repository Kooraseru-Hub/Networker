--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Reliable bursts",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		return {bursts = context.bursts(nil)}
	end,
}
return benchmark
