-- The project API definitions omit the Studio-only playtest members.
type PlaytestService = {
	EditModeActive: boolean,
	ExecutePlayModeAsync: (PlaytestService, unknown) -> unknown,
}

const StudioTestService = (game:GetService("StudioTestService") :: unknown) :: PlaytestService

while not game:IsLoaded() or not StudioTestService.EditModeActive do
	task.wait()
end

-- Allow Studio to finish the initial edit-mode transition before requesting play.
task.wait(2)
StudioTestService:ExecutePlayModeAsync(nil)
