-- The project API definitions omit the Studio-only playtest members.
type PlaytestService = {
	ExecutePlayModeAsync: (PlaytestService, unknown) -> unknown,
}

const StudioTestService = (game:GetService("StudioTestService") :: unknown) :: PlaytestService

-- RunScript is invoked after the place loads. Give Studio's initial edit-mode transition time to settle.
print("NETWORKER_LAUNCH: requesting Studio playtest")
task.wait(3)

const ok, problem = pcall(function()
	StudioTestService:ExecutePlayModeAsync(nil)
end)
if not ok then
	warn("NETWORKER_LAUNCH_" .. "FAILED: " .. tostring(problem))
end
