--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "One-way delivery",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		if context.profile ~= "source" or not context.hasMixed then return {} end
		return {downstream = context.downstream()}
	end,
}
return benchmark
