# Extension verification options and reports

All commands run from the worktree root unless stated otherwise.

`verify` options: `--file <name>` (the file to open from the explorer, `main.sd` by default; a name at the top level of the served folder, matched exactly, so a file of that name in a subfolder is never the one opened), `--hover <word>` (put the cursor on the word and open the hover with Ctrl+K Ctrl+I; a whole word, on the first rendered line that holds it), `--line <text>` (only look for the word on a line containing this text), `--hover-image` (the hover must carry an image, or the run fails; for a change whose point is the image), `--shot <out.png>`, `--hover-shot <out.png>` (the hover widget alone; `--line`, `--hover-image` and `--hover-shot` are refused without `--hover`), `--probe <file.js>` (body of an async function evaluated in the page; its return value lands in the JSON), `--settle <seconds>` (how long to wait for the diagnostics to stop changing, 60 by default and never below 30, since a file the server finds clean needs 25 readings a second apart before the rule can call it settled, plus 5 s for taking them; a run whose diagnostics have not settled by then is a `failed` entry), `--headed`.

## 3. Drive it

`--complete '<line>:<col>=<text>'` uses Ctrl+G and checks its proposed destination before accepting it. The line and column count from one, and the column uses Go to Line's visual cells. A tab or wide character can occupy several cells, and Go to Line snaps to the nearest caret position inside one. The status bar can display a different column for the same caret. The driver inserts the text as one Monaco edit so the suggestion request sees the entire input. It reports automatic suggestions or asks with Ctrl+Space if no labels appear. For example, when line 2 contains two spaces followed by `[[mia]]` and the project has a layered `mia` asset with a `face` group, `verify --complete '2:8=:face.' --shot completion.png` inserts `:face.` before the closing brackets. The browser edit is unsaved.

`--debug` adds the served-workbench Game Preview and Run & Debug UI probe and requires the same complete runtime freshness check as desktop mode. `--expression <text>` and `--result <text>` assert an exact Debug Console result (default `1 + 1` and `2`); `--debug-shot <png>` captures the paused variables, stack and evaluation. These three flags require `--debug`. See [desktop scenarios](desktop.md) for the independent desktop probe and the breakpoint limitation.

```bash
node .agents/skills/drive-vscode-web/driver.mjs verify --hover missing_backdrop --shot after.png --hover-shot hover.png
```

`verify` loads a fresh page, scrolls the Explorer if the exact top-level file is off-screen, opens the file, waits for the language server's diagnostics to settle, runs the requested hover and completion steps in that order, takes screenshots, and prints the report. Verified output shape (`consoleErrors`, `consoleNoise`, `url`, `project` and `build` omitted here; the repro above, with a hover on the image reference `missing_backdrop`):

```json
{
  "file": "main.sd",
  "failed": [],
  "editor": "main.sd",
  "opened": true,
  "settled": true,
  "settledAfterS": 9,
  "extension": { "activated": true, "answered": true },
  "diagnostics": {
    "problems": "0 2",
    "problemsLabel": "Warnings: 2",
    "squiggles": { "error": 0, "warning": 2, "info": 0 }
  },
  "hover": {
    "word": "missing_backdrop",
    "line": 5,
    "col": 19,
    "cursor": "Ln 5, Col 19",
    "present": true,
    "text": "Cannot find image named 'missing_backdrop'sparkdown main.sd(5, 19): View Problem (Alt+F8) No quick fixes available",
    "img": null
  },
  "hoverScreenshot": "C:\\...\\hover.png",
  "screenshot": "C:\\...\\after.png"
}
```

How to read it, before trusting the PNG:

- `opened` is true only when the exact top-level Explorer row was clicked and the active editor tab carries the requested title. The `editor` field joins the tab's `.label-name` and `.label-suffix` because some builds render the extension separately. If the Explorer could not reach the file or a different editor opened, `opened` is false and `failed` gives the reason. A stalled or timed-out scan leaves the file potentially off-screen. If the scan reached the end without a match, use `status` to check the served folder.
- `settled` and `settledAfterS` report whether and when the diagnostics stopped changing. The driver reads them once a second and counts only readings with a numeric counter. It compares the whole reading, including the Problems label and visible squiggles. After any change, it requires eight matching readings at the end. If the readings never change, it also requires at least twenty-five readings and both extension marks below. The last reading must carry a number. A failure names the unmet condition and reports the final reading at the end of the `--settle` budget.
- `extension.activated` records the extension's own status bar item. `extension.answered` records whether a document-symbol breadcrumb follows the file name. An ellipsis (`…`) counts because the outline has symbols and the caret is outside them. If the scratch file already has a scene, check the scratch workspace's breadcrumb settings. Set `breadcrumbs.enabled` and `breadcrumbs.showClasses` to `true`, and `breadcrumbs.filePath` and `breadcrumbs.symbolPath` to `"on"`. If the document needs a symbol, put `scene DriverProbe` on the first line with `end` on the next. The fresh editor opens at the start of the file, so the breadcrumb can show the scene name. Use `scene start` if the project lacks a start scene. Refresh the served copy with `up --sd <scratch-file>` or edit the file inside the already-served scratch project. To switch project folders, run `down` then `up --project <scratch-folder>`. Rerun `verify` on the served file. A hover can answer on a file whose breadcrumbs carry only its file name.
- `diagnostics.problems` is the status bar's workspace counter, errors then warnings. A diagnostic in another file counts as a change for the settle rule. `problemsLabel` is the counter's label, such as `No Problems`. `squiggles` counts underline overlays by severity on the visible Monaco lines (about 45 lines at the driver's 900 px). If activation or symbols are missing, check `consoleErrors` and the server log that `status` names.
- `hover`: `line`, `col` and `cursor` say where the hover was asked for. `line` is the gutter number beside the rendered line, and a line with none is a `failed` entry, since the caret cannot be placed on a line the driver cannot name. `col` counts characters on the rendered line, where Monaco draws a tab as several, and `cursor` is the status bar's reading after the click, a visual column that counts the same way; neither is the model's column on a tab-indented line, so the driver judges the click by the caret's left edge in pixels against the word's own edges rather than by a column (a line caret and a block caret both start on the character boundary), and a caret off the word lands in `failed` rather than in a hover attributed to the wrong word. `present: false` lands in `failed`. The language server answers a hover only for a reference to an image asset (`packages/sparkdown-language-server/src/utils/providers/getHover.ts`), and Monaco adds any diagnostic under the cursor to the same widget, so on a word carrying a marker `text` is the diagnostic message and `img` is null; on an image reference `img` reports whether the `<img>` has a `src`, the size it rendered at, and its `natural` size once loaded (`complete: true`), and `text` is empty. An image with no `src`, one still loading after ten seconds, or one whose natural size is `0 x 0` (what a `src` the workbench cannot fetch leaves behind, since `complete` is true after an error too and the hover's own height keeps the box at full size) is a `failed` entry. A hover with no image at all is a clean pass unless `--hover-image` was given, so a change whose point is the image passes that flag, or the report cannot fail for the image being gone. A word that is neither opens nothing, which is the extension working, not failing.
- `completion` records the requested `line` and `col`, the status bar's `cursor`, the input sent as `typed`, and whether the widget was visible in `popupPresent`. `options` lists the rendered row labels, which can be a window into a longer list. `selected` holds the focused row's label and detail when available. A caret mismatch or missing labels adds a `failed` entry. Diagnostics in this report were read before typing. Run completion with `--shot` and without a later debug or custom probe step to inspect the widget in the page screenshot.
- `failed` lists every step that could not do what it was asked, including anything that threw part-way; the report is printed whatever happens. An empty list with the screenshot you wanted is the pass; a non-empty list exits 1, so `verify ... && open after.png` cannot open a screenshot of the wrong thing.
- `consoleErrors` holds console errors and page errors, with known matches (two `404 (Not Found)` resources, the `FileSystemObserver` file watcher, the `Not Found` page error) counted under `consoleNoise`. A zero means no matching error was captured; an error the list does not know stays in `consoleErrors`.

Unknown `consoleErrors` also fail verification. The served surface reports diagnostic counts; use [desktop scenarios](desktop.md) when exact diagnostic expectations or full/range semantic-token health are required.

Then open the PNG and look at it. The JSON is a convenience, not the gate.

After a change, rebuild using [build instructions](build.md) and run `verify` again. Each `verify` loads a fresh page, which fetches the extension from disk, so the server does not need restarting. `verify` drives only the server its own record started: a record whose pid is another process by now is refused with `down` then `up`, so a report never describes another worktree's workbench under this worktree's build.

## 4. Time an edit to its diagnostics

`diagnostics` types an edit into the served workbench and reports how long the language server takes to send the file's diagnostics, the figures the web editor's `diagnostics` takes (read [diagnostics after an edit](../../drive-web-editor/references/performance.md#diagnostics-after-an-edit) for each figure and the options it shares). It measures the folder `up` serves, so serve the project first:

```bash
node .agents/skills/drive-vscode-web/driver.mjs up --project <folder>
node .agents/skills/drive-vscode-web/driver.mjs diagnostics --project <folder> --file Scripts/ui.sd --line 303 --word 100% --options 90%,80%
node .agents/skills/drive-vscode-web/driver.mjs diagnostics --line 6515 --word important --options urgent,pressing,vital
```

For the fixture, write it with `node scripts/bench/preview-fixture.mjs <dir>`, serve it with `up --project <dir>`, and pass the target line it prints: `diagnostics --line 2418 --word concerned`. `--project` is a check: the run is refused unless the server serves that folder. `--file` is a path inside the folder, opened by expanding its folders in the Explorer (Quick Open finds no files in the served workbench). The command waits for the file's diagnostics to settle by the rule `verify` uses, for up to 300 s, since a large project's first compile takes a minute or more.

Each sample puts the caret after the word with Go to Line, selects it with Shift+Left until the status bar reads `(<n> selected)`, waits for the language server to go quiet, and types the option with real key presses (clearing the selection with Backspace and removing auto-closed characters with Delete when an option contains brackets or quotes, so unclosed edits like `[[bunny` and `{1 + }` land verbatim). `--shot <file>` saves a screenshot of the workbench on the first measured edited sample so rendered squiggles can be inspected, and `firstDiagnostics`, `projectDiagnostics` and `summary.lineDiagnostics` record the published diagnostic `severity`, `range`, `code` and `message`. The status bar's problem counter, which `verify` reads once a second, cannot time this: the run reads the language server's worker instead. The browser is launched with a remote debugging port, the worker titled `ExtensionHostWorker -> sparkdown-language-server.js` is attached over the Chrome DevTools Protocol, and the same wrapper the web editor's command installs stamps each message on the worker's clock, at 0.1 ms resolution. The keydown is read in the workbench page. `clock` reports the resolution and how far the worker's clock fell outside the page's readings around it; the language server runs under the extension host's origin, which can put the two clocks in different renderer processes, and `skewMs` is the check that they agree.

`projectMs` ends at the project compile's diagnostics, before the type warnings: the type check runs after the compile. `typesMs` is the time from the key to the publish that carries them, so it is the figure for how long an author waits for a type warning. When the edit left the file's diagnostics as they were, nothing is published and `typesMs` is the moment the server read the check's answer (`typesSent: false`). A sample whose type check never answered, or could not check, fails with that reason.

The report is the web editor's, with `serverWorker` naming the worker it read and `initial` the status bar's reading when the opened file had settled. Edits are not saved: the file on disk is unchanged, and the run types the word back so `restoredMatches` can say the editor's line reads as on disk. The served workbench is the browser build of the extension; a desktop host is not measured.

---
