# 2. Basic Concepts

---

## Sparkle at a glance

Here's a quick example of what a Sparkle layout looks like:

```sparkdown
replace layout main { -- a layout named main
  column #child_gap=24 { -- an element with a prop, and a block of children
    text "Welcome, {player.name}!" -- an element with an interpolated {value}
    button.start "Begin" @click=start_game -- an element with a class and a bound event
  }
}

store player = { name = "Hero" }

scene start_game()
  You enter the city.
end
```

- **Layouts** hold your UI.
- **Elements** create the visible or interactive parts.
- **Blocks** (`{ … }`) hold an element's children.
- **Classes** (written with a dot, like `.start`) let styles target an element.
- **Content** (in quotes) is what the player sees.
- **Props** (`#name=value`, or `#name` alone to switch one on) customize layout, style, or behavior.
- **Events** (`@name=action`) respond to interactions.

---

## 2.1 Layouts

A **layout** is a tree of UI — a menu, a HUD, a dialog, an inventory panel.

You create one with the `layout` keyword, and everything inside its `{ … }` is what it displays:

```sparkdown
replace layout main {
  column #child_gap=24 #child_align=center {
    text "Feature Creeper"
    button "Start" @click=start_game
    button "Options" @click=open_settings
    button "Quit" @click=quit_game
  }
}

function start_game() end

function open_settings() end

function quit_game() end
```

- **The layout's name** (like `main`) identifies it.
- **`replace`** puts your layout in the place of one that already exists. Sparkdown has a `main` layout of its own, so yours needs the word; a layout with a new name is written without it.
- **A layout named `main` shows automatically** when the game starts, over the pictures in the built-in [`stage` layout](./Layouts.md#the-stage-and-the-curtain). Other layouts are shown on demand — see [Layouts & Navigation](./Layouts.md). A layout named `loading` is the loading screen the `load` arrow shows — see [Loading & Preloading](./Loading.md).
- **Everything between `{` and `}`** is the element tree.

Every declaration takes a brace body. A data or config kind is declared with `define KIND.NAME { … }`, such as `define character.hero { … }` or `define style.settings { … }`, and `layout` and `component` are declared with their own keyword, as in `layout settings { … }`. To change one that already exists, see [Changing an existing definition](./AnimationTheme.md#changing-an-existing-definition). The story's `scene` and `branch` close with `end`, and a Luau block inside a function or a handler keeps Luau's own openers, such as `then` and `do`, and closes with `end`.

The story never falls into a scene or a branch, or out of one. A scene runs its own lines from top to bottom and skips every `branch` written in it, including what the branch holds up to its `end`; the scene's lines after that `end` run next. A branch runs only when the story goes to it, and reaching its `end` does not return to the scene. A scene that starts with a branch does not enter it, so write `-> name` where the branch should run:

```sparkdown
scene start
  You reach the gate.
  -> knock
  branch knock
    You knock twice.
  end
  This line never runs: the story went to the branch, which ends at its end.
end
```

Without `-> knock`, the scene shows "You reach the gate." and then the last line, and the branch never runs.

What a scene's or a branch's `end` does depends on how the story got there. Reached by a divert (`-> name`), it ends the story. Reached by a tunnel (`-> name ->`), it also ends the story: a tunnel returns to the line after it only through `->->`, so end every flow a tunnel goes to with `->->`. Reached by a thread (`<- name`), it ends the thread, and the story goes on after the `<-`.

The editor marks lines the story can never run with the hint "Unreachable statement detected.", which VS Code draws faded and the web editor underlines with dots. It marks a branch that no divert, tunnel, thread or choice goes to, from its `branch` line to its `end`, and the lines after a `done`, a `fin` or a divert that leaves (`-> name`, `-> a -> b`, `->->`, or a line of text ending in one, such as `You leave. -> outside`), up to the next `label`, `branch`, choice, arm, `else`, `elseif` or `end` of the body that holds them. A tunnel that returns (`-> name ->`) and a thread (`<- name`) leave nothing marked. The mark is a hint: the script still compiles and plays. A scene is where a story can start, so a scene nothing goes to is never marked.

> A layout can hold other layouts that take turns, listed in a `slot`. You rarely need that until you have more than one full-screen layout — [Layouts & Navigation](./Layouts.md) covers it.

---

## 2.2 Elements

**Elements** are the building blocks of a layout.

They're things you can **see** (like `text` and `image`) or **interact with** (like `button` and `input`). You add one just by writing its name:

```sparkdown
button "Press me!"
```

Common built-in elements:

| Element                                             | Purpose                                                       |
| :-------------------------------------------------- | :------------------------------------------------------------ |
| `text`, `stroke`                                    | Display text                                                  |
| `image`, `mask`                                     | Display an image                                              |
| `box`, `row`, `column`, `stack`, `overlay`          | Group and arrange children (see [below](#names-and-plain-containers)) |
| `scroller`                                          | Group children the player can scroll through                  |
| `button`, `link`                                    | Clickable controls                                            |
| `input`, `slider`, `checkbox`, `select`             | Interactive widgets (see [Interactive Widgets](./Widgets.md)) |
| `list`, `table`, `foldout`, `h1`, `quote`, …        | Parts of a page (see [Lists, Tables and Page Elements](./Elements.md)) |

Story image directives such as `[[mia]]` can also select a layered portrait's expression, clothes, or props: `[[mia:happy:hat]]`. See [Character Portraits](./Portraits.md) for naming SVG layers, using image-file folders, and defining reusable looks. These directives belong to the story; an `image` element belongs to a UI layout.

### Names and plain containers

The first word of an element names it. A built-in element (`text`, `button`, …) or one of your own [components](./Components.md) does what it always does. Any other name makes a **plain container**: an element that holds its children and is named after what it is.

```sparkdown
layout hud {
  panel {
    toolbar {
      button "Map" @click=open_map
      button "Bag" @click=open_bag
    }
  }
}

function open_map() end

function open_bag() end
```

Here `panel` and `toolbar` are plain containers. A name is also a class, so a rule in the layout's style reaches the toolbar by it: `define style.hud { (>> toolbar) { … } }` (see [Styling](./StyleProps.md)). To give an element more classes, add each with a dot: `button.primary`, `row.hud` (see [Classes](#24-classes)).

Five containers are built in, for the arrangements every screen needs:

| Element   | Its children                                                          |
| :-------- | :-------------------------------------------------------------------- |
| `box`     | stand one under another; it is the container to give a class of your own |
| `row`     | stand side by side                                                    |
| `column`  | stand one under another                                               |
| `stack`   | lie on top of each other, the last one in front                       |
| `overlay` | stand in a layer that covers the element holding the `overlay`        |

To arrange the children of another element, set `#child_arrangement` on it: `button #child_arrangement=column { … }` is a button that stacks its children, and `label #child_arrangement=row { … }` puts a control beside its name.

### An element's parts

An element can carry classes, content, props, events, and a block of children — in that order:

```
<element>[.class …] [ "content" ] [ #prop=value …] [ @event=handler …] [ { children } ]
```

Each part has its own section below. Elements with no children have no block.

### Blocks

An element's children go in a **block**: a `{` after the element, then the children, then a `}`.

```sparkdown
column #child_gap=8 {
  text "Line one"
  text "Line two"
}
```

The braces alone decide what belongs to what. Indentation is only layout: it makes the tree easy to read, and the formatter sets it for you, but moving a line left or right never moves it into or out of a block. In the editor, a block folds from its first line to its `}`.

Inside a block, entries are separated by a new line, a `;` or a `,`, as in a Lua table: `row { text "A", text "B" }` and `row { text "A"; text "B" }` mean the same thing. A comma at the end of an entry is accepted and ignored, so a line `text "Line one",` reads as `text "Line one"`. A comma inside a value stays part of it, as in `#font=a,b` or `rgb(1, 2, 3)`.

### Several elements on one line

A short block can sit on one line. Separate its entries with `;`:

```sparkdown
row.stats { text "HP"; text "{player.hp}"; text "/ {player.max_hp}" }
```

Write a `;` between elements on one line even when they look separate without it.

---

## 2.3 Content

**Content** is the text shown inside an element. You write it in quotes:

```sparkdown
text "A monster approaches!"
button "ATTACK"
```

You can **interpolate** dynamic values with `{ }`:

```sparkdown
text "You have {player.hp} HP left!"
text "Level {player.level} — {player.hp}/{player.max_hp}"
```

Sparkle automatically re-renders any interpolated value when your game state changes — no wiring required. (Need a literal brace? Escape it: `\{` or `\}`.)

Doubled braces are the **function-call shorthand**: `{{fn}}` calls `fn` and shows its return value — the same as writing `{fn()}` — and `{{fn(args)}}` passes arguments. It works in every place `{ }` interpolation does, including regular story text.

```sparkdown
text "Battle cry: {{shout}}"
text "HP bar: {{render_hp(player.hp)}}"
```

In layouts, story text, choices and tags, an interpolated value is written as Luau's `tostring` writes it: `nil`, `true` or `false`, a number in Luau's form, a function as `function: name`, a table with a `__tostring` metamethod as the string the metamethod returns, and any other table as its identity, such as `table: 0x00000001`. A `__tostring` that returns neither a string nor a number raises `'__tostring' must return a string`. A layout shows a table with `__tostring` again when anything the metamethod read changes, and shows nothing for a value whose expression raised.

An `image` element shows the picture its `#src` prop names, as tall as the element and in the picture's own proportions. Write the picture as `image.` and its name, or put a value in `{ }` to choose the picture while the game runs:

```sparkdown
image #src=image.goblin_portrait
image #src={item.icon}
```

A value in `{ }` is drawn again when it changes, and `nil` shows nothing. The picture is drawn still, so a written `#src` takes no options: `image #src=image.mia:happy` gets the warning "A background image is drawn still and takes no options. Set `image` to choose a layered picture's options." To choose a layered picture's options, set [`#image`](./StyleProps.md#image) on the element that holds the `image`: `portrait #image=image.mia:happy { image }`.

The quoted content of an `image` is a color or a CSS image. When an `image` has both content and `#src`, `#src` is shown.

```sparkdown
image "black"
image "linear-gradient(red, blue)"
```

---

## 2.4 Classes

**Classes** are labels you attach to an element so a style can target it. Write each one with a dot, right after the element's name:

```sparkdown
button.primary "Save"
text.headline "Inventory"
column.panel.scrollable {
  text "…"
}
```

> The element name itself counts as a class, so `override style.button { … }` styles every button.

A rule inside a style then targets the class. `(&.primary)` is the styled element itself when it has the class, and `(>> headline)` is any element with the class inside the styled one:

```sparkdown
override style.button {
  (&.primary) {
    background_color = "blue"
    text_color = "white"
  }
}

override style.main {
  (>> headline) { text_size = "32px" }
}
```

In the editor, renaming a class also renames it in the rules that name it.

See [Styling](./StyleProps.md) for the full story.

---

## 2.5 Props

**Props** customize how a single element looks or behaves. You write them as `#name=value` after the content:

```sparkdown
button "Play My Theme Song" #text_size=lg #text_color=blue
slider "Volume" #min=0 #max=100 #value={volume}
```

- **Style props** control layout, spacing, colors, text size, and more — the inline equivalent of a style's properties. See the [Style Props reference](./StyleProps.md).
- **Behavior props** control things like a slider's `#min`/`#max`, a field's `#value`, or a checkbox's `#checked`.

Props are separated by spaces; add as many or as few as you like. If a value contains spaces, quote it:

```sparkdown
input #placeholder="Who are you?"
```

To bind a prop to **dynamic** game state, wrap the value in `{ }` — just like content. It updates automatically:

```sparkdown
row #background_color={team_color} {
  text "Team {team_name}"
}
```

> Inline props take a leading `#` (`#child_gap=16`). Properties inside a style use `key = value` instead (`child_gap = 16`) — see [Styling](./StyleProps.md).

Some props belong to the game itself and set no look: `#clear`, described next, and `#swap`, which says whether what arrives in an element starts while the old content leaves or once it is gone (see [One after the other](./StyleProps.md#one-after-the-other-with-swapwait)).

### `#clear`: content that lasts one line

A prop written with no value, such as `#clear`, is switched on. `#clear` decides how long the content the story writes into an element lasts:

```sparkdown
replace layout stage {
  backdrop { image }
  portrait #clear { image }
}
```

- Without `#clear`, an element keeps its content until something replaces it or the script hides it. Here the backdrop stays up from line to line.
- With `#clear`, its content lasts as long as the line that put it there is on screen. A line is on screen until the next line shows, and a beat that carries on in the same box after a `>` break is still the same line. Here a portrait shown for one line is gone on the next line that shows no portrait.
- If the next line writes to the same element, the content is replaced, not emptied.
- An element with no content is not on screen.
- `#clear` belongs to the element it is written on: another element with the same name and no `#clear` keeps its content, while a line that writes to the name still writes to both. An element inside a component takes `#clear` the same way, and each place the component is used has its own copy.

`#clear` can be written in three places, and "on screen" means something slightly different in each:

| Where `#clear` is written | How long the content stays |
| --- | --- |
| On an element, such as `portrait #clear { image }` | Until the next line shows. |
| On a stream, such as `stream.thread #clear { … }` | The same rule, applied to the stream's entries: they stay while the story shows lines the stream takes, and all leave at the first line it has no template for, or at a beat with no words (see [`#clear` on a stream](./Streams.md#clear-on-a-stream)). |
| On a picture or name inside a cast's template, such as `cast { template.actor { portrait #clear { image } } }` | Until the next line shows, and also while its line's entry stays in a stream (see [How long an entry stays](./Streams.md#how-long-an-entry-stays)). |

An ordinary element marked `#clear` beside a stream lasts one line, whether or not that line's entry stays in the stream. To keep a speaker's picture up for as long as their message, put it in a cast.

`#clear` takes a value in `{ }`, as any prop does, in each of the three places. The value is read when a line shows: `true` empties the content at that line, as a plain `#clear` does, and `false` or nil keeps it. Any other value keeps it too, and is reported while the game runs, as a warning in the Problems panel.

```sparkdown
store narration_stays = false

layout stage_ui {
  content #kind=action #clear={not narration_stays} { text }
  content #kind=dialogue #clear { text }
}
```

Here an action line's text is gone when a dialogue line shows. Once the story sets `narration_stays` to `true`, action text stays on screen under the dialogue lines that follow. A new value counts from the next line that shows: content that is already gone stays gone, and content that is on screen stays until a line shows while the value is `true`.

A text part that a line can leave out, such as the speaker's name, a cue parenthetical (`speakerparen`) or a layout's own `parenthetical` element ([Writing Text to the Screen](./WritingText.md#bare-parentheses-text-and-the-text-fallback)), needs `#clear`, or it keeps showing the last one. The built-in text box marks each of its parts `#clear`. Leaving it off gives a heading or a caption that stays until the next one.

In the editor, typing `#` after an element in a layout offers `clear`, and hovering over `#clear` describes it.

---

## 2.6 Events

Pretty layouts are nice — but without events, nothing happens.

**Events** let an element **do something** when the player interacts with it. You attach one with `@event=handler`:

```sparkdown
button "Save Progress" @click=save
```

- The **event name** (like `@click`) is the interaction you're responding to.
- The **handler** is what runs.

A handler can take three forms:

```sparkdown
button "Use" @click=use_item -- a named function
button "Hit" @click=take_damage(10) -- a call with arguments
button "Reset" @click={ score = 0; combo = 0 } -- an inline block of statements
```

Common events: `@click`, `@input`, `@change`, `@focus`, `@blur`, `@keydown`. In the editor, typing `@` after an element offers every event.

Inside an inline handler (and in a widget's write-back), `event` is in scope — `event.value`, `event.checked`, `event.key`. That's how form controls send input back into your state:

```sparkdown
input #value={name} @input={ name = event.value }
```

_(You'll define what named handlers like `save` do using Sparkdown's narrative flow — the same functions your story logic uses.)_

---

## 2.7 Long elements

An element doesn't have to fit on one line. A line that starts with a `.class`, a `#prop`, an `@event`, or quoted content goes on with the element above it, and the element's `{` may sit on a line of its own:

```sparkdown
store difficulty = "easy"

layout options {
  select
    .wide
    #value={difficulty}
    @change={ difficulty = event.value }
  {
    option "Easy"
    option "Hard"
  }
}
```

Such a line must start the line: after a `;`, a `.class` is not read as part of the element before it.

An inline handler can span lines too. Its statements go between its braces, one per line:

```sparkdown
store score = 0
store combo = 0

layout arcade {
  button "Hit" @click={
    score = score + 10
    combo = combo + 1
  }
}
```

A prop's braced value can span lines in the same way, and its `}` closes it however deep the braces inside it nest:

```sparkdown
store score = 0
store best = 0

layout arcade {
  input #value={
    score > best and "New best!" or "Keep going"
  }
}
```

---

## 2.8 Scripts and projects

A **project** is a folder: the folder of its `main.sd`. Every `.sd` script under that folder, in any subfolder, is part of the story, and every asset under it is the story's asset. There is no line to write to bring a script in. A script with no `main.sd` above it is a project of its own, rooted at its own folder.

```
my-game/
  main.sd             -- the project's main script
  scripts/
    defs.sd           -- part of the story
    chapters/
      act1.sd         -- part of the story
  helpers.sdm
  images/
    forest.png        -- the asset `forest`
```

**The story starts in the scene named `start`.** Any script of the project may declare it, as a scene may be declared in any script, and a scene declared in `act1.sd` is reachable from every other script with nothing written there:

```sparkdown
// main.sd

scene start
  -> act1
end
```

```sparkdown
// scripts/chapters/act1.sd
store visited_forest = false

scene act1
  The forest.
  done
end
```

A project with no `start` scene is an error on the first line of `main.sd`: _no scene named start; add one for the story to begin in_. The editor's quick fix _Add scene start_ writes the scene: above the script's first scene, with a jump to that scene when it takes no parameters, or at the end of a script that has no scene. The story enters `start` with no arguments, so a `start` that declares parameters is an error on its header: _scene start cannot take parameters; the story starts there with none_. Otherwise `start` is an ordinary scene: it can be diverted to, it ends at its `end`, and it is counted and saved like any other. Two scenes named `start` are the duplicate any two scenes of one name are.

**A script's top level holds declarations.** In every script, `main.sd` included, the top level holds `scene`, `function`, `define`, `layout`, `component`, `const`, `store`, `type` and `run` lines, a `---` title page and comments; a `branch` belongs inside a `scene` block. A display line, a choice, a divert, an assignment, a call, an `if`, `for`, `while` or `do` block, or a marked line that runs (`& x = 1`, `& f()`) at the top level is an error: _statement must be inside a scene or branch; the top level holds declarations only_. Move it into a scene, `start` or another. An `include` line is an error too, since the script it would name is already part of the story: _Scripts in the project folder are part of the story. Delete this line._

**Declarations go at the top level; locals go inside a flow.** A `store`, `const`, `define`, `layout`, `component`, `function` or `type` takes effect when the story starts, wherever it is written, so it is written at a script's top level. Inside a scene or a branch, at any depth, each one is an error, such as _store declaration must be at the top level; assign it here with & name = value instead_. A scene changes a store where it runs by assigning it, and the editor's quick fix _Change to an assignment_ turns `store visited = true` into `& visited = true`:

```sparkdown
store visited = false

scene start
  & visited = true
  local greeting = "Hello"
  {greeting}.
end
```

A `local` belongs to a scene, a branch, a choice's body or a function. At the top level of any script, `main.sd` included, it is an error: _local declaration must be inside a scene, branch or function; use store or const at the top level_. Inside a function, a `const` or a `define` is the function's own and is allowed.

**`run` calls a module file.** A module is a file of Luau code whose name ends in `.sdm`, such as `helpers.sdm`. At a script's top level, `run` runs the file once each time the story starts, with the declarations and before the story's first line, after every `store` and `const` of the project has its value; the scripts' `run` lines run in the order the scripts are read, `main.sd` first and the others by path. The globals the file defines therefore exist in every scene, one a preview starts in included. An error the file raises there is an error on its `run` line, as an error a `store`'s value raises is on the `store`'s. Inside a scene or a branch, `run` runs the file where its line stands, as often as the line runs. It takes either form:

```sparkdown
// the one helpers.sdm anywhere in the project
run helpers
// a path relative to this script, extension implied
run "./lib/helpers"
```

An unquoted name is the file's name before its first dot, and it must name one `.sdm` file in the project: two candidates are an error listing both, and an unquoted name with a slash in it asks you to quote it as a path. A `.luau` file is not read: where `run` finds only `helpers.luau`, the error asks you to rename it to `helpers.sdm`.

**Assets are per project.** An asset's name is its file name without the extension, shared by the whole project, so two assets with one name anywhere in the project warn on both files. A subfolder that holds its own `main.sd` is a separate project: its scripts and assets are not part of the parent's, and its asset names are its own. In the web editor, the layout migration currently moves a sub-project's assets out of its folder, so this separation holds in a folder layout such as VS Code's.

Files and folders named `node_modules`, or whose name starts with `.`, belong to no project. To leave a draft out of the story, change its extension (`intro.sd.bak`).

Next up: [Control Flow](./ControlFlow.md) — making the UI change as state changes.
