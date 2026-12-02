# Comparative benchmarks

No comparative performance claims yet. The initial Open Cloud matrix measures:

- Native vector writes versus scalar writes (20 paired trials with byte-for-byte checks).
- Networker dynamic versus named-schema serialization (96 observations across two payload distributions, three counts and eight alternating trials per mode). Both represent the same f64 number, f32 Vector3 and boolean. Every decoded field is checked outside the timed loops.
- Raw buffer bytes, not transmitted bandwidth. No client-server latency or delivery claims are derived from these results.

## Dedicated cloud destination

Create a separate private Roblox experience for benchmarks, not the demonstration or published game. Set both decimal IDs in config/benchmarks.json. Restrict the GitHub roblox-test environment to the default branch, and ensure the shared ROBLOX_API_KEY is available there with read, saved place-version write and Luau execution access for that experience. Benchmarks run automatically after accepted-source validation. Manual dispatch remains available on the default branch with explicit confirmation. The runner verifies the root-place identity and privacy before any upload; it uploads a saved version, not a live publication.

Output: build/artifacts/benchmarks/cloud/network contains matrix.log, results.json and measurement.json. The runner rejects duplicate, missing or malformed trials and checks exact explicit payload sizes. The shared benchmark workflow checks the Registry-style content-addressed Drive cache before executing Roblox. Source, suite and adapter files, competitor pins, fixture builder, sourcemap, benchmark runner, methodology and destination determine the fingerprint. A successful measurement is saved independently of publication under Networker/benchmarks/cache/<fingerprint>/<sha256>/measurement.json, containing only the five configured result files. Cache hits restore those files without another Roblox session. Chart publishing remains pending.

## Competitors

competitors.json records pinned upstream revisions. The preparation step downloads six self-contained libraries into ignored build/benchmark-imports using Git objects, validates their MIT license, and builds a private import fixture from unmodified module sources, carrying each license in a separate notice folder. Ordinary CI verifies that the pinned source imports build successfully without credentials; it does not upload or run the fixture. No competitor files are committed or included in GitHub/Drive measurement archives. Roblox saved place versions necessarily contain the imported modules; retain these only in the dedicated private benchmark experience. Red and BridgeNet2 require pinned transitive dependencies, while generated libraries require compiler and schema adapters; these are explicitly marked pending. For generated libraries, record compiler versions and the exact generated code. Check licenses at each pin before redistribution. Packet requires an authoritative source snapshot and license; a third-party fork is not a substitute.

The import matrix measures cold public-root require in fresh Open Cloud tasks and cached require at 1, 16, 256 and 4096 calls, four trials per library. Initialization APIs that must be called after require are not included; this is not an equivalent full initialization or networking benchmark. Runtime failures are explicitly recorded without assigning a zero time. Actual task isolation and execution require live cloud verification.

The first paired codec comparisons exercise Warp's compiled explicit f64/vector3f32/boolean codec (reusable writer with owned output) and Satset's public explicit struct API against Networker. Each pair uses the same workload, full f32 vector and f64 numeric precision, 21-byte payload, alternating trial order, and exact round-trip assertions. The mixed workload deliberately exceeds f32 numeric precision and half-precision vector resolution. These measurements include default codec-specific checks, which are not identical validation policies; do not label them network throughput. Two further result matrices contribute 192 observations. Other codec adapters remain pending.

Run unmodified competitors in the primary comparison with equivalent payloads, precision, validation and delivery semantics. Record unsupported operations as N/A. Native Roblox remotes are the end-to-end baseline. Studio multiplayer is necessary for delivery and latency; Open Cloud server-only runs cannot establish those measurements. Publish valid trials including unfavorable results.
