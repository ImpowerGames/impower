---
name: drive-vscode-web
description: "Verify the extension in a served workbench or desktop development host, including F5, language health, Game Preview and debugging. Use for extension and shared language-server changes."
---

# Drive the extension

Commands run inside the worktree:
`node .agents/skills/drive-vscode-web/driver.mjs <command>`.

Select the surface before launching: served `up`/`verify` covers open-script text, diagnostics, hover and completion, with `verify --debug` for the web debugger; `desktop --mode full` covers the fully built extension's language server, Game Preview and debugger; `desktop --mode f5` exercises the checkout's actual F5 task first. Read [desktop scenarios](references/desktop.md) for either desktop mode, and [frame pacing](references/pacing.md) before measuring stalls while lines play in the Game Preview. A served pass never substitutes for a desktop result. Report unavailable surfaces explicitly.

## 1. Build

Before building or addressing a stale-build refusal, read [build instructions](references/build.md). Start with `cd vscode-sparkdown && npm run build`; the reference describes narrower rebuilds and what they omit.

Keep the driver inside the repo for dependency resolution. If installing dependencies, use `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`; Playwright uses the local browser cache. For browser launch or shared process-helper failures, read the web driver's [server setup](../drive-web-editor/references/server.md).

## 2. Serve

Before launch, read [serve options](references/serve.md), especially when using a whole project, shared build data or `--fresh`. Run `up --sd repro.sd` or `up --project <folder>`. Shared build downloads must not replace a build another worktree is serving. Use `status` to identify the URL and served folder.

## 3. Verify and look

Before verification, read [verification options and reports](references/reports.md). Run `verify --hover <word> --shot after.png --hover-shot hover.png`; use `--line` to disambiguate a repeated reference and `--hover-image` when the image is the behavior under test. To inspect completion, run `verify --complete '<line>:<col>=<text>' --shot completion.png`. To time an edit to its diagnostics, run `diagnostics --file <path> --line <n> --word <text>`.

Require the correct file to open, the extension and server to answer, diagnostics to settle, and no failed steps. Check image load and rendered size when relevant. Open the screenshots and inspect pixels; JSON is not the visual gate. For animations, layout transitions, or morphs in Game Preview, capture and visually inspect a multi-frame transition strip (first rendered frame after the trigger, one or more mid-transition frames, and settled end frame) across both Preview mode scrubbing/clicking and Play mode entry/advance when presentation or morph playback is touched; settled-only screenshots, `nonZeroAlpha > 0`, and canvas hash counts alone do not prove motion or morphs played cleanly.

After a change, rebuild and verify again. The page reload fetches the built extension; the server normally needs no restart. Stop your server with `down` when done. Preserve state and follow a refusal when process ownership is uncertain.

Before writing a custom workbench probe, read [probe caveats](references/custom-probes.md).
