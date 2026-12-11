opt server_output = "ZapServer.luau"
opt client_output = "ZapClient.luau"
opt remote_scope = "NetworkerBenchmarkZap"
event Ping = { from: Client, type: Reliable, call: ManyAsync, data: u32 }
event Pong = { from: Server, type: Reliable, call: ManyAsync, data: u32 }
type MixedRecord = struct { sequence: u32, label: string.utf8, active: boolean, position: vector, data: buffer }
event MixedPing = { from: Client, type: Reliable, call: ManyAsync, data: MixedRecord }
event MixedPong = { from: Server, type: Reliable, call: ManyAsync, data: MixedRecord }
