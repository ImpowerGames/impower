# Source of the line-timing fixture

Every picture in `project/assets` is original and was written by `generate.mjs` in this folder. The project contains no third-party art.

Regenerate the pictures with `node .agents/skills/drive-web-editor/fixtures/line-timing/generate.mjs` from the repository root. The same script gives the same bytes.

| File | What it is |
| --- | --- |
| `project/assets/iris.svg`, `project/assets/toby.svg` | The portraits of the two speakers, 600 by 800, each with a `face` group that draws `calm`, its default, or `smile`. |
| `project/assets/street.svg`, `project/assets/garden.svg` | The two backgrounds, 1600 by 900. |
| `project/assets/ui_box.svg` | The text box, 800 by 200, with a `shape` group that draws `dialogue`, its default, or `action`. |

`project/main.sd` and `lines.json` are written by hand. `lines.json` lists the start line and the line each click fires, so a change to the script changes it too.

`frames/narration-after-speech.json` is what the command's probe read from this project after one click, saved with `--keep-frames`. The test reads its figures back.
