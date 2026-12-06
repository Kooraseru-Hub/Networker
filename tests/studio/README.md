# Studio tests

Run `node tests/studio/build.cjs` from the repository root. Open the generated `build/artifacts/tests/studio/Project.rbxlx` in Studio. Configure mounts in `config/roblox/sourcemap.json`. No Roblox credentials are needed.

Generate the separate transport place with `node tests/studio/transport.cjs`. Open
`build/artifacts/tests/studio/Transport.rbxlx` and start **Server & Clients** with
one client. This fixture currently exercises Networker, Red, Remo, Comm, and RoExpress. In the
client's output, each `NETWORKER_TRANSPORT` JSON row is either an observed
median round-trip time in microseconds or a case error. The driver alternates
library order across eight trials and measures 32 echoes after eight warmups
per trial. Compare only complete sets from the same Studio engine build.

To convert that output into a result bundle, save the client output as a text
file and run `node tests/studio/transport-results.cjs <log> <Transport.rbxlx.json>`.
The place builder writes the manifest beside the place. The parser checks the
fixture fingerprint and engine build and keeps completed libraries alongside
failed or incomplete ones. The bundle identifies the submitted fixture and
trials, while the live playtest remains operator-supplied.
