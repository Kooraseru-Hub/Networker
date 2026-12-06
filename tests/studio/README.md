# Studio tests

Run `node tests/studio/build.cjs` from the repository root. Open the generated
`build/artifacts/tests/studio/Project.rbxlx` in Studio. Configure mounts in
`config/roblox/sourcemap.json`. No Roblox credentials are needed to build it.

## Studio transport benchmark

Use the prepared benchmark artifact for the current PR pair. Only open
reviewed fixture code in Studio: the place contains both PR revisions and
the pinned competitor modules. No Roblox credentials are submitted to CI.

1. Extract `transport.rbxlx` and its neighboring manifest.
2. Open the place in authenticated Roblox Studio. Choose **Server & Clients**
   with **one client** and start the playtest. This measures client-to-server-to-client
   reliable echoes in a Studio simulation, not live production Roblox latency.
3. In the client's **Output** window, wait for `NETWORKER_TRANSPORT_COMPLETE`. Save the
   client output as plain text, retaining every `NETWORKER_TRANSPORT` line from
   that one playtest. Do not combine output from different sessions or engines.
4. Submit the unmodified output from that playtest. The validation reports
   malformed or incomplete evidence instead of turning missing cases into
   measurements. A terminal case error remains visible without discarding
   successful cases.

The client sends one numeric sequence at a time through each library's reliable
API and waits for that library to echo it. The timed observations span send
through receive, including serialization, transport, batching and listener
dispatch. Eight untimed round trips warm each library in each trial; all 32
subsequent RTT observations are retained in microseconds. Case order reverses
every other trial. This does not measure throughput or application-level
request/response APIs.

The fixture uses Networker base and candidate in the same session, native
Roblox RemoteEvent, and the configured Red, Remo, Comm and RoExpress pins.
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
