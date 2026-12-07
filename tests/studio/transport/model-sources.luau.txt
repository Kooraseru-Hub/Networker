const fs = require("@lune/fs")
const process = require("@lune/process")
const roblox = require("@lune/roblox")
const serde = require("@lune/serde")

const roots = roblox.deserializeModel(fs.readFile(process.args[1]))
assert(#roots == 1 and roots[1]:IsA("ModuleScript"), "Expected one package ModuleScript")
const sources: { [string]: string } = {}

local function collect(instance, prefix: string)
	if instance:IsA("ModuleScript") then
		sources[prefix .. "init.luau"] = instance.Source
	else
		assert(instance:IsA("Folder"), "Unexpected instance in the package")
	end
	for _, child in instance:GetChildren() do
		assert(child.Name:match("^[%w_.@-]+$") and child.Name ~= "." and child.Name ~= "..", "Invalid module name")
		collect(child, prefix .. child.Name .. "/")
	end
end

collect(roots[1], "")
print(serde.encode("json", sources))
