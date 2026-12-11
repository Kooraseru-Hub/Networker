--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Unreliable delivery",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		if not context.hasUnreliable then return {} end
		return {unreliable = context.bursts("unreliable"), unreliableLoads = context.loads("unreliable")}
	end,
}
return benchmark
