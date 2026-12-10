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

Install GitHub CLI if `gh --version` fails, then run `gh auth login` once so it can download the PR fixture. Roblox Studio also needs to be installed and signed in. On Linux, use an initialized Vinegar installation and have `unzip` installed.

<details>
<summary>Install GitHub CLI</summary>

**Windows**

```bat
winget install --exact --id GitHub.cli
```

**macOS with Homebrew**

```zsh
brew install gh
```

**Ubuntu or Debian**

```bash
sudo apt update
sudo apt install gh unzip
```

**Fedora**

```bash
sudo dnf install gh unzip
```

**Arch Linux**

```bash
sudo pacman -S --needed github-cli unzip
```

</details>

Save the launcher once in the folder where you want benchmark results. For later runs, open that folder and use the short PR command below.

<details>
<summary>Download the launcher</summary>

Run this once to save the pinned launcher:

```bash
gh api -H "Accept: application/vnd.github.raw+json" "repos/Kooraseru-Hub/Networker/contents/tests/studio/studio-launch.cjs?ref={{base}}" > networker-studio-launch.cjs
```

</details>

Run the command below from that folder. Use Command Prompt on Windows or your usual terminal on macOS or Linux. The launcher verifies the fixture, starts the Studio playtest, and prints the result path and startup log location.

```bash
node networker-studio-launch.cjs {{pr}}
```

<details>
<summary>Manual fixture download and run</summary>

If the automatic playtest does not open Studio, stop the launcher and retry with the documented local-file opening mode. Press F5 once Studio opens the fixture:

```bash
node networker-studio-launch.cjs {{pr}} --manual
```

The launcher prints the executable, fixture and startup log paths. Failed verified fixtures and manual runs are retained for diagnosis.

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
