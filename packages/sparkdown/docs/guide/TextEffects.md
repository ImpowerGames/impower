# 26. Text Effects

Story text can animate letter by letter with **text effects**. Four built-in effects — `wavy`, `shaky`, `rainbow` and `pop` — are ready to use, and you can define your own with `define texteffect.NAME { … }`.

## 26.1 Playing an effect

Write a tag named after the effect around the words you want to animate, or use the `~~` and `::` marks:

```sparkdown
define character.ALICE {
  name = "Alice"
}

define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

scene start
  ALICE: I feel <wobble>very strange</wobble> today.
  ALICE: ~~Really~~ strange. ::Help::.
  ALICE: Look at that <rainbow>bright</rainbow> <pop>spark!</pop>
end
```

- `<name>text</name>` plays the effect named `name` on every character between the tags. It works wherever story text is read, including inside a story-text literal (`` @`…` ``) inserted into a line.
- `~~text~~` plays `wavy` and `::text::` plays `shaky`, unless the line's typewriter names different effects (see [26.5 Choosing what `~~` and `::` play](#265-choosing-what--and--play)). Adding more tildes or colons (`~~~text~~~`, `:::text:::`) keeps slowing the typing speed of that span, as described in [Styling Text](./TextStyling.md).
- A tag left open runs to the end of its line or beat, just like `<b>`.
- A tag that names neither a built-in tag nor a defined `texteffect` produces an unknown-tag warning and is removed from the shown text.
- Built-in tags (`<b>`, `<s>`, `<mark>`, `<speed>`, and so on) take precedence over a `texteffect` of the same name. Declaring a `texteffect` with a built-in tag's name produces a warning on the declaration because the tag will not play it.
- Other than `<wavy=N>` and `<shaky=N>` (which accept a positive numeric strength value to slow typing speed, as in [Styling Text](./TextStyling.md#233-tags)), effect tags take no value. Writing `<wobble=2>` or `<rainbow=2>` produces a warning on the value and plays the effect without it.
- Effect tags and marks are left out of the screenplay export, printing their words as plain text.

## 26.2 Defining your own `texteffect`

Declare an effect with `define texteffect.NAME { … }`, or inherit from an existing effect with `define texteffect.NAME as PARENT { … }`:

```sparkdown
define character.ALICE {
  name = "Alice"
}

define texteffect.wobble {
  keyframes {
    (from) { rotate = "-6deg" }
    (50%) { rotate = "6deg" }
    (to) { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

define texteffect.slow_wobble as wobble {
  timing {
    duration = 1.2
  }
}

scene start
  ALICE: <slow_wobble>Easy does it.</slow_wobble>
end
```

To change a built-in effect across your project, write `override texteffect.wavy { … }` with its name, or `replace texteffect.wavy { … }` to start it again from nothing ([Changing an existing definition](./AnimationTheme.md#changing-an-existing-definition)).

### Keyframes

Write `keyframes { … }` the same way as in an `animation` ([8.2 Defining your own animation](./AnimationTheme.md#82-defining-your-own-animation)): bare `{ … }` entries evenly spaced from start to end, or entries headed with `(from)`, `(to)` or a percentage such as `(40%)`. Each keyframe can also set `offset` (a number from `0` to `1`) and `easing`.

A `texteffect` keyframe sets only these five properties so the same effect can run on the web player and on other game engines:

| Property | Value | Effect on each letter |
| --- | --- | --- |
| `translate` | one or two lengths, `x` then `y`, in `em`, `%` or `px` (or `0`) | moves the letter; `em` is its font size and `%` is its own box |
| `rotate` | an angle in `deg` or `turn` (or `0`) | turns the letter about its centre |
| `scale` | one or two plain numbers (e.g. `1.2` or `"1.2 0.8"`) | resizes the letter about its centre |
| `opacity` | a number from `0` to `1` | fades the letter |
| `color` | a colour, written as `text_color` takes one (`"#ff8000"`, `"red"`, `"rgba(10, 20, 30, 0.5)"`, or a built-in colour with optional `/ alpha`) | sets the letter's text colour |

### Timing

The `timing { … }` block takes the same timing fields as an `animation`, plus `stagger_delay`:

| Field | Default | Meaning |
| --- | --- | --- |
| `duration` | `0` | length of one pass, in seconds or `"ms"` / `"s"` |
| `delay` | `0` | delay before the pass starts, in seconds or `"ms"` / `"s"` |
| `easing` | `"ease"` | easing name or CSS easing function string |
| `iterations` | `1` | non-negative number of passes, or `"infinite"` |
| `direction` | `"normal"` | `"normal"`, `"reverse"`, `"alternate"` or `"alternate-reverse"` |
| `fill` | `"both"` | `"none"`, `"forwards"`, `"backwards"`, `"both"` or `"auto"` |
| `stagger_delay` | `0` | time in seconds (or `"ms"` / `"s"`) between neighbouring letters |

Any other property in `keyframes` or `timing`, any unsupported unit, or a variable where a literal is required is reported as an error on the definition; that property is ignored while the rest of the effect still plays.

## 26.3 Looping and one-time effects

Every character in an effect's span — spaces included — gets a position starting at `0`. How an effect plays depends on its `iterations`:

- **Looping effects** (`iterations = "infinite"`) repeat for as long as the text stays on screen. Each letter starts `stagger_delay` further into the loop than the one before it, so no letter waits to begin moving.
- **One-time effects** (a finite `iterations`, such as `1`) play as each letter is typed: a letter begins its pass when it is typed, plus `stagger_delay` for each character before it in the span, and then rests according to `fill`.

```sparkdown
define character.ALICE {
  name = "Alice"
}

define texteffect.drop_in {
  keyframes {
    (from) { translate = "0 -0.5em", opacity = 0 }
    (to) { translate = "0 0", opacity = 1 }
  }
  timing {
    duration = 0.25
    easing = "ease-out"
    iterations = 1
    fill = "both"
    stagger_delay = 0.02
  }
}

scene start
  ALICE: <drop_in>Each letter drops into place as it types.</drop_in>
end
```

## 26.4 Combining two effects on the same letters

You can nest tags, nest marks, or put a mark inside a tag — both effects play together on the shared letters:

```sparkdown
define character.ALICE {
  name = "Alice"
}

define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

scene start
  ALICE: <wobble><rainbow>Wobbling in full colour!</rainbow></wobble>
  ALICE: <wobble>~~Wobbling and waving~~</wobble>
end
```

- **Movement adds up**, outer first: `translate` offsets and `rotate` angles sum, and `scale` factors multiply.
- **`opacity` and `color`**: the inner effect wins.

## 26.5 Choosing what `~~` and `::` play

Every typewriter has `tilde_effect` (what `~~text~~` plays, default `"wavy"`) and `colon_effect` (what `::text::` plays, default `"shaky"`). Override either on a typewriter to change what the marks play for a line kind or a spoken variant ([Variants](./Variants.md#typing-a-variants-lines)):

```sparkdown
define character.ALICE {
  name = "Alice"
}

define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

define character.ROBOT {
  name = "Robot"
}

define typewriter.robot {
  colon_effect = "wobble"
}

scene start
  ROBOT [robot]: ::Systems online.::
  ALICE: ::Regular shaky text.::
end
```

Naming an effect that is not defined is reported as an error on the typewriter property, and the mark plays nothing.

## 26.6 Built-in effects

| Effect | Kind | What it does | Timing |
| --- | --- | --- | --- |
| `wavy` | looping | rises `15%` of the letter's height and returns | `0.75` s, `ease-in-out`, `stagger_delay = 0.06` |
| `shaky` | looping | jitters through eleven small `em` offsets | `0.3` s, `ease-in-out`, `stagger_delay = 0.06` |
| `rainbow` | looping | cycles `color` through red, yellow, green, cyan, blue and magenta | `2` s, `linear`, `stagger_delay = 0.06` |
| `pop` | one-time | scales from `0` to `1.2` and settles at `1` while fading in | `0.2` s, `ease-out`, `fill = "both"`, `stagger_delay = 0` |

The built-in `animation` definitions named `wavy` and `shaky` remain separate and continue to animate pictures and layouts with `with` ([8.1 Using animations](./AnimationTheme.md#81-using-animations)).

## 26.7 Preview, pause and replay

Where a line appears without typing — in the stopped preview, after a click that finishes the line, or when loading a save — looping effects keep looping and one-time effects show the state they end in. Clicking **Replay beat** types the line out again and plays one-time effects from the start.

| Situation | Looping effect | One-time effect |
| --- | --- | --- |
| Play | loops while the text is on screen | plays as each letter is typed |
| Paused play | holds its current frame | holds its current frame |
| Stopped preview | loops | shows its end state |
| Replay beat | loops | plays as each letter is typed |
| Click that finishes the line (or loaded save) | loops | jumps to its end state |

## 26.8 Editor support

In both the web editor and VS Code:

- Typing `<` inside story text offers the project's `texteffect` definitions and the four built-in effects.
- Hovering an effect tag shows the effect's name and timing.
- **Go to Definition**, **Find All References** and **Rename Symbol** work from effect tags as well as from `tilde_effect` and `colon_effect` values on a typewriter.
