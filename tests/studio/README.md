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

   Omit `--live` to recover an already completed session. If disk logs were
   truncated, copy the complete Studio Output to a UTF-8 text file and pass it
   explicitly as the log location, optionally with `--session SESSION_ID`.
   Keep the original log/export unchanged. A completed session that fails
   validation is reported immediately instead of waiting for the timeout.
3. Start **Test (F5)**. The benchmark starts automatically when the client joins.

4. The collector validates the case inventory, saves the finished session's
   benchmark rows in the extracted folder, and prints the file path. Restart
   the playtest before measuring again.
5. On the PR, post `/benchmark studio submit RUN_ID ARTIFACT_ID file` on the first
   line, then drag the saved `Networker-Studio-<PR>-<SESSION_ID>.txt` onto the next line. GitHub inserts the link. A bare GitHub text attachment URL also works. Use the run and artifact
   IDs printed in the fixture run summary. The existing fenced and multipart
   formats work for older logs.

The fixture compares both Networker revisions, the native Roblox baselines,
and all 21 pinned competitors on the common reliable u32 sequence workload.
The client sends one sequence at a time for RTT. This includes serialization,
batching, scheduler time, the server echo, and client dispatch. It does not
isolate the time spent inside a codec. The source and candidate run adjacent
and alternate order. The native reliable control runs near the middle of each
deterministically shuffled and rotated block. Four lead-in echoes are excluded
from the 16 retained RTT samples in every block.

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
Run the supplied collector first, then
`node tests/studio/transport-results.cjs <saved-evidence.txt> <transport.rbxlx.json>`
to check the extracted evidence locally. Local parsing is not proof of an
authenticated submission or playtest.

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

### Methodology 5

PR fixtures default to **two** paired blocks. The source profile defaults to
**eight**. Defaults are in `config/studio-benchmark.json`. Trusted local
builders can set `BENCHMARK_STUDIO_PROFILE=source` or supply a bounded
`BENCHMARK_STUDIO_TRIALS` override of one to eight blocks. Both profiles use the same exact-pair fixture
contract. The accepted-source codec workflow still runs eight codec trials and
the isolated PR Open Cloud codec runs default to two. Studio blocks from one
playtest share a runtime and cannot estimate between-session uncertainty.
The report gives absolute observations and paired differences descriptively.
Methodology 5 reports the Studio competitor rows alphabetically.

| Workload | What the fixture records |
| --- | --- |
| Reliable RTT | Sixteen single-flight RTT samples for each eligible adapter, with independent workload outcomes if RTT fails |
| Unpaced bursts | 16 or 64 logical u32 messages submitted back-to-back, elapsed time to the final distinct echo on completion, and bounded delivery counts |
| Sustained load sweep | 120, 480, and 960 logical u32 messages/s offered for two seconds in each block; actual submissions, in-window completions, and distinct echoes through the drain |
| Mixed reliable bursts | Four records with 4 KiB buffers or 16 with 32-byte buffers, each with a sequence, string, boolean and Vector3. Supported by the two Networker revisions and native RemoteEvent in this fixture |
| Unreliable delivery | The same u32 bursts and sweep on both Networker revisions and native UnreliableRemoteEvent. Other libraries have no validated equivalent unreliable adapter here |
| Runtime context | Client setup wall time, send-call wall time, client frame observations during RTT and the sweep, and session-level memory readings |

Submission counts are attempted calls. Adapter-error rows may include a call that raised.
Submission time includes wrapper and synchronous send work, plus any time the
send call itself yields. The sweep reports scheduler-limited actual offer
rates separately from targets. Drained delivery counts and in-window echo
rates distinguish queueing from persistent missing echoes. Do not infer a
maximum sustainable rate from three short windows, or physical bandwidth from
logical rates or serialized bytes. Reordering means a distinct observed
sequence below the highest already seen; it describes the round-trip echo path,
including any reordering introduced by the listener or return lane. Only judge
ordering as a requirement where the library guarantees it.

The fixture uses disjoint sequence ranges and a bounded drain between load
windows. A missing echo consumes the drain budget and late echoes cannot
count toward a different window. The runtime does not expose portable guarantees
that every third-party queue has emptied. Adapter initialization failures,
RTT failures, unavailable specialized adapters and incomplete delivery are
kept distinct. The mixed workload checks sequence, scalar/vector fields, buffer
length and boundary bytes before acknowledging the record. Its fixture
construction and validation add work to both measured paths.

The native reliable baseline runs before and after endpoint initialization
as a background-interference diagnostic. BridgeNet2 must already be loaded
server-side for its player registration hook. Other suites register after the
first probe, and all initialized packages may continue background work. A
before/after difference includes session drift; independent randomized sessions
are needed to attribute it to initialization or background tasks.

Open Cloud keeps encode time, decode time, serialized length and cold root
import separate wherever a comparable codec is available. Studio currently
cannot isolate receive-side CPU from dispatch, measure allocation/GC per
adapter, or establish multi-client, multi-endpoint, or CFrame scalability.
Studio transport coverage for richer values is limited to the named adapters
and is separate from the 21-library common sequence workloads. The pinned
competitor packages, default rate limits and fixture-only compatibility edits
retain their previous behavior.

Versions 1–4 retain their original ingestion and units. The old 400 ms
group spacing describes only the historical paced burst. Fixture identities
include the execution plan and generated bytes, so those data do not transfer
to methodology 5. In the original PR #56 session, 20 of the 21 competitors
produced reliable RTT measurements and BridgeNet2 stopped at its first trial.
[Historical ingestion run](https://github.com/Kooraseru-Hub/Networker/actions/runs/47860928436/attempts/1).

### Methodology 6

The transport workloads and sample counts are unchanged. The fixture disables
Players.CharacterAutoLoads before client connection and serializes Unified
Lighting with Soft style and PrioritizeLightingQuality disabled. The service
properties are included in the fixture identity. Do not pool methodology 5
and 6 as equivalent environments.

The driver uses HttpService for JSON encoding and session UUIDs. The fixture
does not enable outbound HTTP or require credentials. Confirm warning behavior
by opening the generated place in Studio and checking the client and server logs.

Studio disk logs observed on PR #56 clipped complete CreatorOutput lines at
1022 characters including their prefix; all 48 measurement records were
truncated on disk but recoverable from the Studio Output export. Version 6
emits at most 320 original JSON bytes per hex-encoded frame, with session ID,
record sequence, chunk index/count, byte length, Adler-32 checksum and END
sentinel. The collector reconstructs the exact JSON bytes, validates sequence,
length, checksum and UTF-8, then applies the existing fixture-specific
validator. Missing, duplicate, malformed or corrupted frames are rejected;
no measurements are synthesized. The submission format remains the original
NETWORKER_TRANSPORT JSON rows. Historical unframed logs remain supported.
The checksum detects accidental corruption; it is not authentication.

### Methodology 7

Reviewers can prepare the longer fixture with `/benchmark studio prepare source` on an open same-repository PR. The
trusted builder still reads the exact pair and its own accepted benchmark
definitions. The default PR profile retains two blocks and two-second sweeps.
The source profile offers 120, 480, 960, and 1,920 messages/s for four seconds
per rate, with eight blocks by default. The collector gives this longer profile
three hours by default. Both profiles retain the same common 21-competitor
numeric inventory. The mixed lanes use Networker source, candidate, and the
native RemoteEvent where the fixture can deliver and validate identical fields.
Other libraries remain unavailable in those lanes.

The sweep reports actual submissions and distinct deliveries, first and last
echo times, and bounded drain. It times selected messages already in the load
stream for sampled RTT, keeping the number of missing probe echoes visible.
The loaded frame and heap values describe the client runtime, including
fixture work. The traffic table shows coarse Studio engine rate estimates
before and during the window. They include other traffic, can lag the offered
workload, and are separate from serialized codec bytes. Compare actual
delivered rates when interpreting these readings.

The source profile also measures one-way server-to-client mixed records.
The client counts distinct, fully validated deliveries through drain without
echoing them. Server send-call wall time and maximum frame time are measured
on the server. Client frame and drain observations are measured on the client.
Neither clock is used to infer time of flight. The fixture is single-client.
It does not measure multi-client fan-out or per-player routing scalability,
and cannot attribute deferred flush, decoder, or allocator work by adapter.

The source report shows the last consecutive tested rate that satisfies all
block budgets and identifies the next failed or unqualified point. A run must
offer at least 95% of planned messages per block to qualify. A passing block
delivers at least 99% in-window and all by drain, returns every sampled RTT
within 100 ms, records no duplicates, and stays within 50 ms maximum client
frame time. A separate recovery lane repeats 120 messages/s after the highest
offered rate and reports its own delivery, latency, and frame observations. Passing the highest tested rate is a lower bound. The paired
Open Cloud codec suite separately reports encode, decode, and bytes for
single-scalar records, dense booleans, and seeded variable-length strings.

For repeatability, restart Studio from the same fixture and retain a separate
log for each playtest. Compare two or more collected exports with
`node session-summary.cjs Transport.rbxlx.json evidence-a.txt evidence-b.txt`.
The command checks exact fixture and engine identity, rejects duplicate
sessions, and summarizes direction across complete paired sessions without
pooling individual RTT samples. Preserve the original logs and the manifest
with the report. The collector and attachment reader use the same 8 MiB
limit accepted by the shared validator. If the launcher observes Studio
exiting before completion, it reports the last complete record count and
partial-frame progress without changing the original log.

To refine a capacity bracket, use `/benchmark studio prepare source LOW HIGH`.
For example, `/benchmark studio prepare source 960 1920` tests 960, 1,280,
1,600, and 1,920 messages/s for the same library inventory. Use the last
passing and first failing tested points to narrow the next bracket. An
unqualified point means the run did not establish either outcome at that rate.
Changing bounds produces a distinct fixture, so the repeatability command
requires repeated playtests within one bracket.

Source fixtures also run up to three midpoint probes per reliable block when
the coarse sweep finds a passing rate followed by a failing rate. A midpoint
that cannot offer enough traffic ends refinement without treating under-offer
as saturation. The report lists these adaptive probes by block because
different adapters and playtests may select different rates.

### Four-client scaling fixture

A source-profile artifact also contains `Fanout.rbxlx`. Open it in Studio
and start **Server & Clients** with exactly four clients. It runs five
reliable workloads for native RemoteEvent and both Networker revisions:
one broadcast to all clients, individually addressed updates with distinct
sequence ranges, concurrent client-to-server sends, and broadcasts round-robin
across 16 endpoints. Every event delivers the same checked entity record.
The fifth workload compares native RemoteFunction round trips with explicit
Networker event request/reply across four peers. Networker has no native
request endpoint on these revisions, so the report describes an event
request/reply protocol. Each peer attempts up to 16 requests sequentially and
reports total elapsed time for completed requests. Each window offers
four messages per sender frame for 120 frames. The report retains per-peer
delivery and duplicates through a fixed two-second drain, server API calls,
and elapsed wall time. Rates are tied to the observed frame cadence.

Export or retain the **Server** log and run
`node fanout-results.cjs Fanout.rbxlx.json server.log`. The reader requires
the exact fixture identity and fifteen ordered blocks followed by completion.
This is a separate local evidence report. The single-client submission
command continues to accept only its original fixture format.

The downstream lanes also record server send-call wall time, and Studio's
MicroProfiler can show the `Networker benchmark: submit entity batch` scope.
That scope includes payload creation and synchronous work in the send calls.
Deferred flush, receiver decode/dispatch, and per-adapter allocation are
outside its measurement boundary.

### Expanded mixed-payload lanes and profiling

Mixed-record eligibility is independent of unreliable delivery. The fixture
adds Remo, Comm, Warp, BridgeNet2, RbxNet, FlameworkNetworking, NetRay,
Red, Jolt, ByteNet, ByteNetMax, QuickNet, and BitNet through their reliable
event paths. Schema-based adapters declare all five fields including the
variable-sized buffer; Jolt uses its normal dynamic serialization. The
receiver validates the complete record. Libraries outside the mixed inventory
retain their common numeric benchmark coverage. Studio runtime validation
is required before claiming successful mixed-record delivery.

The optional `FanoutProfiled.rbxlx` fixture adds separate MicroProfiler scopes for Networker encode,
protected decode, and callback dispatch when the exact revision has the
recognized implementation. The manifest records which revisions were
instrumented. Use its matching manifest to parse its logs. The ordinary fan-out and
transport places retain uninstrumented source. Dispatch includes scheduling callbacks and any immediate work
inside those calls. Networker's reliable event sends directly and has no
deferred flush phase. Third-party flush and memory observations use the separate diagnostic fixtures described below. Exact library-exclusive GC attribution is not exposed.

### Transport benchmark contracts

The fixture builder discovers ordered `Benchmarks/NN-Name.bench.luau` modules.
Each returns a name, game-context requirement and `Run(context, evidence)`.
The context provides measurement primitives and the currently selected adapter's
capabilities. The runner executes the modules in filename order and rejects
conflicting evidence fields. Existing methodology-7 field names are preserved;
new evidence fields still need a corresponding validator/report contract.
The startup RTT control probes and session orchestration remain in Driver.luau; measured RTT uses its own workload phase.

Each transport adapter is declared in `transport/adapters.json` with its module
and mixed/unreliable capabilities. Adapter modules in `transport/Adapters/`
return a function from the shared typed context to a Send/Listen wire. The
builder validates that the pinned competitor inventory and adapter files agree.
Adding a new lane to an existing library requires changing its adapter and
capability declaration, not Driver.luau. The common payload generation and
validation stay in AdapterContext.luau. Modules are loaded lazily so the native
startup interference probe does not initialize all competitors prematurely.

All pinned transport subjects now declare a mixed-record lane. Satset and
RoExpress use their native length-prefixed binary string fields for the byte
payload because their pinned schema APIs lack a native buffer type; the
adapter restores the buffer before complete payload validation. Packet uses
its native dynamic codec for the buffer field. This conversion and validation
cost remains inside the measured end-to-end path. These declarations describe
attempted workloads, not proof that every adapter can deliver a 4 KiB record;
failed or unavailable lanes must remain visible in the evidence.

The RTT measurement now runs through the `00-RTT.bench.luau` definition in
its own phase, retaining the original timing and frame-observation boundaries.
Startup control probes still use the same measurement primitive. The four-client
fixture discovers five `FanoutBenchmarks/*.bench.luau` definitions; each chooses
its offer operation or client-driven mode, while the shared fanout coordinator
owns the control protocol. The generic dispatcher lives in
`tests/studio/benchmark/Runner.luau` and is identical to the proposed shared
Roblox-Scaffold contract (Roblox-Scaffold #42), pending normal template propagation.

### Isolated allocation and deferred-work diagnostics

Source-profile artifacts also contain `diagnostics/<subject>.rbxlx` for every
pinned subject, including the native control. Each place mounts only that
subject (plus the native control lane) and emits `NETWORKER_DIAGNOSTIC_*`
records, which are intentionally incompatible with ranking evidence. Run one
selected place with one client and capture both client and server MicroProfiler
frames under the same offered load. In Developer Console, inspect LuauHeap
memory categories and take allocation snapshots outside the timed workload.
The diagnostic manifest records recognized/matched/missing source anchors and
owned encode/decode/dispatch coverage. Unrecognized third-party flushes remain
explicitly uninstrumented rather than being assigned a made-up zero cost.

Matched scheduler connections have adapter-specific deferred-flush profiler
scopes and memory categories; public sends and receive callbacks have separate
scopes and categories. These include the actual work executing in the wrapped
thread and may contain adapter glue. Capture MicroProfiler allocation/X-Ray
views for allocation activity and the engine's GC scopes in the isolated
playtest. GC is VM-wide: the fixture isolates the active subject but cannot
assign individual collector cycles, bytes freed, or GC CPU time exclusively to
a library. Neither heap deltas nor category snapshots are allocation counts.
Compare against the native-only control with identical settings. Do not mix
instrumented timings or inferred GC costs into the uninstrumented ranking.
