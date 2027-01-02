# 9. Loading and preloading

The engine loads a scene's images, fonts, sounds, and video before the story needs them, so nothing appears or plays late. Most of this is automatic. This chapter covers what happens on its own, the `load` arrow for chapter transitions, and how to restyle or replace the loading screen.

## 9.1 What happens on its own

While the story runs, the engine keeps the assets of the next few beats loading in the background, through every branch, and follows the scene's diverts into the scenes it can reach next. The next line that shows pictures loads alongside the current one, so clicking on to it rarely waits. Every line still waits for its own images and audio before it displays, so a slow connection delays a line rather than showing it without its portrait.

Once a line has finished typing and no move or transition is running, the player also draws the pictures of the lines ahead, nearest first and through every branch, so the next line does not wait for them. When one of the next eight lines changes a picture into another with a morph, the frames of that change are drawn as well, and so are those of every line in an exchange that a click can show at once. A change that only an option or an undecided `if` leads to is drawn without them until the story reaches it. If a click shows the rest of an exchange before everything is drawn, all of its lines wait and then start together. The lines drawn ahead run up to the `predict_distance`th line that shows text, counting only lines the story can still reach from the current one: once it is inside one arm of an `if` or under one option of a choice, the other arms and the scenes only they lead to are left out, except inside a `while`, `for` or `repeat`, whose next turn can take them. A story that comes round by a divert has them loaded ahead again once it is back before the choice. A scene that an option leads to on the option's own line, or that an arm of a `match` leads to, is still loaded ahead. At the end of a scene they go on into each next scene a `load` has loaded, as far as `load_distance` reaches, unless `predict_distance` is `0`, which keeps them to the current scene. Each picture is drawn at the largest size it reaches while it stays on screen over those lines, from its framings, its style scale and the scale keyframes of its effects, so a later zoom does not draw it again. A looping idle animation does not hold this back, a click that skips the typing starts it at once, and any click or key stops it. The editor's preview draws the pictures of the lines after the cursor the same way, without the frames of changes, which it does not play.

In the editor's preview, the line under the cursor waits for its own images before it shows, and for the sounds heard there while beat audio is on. The lines after it then load as they would if the story were played from that line. Their sounds load only while beat audio is on, and videos do not load. Moving the cursor to another line starts over from that line, and whatever was still waiting to load only for the old one is dropped.

Fonts load per layout. A font is loaded when a layout whose styles use it mounts, and released when that layout closes. The fonts `stage`, `main` and `curtain` use load at connect.

These are the settings and their defaults:

```sparkdown
override config.assets {
  predict_distance = 32
  predict_cache_size = 300
  load_distance = 0
  load_cache_size = 0
  trim_layers = true
  beat_timeout = 8
  load_timeout = 30
  loading_min = 0.5
  loading_transition = "fade"
}
```

| Key | Meaning |
| --- | --- |
| `predict_distance` | Beats ahead of the current one whose assets keep loading, in play and in the editor's preview. `0` means the rest of the current scene. |
| `predict_cache_size` | Megabytes prediction may keep loaded. What is on screen, playing, mounted, or brought in by `load` does not count. Files and the pictures drawn ahead share it in one order: a nearer line's come before a further line's, and a line's files before its drawings, counting only lines the story can still reach. The in-between frames of a movement come last for every line but the nearest one, so they never take the room of a coming line's files or still pictures. Beyond it, files no line ahead uses are dropped first, the least recently used first, and then the files and drawings of the lines furthest ahead. The nearest line ahead that loads something always has room: its files stay even when they alone are larger than this, and its drawings may take up to this much. What was dropped is loaded or drawn again once there is room for it or its line is the nearest one. A sound counts at its decoded size, four bytes for each sample of each channel, which is many times the size of a compressed file. A picture drawn ahead counts each canvas and frame at its drawn width times height times four bytes, and a drawing a shown line uses is never dropped. `0` means never drop any. |
| `load_distance` | Beats of a scene a `load` waits for. `0` means the whole scene. |
| `load_cache_size` | Megabytes `load` may keep pinned across the loaded scenes still on the callstack. A scene beyond it keeps what fits, in flow order, and streams the rest as it is reached. `0` means no cap: a `load` keeps its whole scene. |
| `trim_layers` | Whether each layer file of a layered picture is cut to the box of its painted pixels as it loads, and counted at that size against `predict_cache_size` and `load_cache_size`. Pictures look the same either way; `false` only stops the cutting. Single images, SVG files and masks are never cut. |
| `beat_timeout` | Seconds a line may wait for its pictures and sounds, which load together, and for its [pictures to be drawn](./Portraits.md#how-pictures-are-drawn-before-a-line-shows), before displaying anyway, while the game plays and in the stopped preview. In the stopped preview, a line waits for sounds only while beat audio is on: the looping sounds heard there, and the line's own sounds when the beat is played. A file that failed to load, or that a line already waited this long for, holds up no later line; its picture shows with the next line that asks for it after it arrives. A checkpoint restore and a layout mount wait for their assets under the same limit. A saved looping sound still loading when a restore stops waiting starts once it loads, if the game still holds it. `0` means never time out. |
| `load_timeout` | Seconds a `load` may wait before giving up and continuing. `0` means never give up. |
| `loading_min` | Seconds the `loading` layout stays up once a `load` opened it. |
| `loading_transition` | Transition used to open and close `loading` when `load` names no transition with `using`. |

Change any of them with `override`. The settings you leave out keep their values:

```sparkdown
override config.assets {
  predict_distance = 16
  loading_transition = "screenfade"
}
```

[Changing an existing definition](./AnimationTheme.md#changing-an-existing-definition) covers `override` and `replace`.

## 9.2 The `load` arrow

Put `load` after an arrow to load the whole target scene behind a loading screen before going there:

```sparkdown
scene Chapter1
  N: The road ahead is long.
  -> load Chapter2
end
```

`-> load Chapter2` opens the `loading` layout, loads every asset `Chapter2` references (and a world named `Chapter2`, if one is defined), waits for at least `loading_min` seconds, closes the layout, and diverts. Leaving `Chapter1` this way releases the assets `Chapter1` had loaded, except anything `Chapter2` also uses or anything still on screen or playing.

The same keyword works on a tunnel and on a thread:

```sparkdown
scene start
  -> load Interlude ->
  <- load Sidebar
end
```

A tunnel and a thread come back to the scene that called them, so that scene keeps its loaded assets while they run; the called scene's assets are released when it returns.

## 9.3 The `load` directive

`load` is also a directive, for loading without changing scene or for choosing the transition:

```sparkdown
scene start
  [[load Chapter2 using fade]]
  [[load Gallery Credits]]
end
```

The directive loads each named scene or world in turn behind the loading screen. `using` names the transition that opens and closes the loading screen for that load, in place of `loading_transition`. A `load` line takes one `using` and no `with`; the editor marks a `with` there as an error and, when its name is a transition, offers to change the word to `using`. A `load` on an arrow is the same as writing `[[load Name]]` on the line before the arrow.

## 9.4 Restyling or replacing the loading screen

The loading screen is the built-in `loading` layout. Restyle it the way you restyle any layout:

```sparkdown
override style.loading {
  (>> background) { background_color = "navy" }
  (>> level) { background_color = "gold" }
}
```

Or replace it entirely:

```sparkdown
replace layout loading {
  column {
    text "Loading {game.loading.name}… {game.loading.percent}%"
    bar {
      level #transform="scaleX({game.loading.progress})"
    }
  }
}
```

While a load runs, the engine keeps the `game.loading` table up to date, and any binding in your layout can read it: `game.loading.percent` is a whole number from 0 to 100, `game.loading.progress` the same value from 0 to 1, `game.loading.loaded` and `game.loading.total` the counts behind it, `game.loading.name` the scene or world being loaded, and `game.loading.active` whether a load is running. The built-in bar is nothing more than `level #transform="scaleX({game.loading.progress})"`, so a replaced layout can scale, show, or hide anything the same way. None of it is saved into checkpoints.

## 9.5 Video

When the game is playing, video files load alongside audio as the story approaches them, and a line that shows a movie or plays a cutscene waits for its file like a line waits for its sound. A movie on screen keeps its file loaded until it leaves. The editor's preview loads no video ahead of time; it reads only the start of a file to show its first frame. [Video](./Video.md) covers playback.
