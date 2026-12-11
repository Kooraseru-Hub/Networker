--!strict

local Runner = require(script.Parent.Parent.BenchmarkRunner)

type Context = {measure: () -> Runner.Evidence}
const benchmark: Runner.Benchmark<Context> = {
	Name = "Reliable RTT",
	RequiresGameContext = true,
	Phase = "rtt",
	Run = function(context, _evidence)
		return context.measure()
	end,
}
return benchmark
