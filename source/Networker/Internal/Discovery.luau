-- source/Networker/Internal/Discovery.luau
--!strict

const loadModule: (ModuleScript) -> unknown = require

--- Loads and validates eligible direct child modules in deterministic order.
return function<T>(parent: Instance, validate: (unknown, string) -> T): { [string]: T }
	const children: { ModuleScript } = {}
	const names: { [string]: boolean } = {}

	for _, child in parent:GetChildren() do
		if not child:IsA("ModuleScript") then
			continue
		end

		if names[child.Name] then
			error(`Duplicate component "{child.Name}" in {parent:GetFullName()}`, 2)
		end

		names[child.Name] = true
		table.insert(children, child)
	end

	table.sort(children, function(left, right)
		return left.Name < right.Name
	end)

	const components: { [string]: T } = {}
	for _, child in children do
		const success, value = pcall(loadModule, child)
		if not success then
			error(`Failed to load {child:GetFullName()}: {value}`, 2)
		end

		components[child.Name] = validate(value, child.Name)
	end

	return table.freeze(components)
end
