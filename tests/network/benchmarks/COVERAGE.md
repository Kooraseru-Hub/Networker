# Full competitor coverage acceptance

This is a draft integration milestone. PR #29 must not be synchronized with this work until the integration PR is complete and its live benchmark evidence is verified.

- [ ] Warp – retain and verify codec and transport results.
- [ ] Jolt – dynamic codec comparison and transport.
- [ ] ByteNet – retain codec and add transport.
- [ ] ByteNet Max – retain codec and add transport.
- [ ] Satset – retain codec and add transport.
- [ ] BridgeNet2 – reproduce pinned build aliases, dependencies and runtime.
- [ ] Red – pinned runtime and dependency fixtures added; verify live import and add transport.
- [ ] Zap – pinned compiler, equivalent generated schema and server/client transport.
- [ ] Blink – pinned compiler, equivalent generated schema and server/client transport.
- [ ] BlinkBlox – pinned compiler, equivalent generated schema and server/client transport.
- [ ] BitNet – codec and transport.
- [ ] QuickNet – retain codec and add transport.
- [ ] Packet – verify upstream provenance and distribution license before importing.
- [ ] VirtualNet – verify the v0.1.1 root import and codec, then add transport. The v0.1.2 source tree references an absent Wire/Delta module.
- [ ] NetRay – retain codec and add transport.
- [ ] Remo – verify root import with the upstream Promise 4.0.0 dependency and add transport.
- [ ] Comm – verify import and add transport.
- [ ] RoExpress – verify import and add transport.
- [ ] RbxNet – pinned compiled distribution and transport.
- [ ] Flamework Networking – pinned compiled distribution and transport.
- [ ] Netty – verify authoritative source/license, fixture and transport.

## Acceptance

Every listed library must have genuine measured evidence for an equivalent workload in its supported scope. Import-only coverage is insufficient. Explicit, dynamic and transport workloads must remain distinct, and actual payload sizes and engine versions must be recorded. Do not replace missing timings with zeros, simulate a real client with a server stub, remove rate limits silently, or compare unlike workloads as equivalent. Generated libraries require pinned compiler and schema provenance. The existing private benchmark destination and authorization boundary remain unchanged. If that destination cannot execute a real client/server workload, report the limitation rather than pretending the transport was measured.

Red's dependencies are pinned to the upstream red-blox/Util monorepo: Future 1.0.1, Signal 2.0.2, Guard 1.0.1 and Spawn 1.0.0 (the exact version required by Future and Signal). Their source is loaded as sibling modules, isolated from Comm's separately pinned Signal.

No checklist entry is complete merely because a fixture compiles or imports.

## Pull request scope and runtime

PR Follow-up starts after Pull Request CI completes. Benchmark admission still requires a current, non-draft same-repository PR on accepted source, with no protected CI or configuration edits. PRs that change the harness can check fixture preparation through ordinary CI. An eligible source-only PR can measure the updated harness after it lands.

PR codec comparisons retain eight alternating pairs per workload and record size. Each imported library gets one independent Roblox task for root-module import diagnostics. Source import runs retain four independent trials. Keep dynamic results separate from the explicit-codec chart, and report each codec's own byte count.

The current Open Cloud runner executes a server-side task. Finish transport coverage in a real Roblox client/server session before checking off a transport item.
