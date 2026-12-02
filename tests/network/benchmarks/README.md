# Comparative benchmarks

No comparative performance claims yet. The initial Open Cloud matrix measures:

- Native vector writes versus scalar writes (20 paired trials with byte-for-byte checks).
- Networker dynamic versus named-schema serialization (96 observations across two payload distributions, three counts and eight alternating trials per mode). Both represent the same f64 number, f32 Vector3 and boolean. Every decoded field is checked outside the timed loops.
- Raw buffer bytes, not transmitted bandwidth. No client-server latency or delivery claims are derived from these results.

## Dedicated cloud destination

Create a separate private Roblox experience for benchmarks, not the demonstration or published game. Set both decimal IDs in config/benchmarks.json. Restrict the GitHub roblox-test environment to the default branch, and ensure the shared ROBLOX_API_KEY is available there with read, saved place-version write and Luau execution access for that experience. Run the Benchmark workflow from the accepted source branch and confirm the private destination. The runner verifies the root-place identity and privacy before any upload; it uploads a saved version, not a live publication.

Output: build/artifacts/benchmarks/cloud/network contains matrix.log, results.json and measurement.json. The runner rejects duplicate, missing or malformed trials and checks exact explicit payload sizes. No cache or chart publishing yet.

## Competitors

competitors.json records inspected upstream revision candidates; none has been adapted or executed yet. For generated libraries, record compiler versions and the exact generated code. Check licenses at each pin before redistribution. Packet requires an authoritative source snapshot and license; a third-party fork is not a substitute.

Run unmodified competitors in the primary comparison with equivalent payloads, precision, validation and delivery semantics. Record unsupported operations as N/A. Native Roblox remotes are the end-to-end baseline. Studio multiplayer is necessary for delivery and latency; Open Cloud server-only runs cannot establish those measurements. Publish valid trials including unfavorable results.
