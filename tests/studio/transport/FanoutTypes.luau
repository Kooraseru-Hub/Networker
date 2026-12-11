--!strict

local Runner = require(script.Parent.BenchmarkRunner)

export type Context = {
	broadcast: (number) -> number,
	personalized: (number) -> number,
	manyEndpoints: (number) -> number,
}
export type Definition = Runner.Benchmark<Context>
return {}
