> [!WARNING]
> **BENCHMARK NOT YET RUN**
> A reviewer needs to run this fixture in Roblox Studio and submit the client output.

{{fixtureBadge}}

Open `Transport.rbxlx`, start **Test (F5)**, and leave the **Client** tab selected.

Open a terminal in the extracted fixture folder and run `node --version`. If that fails, install [Node.js LTS](https://nodejs.org/en/download) and reopen the terminal. On Windows, choose the installer for your CPU architecture.

In PowerShell, Command Prompt, MSYS2 Bash, macOS Terminal, or Linux Bash/fish, run:

```sh
node studio-log.cjs Transport.rbxlx.json --live
```

If Studio uses a custom log location, pass the log folder or client `.log` explicitly:

```sh
node studio-log.cjs Transport.rbxlx.json "/path/to/Roblox/logs" --live
```

In the **Client** Studio Command Bar, run:

```luau
require(game.ReplicatedStorage.NetworkerTests.TransportBenchmark).start()
```

The collector saves `{{filename}}` and prints its absolute path. Omit `--live` to recover a completed session. If several sessions match, choose the session ID shown in Studio.

In a new PR comment, paste the command and replace `[file here]` by dragging in the saved file. GitHub inserts the attachment link.

```text
/benchmark studio submit {{run}} {{artifact}} file
[file here]
```
