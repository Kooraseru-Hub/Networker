--!strict

export type Evidence = {[string]: any}
export type Benchmark<Context> = {
	Name: string,
	RequiresGameContext: boolean,
	Phase: string?,
	Run: (Context, Evidence) -> Evidence,
}

--- Waits for the complete fixture workload inventory before loading any definitions.
local function Discover(folder: Instance): {Benchmark<any>}
	const load: (ModuleScript) -> any = require
	const deadline = os.clock() + 30
	const inventory = folder:WaitForChild("BenchmarkInventory", math.max(0, deadline - os.clock()))
	assert(inventory and inventory:IsA("ModuleScript"), "Missing benchmark inventory in " .. folder:GetFullName())
	const expected: {string} = load(inventory)
	assert(#expected > 0, "Empty benchmark inventory in " .. folder:GetFullName())

	-- The client can receive the folder and its ModuleScripts on different frames.
	const modules: {ModuleScript} = {}
	for index, name in expected do
		const child = folder:WaitForChild(name, math.max(0, deadline - os.clock()))
		assert(child and child:IsA("ModuleScript"), "Missing benchmark module " .. name .. " in " .. folder:GetFullName())
		modules[index] = child
	end

	const benchmarks: {Benchmark<any>} = {}
	const names: {[string]: boolean} = {}
	for _, module in modules do
		const benchmark = load(module)
		assert(type(benchmark) == "table" and type(benchmark.Name) == "string"
			and #benchmark.Name > 0 and type(benchmark.Run) == "function"
			and type(benchmark.RequiresGameContext) == "boolean"
			and (benchmark.Phase == nil or type(benchmark.Phase) == "string"),
			"Invalid benchmark: " .. module.Name)
		assert(not names[benchmark.Name], "Duplicate benchmark: " .. benchmark.Name)
		names[benchmark.Name] = true
		table.insert(benchmarks, benchmark)
	end
	return benchmarks
end

local function Run(benchmarks: {Benchmark<any>}, context: any, evidence: Evidence, phase: string?)
	for _, benchmark in benchmarks do
		if benchmark.Phase ~= phase then continue end
		const result = benchmark.Run(context, evidence)
		assert(type(result) == "table", "Benchmark must return evidence: " .. benchmark.Name)
		for key, value in result do
			assert(type(key) == "string" and evidence[key] == nil, "Duplicate or invalid evidence field: " .. tostring(key))
			evidence[key] = value
		end
	end
end

return table.freeze({Discover = Discover, Run = Run})
