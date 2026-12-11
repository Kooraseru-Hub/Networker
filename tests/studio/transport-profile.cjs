"use strict";

// Exact pinned source paths and scheduler connection anchors. This code is
// used exclusively in diagnostic places, never the ranking fixture.
const recipes = {
    ByteNet: [["process/client.luau","RunService.Heartbeat:Connect(function()"],["process/server.luau","RunService.Heartbeat:Connect(function()"]],
    ByteNetMax: [["process/client.luau","RunService.Heartbeat:Connect(function()"],["process/server.luau","RunService.Heartbeat:Connect(function()"]],
    Jolt: [["Bridge.luau","RunService.Heartbeat:Connect(Bridge.FlushAll)"]],
    QuickNet: [["init.luau","RunService.PostSimulation:Connect(processQueueServer)"],["init.luau","RunService.PostSimulation:Connect(processQueueClient)"]],
    Satset: [["Core/Batcher.luau","RunService.PostSimulation:Connect(flush)"]],
    VirtualNet: [["Runtime/Transport.luau","RunService.Heartbeat:Connect(Transport.flush)"]],
    Netty: [["Netty/NettyServer.luau",'game:GetService("RunService").Heartbeat:Connect(function()'],["Netty/NettyClient.luau",'game:GetService("RunService").Heartbeat:Connect(function()']],
    NetRay: [["Shared/DynamicSender.luau","RunService.Heartbeat:Connect(function(dt)"]],
    Warp: [["Client/init.luau","RunService.PostSimulation:Connect(function(d: number)"],["Server/init.luau","RunService.PostSimulation:Connect(function(d: number)"]],
    Blink: [["Client.luau","RunService.Heartbeat:Connect(StepReplication)"],["Server.luau","RunService.Heartbeat:Connect(StepReplication)"]],
    BlinkBlox: [["Client.luau","RunService.Heartbeat:Connect(StepReplication)"],["Server.luau","RunService.Heartbeat:Connect(StepReplication)"]],
    Zap: [["Client.luau","RunService.Heartbeat:Connect(sendEvents)"],["Server.luau","RunService.Heartbeat:Connect(sendEvents)"]],
};

function wrapConnection(code, anchor) {
    if (code.split(anchor).length !== 2) return null;
    const start = code.indexOf(anchor), callback = anchor.indexOf(":Connect(")+9;
    if (!anchor.slice(callback).startsWith("function(")) {
        return code.replace(anchor,anchor.slice(0,callback)+"__benchmarkFlush("+anchor.slice(callback)+")");
    }
    // Only close a multiline anonymous scheduler callback at its matching
    // source indentation. Refuse ambiguous or changed source shapes.
    const lineStart = code.lastIndexOf("\n",start)+1;
    const indent = /^[\t ]*/.exec(code.slice(lineStart))[0];
    const after = start+anchor.length;
    const lines = code.slice(after).split("\n");
    const close = lines.findIndex(line=>line===indent+"end)");
    if (close < 0) return null;
    lines[close] = indent+"end))";
    return code.slice(0,start)+anchor.slice(0,callback)+"__benchmarkFlush("+anchor.slice(callback)+lines.join("\n");
}

function instrumentProvider(sources, subject) {
    const result = new Map(sources), applied = [], missing = [];
    const touched = new Set();
    for (const [file,anchor] of recipes[subject] ?? []) {
        const code = result.get(file);
        const changed = code && wrapConnection(code,anchor);
        if (!changed) {missing.push({file,anchor});continue;}
        result.set(file,changed);touched.add(file);applied.push({file,anchor});
    }
    for (const file of touched) {
        const code = result.get(file);
        // Keep Luau mode directives before the helper. The wrapper preserves
        // callback arguments, restoration on errors, and scheduling frequency.
        const prefix = /^(?:[\t ]*--![^\n]*\n|[\t ]*\n)*/.exec(code)[0];
        const label = JSON.stringify(subject+" deferred flush");
        const helper = "local function __benchmarkFlush(callback)\n"+
            "\treturn function(...)\n"+
            "\t\tlocal category = debug.getmemorycategory()\n\t\tdebug.setmemorycategory("+label+")\n"+
            "\t\tdebug.profilebegin("+label+")\n"+
            "\t\tlocal ok, problem = pcall(callback, ...)\n"+
            "\t\tdebug.profileend()\n"+
            "\t\tdebug.setmemorycategory(category)\n"+
            "\t\tif not ok then error(problem, 0) end\n"+
            "\tend\nend\n";
        result.set(file,prefix+helper+code.slice(prefix.length));
    }
    return {sources:result,applied,missing,recognized:Object.hasOwn(recipes,subject)};
}

module.exports = {instrumentProvider,wrapConnection};
