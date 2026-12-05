# Networker PR benchmarks

The same-repository PR needs green `CI Required` and `Code Warnings` checks for its exact head. The accepted PR Follow-up checks the effective GitHub role: authors with at least Triage qualify automatically; an eligible non-author reviewer can approve that exact head. Manual → `pr-benchmark` requires Write or higher for the dispatcher and any rerun actor. Supply the open PR number and exact candidate SHA when dispatching from `source`.

The benchmark uses the existing repository-scoped access to the organization Roblox key and Networker's dedicated saved Roblox version. There is no PR benchmark environment or environment reviewer setup. It reads the harness from accepted source, fetches candidate Git objects without checking them out or running their tooling on Actions, and pairs both workloads in each Roblox task. Workflow, configuration, CI dependency and harness changes must land on source first.

Template generates the ECharts SVG, timings, and offline interactive report from the actual receipt. PR Follow-up links the bundle from the existing bot summary and serves only the SVG through the existing shared preview project. Closing the PR retires the preview and deletes its benchmark artifacts. A completed measurement is not a pass/fail performance verdict; inspect the paired ratios and ordering in the report.

After enabling the workflow on `source`, bring the new source into the test PR and let a fresh PR CI run complete. Verify the reported base and head and the Roblox engine version in the **Benchmark Results** section. Do not use local Lute measurements as evidence that the Roblox path ran.
