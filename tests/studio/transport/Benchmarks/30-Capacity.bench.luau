--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Adaptive capacity",
	RequiresGameContext = true,
	Run = function(context, evidence)
		if context.refinements == 0 then return {} end
		return {refinements = context.refine(assert(evidence.loads))}
	end,
}
return benchmark
