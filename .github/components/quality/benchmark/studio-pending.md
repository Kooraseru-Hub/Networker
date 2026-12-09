The Studio fixture is ready for this revision.

### 1. Install Node.js

Node.js runs the benchmark log collector. If `node --version` prints a version, go to step 2.

**Windows**

Open Command Prompt and run:

```bat
winget install --exact --id OpenJS.NodeJS.LTS
```

**macOS**

Open Terminal. If you have Homebrew, run:

```zsh
brew install node
```

If you don't have Homebrew, enter `nodejs.org/en/download` in your browser and run the macOS LTS installer.

**Ubuntu or Debian**

```bash
sudo apt update
sudo apt install nodejs
```

**Fedora**

```bash
sudo dnf install nodejs
```

**Arch Linux**

```bash
sudo pacman -S --needed nodejs
```

Open a fresh terminal and check the installation with `node --version`.

### 2. Run the benchmark

Terminal launch is pending. To test with the current fixture, use the manual controls below.

<details>
<summary>Manual fixture download and run</summary>

{{fixtureBadge}}

Extract the ZIP and open `Transport.rbxlx` in Roblox Studio. Set the test mode to **Test** and press **F5**. The benchmark starts when the client joins.

Open a terminal in the extracted folder and run:

```bash
node studio-log.cjs Transport.rbxlx.json
```

The collector waits for a completed run and prints the path to `{{filename}}`.

For a custom Studio installation, pass the log folder or client log file explicitly:

```bash
node studio-log.cjs Transport.rbxlx.json "/path/to/Roblox/logs"
```

</details>

### 3. Submit the result

Paste this block into a new PR comment. Drag the saved `.txt` file onto the line that says `[file here]`, then post the comment.

```text
/benchmark studio submit {{run}} {{artifact}} file
[file here]
```
