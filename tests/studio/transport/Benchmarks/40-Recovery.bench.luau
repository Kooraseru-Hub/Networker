--!strict

local Types = require(script.Parent.Parent.TransportWorkloadTypes)

local benchmark: Types.Benchmark = {
	Name = "Recovery",
	RequiresGameContext = true,
	Run = function(context, _evidence)
		if context.profile ~= "source" then return {} end
		return {recoveryLoad = context.loads("recovery")[1]}
	end,
}
return benchmark
