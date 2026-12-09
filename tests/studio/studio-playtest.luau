const StudioTestService = game:GetService("StudioTestService")

while not game:IsLoaded() or not StudioTestService.EditModeActive do
	task.wait()
end

-- Allow Studio to finish the initial edit-mode transition before requesting play.
task.wait(2)
StudioTestService:ExecutePlayModeAsync()
