# How long after a click each part of a line shows

All commands run from the worktree root unless stated otherwise.

The `line-timing` command plays lines in the web editor's preview, clicks through them, and reports for each click when each part of the line first shows and what jumps. It reads computed styles on every frame, which costs the page about a millisecond a frame, so take stalls and dropped frames from [pacing](pacing.md) instead.

```bash
node .agents/skills/drive-web-editor/driver.mjs up
node .agents/skills/drive-web-editor/driver.mjs line-timing --out <evidence-directory>
node .agents/skills/drive-web-editor/driver.mjs line-timing --project <dir> --cases 3885:3,149:3 --browsers 3 --repeat 3 --out <evidence-directory>
```

It needs the same-origin launch `up` makes by default. Each browser takes a profile made for it and removed afterwards, seeds the project, sizes the game view to 1280 by 720, puts the preview on the start line and presses Play From Here. That first line is not measured. Each click then waits for the line before it to finish typing and 1.5 seconds more. The browser is visible by default and has to stay uncovered; `--headless` has no real display or sound output, and its sound delay is not a player's.

Without `--project` it plays the fixture in `fixtures/line-timing/`: `project/` is the game, `lines.json` lists the line each click fires, and `SOURCE.md` says where the pictures come from. A click that fires another line than the listed one fails.

`--project <dir>` plays a real project from each `<line>:<clicks>` of `--cases`, a line of its `main.sd` and how many clicks to follow it for. The evidence holds the project's words and pictures, so for a project outside the repository `--out` must be outside it too. Without `--out` it goes to a new directory in the checkout's ignored `.tmp/`, which clean-worktrees removes after 24 hours. Keep a private project out of published reports.

`--browsers <n>` is how many fresh browsers play the cases (1 by default) and `--repeat <n>` how often each plays them (2 by default). The first time a browser plays a line is reported in a table of its own, because its pictures are drawn then.

## What one click measures

Each figure is in ms and read from the first frame that draws it. A frame is read after the page has laid it out and before it is drawn, so the read holds what the frame shows.

- From the click, which is the time of the pointer press:
  - `received`, `ready` and `fired`: the marks the player records for the line ([pacing](pacing.md) describes them).
  - `firstChange`: the first frame in which something drawn changes its box, opacity, picture or letters. A motion that was already running at the click, such as a bobbing arrow or a panning background, does not count; its element leaving does. What leaves or moves before the words are due can show before `fired`.
- From the line firing:
  - `pictures`: each picture that was not in its place at the click, with its first frame and `faded`, whether its opacity passed between 0.05 and 0.95 on the way in. The opacity counts every element that holds the picture. `arrives` is false for another look of a picture already in that place, such as the same speaker's next expression. The line "New portraits" counts only portraits that arrive.
  - `firstLetter`: the first frame that shows a letter of the line's words. The speaker's name does not count.
  - `boxLastResize`: the last frame in which an element around that letter's text changed size, and `letterAfterBox`, the time from it to the first letter. Both are empty when the box kept its size. The text's own element is left out, because it takes the size of the words.
- `longestGap`: the longest time between two frames, from the click until the last line it led to has finished.
- `jumps`: each element on screen in two frames in a row that moved more than 2 pixels between them with no transition or animation running on it or on an element that holds it, with its frame, distance and classes. An element has moved when both of its opposite edges went the same way, by the smaller of the two distances, so a box that grows around its middle or from one edge has not moved. What moves along with an element that jumped is reported once, as that element.
- `followedBy`: the lines that fired by themselves after this one, before the next click. Every part is read only in the frames before the first of them fires, so none of their words, pictures or boxes count as this line's; only `longestGap` and `jumps` run on through them. They get no row of their own, and this line's row names them.
- `sound`: whether the page's sound was running and the delay its output reports. The page holds every line for that delay plus 20 ms, so compare figures from two machines only with it in hand.
- `loadBefore`: the machine's CPU load for three seconds before the browser's first click. At or over `--quiet-limit` percent (25 by default) the run is marked not quiet and its figures are not to be judged.

Letters, pictures and text places are found by what the player writes in every game: `.textletter`, `span.instance[image]`, `.content`, and the elements named `speakername`, `speakerparen`, `choice`, `backdrop` and `portrait`, the first two of which hold the speaker's name. A picture change drawn inside a picture, such as a morph's bend, is not seen as a change of its own.

## A slowed page

`--slow <n>` slows the page's own thread n times with the browser's CPU throttling, which refuses workers. The report names the factor and the workers' full speed beside every table and line.

| Part of a line | Slowed |
| --- | --- |
| The story working out the line, in the game's worker | No |
| The page answering the click and taking the line in, which `received` includes | Yes |
| Reading a vector picture's layers and drawing them, making a morph's frames and a `mask` outline's shape | Yes |
| Styles, layout, motion and showing the line | Yes |
| Cutting an image file's layers to their painted part (`packages/spark-web-player/src/app/morph/layerTrim.ts`) | No, a worker |
| Encoding a `mask` outline (`outlineWorker` in `packages/spark-web-player/src/app/morph/MorphPlayback.ts`) | No, a worker |
| Making the file of a picture with options, such as `toby:face.smile`, and answering its request (`impower-dev/src/workers/sw.ts`) | No, the service worker |
| The browser's own image decoding, rasterising and graphics work | No |

The wait for pictures, `received` to `ready`, holds rows of both kinds, so it does not scale by the factor. On a player's slow machine every row is slow, so a slowed reading can understate that wait. Read `received` the same way: only the page's part of it is slowed.

## Reading the output

The command prints one row for each line and writes `report.json` in `--out` with every click's figures, plus a screenshot after each click of the first round. `--keep-frames` also keeps what was read after each click, which shows how a jump or a late part came about.

It exits nonzero, naming the line, when a click fires no line within 20 seconds, when a line with words never shows a letter, when a line never finishes, or when the setup fails. For a project the command knows a line has words from the letters the player wrote, so a line whose words no open layout holds reads as one without words.

To compare a change, run the base and the change in the same sitting on the same machine with both runs quiet.
