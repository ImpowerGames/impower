# Functionality

This is an extension for Visual Studio Code which allows you to create `spark` games and screenplays using [Sparkdown](https://github.com/ImpowerGames/impower/tree/main/sparkdown) syntax.

## Features

- Syntax Highlighting
- Error Checking
- Autocompletion
- Screenplay PDF Export
- Translation CSV Export
- Game JSON Export
- Live Screenplay Preview
- Live Game Preview

# Usage

1. Open any `.sd` or `.sparkdown` file in Visual Studio Code.

2. Click the ![Sparkdown](https://raw.githubusercontent.com/ImpowerGames/impower/deploy/dev/.github/images/sparkdown-vscode-icon.png) icon in the activitybar to open the Sparkdown Sidebar.

![Screenshot](https://raw.githubusercontent.com/ImpowerGames/impower/deploy/dev/.github/images/sparkdown-vscode-screenshot-00.png)

> From the sidebar, you can...
>
> - Navigate through your screenplay using the `OUTLINE` panel.
> - View the Live Preview, export your Screenplay, and more, using the `COMMANDS` panel.
> - Quickly lookup sparkdown syntax in the `CHEAT SHEET` panel.

## Module files

The extension opens `.sdm` files as the `Sparkdown Luau` language. A `.sdm` file is Luau from its first line, and it is highlighted and checked as the Luau a Sparkdown script reaches with `run`. Every `.sdm` file you open is sent to the Sparkdown language server, including one outside a Sparkdown project.

The extension opens `.luau` files the same way. If you use another Luau extension, such as luau-lsp, and want it to own `.luau` files instead, add a `files.associations` entry to your settings:

```json
"files.associations": {
  "*.luau": "luau"
}
```

## Projects

A project is the folder of its main script, `main.sd`: every `.sd` script and every asset under that folder belongs to it, with no line to write to bring a script in. A subfolder with its own `main.sd` is a separate project, whose scripts and assets are not part of the parent's, so a workspace can hold several projects at once, and assets in folders outside a project do not collide with its asset names. (The web editor's layout migration currently moves a sub-project's assets out of its folder, so this separation holds in a folder layout such as the one VS Code opens.) Workspace discovery finds scripts and assets anywhere below the opened folder. Files and folders named `node_modules`, or whose name starts with `.`, belong to no project; an explicitly opened folder can itself be hidden. The [Basic Concepts guide](https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Structure.md#28-scripts-and-projects) describes the rules for scripts other than `main.sd` and the two forms of `run`.

## Previewing suggestions in the Game Preview

When the Game Preview is open and stopped, highlighting a suggestion in the autocomplete list shows the scene as it would look with that suggestion accepted. Moving to another suggestion updates the preview, and moving back shows the earlier one again. The suggestion's details panel does not need to be open; its thumbnails are still there when you open it. The [suggestion preview guide](https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/SuggestionPreview.md) explains which scene is shown and how long a preview takes.

A highlighted suggestion is only a preview. Your script, its undo history, the saved file, the Problems panel and anything you export stay as they are until you accept a suggestion.

- Pressing Escape, clicking in the text, switching to another file or moving the focus out of the editor closes the list and returns the preview to your script as it is. When the focus moves out of the editor, for example to the Explorer or the Command Palette, the preview can take up to half a second to return.
- Accepting a suggestion inserts it as usual. The preview keeps showing that suggestion until the script has been compiled with it, so it does not flicker back to the old picture.
- The preview's toolbar says "Previewing" while a suggestion is on screen and "Preparing suggestion preview…" while one takes a moment. When a suggestion cannot be previewed, including a suggestion that comes from another extension rather than Sparkdown, the last picture stays and the toolbar says "Cannot preview this suggestion yet — showing the last valid preview". If you close the list while your script itself cannot be previewed, it says "Cannot preview the current document — showing the last valid preview".
- Only a Game Preview that is already open and stopped takes part. The preview never opens itself, a hidden preview stays as it is, highlighting suggestions does not change a game that is playing or paused, and Play always starts from your script, never from a suggestion.

VS Code tells extensions which suggestion is highlighted through its inline suggestion system, so while a suggestion list is open and the Game Preview is open, the extension asks VS Code for inline suggestions. This works whether or not `editor.inlineSuggest.enabled` is on, and no setting is changed. Other extensions that offer inline suggestions are asked at the same time, so their grey inline text can appear next to the highlighted suggestion even when inline suggestions are turned off. Pressing Enter still inserts only the highlighted suggestion.

## Inspecting a synth in Game Preview

With Game Preview open, stopped and following the cursor, move the caret into a `define … as synth` block to see its wave, volume and pitch graphs and its parameters. Use **Sparkdown: Edit Synth** from the Command Palette to open the inspector explicitly. Press **Play** in the inspector to audition the sound, or hold it to hear the sound repeat at dialogue pace. Press the keys in the Pitch group to try other notes. Use **Preview settings**, the gear on the bar under the Game Preview, to set beat audio and inspector audio independently. The same menu sets whether the preview follows the cursor and plays each beat as the cursor lands on it, and whether the game plays as Visual Novel or Interactive Fiction. Drag a slider in the inspector to change a value; releasing writes one edit and plays it once. Put the caret on a synth value and run **Sparkdown: Increase Value** or **Sparkdown: Decrease Value** to change it by one step; bind them in Keyboard Shortcuts to nudge from the keyboard.

Select **Randomize** in the inspector and press a preset family such as Coin, Jump, Clack or Typewriter to write a new variation into the definition as one edit. It plays once when inspector audio is on, and is written either way. Press the family again to roll again. **Edit > Undo** and **Edit > Redo** in the script step through rolls and value changes in order, without playing anything; press **Play** to hear the current sound. The inspector's tabs and buttons use the workbench theme, including high contrast.

[Previewing a Line](../packages/sparkdown/docs/guide/PreviewingALine.md#inspecting-and-auditioning-a-synth) describes how to move between the script and inspector.

# Extension Settings

This extension contributes the following settings:

- `sparkdown.preview`: Sparkdown Preview
- `sparkdown.export`: Sparkdown Export
- `sparkdown.editor`: Sparkdown Editor

> You can modify the look of your exported screenplays from `File > Preferences > Settings > Extensions > Sparkdown > Sparkdown Export`

# Development

> For contributors building the extension from source (not installing it from the
> Marketplace).

Follow the [root dependency setup](../README.md#local-development), then start
the extension's dev build loop with the root launcher:

```sh
npm run vscode:dev # at the monorepo root — builds + watches the extension
```

`vscode:dev` runs this package's `watch` (`npm-run-all -p watch:*`), which builds
and watches everything the extension bundles: the language server, the
spark-web-player, the screenplay-PDF exporter, and the screenplay / game /
inspector webviews, plus the extension host code itself.

Alternatively, open the monorepo root and press **F5** using _Launch vscode-sparkdown_. Its background task builds and watches both workers and all three webviews, then starts the extension build and worker copier. The development host opens only after the initial runtime outputs are ready, including when those outputs were missing. Reload the development host to load subsequent extension or webview builds. Use one of these watch workflows at a time.

> Working on the **web app** instead of the extension? Use `npm run web:dev` from
> the root — see the [root README](../README.md).

# Known Issues

[Issue Tracker](https://github.com/ImpowerGames/impower/labels/vscode)

- TODO: Game PWA Export

---

## Thanks / Third-party licenses

Forked from the wonderful extension [BetterFountain](https://github.com/piersdeseilligny/betterfountain) by Piers Deseilligny, covered by the [MIT License](https://github.com/piersdeseilligny/betterfountain/blob/master/LICENSE.md)
