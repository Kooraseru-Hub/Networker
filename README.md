# Roblox Scaffold

Roblox-specific downstream template for Luau libraries, packages and Studio plugins. This repository tracks [Template](https://github.com/Kooraseru-Hub/Template); consumers track Roblox-Scaffold in `config/template.json`.

Replace `source/Example.luau`, configure model name and source paths in `config/roblox/build.json`, and configure editor/Studio mounts in `config/roblox/sourcemap.json`. Run `node .vscode/config/luau/generate-sourcemap.cjs` for editor discovery. Install dependencies using `node dependencies/packages/core/dependencyLoader/index.ts`. See [Studio fixtures](tests/studio/README.md).

CI stages RBXM and ZIP artifacts from the selected Git commit, documentation, releases and distribution branches. The model writer supports ModuleScript trees; arbitrary plugin/place formats require additional builders.

Roblox and DevForum publication records are disabled and have no destination IDs. There are no release records. The Source workflow validates and builds accepted changes, publishes configured GitHub releases, and measures or restores benchmarks before publishing SVGs to the benchmark-only `main` branch. Manual → benchmark checks the private benchmark destination with explicit confirmation. Manual → branches regenerates the diagrams from the verified cache without another Roblox measurement. GitHub Pages and external publication are not automatic; rehearsal is the default manual operation. Cloudflare previews are opt-in. Configure destinations, credentials and protected environments before enabling publication. See [external publication](config/publishing/EXTERNAL.md).
