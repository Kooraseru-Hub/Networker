# Studio tests

Run `node tests/studio/build.cjs` from the repository root. Open the generated
`build/artifacts/tests/studio/Project.rbxlx` in Studio. Configure mounts in
`config/roblox/sourcemap.json`. No Roblox credentials are needed to build it.

## Studio transport benchmark

Use the prepared benchmark artifact for the current PR pair. Only open
reviewed fixture code in Studio: the place contains both PR revisions and
the pinned competitor modules. No Roblox credentials are submitted to CI.

1. Extract the complete fixture ZIP and open `Transport.rbxlx` in Studio.
2. Open a terminal in the extracted folder and run `node --version`. If the
   command fails, install [Node.js LTS](https://nodejs.org/en/download) and reopen
   your terminal. On Windows, use the installer for your CPU architecture.

   Run `node studio-log.cjs Transport.rbxlx.json --live` in your terminal
   (PowerShell, Command Prompt, MSYS2 Bash, macOS Terminal, Bash, or fish).
   The collector checks the default Studio log locations on Windows and macOS,
   plus common Vinegar and Wine locations on Linux. For a custom location, add
   the quoted log directory or client log file after `Transport.rbxlx.json`.

   Omit `--live` to recover an already completed session.
3. Start **Test (F5)**. The benchmark starts automatically when the client joins.

4. The collector validates the case inventory, saves the finished session's
   benchmark rows in the extracted folder, and prints the file path. Restart
   the playtest before measuring again.
5. On the PR, post `/benchmark studio submit RUN_ID ARTIFACT_ID file` on the first
   line, then drag the saved `Networker-Studio-<PR>-<SESSION_ID>.txt` onto the next line. GitHub inserts the link. A bare GitHub text attachment URL also works. Use the run and artifact
   IDs printed in the fixture run summary. The existing fenced and multipart
   formats work for older logs.

The client sends one numeric sequence at a time through each library's reliable
API and waits for that library to echo it. The timed observations span send
through receive, including serialization, transport, batching and listener
dispatch. Eight untimed round trips warm each library in each trial; all 32
subsequent RTT observations are retained in microseconds. Case order reverses
every other trial. This does not measure throughput or application-level
request/response APIs.

The fixture uses Networker base and candidate in the same session, native
Roblox RemoteEvent, and the 21 pinned competitors.
Use the native baseline as a reference, not as an equivalent codec. Each
Networker endpoint has a distinct equal-length name on its reliable lane.
Timing excludes package setup. Throughput, unrelated codec timings and data
from different Studio builds are not pooled with these observations.

For local fixture preparation, fetch the exact PR base/head commits without
checking out either revision, and run the builder from a trusted checkout:

```sh
BENCHMARK_REPOSITORY=Kooraseru-Hub/Networker BENCHMARK_PR=29 \
BENCHMARK_BASE="$BASE_SHA" BENCHMARK_HEAD="$HEAD_SHA" BENCHMARK_BUILDER=$(git rev-parse HEAD) \
node tests/studio/transport.cjs build/artifacts/tests/studio/transport.rbxlx
```

Set `BASE_SHA` and `HEAD_SHA` to the exact base and candidate commits before
the command. The builder reads ModuleScript blobs directly from those Git
objects and does not execute them on the runner. It generates a fixture
identity, place checksum and expected case inventory in `transport.rbxlx.json`.
`node tests/studio/transport-results.cjs <client-log.txt> <transport.rbxlx.json>`
checks the log locally; local parsing is not proof of an authenticated
submission or playtest.

### Blocked reliable round-trip control

Fixture version 2 records eight blocks with 16 timed echoes per library per block. It opens endpoints and sends four warm-up messages per library before the timed blocks. Four lead-in messages are excluded at each block boundary. A fixture-derived seed shuffles competitor groups, then equal rotations spread them through early and late positions. Networker source and candidate stay adjacent and alternate order. The native RemoteEvent runs near the midpoint of every block. The benchmark interleaves measurements on one client and server, since concurrent fixtures would compete for the same scheduler and transport.

Frame timing uses client Heartbeat deltas. Memory readings are Luau heap KiB at the block boundaries. They do not measure allocation counts or engine memory, and heap variation alone cannot identify garbage collection. The report flags blocks with mean frame time at least 1.5× the session median, a frame gap of at least 100 ms or 5× the median mean frame time, or a native control median that differs from its session median by at least 5 ms and 20%. Raw samples are retained. Compare the median difference across matched blocks as a descriptive statistic. One session supplies no estimate of between-session uncertainty.

In the historical version 1 run, 5,482 of 5,888 observations were within 1 ms of a multiple of 1/60 s, including 235 of 256 native RemoteEvent observations. The frame-interval model is consistent with the data. That fixture recorded no frame timing, so it cannot identify the scheduler or transport component responsible.

BridgeNet2 v1.0.0 connects its inbound queue setup to `Players.PlayerAdded`. Loading the library after the benchmark client has joined leaves the queue absent for that player. The fixture now preloads the original package at server startup and explicitly flags a late start. The benchmark still uses the published bridge API and library bytes.

### Runner review

- Roblox's Jest Benchmark 3.21.0 was reviewed at [aa5489c](https://github.com/Roblox/jest-roblox/tree/aa5489c6f7ad80f658b3a21384528bab7b388c91/src/jest-benchmark). The reporter API measures named regions and Roblox frame rate. Its package depends on Jest Globals, Jest Types and LuauPolyfill. The benchmark entry point profiles one callback per test. The fixture would still own repeated samples, cross-process startup, interleaving, seed provenance, and raw evidence validation. The built-in Roblox heartbeat connection supplies the frame telemetry needed here.
- Nightcycle's runner was reviewed at [6f9ed37](https://github.com/nightcycle/roblox-benchmarks/blob/6f9ed37623c9bda36e056bdec9a60703e4ca49cd/src/shared/Runner.luau). Its recipe pre-generates seeded input parameters, waits before each sample, measures repeated synchronous operations and exports CSV. The framework expects a Roblox DataModel and its own logging/storage modules. It can inform controlled codec workloads in Studio or an adapted Open Cloud fixture. It supplies neither a pure Luau execution entry point nor coordination between connected clients and servers.
- Luau's own [benchmark runner](https://github.com/luau-lang/luau/blob/master/bench/bench.py) drives VM subprocesses from Python. That boundary suits pure Luau VM measurements. Roblox Studio and Open Cloud execute within a running DataModel and cannot use the subprocess runner.

Use the fixture driver for connected transport measurement and keep synchronous codec measurements in Open Cloud. A runner dependency becomes worthwhile when it improves a measured workload or preserves the evidence contract with less custom code.

### Reliable burst throughput

Fixture version 3 keeps the reliable round-trip control and adds bursts of 16 and 64 equivalent numeric messages. Each burst uses its own sequence range. It counts each echo once, allows out-of-order acknowledgements, and records elapsed time to the last echo. The evidence records incomplete bursts and adapter errors separately from completed round trips. The session bundle reports the median completed logical echoes per second for each burst size, plus the incomplete results. The metric covers the request/echo path and does not estimate one-way capacity or physical bandwidth.

### Unreliable echo delivery and engine context

Fixture version 4 exercises Networker source, candidate, and native UnreliableRemoteEvent on the same 16- and 64-message payload sequences. It counts distinct replies within one second. The reported fraction measures round-trip delivery within that window. One-way packet loss needs receipt instrumentation on each peer and a separate workload. Providers without an equivalent fixture adapter receive an explicit unavailable status.

The reliable control blocks also record client engine heartbeat duration and total memory when tracking is available. These readings describe the runtime around the workload. They cannot attribute CPU time or heap allocation to individual messages. Both Networker revisions have distinct fixture endpoints on the transport instances they resolve from the DataModel. This measures a paired fixture alongside both registrations.

### Paced reliable bursts

Reliable burst cases send up to 16 messages per group with 400 ms between groups. Every library uses the same schedule with its original limits enabled. Completion measures whether all echoes arrived under that schedule. An incomplete block remains visible in the report. Reliable round-trip latency and the separate unreliable burst workload use their existing schedules.
