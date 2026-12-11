--!strict

-- The runner owns connection state and measurement primitives; a workload
-- selects capabilities, calls those primitives and returns evidence fields.
export type Context = {
	profile: string,
	refinements: number,
	hasMixed: boolean,
	hasUnreliable: boolean,
	bursts: (string?) -> any,
	loads: (string?) -> any,
	refine: (any) -> any,
	downstream: () -> any,
}
local Runner = require(script.Parent.BenchmarkRunner)
export type Evidence = Runner.Evidence
export type Benchmark = Runner.Benchmark<Context>
return {}
