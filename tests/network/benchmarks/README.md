# Comparative benchmarks

No comparative performance claims yet. The first matrix isolates native vector writes from component-wise writes, uses matching payloads, alternates measurement order and checks byte-for-byte equality outside timing.

Competitors to evaluate: Warp, Jolt, ByteNet, Packet, QuickNet, Satset, BridgeNet2, Red, Zap, Blink, BlinkBlox and BitNet, plus Roblox native remotes. Pin exact upstream revisions and applicable licenses before adding adapters. Generated competitors must be generated from equivalent schemas with documented compiler versions.

Measure encoding, decoding, allocation, initialization and dispatch separately. Multiplayer delivery/latency and real transmitted bandwidth require actual connected clients; Open Cloud server-side execution alone is not equivalent. A non-equivalent or unsupported workload must be N/A, not zero. Do not modify competitors in the primary comparison. Publish all valid trials including losses.
