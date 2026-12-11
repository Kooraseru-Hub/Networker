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
export type Evidence = {[string]: any}
export type Benchmark = {
	Name: string,
	RequiresGameContext: boolean,
	Run: (Context, Evidence) -> Evidence,
}
return {}
