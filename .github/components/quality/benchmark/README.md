# Benchmark Access

Template supplies one GitHub Actions check with a **Continue** or **Block** summary and the exact
base/head pair. There is no benchmark workload in Template. A downstream workflow can use the
`allowed` output to decide whether to run its existing benchmark for that pair.

- Automatic: an open, non-draft, same-repository PR with CI Required and Code Warnings green.
  The human who opened the PR and initiated its exact-head CI needs effective Triage or higher
  on the repository, or an independent reviewer with Triage or higher must have approved that head.
  A reviewer can also submit a review with the exact body `/benchmark approve`.
  Access is evaluated when that head's CI finishes; rerun the PR CI if an approval arrives later.
- Manual: use **Manual → pr-benchmark** on the default branch, with the PR number and exact head
  SHA. The dispatcher and any rerun actor need effective Write or higher.
- Actions, configuration, CI dependencies, and CODEOWNERS changes block both paths until accepted.

Roles granted through the organization are reflected in GitHub's effective repository role.
There is no team lookup, custom token, environment, service, or execution mode. The job uses only
the built-in read-only GitHub token and checks out only the accepted source. It does not run or
fetch executable PR code. This check is not a merge requirement or a benchmark result.

## Reviewed candidate benchmark definitions

Consumers may opt into the separate `reviewed-candidate` admission mode for
a benchmark introduced or modified by a PR. Use **Manual → pr-benchmark-candidate**
with the exact PR head and its completed CI run ID. Template's operation
performs admission only; it does not execute a benchmark. The consumer owns
the execution backend and must enforce accepted-source authorization and
private destination isolation before running candidate Luau.

The mode requires a manual Write-or-higher dispatcher and rerun actor,
exact-head successful CI, both required checks green, same-repository open
non-draft PR, no eligible outstanding changes request, complete immutable
file comparison and current accepted base. It does not replace the default
Triage-gated automatic path or imply approval of a credential-bearing job.

The only protected-path exception is an in-place modification to
`config/benchmarks.json` (not additions, deletions or renames). It is inert:
the consumer must use accepted-source destination, configuration, executor,
dependencies, limits and result parser. Never load the candidate config in
a credential-bearing job. This permits a benchmark methodology bump to travel
with its PR without enabling candidate-controlled execution settings.
All other protected inputs remain blocked in both modes.

After admission, recheck the exact pair immediately before execution and
use the existing protected test environment and configured dedicated private place.
Candidate Luau/fixture bytes are data; candidate Node, shell, workflows and
configuration must not run on the trusted host. A new benchmark may report
candidate-only evidence with no fabricated base. Paired metrics require the
same reviewed harness and equivalent semantics on both revisions.

## Networker candidate execution

Reuse the existing organization `ROBLOX_API_KEY` via the `ROBLOX_TEST_API_KEY`
binding and the `roblox-test` environment. The accepted
`config/pr-benchmark.json` is the sole destination, saved-version, source
and trial-count authority. It is validated by the same config validator
as paired benchmarks. No new repository secret or destination variables
are required. The existing private place must be dedicated to testing,
with no production data or privileged service configuration. The key
never enters the candidate model, script, signed-upload request or logs.

Use Manual → pr-benchmark-candidate on source with the PR number, exact head
in revision, successful exact-head CI run ID and confirm_external=true.
Write+ manual dispatch and rerun authorization constitute explicit permission
for this candidate run; existing environment protection still applies.
Optionally set record to a tracked tests/... .luau harness path; otherwise
the accepted config's harness path is used. The candidate harness exposes
Run(subject, trial) and must be self-contained or resolve dependencies within
the injected candidate subject. Return stable finite nonnegative numeric
metrics (up to 256 lowercase IDs, with units in IDs). The accepted config's
pairs field determines 2–16 isolated tasks. Candidate config is ignored.

Preparation uses no Roblox credential. The trusted executor repeats admission
and exact-pair checks before execution, validates structured results and
retains candidate-only JSON plus a median table in the Actions summary.
No saved versions are uploaded or invented baseline/regression verdicts
reported. Automatic paired execution remains separate. Live verification
and PR interactive report integration are follow-up work.

## Serializer benchmark feedback

The candidate runner recognizes the native serializer matrix's declared numeric
metric contract. Accepted-source validation requires all eight trials, six
workload/count cases, complete codec measurements and compatibility probes
when available. ECharts uses the managed organization theme, with static SVG
and interactive HTML in the existing candidate artifact. The shared Cloudflare
benchmark preview provider uses a serializer-specific alias so publishing a
serializer chart cannot replace the Studio competitor chart. Closure retires
both aliases. The existing feedback App inserts one exact-pair Serializer
Benchmarks section above Competitor Benchmarks and preserves it on summary
refresh only while the pair matches. No new secrets or destinations are used.
