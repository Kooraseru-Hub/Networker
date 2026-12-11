--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Mixed records",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		if not context.hasMixed then return {} end
		return {mixedBursts = context.bursts("mixed"), mixedLoads = context.loads("mixed")}
	end,
}
return benchmark
