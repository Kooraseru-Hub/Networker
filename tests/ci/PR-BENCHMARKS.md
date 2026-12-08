# Networker PR benchmarks

The same-repository PR needs green `CI Required` and `Code Warnings` checks for its exact head. The accepted PR Follow-up checks the effective GitHub role: authors with at least Triage qualify automatically; an eligible non-author reviewer can approve that exact head. Manual → `pr-benchmark` requires Write or higher for the dispatcher and any rerun actor. Supply the open PR number and exact candidate SHA when dispatching from `source`.

Eligible PRs receive a Studio fixture in the primary PR summary. Run the fixture using Studio Test (F5), then follow the summary instructions to submit the client output. CI validates the evidence for the fixture and publishes the transport report with its exact revisions and downloadable evidence.
