# 8. Animation & Theme

The last two building blocks are **animations** (movement) and **themes**
(shared design values). Both are static authoring config — you define them once
and refer to them by name.

---

## 8.1 Using animations

The quickest way to animate is to name a transition with `using` when you open
or close a layout, and an animation with `with` to play beside its
arrival or departure (see [Layouts & Navigation](./Layouts.md)):

```sparkdown
scene start
  [[open inventory using fade over 0.3s]]
  [[close inventory using fade]]
  [[open inventory with shake]]
  [[open menu to settings using fade over 0.25s ease ease_out]]
end
```

Built-in animations, which follow `with`:

- Movement: `shake`, `shaking`, `shaky`, `shiver`, `shivering`, `spin`,
  `bounce`, `wave`, `wavy` and `ping` (for letter-by-letter `wavy`, `shaky` and
  custom effects on story text, see [Text Effects](./TextEffects.md)).
- Fades and flashes: `fadein`, `fadeout`, `pulse`, `blackin`, `blackout`,
  `blackpulse`, `whitein`, `whiteout`, `whitepulse`, `waitin` and `waitout`.
- The structural `show` and `hide`: a `show` or `hide` line plays them as its
  own motion unless it names a transition with `using` (see
  [The line's own motion beside every `with`](#the-lines-own-motion-beside-every-with)).
- For the built-in components: `tooltipin` and `progresssweep`.

Built-in transitions, which follow `using`:

- `fade` fades the arriving picture in with `fadein` and the leaving one out
  with `fadeout`.
- `screenfade` pulses the screen black with `blackpulse` while the pictures
  change.
- `screenflash` pulses the screen white with `whitepulse` while the pictures
  change.

Each word takes only its own kind. A transition written after `with` is
reported on its name: "`fade` is a transition: write `using fade`". The
editor's quick fix rewrites the word to `using`. An `animate` that names no
picture takes no `using`, so there the error asks for an animation instead:
"`fade` is a transition, and this line takes none: name an animation after
`with`". `clear` plays no animation at all, so a `with` there is reported
whether it names a transition or an animation, and the error says to remove
the clause. A line that already has a `using` takes no second one, so there the
error asks you to keep one transition, after `using`, and offers no rewrite.

### Several animations at once

An `animate`, `show` or `hide` line, and the bare picture shorthand, takes any
number of `with` clauses. They all start with the line and run together:

```sparkdown
scene start
  [[animate portrait with shake over 1s with spin over 5s ease linear]]
  [[animate portrait with shake loop with spin over 2s once]]
end
```

The first line shakes the portrait for one second while it turns once every five
seconds at a steady pace. The second shakes it without end while it makes a
single turn over two seconds.

Which `with` a clause belongs to:

- `over`, `after`, `ease`, `loop` and `once` written after a `with` belong to
  that `with`, up to the next `with`, the next `using` or the end of the line.
- The same words written before the first `with`, or after `using`, belong to
  the line itself. `over`, `after` and `ease` time the line's own motion, such
  as the travel of `to` (see
  [Framings](./Framings.md#193-travelling-to-a-framing)) or the transition of
  `using` (see [Arriving and leaving with `using`](#arriving-and-leaving-with-using)).
  `loop` and `once` there belong to a video the line shows.
- `using`, `at`, `to`, `morph`, `wait`, `mute`, `unmute` and `now` belong to the
  line wherever they are written.
- A clause word written twice for one owner keeps the later value.

A timing word times only what it is written on. Nothing passes between the line
and its `with` clauses, in either direction. What is not written comes from the
animation's own `timing` block:

| Not written | Comes from the declaration's |
| --- | --- |
| `over` | `duration` |
| `after` | `delay` |
| `ease` | `easing` |
| `loop`, `once` | `iterations` |

The line's own motion follows the same rule. The built-in `show` and `hide`
declare a duration of 0, so a `show` or `hide` with no `over` is instant. A
travel has no declaration: with no `over` it arrives at once, with no `after` it
starts with the line, and with no `ease` it takes the easing an animation gets
when it names none.

| Line | What plays |
| --- | --- |
| `[[animate backdrop to left over 4s with shake]]` | The travel takes 4s. The shake takes its declared 300ms. |
| `[[animate backdrop to left with shake over 1s]]` | The shake takes 1s. The travel has no `over` and arrives at once. |
| `[[animate backdrop to left over 1s ease linear with shake]]` | The travel is linear. The shake keeps its declared `ease-in-out`. |
| `[[animate backdrop to left after 1s with shake]]` | The travel starts 1s in. The shake starts with the line. |
| `[[animate portrait with shake over 1s with spin over 5s]]` | The shake takes 1s and the spin 5s. |
| `[[animate portrait over 2s with shake]]` | The shake takes its declared 300ms. This line has no show, hide or travel, so its `over 2s` times nothing, and the editor warns. |

An `animate` line that has no `to` and names no picture has no motion of its
own, so an `over`, `after` or `ease` written for the line there times nothing.
The editor warns on the word and its value: write it after the `with` it should
time.

`loop` after a `with` repeats that animation without end, and `once` plays it
through one time, whatever its definition says. One definition then serves a
single play and a continuous one: `with shake` and `with shake loop`.

`wait` holds the story until the last of them has ended: the line's own motion
and every `with`, each counted as its `after` plus its length, with a declared
`delay` and `duration` standing in for an `after` and an `over` that are not
written. A `with` that repeats counts one pass. On `[[open]]` and `[[close]]`, a
`with` that repeats a set number of times counts all of them, and one that
repeats forever is not waited for.

How the `with` clauses of one line combine when they set the same property:

- Movement adds up. When two `with` clauses move, turn or resize the same element
  (`transform`, `translate`, `rotate` or `scale`), the element shows both, in the
  order the `with` clauses are written: offsets and turns sum and sizes
  multiply. `[[animate portrait with shake over 2s with spin over 2s]]` shakes
  the portrait while it turns, and two animations that each double its size
  make it four times as large.
- For every other property, such as `opacity` or a colour, the `with` written
  later wins while both run. `[[animate portrait with fadein over 2s with pulse
  over 2s]]` shows the pulse's opacity.
- The rule covers the `with` clauses of one line. An animation still running
  from an earlier line does not add up with a new one: the newer one wins.

`[[animate portrait with shake with pulse]]` shows both, because `shake` moves
the portrait and `pulse` changes its opacity.

### The line's own motion beside every `with`

Every picture line has a motion of its own:

| Line | Its own motion |
| --- | --- |
| `show`, and the bare picture line | The built-in `show` on the arriving picture, and the built-in `hide` on the picture it replaces |
| `hide` | The built-in `hide` |
| `animate … to` | The travel |
| `animate` that names a picture | The built-in `show` on the picture it adds |
| `animate` that names no picture and has no `to` | None |

The line's own motion plays whether or not the line has a `with`, timed by the
line's own `over`, `after` and `ease`. Each `with` starts with the line and runs
beside it. The line's own motion counts as written before every `with`, so the
rules above apply: movement adds up, and for `opacity` or a colour the `with`
wins while both run.

```sparkdown
scene start
  [[show backdrop bg_room over 2s with shake]]
  [[show portrait hero with shake]]
  [[hide portrait after 1s with spin over 1s once]]
  [[animate backdrop dusk with shake with spin]]
end
```

- The first line fades the new backdrop in from transparent over two seconds
  while it shakes for the 300ms `shake` declares. The backdrop it replaces fades
  out over the same two seconds and shakes too.
- The second has no `over`, so its show and hide are instant: the hero is on
  screen and shaking from the first frame, and the portrait it replaces is
  hidden at once.
- The third turns the portrait once over a second and then hides it.
- The fourth shows the dusk picture at once and shakes and turns the whole
  backdrop layer. On an `animate` that names a picture, every `with` plays on
  the layer, however many there are; `using` is how the added picture arrives.

A `with` on a `show` plays on both pictures: the one arriving and the one it
replaces. To fade one picture in and the other out, name a transition with
`using` instead: see [Arriving and leaving with `using`](#arriving-and-leaving-with-using).

An instant hide takes effect at once. When a `with` on the leaving picture
changes the same property of the same element as the hide, such as the opacity
of `fadeout` or `pulse`, the hide holds until that `with` ends: the `with`
plays from the look the picture has, and the picture is hidden when it ends.
`[[hide portrait with spin over 1s once]]` hides the portrait at once, so the
spin is not seen, and the editor warns on the `with`: "This `with` is not
seen: the picture is hidden at once. Give the hide a length (`over 1s`), a
delay (`after 1s`) or a transition (`using fade`)." The warning is given on a
`hide` line that has a `with`, no `using`, and no `over` or `after` of its
own, while the project's `hide` animation declares a duration and a delay of 0
and the line's typewriter has no `fade_duration`: on a spoken line, the
speaker's variant typewriter when the cue names one, and otherwise the layer's. It is not given on a line
where a `with` sets the picture's `opacity`, such as `pulse`: the hide holds
until that animation ends, so the picture and every `with` on it are seen.
`[[hide portrait over 1s with spin once]]` fades the portrait out while it
turns.

A picture that leaves is removed once the longest of its animations has ended.
An animation that repeats without end plays one pass on a picture that leaves
and on a layout that closes, whether the `loop` is written on the line or
declared by the animation: `[[show portrait hero with pulse loop]]` pulses the
old portrait once and removes it, and keeps pulsing the hero.

`open` and `close` play every `with` on their line together, beside
the layout's own arrival or departure. `load` and `play` take no `with`: they
name their transition with `using`, and a `with` there is reported. Sound lines
take one `with`, and a second is reported.

### Arriving and leaving with `using`

`using` names the transition a picture line arrives or leaves by. The picture
lines are `show`, `hide`, the bare picture line, and an `animate` that names a
picture:

```sparkdown
scene start
  [[show portrait hero using fade over 2s with shake]]
  [[hide portrait using fade over 1s with spin over 1s once]]
  [[show portrait mia using screenfade over 1s]]
  [[animate backdrop dusk using fade]]
end
```

- The transition plays in place of the line's own show and hide: the arriving
  picture gets its `on_show` animation and the picture leaving its `on_hide`
  animation. Its other parts, such as the `screen` pulse of `screenfade`, play
  on their own layers. The `screen` layer is in the built-in `curtain` layout, so
  it is there whatever your own `main` holds.
- The line's `over` stretches the whole transition to that length, `after`
  delays it and `ease` eases it. With none of them, each of its animations
  plays its declared timing.
- On an `animate` that names a picture, `using` is how the added picture
  arrives.
- Every `with` on the line plays beside the transition.
- `wait` counts the transition as the line's own motion.

So the first line fades the hero in over two seconds while it shakes for its
declared 300ms, and the portrait it replaces fades out over the same two seconds
and shakes too. The second fades the portrait out over a second while it makes
one turn. The third pulses the screen black for a second while the portraits
change, and the last fades the dusk backdrop in over the half second `fade`
declares.

A line takes one `using`, written anywhere on it; a second is reported. Only a
transition follows `using`: `[[show portrait hero using shake]]` is reported on
`shake`, and the editor's quick fix rewrites the line to `with shake`. `using`
is also reported on an `animate` that names no picture, where nothing arrives or
leaves, and on sound lines. `load` and `play` take `using` too, for the loading
screen and the cutscene: see [Loading](./Loading.md) and [Video](./Video.md).

`open` and `close` take `using` too. There it takes the place of the
layout's `@initial`, `@show` and `@hide` blocks, or of the built-in `show` and
`hide` on a layout with none, for that one change, and every `with` plays beside
it. `[[open panel with shake]]` plays the panel's styled arrival and the shake
together; `[[open panel using fade]]` fades it in instead of its styled arrival.
On `[[open menu to settings]]`, the departing and the arriving half play at the same time,
each lasting as long as the stretched transition makes it, so `using fade over 2s`
takes 2 seconds in all, and `wait` holds until both have ended. See [Layouts & Navigation](./Layouts.md#64-transitions).

Pan and zoom are framings, not animations: see [Framings](./Framings.md). An
animation is for an effect that plays and returns to rest, such as `shake`. A
framing is a place the view of a layer's picture stays, so you show a picture
`at` one and move it `to` another:

```sparkdown
scene start
  [[show backdrop bg_apartment at right]]
  [[animate backdrop to left over 5s]]
  The view pans across the room.
end
```

You can also apply an animation to an element through the `animation` style prop
(see the **Animation** table in [Styling](./StyleProps.md#animation)):

```sparkdown
text "New!" #animation=bounce #animation_duration=0.5s #animation_iterations=infinite
```

---

## 8.2 Defining your own animation

Write `define animation.NAME { … }`. An animation has **keyframes** (a list of states to
move through) and **timing** (how it plays):

```sparkdown
define animation.heartbeat {
  keyframes {
    { scale = "1" }
    { scale = "1.1" }
    { scale = "1" }
  }
  timing {
    duration = 0.4
    easing = "ease-in-out"
    iterations = 1
    fill = "both"
  }
}
```

- **`keyframes { … }`** is a list. A list's entries are bare: they have no
  name before them. Here each entry is a block, `{ … }`, holding one keyframe's
  style props (`opacity`, `scale`, `translate`, `background_position`, …).
- **`timing { … }`** controls `duration`, `delay`, `easing`, `iterations`,
  `direction`, and `fill`.
- **`fill`** says whether the frame the animation ends on stays after it ends, which is the last keyframe for a whole forward play and the frame where a reversed, alternating or part play stops otherwise: `"both"` and `"forwards"` keep it, and `"none"` lets the element go back to how it was. An animation that names no `fill` takes `"both"`. In a [cast](./Streams.md#hiding-and-animating-one-character), an animation that holds a frame different from the one its play starts on, or that stops partway, is a pose, which the character holds through later pictures that write no `with`.
- Fields are separated by a new line or a `,`.
- Refer to it by name (`heartbeat`) in a transition clause or the `animation` prop.

### Writing a number

A number in any `define KIND.NAME { … }` body, such as `iterations` or `duration`
here, can be written in more ways than a plain number:

| Form | Example | Reads as |
| --- | --- | --- |
| A plain number | `iterations = 3` | `3` |
| `Infinity` | `iterations = Infinity` | positive infinity: the animation repeats forever |
| `NaN` | `delay = NaN` | not a number |
| `math.huge` | `iterations = math.huge` | positive infinity, the same as `Infinity` |
| `math.pi`, and the other `math.` constants (`math.tau`, `math.e`, `math.sqrt2`, `math.phi`, `math.nan`) | `duration = math.pi` | `3.141592653589793` |
| Arithmetic on numbers and these names | `duration = 0.25 * 3` | `0.75` |

```sparkdown
define animation.flicker {
  keyframes {
    { opacity = "1" }
    { opacity = "0.5" }
  }
  timing {
    duration = 0.25 * 3
    iterations = Infinity
  }
}
```

In the editor, typing in a number field offers these names, typing `math.`
offers its constants, and hovering one of them, or an arithmetic value, says
which number it reads as.

### Writing keyframes by position

A keyframe's place in the animation can be written as the header of its block
instead of as an `offset` property inside it. Write `from` for the start, `to`
for the end, or a percentage for anywhere in between:

```sparkdown
define animation.fade {
  keyframes {
    (from) { opacity = "0" }
    (40%) { opacity = "1" }
    (to) { opacity = "0" }
  }
  timing { duration = 0.4 }
}
```

That block means exactly the same thing as the list with explicit offsets:

```sparkdown
define animation.fade {
  keyframes {
    { offset = 0, opacity = "0" }
    { offset = 0.4, opacity = "1" }
    { offset = 1, opacity = "0" }
  }
  timing { duration = 0.4 }
}
```

- `from` is `0%` and `to` is `100%`; a percentage becomes the matching
  `offset` (`40%` is `offset = 0.4`).
- Positions may be written in any order — the keyframes are sorted by
  position, so a block that starts with `(to) { … }` still plays last.
- Pick one form per block. Mixing position headers with bare `{ … }` entries,
  repeating a position, or writing a position outside `0%` to `100%` is
  reported as an error.
- A `keyframes` block holds only its keyframes. A field written beside them,
  such as `easing = "ease-in"`, is ignored and reported as a warning: write it
  in `timing`, or inside the keyframe it belongs to.

### Properties the type does not have

A `define KIND.NAME { … }` may set the properties its kind has. A property the
kind does not have is almost always a misspelling, so the editor warns about it
and names the closest one:

```sparkdown
define animation.fade {
  timing {
    durtion = 0.4
  }
}
```

> Cannot add property `durtion` to animation `fade`. Did you mean `duration`?
> To add it on purpose, write `declare durtion`.

A property that belongs in another block is suggested with its place, as in
`timing { duration }` for a `duration` written beside `timing`. The warning changes
nothing else: the property is still stored with the value you gave it.

A property is always written in its block. `timing.duration = 0.4` in a definition
sets nothing, and the editor says to write `timing { duration = … }`.

A definition holds only properties and methods. An `if` or `for` block, a `return` or
any other line of code written among them does nothing, and the editor warns about
it. Code belongs inside a method.

To add a property of your own, write `declare` before it:

```sparkdown
define character.villain {
  name = "Vex"
  declare lair = "Volcano"
  declare hoard {
    gold = 100
    gems = 7
  }
}

define character.henchman as villain {
  lair = "Cellar"
}
```

- `declare` on a block makes everything inside the block yours, so `gold` and
  `gems` need no `declare` of their own.
- A property you declare is known in every definition built on yours. The
  henchman sets `lair` without `declare`, and the editor offers it while you
  type.
- `declare` on a property the kind or a parent already has is reported, since
  setting a property that exists is what the line without `declare` does.
- A block over a property that holds another definition changes a copy of that
  definition, so its names are checked too. After `equipped = weapon.axe`,
  `equipped { powr = 2 }` is reported as it is in `define weapon.axe`.
- An inline table is checked like the same content written as a block.
  `declare` is written in a block, so to add a property to `hoard = { … }`,
  write it as `hoard { … }`.

The editor can write these for you. Put the cursor on the underlined word and press
Ctrl+. (Cmd+. on a Mac), or press the lightbulb beside the line, then choose:

- **Use duration instead** changes the name to the suggested one. When several
  names are close, each is offered, the closest first.
- **Write `declare lair`** adds `declare` before the property. It is not offered
  inside an inline table, where `declare` cannot be written.
- **Remove `declare`** takes a `declare` that is not needed off the line.

A definition that names a kind of its own, such as `define gadget { … }`, is where
that kind's properties come from, so nothing in it is reported. Write `...` as
an entry of its own to let anything be added at that level:

```sparkdown
define gadget {
  power = 1
  contacts {
    ...
  }
}

define gadget.phone {
  power = 5
  contacts {
    mum = "555 0199"
    work = "555 0142"
  }
}
```

A `...` directly in the body of the kind lets every definition of that kind have
any property. A `...` inside a block opens that block alone. It opens nothing in an
inline table, so `contacts = { ... }` is reported: write `contacts { ... }`.

### Changing an existing definition

`override` and `replace` change a definition that already exists, whether it is
built in or written elsewhere in your project. `define`, `layout` and `component` on
their own are for new names. On a name that exists, such as
`define color.red { … }` or `layout main { … }`, the editor reports an error and
offers a quick fix that writes the word for you:

> Redefinition of color `red`, previously defined in the built-in definitions. Use
> `override color.red { … }` to change it.

A definition reported this way changes nothing: the one that already exists keeps
all of its values.

`override KIND.NAME { … }` **merges**: the properties you write change, and every
other property keeps its value.

```sparkdown
override color.slate80 {
  value = "rgb(20, 24, 40)"
}

override animation.show {
  timing {
    duration = 0.25
  }
}
```

- A block inside the block is merged key by key, so `animation.show` above keeps
  its other `timing` settings.
- A list, such as `keyframes` or `tags = { "a", "b" }`, is replaced whole.
- A property you change keeps its place among the others, and a new one goes after
  them. The same holds for a definition that starts from another with `as`. So a
  changed layer of a `layeredimage` stays as deep as it was, and a changed
  `(@hovered)` rule still comes before the `(@pressed)` rule written below it. In a
  `style`, the rules you change come after the plain properties you add with them,
  so a changed `(@screen_size(sm))` still wins over them on a small screen.

`replace KIND.NAME { … }` **starts again**: everything the definition set is
dropped. What you don't write comes from the kind's defaults.

```sparkdown
replace style.button {
  background_color = "black"
  text_color = "white"
}
```

A layout or a component is a tree of elements, so it can only be replaced.
Write the header as you would to define it, with a component's parameters:

```sparkdown
replace layout main {
  column {
    text "hello"
  }
}

replace layout dialogue {
  content #clear {
    text
  }
}
```

To change the defaults of a whole kind, leave out the name. Every definition of the
kind that doesn't set the property itself gets the new value:

```sparkdown
override typewriter {
  bold_pitch_scale = 2
}
```

For `style`, this includes the built-in styles that fill the screen, so a background set
there covers the whole game.

`nil` clears a default there, also inside a block. Here no `hero` has a nickname or a
`stats.title` any more, unless its own definition sets one:

```sparkdown
override hero {
  nickname = nil
  stats {
    title = nil
  }
}
```

In an `override` of one definition, `nil` removes the value that the definition has of
its own, so the one it inherits shows again. Here Bob is called "Al", like every `hero`
without a nickname:

```sparkdown
define hero {
  nickname = "Al"
}

define hero.bob {
  nickname = "Bob"
}

override hero.bob {
  nickname = nil
}
```

So `nil` in one definition does not mean "this one has none". For that, give the kind
no value and write the nickname in each definition that has one:

```sparkdown
define hero {
  nickname: string? = nil
}

define hero.ann {
  nickname = "Annie"
}
```

Where a definition has no value of its own to remove, `nil` changes nothing and the editor
says so, as it always does in a `define KIND.NAME` or a `replace KIND.NAME`. In an
`animation`, `framing`, `morph`, `style`, `texteffect` or `theme`, `nil` is an error. Leave
the property out there.

A plain `define` of a kind that exists, such as `define framing { zoom = 2 }`, is the
same error and changes nothing. The editor names the `override` but offers no quick
fix for it, because `override framing { zoom = 2 }` changes the zoom of every framing
that sets none itself, the built-in ones included.

A few rules hold for both words:

- Every `define` in the project is read first, so a block can stand above the
  definition it changes, or in another file.
- A `store`, a definition or a block that reads a property gets the value the
  blocks give it, wherever they stand. A definition can read only a definition
  written above it. Two blocks that read each other apply in the order they are
  written.
- Several blocks on one definition apply in the order they are written: an
  `override` adds to what came before it, and a `replace` drops it.
- They are written at the top level of a script, outside every `scene`, `branch`
  and `function`.
- A definition keeps the parent it was defined with, so `KIND.NAME` takes no `as`.
  A layout or component you replace has the parent its new header names, or none.
- A property the definition doesn't have still needs `declare`. The ones it
  already declares don't, in a `replace` too.
- A name that no definition has is reported, with the closest one, and the block
  changes nothing.

> Sparkdown's `override` keeps what you leave out. Docker Compose's `!override`
> tag means the opposite: it drops everything the original had, which is what
> `replace` does here.

To make a layered portrait move between its drawn states, such as a blink, write a `morph` rather than an animation: see [Portrait Morphs](./PortraitMorphs.md).

---

## 8.3 Theme

A **theme** collects shared design values — colors, sizes, spacing — in one
place, so your UI stays consistent and is easy to re-skin. It's static config:
define it with `define theme.NAME { … }` and reference its values from your styles.

```sparkdown
define theme.dusk {
  color = "#112233"
  radius = "8px"
}
```

<!-- TODO(docs): how styles reference theme values isn't documented yet — add it once settled. -->

> Theme bodies are `key = value` pairs, like styles. How styles reference
> those values isn't documented yet. For most UIs you'll get far with styles
> and the built-in colors — reach for a custom `theme` when you want a
> whole game's look defined in one place.

---

That's the whole system. Structure first, style second, and let the engine keep
it in sync with your game.
