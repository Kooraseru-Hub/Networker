# Comparative benchmarks

No comparative performance claims yet. The initial Open Cloud matrix measures:

- Native vector writes versus scalar writes (20 paired trials with byte-for-byte checks when the engine exposes both native operations; otherwise explicitly N/A).
- Networker dynamic versus named-schema serialization (96 observations across two payload distributions, three counts and eight alternating trials per mode). Both represent the same f64 number, f32 Vector3 and boolean. Every decoded field is checked outside the timed loops.
- Raw buffer bytes, not transmitted bandwidth. No client-server latency or delivery claims are derived from these results.

## Dedicated cloud destination

Create a separate private Roblox experience for benchmarks, not the demonstration or published game. Set both decimal IDs in config/benchmarks.json. Restrict the GitHub roblox-test environment to the default branch, and ensure the shared ROBLOX_API_KEY is available there with read, saved place-version write and Luau execution access for that experience. Benchmarks run automatically after accepted-source validation. Use Manual → benchmark on the default branch with explicit confirmation for an on-demand check. The runner verifies the root-place identity and privacy before any upload; it uploads a saved version, not a live publication.

Output: build/artifacts/benchmarks/cloud/network contains matrix.log, results.json and measurement.json. The runner rejects duplicate, missing or malformed trials and checks exact explicit payload sizes. The shared benchmark workflow checks the Registry-style content-addressed Drive cache before executing Roblox. Source, suite and adapter files, competitor pins, fixture builder, sourcemap, benchmark runner, methodology and destination determine the fingerprint. A successful measurement is saved independently of publication under Networker/benchmarks/cache/<fingerprint>/<sha256>/measurement.json, containing only the five configured result files. Cache hits restore those files without another Roblox session. Source generates SVGs on the benchmark-only main branch. Manual → branches rebuilds those SVGs from verified cached results without executing Roblox.

## Competitors

competitors.json records pinned upstream revisions. The preparation step downloads the import-enabled libraries into ignored build/benchmark-imports using Git objects, validates their MIT license, and builds a private import fixture from unmodified module sources, carrying each license in a separate notice folder. Ordinary CI verifies that the pinned source imports build successfully without credentials; it does not upload or run the fixture. No competitor module files are committed or included in GitHub/Drive measurement archives. Roblox saved place versions necessarily contain the imported modules; retain these only in the dedicated private benchmark experience. Comm uses pinned sibling Signal, Option and Promise modules; Remo and RoExpress reproduce the original container and remote instances before timing require. Red and BridgeNet2 still require pinned transitive dependencies, while generated libraries require compiler and schema adapters; these are explicitly marked pending. For generated libraries, record compiler versions and the exact generated code. Check licenses at each pin before redistribution. Packet requires an authoritative source snapshot and license; a third-party fork is not a substitute.

The import matrix measures cold public-root require in fresh Open Cloud tasks and cached require at 1, 16, 256 and 4096 calls, four trials per library. Initialization APIs that must be called after require are not included; this is not an equivalent full initialization or networking benchmark. Runtime failures are explicitly recorded without assigning a zero time. Actual task isolation and execution require live cloud verification.

The first paired codec comparisons exercise Warp's compiled explicit f64/vector3f32/boolean codec (reusable writer with owned output) and Satset's public explicit struct API against Networker. Each pair uses the same workload, full f32 vector and f64 numeric precision, 21-byte payload, alternating trial order, and exact round-trip assertions. The mixed workload deliberately exceeds f32 numeric precision and half-precision vector resolution. These measurements include default codec-specific checks, which are not identical validation policies; do not label them network throughput. Two further result matrices contribute 192 observations. Other codec adapters remain pending.

Run unmodified competitors in the primary comparison with equivalent payloads, precision, validation and delivery semantics. Record unsupported operations as N/A. Native Roblox remotes are the end-to-end baseline. Studio multiplayer is necessary for delivery and latency; Open Cloud server-only runs cannot establish those measurements. Publish valid trials including unfavorable results.

The vector backend binds native pairs at module initialization when supported, otherwise uses the identical scalar f32 wire representation. Open Cloud has been observed without the new API even though Roblox documents it as live. The runtime correctness test checks exact vector bytes and offsets before measurement. Native-vector timing is never substituted with fallback timing. An unchanged cached measurement reflects the engine capabilities at measurement time; increment methodology to remeasure after a runtime rollout.

Keep the dedicated benchmark place closed in Studio while CI uploads saved versions. A 409 conflict is reported with the API's structured error details and is never retried automatically. Task creation is paced at one request per 15 seconds, including across saved versions. Explicit HTTP 429 responses honor Retry-After or quota reset headers, with bounded backoff when absent. Transport failures and other HTTP errors do not automatically retry writes. Rate-limit headers are logged on failures without credentials.

For a reviewed PR, use **Manual → pr-benchmark** with its number and exact head SHA. The paired check collects preliminary PR observations with two tasks by default. It measures cold root import plus dynamic and explicit serialization on both revisions in each Roblox task, alternating their order. It uses the existing private place and saved version 145 as an execution host, loads the two compared module trees as temporary inputs, and performs no saved version upload. The established Source benchmark still runs its full vector, import and competitor matrices. See [Scaffold's paired benchmark contract](../../ci/PR-BENCHMARKS.md).

### Repeatable micro-optimization comparisons

- A paired PR benchmark compares base and candidate in the same Roblox tasks, alternating their order. The existing CI bot links to a bundle with the raw timings, the SVG overview, and an offline ECharts report.
- To measure run-to-run variation, dispatch **Manual → benchmark** twice on the same accepted `source` commit with the private destination confirmed. Each fresh measurement archives its raw data in Drive under `benchmarks/attempts/<sha>/<run>-<attempt>/`. The job log prints the archive key.
- Dispatch **Manual → benchmark-aggregate** on that exact commit. Set **revision** to the commit SHA and **record** to the comma-separated run-attempt IDs. Each report chart trial is one attempt's median over its eight measurements, in nanoseconds per record. The report includes the mean, median, and range across attempts. Only attempts from the same commit and measured Roblox engine can be combined. The aggregate is an Actions artifact.

### Competitor Benchmarks

Keep **Benchmark Results** for the exact Networker base/candidate pair. Eligible PRs compare the candidate with equivalent pinned public codec paths, using two paired trials per workload by default. They also run one isolated root import task per import-enabled package on the same Roblox engine. Accepted-source comparisons retain eight codec trials and four isolated import trials. The roster credits successful imports separately from codec comparisons. Each rival is paired with Networker inside one Roblox task, with the order alternating. Pinned package trees are fetched by the existing benchmark importer into ignored build files, never committed and never installed as product dependencies. The PR uses binary input to the private place, not a new saved version.

The bot adds **Competitor Benchmarks** only for a complete, verified result from the same run and Roblox engine. The shared PR artifact includes `competitors.json`, `competitors.md`, and the optional ECharts comparison. The roster credits [upstream project marks](../../../content/images/competitor-marks) and links pinned imports and measurements. The accepted source build publishes the [same per-case mean report](https://github.com/Kooraseru-Hub/Networker/blob/main/benchmarks/competitors.md) alongside its codec charts. Competitor failures are reported in the Actions log and do not replace an otherwise valid Networker base/candidate comparison.

Report mean encode/decode nanoseconds per record per workload and record count, not one grand average across workloads or vendors. These are codec-only measurements on identical values and precision. Do not infer delivery latency, bandwidth, or performance for a library that has no equivalent tested adapter.

### Roblox native value serialization (experimental)

Roblox introduced [SerializationService value serialization](https://devforum.roblox.com/t/serialize-datatypes-tables-with-serializevalue/5035493) on December 16, 2026. The source matrix now measures its default binary format on the existing repetitive and mixed string-keyed payloads, alongside the dynamic and named-schema codecs, using the same warmup, counts, eight trials, exact field checks and owned output buffers. The native position rotates through the existing paired order. The native format has different framing and is not a substitute for the 21-byte explicit schema.

The existing 96 baseline rows and charts retain their contract. Raw `results.json` contains a separate `nativeStatus`, 48 `nativeSerialization` rows when available, and `nativeCompatibility` observations. Derive nanoseconds per record from each trial's elapsed seconds and count; report raw bytes per record separately. An unavailable API is explicitly N/A, not fallback timing. A failed initial scalar call is treated as unavailable for that engine; a failure after the capability probe fails the matrix rather than inventing a measurement.

Compatibility probes distinguish preserved, changed and rejected values, plus accepted/rejected malformed buffers and resource-limit cases. They cover full-precision numbers, nested arrays/dictionaries, datatypes, buffers, shared values, mixed/sparse/numeric keys, cycles, instances, and depth/entry/size limits. Shared-table identity is not tested; only value equality is checked. These are observations, not claims that the engine enforces Networker's validation policy.

No production codec or wire-format change is made. Before a backend decision, obtain live engine evidence, add client/server transport and allocation measurements, and evaluate validation/dispatch costs and lossless routing of unsupported shapes. Do not infer transmitted bandwidth or delivery throughput from this codec matrix.

### Reviewed pre-merge native serialization

After the infrastructure adoption PR lands, use **Manual → pr-benchmark-candidate**
on accepted source with PR 95's exact head, its successful exact-head CI run ID,
`record=tests/network/benchmarks/Workloads.luau` and `confirm_external=true`.
The Workloads module is both the shared workload library and a self-contained
candidate harness. The source SerializationMatrix adapter retains its existing
eight-trial log format. Both entry points resolve the exact Networker package.

The reviewed runner uses two isolated tasks, each measuring four consecutive
matrix trials over all six workload/count cases. Native availability is
explicit. When available, each task returns 216 raw timing/size observations
and 19 availability/compatibility/diagnostic values (235 total); otherwise 147 baseline
observations including availability, with no invented native measurements.
Metric IDs use `workload.count.mode.tN.encode_ns`, `decode_ns` and `bytes`,
where N=1–4 is the within-task index. Global trial = (task trial - 1)*4 + N.
Bytes and nanoseconds are per record. The raw artifact preserves all eight
trials; aggregate those observations together by workload/count/mode, not the
workflow summary's per-slot medians. Compatibility values are categorical:
0 rejected, 1 changed, 2 preserved (round-trip) or accepted (rejection probe).
Compare per-task compatibility observations directly, not their numeric median.

This is a comparison between codecs in the same candidate revision, not
a base/head regression test or a network throughput measurement. The
dedicated private destination, scoped key and independent environment
approval are prerequisites; do not use source publishing credentials.

The native probe explicitly passes Enum.SerializationFormat.Binary. Each task
reports native.probe_stage (0 success, 1 service, 2 format enum, 3 encode,
4 decode) and native.probe_category (0 success, 1 missing/unavailable member,
2 permission/security, 3 argument/format, 4 other engine error, 5 invalid
return value). These are categorical diagnostics, not timing measurements.
No fallback is timed as native. The source matrix prints the actual engine
error separately from its structured evidence; the reviewed runner retains
only bounded numeric diagnostic categories.
