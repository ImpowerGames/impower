# 7. Styling

You style Sparkle UI with the same props two ways: **inline** on a single
element, or in a reusable style, `define style.NAME { … }`. This page explains both, then lists
every built-in style prop you can use.

## Inline props

Put a prop right on an element with a leading `#`. This is the quick, one-off
way — great for a single tweak:

```sparkdown
button "Save" #text_color=white #background_color=blue
```

Inline props can be **dynamic** — wrap the value in `{ }` to bind it to state,
and it re-applies when that state changes:

```sparkdown
row #background_color={team_color} {
  text "…"
}
```

## Styles

When you want a look you reuse, declare a style with `define style.NAME { … }`. Its properties use
`key = value` (with spaces around `=`, and **no** `#`). A text value is quoted; a number, `true` and `false` are written bare:

```sparkdown
layout notice {
  text "Game saved"
}

define style.notice {
  text_color = "white"
  background_color = "blue"
}
```

A style's `NAME` is the name of a **layout** or a **component**, your own or a built-in one. The built-in elements, such as `button` and `text`, count as components. The style reaches the layout's own box, or the outer element of every use of the component. When a component has several outer elements it reaches each of them, and `(&.accent) { … }` inside it styles the one named `accent`.

Everything inside a layout or a component is a part of it: an element with a name of your own, a class, a `content`, a `portrait`, `speakername` or `choice`. A part is styled by a **nested rule** in the style of the layout or component that holds it. `(>> panel)` reaches every element inside that has the name or the class `panel`.

```sparkdown
override style.main {
  (>> panel) { -- applies to any element in `main` with the `panel` class
    background_color = "rgb(0 0 0 / 40%)"
    corner = "8px"
    padding = "16px"
  }
}

override style.button { -- a built-in element, so this styles EVERY button
  cursor = "pointer"
}

replace layout main {
  column.panel { -- gets the `panel` rule
    button "OK" -- gets the `button` style
  }
}
```

A style that names a part styles nothing, and the editor warns where it is written, names the layouts and components that hold the part, and shows the rule to write there. A name that nothing in the project has gets a warning too.

A style may also be written only for others to start from, as in `define style.inventory as sheet { … }`. `sheet` then needs no layout or component of its name: it styles nothing itself, and `style.inventory` starts with its values.

### What you set wins

The built-in elements and layouts have styles of their own. What you set in a style of the same name wins over the built-in one in every state: at rest, hovered, pressed, focused and checked, at every screen size, in both colour schemes, and as a variant such as `button.secondary` or a child of `group`.

```sparkdown
override style.button {
  background_color = "black" -- black at rest, hovered, pressed and focused
}

override style.dialogue {
  (>> speakerinfo) {
    font_size = "60px" -- 60px on a phone too, where the built-in size is smaller
  }
}
```

A part of a built-in layout, such as `speakerinfo` in `dialogue`, has its built-in look only inside that layout, so its values are set in a block of the layout's style.

What you leave out keeps its built-in value. To give a state a look of its own, write that state: `(@hovered) { background_color = "navy" }`.

A layout's own box covers the whole stage, or fills the `slot` when it shows inside another layout. Its place can be changed the same way, with a style of the layout's name:

```sparkdown
layout inventory {
  text "Your bag is empty."
}

define style.inventory {
  position = "absolute"
  inset = "10% 20%"
}
```

The box is held to all four edges of the stage. To put it in a corner or against one edge, give it a size and let go of the opposite edges with `"auto"`:

```sparkdown
define style.inventory {
  top = "auto"
  left = "auto"
  bottom = 0
  right = 0 -- the bottom right corner
  width = "50%"
  height = "30%"
}
```

#### The hover and pressed tint

A built-in button, link, choice, reply or `dropdown` label shows that it is hovered, pressed or focused with a **tint**: a faint layer of the element's own text colour, drawn over its whole face, border and corners included. The tint is lighter or darker than whatever is under it, so it shows on any background colour or picture you set and never replaces it. A busy element shows its spinner instead of the tint. Text fields, selects and sliders show a thin outline.

The tint is the element's `@before`. Change its strength or colour, or take it away, there:

```sparkdown
override style.button {
  (@hovered) {
    (@before) { opacity = 0.3 }
  }
}

override style.choices {
  (>> choice) {
    (@before) { background_color = "transparent" } -- no tint
  }
}
```

A mark of your own, such as a star beside a button's label, goes in `@after`, which is free unless the element has a tooltip. In `@before` it takes the tint's place over the whole element and stays invisible until the element is hovered:

```sparkdown
override style.button {
  (@after) {
    content = "★"
    margin_left = "6px"
  }
}
```

### Nested selectors, breakpoints & states

Inside a style you can nest rules that target descendants, screen sizes,
and interaction states. A nested rule is a selector in parentheses followed by a
block of properties, `(selector) { … }`:

```sparkdown
layout poster {
  text.headline "Lost cat"
  text "Answers to Biscuit"
}

define style.poster {
  height = "100%"
  -- a direct child `text`
  (> text) {
    text_color = "black"
  }
  -- a direct child `text` that has the `headline` class
  (> text.headline) { text_size = "24px", text_weight = "bold" }
  -- any descendant `image`
  (>> image) { opacity = 0.5 }
  -- responsive: at or below the `sm` breakpoint
  (@screen_size(sm)) {
    width = "100%"
  }
  -- on hover
  (@hovered) { background_color = "black" }
}

override style.button {
  -- a button that also has the `secondary` class
  (&.secondary) { background_color = "black" }
}
```

- Write a nested rule on a line of its own when a value in brackets stands before it: `(1 + 2) * 3, (k) = 5` on one line is read as one key.
- `(> selector) { … }` targets a direct child; `(>> selector) { … }` targets any
  descendant. Add a class to a selector with a dot: `> text.headline`.
- `(+ selector) { … }` targets an element that comes straight after the styled element, in the same parent. See [Styling an element by the one before it](#styling-an-element-by-the-one-before-it).
- `(&.class) { … }` targets the styled element itself when it also has that class or name.
- `(@screen_size(xs|sm|md|lg|xl)) { … }` is a responsive breakpoint. The default `config.ui.breakpoints` are `{ xs = 600, sm = 960, md = 1152, lg = 1536, xl = 1920 }`. When `config.ui.scale_with_screen_size = true` (the default), both `px` lengths and `@screen_size(...)` resolve in `#game-ui`'s logical scaled coordinate space rather than raw physical CSS pixels: at the default `1920×1080` reference resolution with `match = 1`, any `16:9` viewport has a logical width of `1920px` regardless of window size, while a narrow `9:16` portrait viewport has a logical width of `607.5px` (`<= 960px`, matching `sm`). See [Scaling with screen size](./Layouts.md#66-scaling-with-screen-size).
- `(@hovered) { … }` / `(@focused) { … }` / `(@pressed) { … }` / `(@checked) { … }` /
  `(@disabled) { … }` target interaction states.
- `(@showing(name)) { … }` applies while a layout or an element named `name` is on screen (see [What is on screen](#what-is-on-screen)).
- `(@variant(name)) { … }` and `(@speaker(name)) { … }` apply while the newest line showing has that variant or is spoken by that character, `(@variant(none)) { … }` and `(@speaker(none)) { … }` apply while it has no variant or no speaker, and `(#variant=name) { … }` and `(#speaker=name) { … }` select the elements written with that prop (see [Variants](./Variants.md)).
- `(@initial) { … }` / `(@show) { … }` / `(@hide) { … }` say how an element appears and leaves (see [Appearing and leaving](#appearing-and-leaving)).
- `(@latest) { … }` targets the newest entry of a [stream](./Streams.md), and the entry of whoever is speaking now in a [cast](./Streams.md#a-cast-keeps-one-entry-per-character). `(@carried) { … }` targets a stream entry that was kept when its stream turned to a fresh page (see [Replacing at each run](./Streams.md#replacing-at-each-run)). `(@typing) { … }` targets a stream entry while its line types, and `(@speaker_repeated) { … }` a stream entry whose speaker is the speaker of the entry before it (see [The built-in chat](./Streams.md#the-built-in-chat)).
- One selector can hold a state and a condition such as `@screen_size(sm)` or `@theme(dark)`: `(@hovered @screen_size(sm)) { … }` applies while both hold, in either order. In a list separated by commas, every selector needs the same conditions; write the selectors as separate rules when they differ.
- Write an element's name before a condition (`button @media (min-width: 600px)`), since a word after a condition is read as part of it.
- A condition that lists several queries with commas, such as `@media (min-width: 600px), print`, cannot share a key with a selector or a state. Write them as nested blocks instead: `(@media (min-width: 600px), print) { (@hovered) { … } }`.
- A key that combines a selector or a state with a condition cannot hold a backslash before a space, a brace, a semicolon, a quote, `=`, `,` or `[`, or at its end; nest the blocks instead, with the condition outside: `(@media print) { (@hovered) { … } }`.
- A rule's properties are separated by a new line or a `,`.

#### Styling an element by the one before it

`+` in a nested rule selects the element that comes straight after the styled one, inside the same parent. Write the name of the element to select after it. In a message thread, a received bubble that follows another received bubble is a second message from the same sender, so `+ incoming` tucks it closer to the one before:

```sparkdown
layout phone {
  stream.thread {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
    template.bubble.outgoing #kind=dialogue #variant=send { text }
  }
}

define style.phone {
  (>> thread) {
    gap = "0.42em"
  }
  (>> incoming) {
    (+ incoming) { margin_top = "-0.2em" }
  }
}
```

The rule applies to the second bubble of each pair, so in a run of three messages from one sender the second and third sit closer and the first keeps the thread's full gap from the reply before it. `+ outgoing` would select a reply that follows a received message. The entries of a [stream](./Streams.md) keep the order the script wrote them in, whatever the stream's `#stack` and their own `order`, so `+` reads them as the conversation runs. The sample project in `packages/sparkdown/docs/samples/phone-thread` groups its bubbles this way ([A phone thread that stacks from the bottom](./TextBoxes.md#2213-a-phone-thread-that-stacks-from-the-bottom)).

#### What is on screen

`@showing(name)` applies while a layout or an element named `name` is on screen. A layout is on screen while it is open. An element is on screen while it, or an element inside it, has content: text written in its layout, the text of the line it shows, or a picture. A picture hidden with an animation stays on screen until that animation ends, or until it holds the hidden element, or its picture, at full transparency with nothing left to play that could show it again. A fade on an element outside the one the hide names, or a hide animation that sets `display` or animates a custom property, keeps the picture on screen until the animation ends. A layout that closes, and an element that leaves with it, from a cast, by `#clear` or with an `if`, `match` or `for`, is no longer on screen from the moment it starts to leave. A style that hides an element does not change what is on screen.

The condition holds across the whole game, so a style can react to what another layout shows. This text box changes colour while an action line is on screen:

```sparkdown
override style.textbox {
  (@showing(action)) { background_color = "neutral95" }
}
```

Write `@showing(name)` as a state of the style's own selector, alone or beside other states such as `@hovered` or `@theme(dark)`, or as its own nested block, read together with the blocks it sits in; anywhere else, inside another function's parentheses, an at-rule or after a combinator (`(> icon) { (@showing(hud)) { … } }` included), it gets a warning and its block never applies. To change a part of the layout, write the part's rule inside the block: `(@showing(hud)) { (>> icon) { … } }`. For the look while a name is not showing, write it as the style's own properties, and the `@showing` block as the look while it is.

A name that is no layout and no element gets a warning, because the block would never apply.

> **Inline vs block:** inline props take a `#` and can be dynamic (`#child_gap={n}`);
> a style's properties use `key = value` and are evaluated once. For a value
> that changes per frame, use an inline `#prop={expr}` or toggle a class.

### Appearing and leaving

Three blocks in a style say how an element appears and leaves:

- `(@initial) { … }` is the look at the instant the element appears.
- `(@show) { … }` applies only while the element is arriving. The settled look is the style's own properties, so an arrival can have its own time and ease.
- `(@hide) { … }` is the look the element moves to when it leaves. It is removed when that motion ends.

```sparkdown
override style.textbox {
  opacity = 1
  transition_duration = "80ms"
  (@initial) { opacity = 0 }
  (@show) { transition_duration = "280ms" }
  (@hide) { opacity = 0, transition_duration = "0s" }
}
```

The box fades in over 280ms, takes 80ms for any later change of look, and goes at once when it leaves.

An element that shows a picture takes the same blocks. Here a portrait fades in when a line gives it a picture, and fades out when it is left without one:

```sparkdown
override style.stage {
  (>> portrait) {
    opacity = 1
    transition_duration = "220ms"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}
```

The picture is drawn at the opacity the element's style gives, so a portrait styled with `opacity = 0.6` shows its pictures at 0.6. `[[hide portrait]]` keeps the element hidden until a line shows it again or gives it a new picture. When that `[[show]]` comes later in its line, by its `after` or by its place among the words, the hidden or empty portrait stays unseen until then, and its `@initial` and `@show` play from that moment. A `[[hide]]` that is still fading the portrait out when that line begins plays on, because the `[[show]]` changes nothing before its own time. If the fade ends first, the portrait stays unseen until the `[[show]]` starts. If the `[[show]]` starts first, the portrait turns round from the look it has at that moment, not from its `@initial`. A plain `[[hide]]` written while a `[[hide]]` with an `over` or `after` is still fading the portrait out takes its place: where the portrait's `@hide` fades its opacity, that fade plays from the look the portrait has at that moment, so a short `@hide` cuts a long `over` short without a jump, and otherwise the portrait is hidden at once.

An element appears when it gains its content, when its layout opens with no `using` clause, and when the `if`, `for` or `match` branch that holds it is added. The continue indicator (`continuemark`) also uses `@initial`, `@show`, and `@hide` when a line starts typing, finishes, and advances (see [Around the box](./Layouts.md#around-the-box)). Whenever an element appears via `@show`, any idle morph (`trigger = "appear"`, the default) inside it restarts its timing, including any `delay`, from that moment. It leaves when it loses its content, when its layout closes with no `using` clause, and when its branch is removed. A `using` clause on `open` or `close` plays its transition in place of the blocks for that change, and a `with` clause plays its animation beside them. An element whose styles hold no `@hide` is removed at once.

A layout that closes, an entry of a [`stream` or a `cast`](./Streams.md), an element that `#clear` empties and the content of an `if`, a `match` or a `for` give up their room as they start to leave: what stays and what arrives are placed as if they were gone. Each keeps its own size and place until its `@hide` ends, is drawn under what takes its place and takes no clicks. It also keeps the look that `@showing`, `@variant` and `@speaker` gave it, changed only by its `@hide`. When the box around it changes size in one step, or a stream around it scrolls to its new end, it stays where it was on the screen; when the box glides there by a `layout` transition, it goes along.

What comes back while it is still leaving turns round. A layout that opens again before it has closed, a character whose entry returns to a cast, the branch of an `if` or a `match` that holds again and the item of a `for` that is put back start from the look the old one has at that moment, not from their `@initial`, and move to their settled look in the time their `@show` gives them. The old one is gone in that same frame, so nothing is on screen twice. An element that stays in its layout turns round in the same way: one that a line shows again while its `[[hide]]` is still fading it out, by its `@hide` or by a clause of the `[[hide]]` such as `over` or `with`, and one that `#clear` emptied and that gets new content while it is still leaving. In an element with `#swap=wait` it does not wait for the old one it goes on from, only for whatever else is leaving. The same goes for each element inside: one that the old one also had goes on from its look, and one it did not have arrives from its own `@initial`. When the return plays an animation instead, by a `using`, a `with` or an `animation` in its style, the animation plays from its start.

The blocks apply to the element that appears or leaves and to everything inside it, so a child can change only while its parent arrives. An arrival lasts as long as the longest transition or finite animation it starts, on the element or inside it. Here the typing dots show while the bubble fades in, and are gone once it has arrived:

```sparkdown
define style.phone {
  (>> dots) {
    display = "none"
  }
  (>> bubble) {
    opacity = 1
    transition_duration = "0.6s"
    (@initial) { opacity = 0 }
    (@show) {
      (> dots) { display = "flex" }
    }
  }
}
```

An `animation` may be set inside any of the three blocks. It plays with the timing its declaration gives:

```sparkdown
define animation.pop {
  keyframes {
    (from) { opacity = "0" }
    (to) { opacity = "1" }
  }
  timing { duration = 0.26 }
}

override style.badge {
  (@show) {
    animation = "pop"
  }
}
```

An [`image`](#image) may be set inside any of the three blocks too, so an element drawn as one layered picture can bend in as it appears and bend out as it leaves:

```sparkdown
layout menu {
  box { image }
}

define style.box {
  image = "ui_box"
  (@initial) { image = "ui_box:shape.folded" }
  (@hide) { image = "ui_box:shape.folded" }
}

define morph.unfold {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.2
  }
}
```

The box appears folded and unfolds as it arrives, and folds again before it is removed.

- `@initial`: the element appears showing that picture, with no motion, and starts to bend to its settled picture as it appears, as part of its arrival. An element inside a portrait that a line shows later, as in `[[show portrait bunny after 0.4s]]`, starts its bend when the portrait arrives.
- `@show`: the picture holds while the element arrives, as any `@show` property does, and bends to the settled one when the arrival ends.
- `@hide`: the element starts to bend to that picture in the frame it starts to leave, and is removed when the bend ends.
- An arrival or a departure lasts at least as long as the bend it starts, and one click finishes both.

What a line removes, moves and adds starts together, in the frame the line starts: a new speaker's portrait fades in while the old one fades out, and a layout that opens arrives while the one it replaces leaves. An element whose place or size the line changes moves there where its style names a `layout` transition. An element whose style names another picture for the line starts to bend to it in that same frame, so a box changes shape while it changes size. A stream turns its page the same way: the old entries leave, the ones it keeps move and the line's own entry arrives, all in that frame. The line's typed words start once their own box has its size and shape, with the sounds and animations written on the line and the pictures written after its first word or first pause. A box that keeps its size starts them with the line, while a portrait beside it still fades and while the box itself fades or slides in. A typewriter can choose another moment with `start_after` ([When a text starts](./Variants.md#when-a-text-starts)). A picture written before the words does not wait: it changes [as the line starts](#pictures-that-start-with-the-line). What leaves goes on leaving while the words type, and into the next line if its `@hide` is that long. A line with no words, or with a navigation directive that says `wait`, holds until the layouts it closes have left. A navigation directive's `wait` holds for exactly the motion the line plays and adds nothing after it, so `[[open inventory using fade over 2s wait]]` continues after 2 seconds, and a navigation directive with nothing to play continues at once. When the game plays no transitions, a line does not wait for its motion: its animations play all at once, and a navigation directive's `wait` holds for the longest animation the line names, as declared or as `over` stretches it, so `[[open menu to settings using fade over 2s wait]]` waits 2 seconds there.

Text that takes no time to type, such as a line at `<speed=0>` or under a typewriter with `letter_pause = 0` and `word_pause = 0`, is there from the moment its element appears, unless its typewriter sets `start_after`. One click during the wait or the typing finishes the motion and shows the whole line.

Pausing the game holds a motion where it is. The editor preview on a line, a step back and a loaded save show the settled look with no motion, and so does a click that shows a whole line at once.

#### One after the other with `#swap=wait`

`#swap` says when what arrives in an element starts, while something else in that element leaves. It takes one of two values:

- `together`, which is what an element does without `#swap`: what arrives starts while the old one leaves.
- `wait`: what arrives starts once the old one is gone.

```sparkdown
store alarm = false

define style.status {
  (>> quiet) {
    opacity = 1
    transition_duration = "0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> loud) {
    opacity = 1
    transition_duration = "0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

layout status {
  sign #swap=wait {
    if alarm then
      loud { text "Alarm" }
    else
      quiet { text "All quiet" }
    end
  }
}
```

When `alarm` turns true, "All quiet" fades out over 0.3 seconds, and "Alarm" then fades in over 0.3 seconds. Without `#swap=wait`, one fades out while the other fades in.

Write `#swap` on an element whose contents trade places: a `cast`, a `stream`, or an element that directly holds a `slot`, an `if`, a `match`, a `for` or an element with `#clear`. Anywhere else it gets a warning, a `slot` included, and so does any value other than the two. On a `stream`, the new page is what arrives and the old page is what leaves (see [Replacing at each run](./Streams.md#replacing-at-each-run)).

- An element's contents are one group. What arrives directly inside the element waits for everything that leaves directly inside it, whatever the two are made of. Two elements with `#swap=wait` each keep their own time.
- Until the old one is gone, it keeps its room and `@showing` counts its name. Then, in one step, the space closes up and the new one arrives.
- The rest of the line does not wait: other pictures, other layouts and words outside the element start with the line. Words inside the element start once it is on screen, as their `start_after` says, and the line's sounds start with them.
- What leaves with no motion makes nothing wait, and a motion that repeats forever is not waited for.
- One click during either half finishes both.
- Things written straight inside a layout, with no element around them, always go together. Put them in an element to give it a `#swap`.

`#swap` takes a value in `{ }`, as any prop does. The value is read when something in the element leaves, so `#swap={mode}` can differ from one change to the next. Nil and empty text read as `together`. Any other value plays as `together` too, and is reported while the game runs, as a warning in the Problems panel.

On a component, `#swap` goes to the element the component draws.

#### Pictures that start with the line

A picture written before a line's first word and first pause changes in the frame the line starts, beside the motion the line causes. That covers `[[show]]`, `[[hide]]` and a picture's name on its own, on any element. A speaker's name is a word here only while it types letter by letter. An `[[animate]]` or a sound written there still starts with the words. So does a picture written after a layout, a sound or an `[[animate]]` that says to `wait`: in `[[open inventory wait]] [[show backdrop dusk]] You look inside.` the background changes once the inventory has opened.

```sparkdown
scene start
  [[show backdrop dusk]]
  The sky turns to a painted dusk.

  [[show backdrop dawn over 2s wait]] Morning, at last.

  It grows dark. [[show backdrop dusk]]
end
```

The first line shows the new background at the click, and its words start once their box has its size. The second starts its fade at the click, and its words start once the 2 seconds are over or their box has its size, whichever comes later. The third changes the background after its words.

A `wait` works differently on a row of its own:

- **On the same row as the words**, the picture's `wait` runs beside the line's motion: a 2-second fade and a text box that takes 0.4 seconds to grow hold the words for 2 seconds.
- **On a row of its own**, a picture with `wait` is a line of its own. It holds the story until it has ended, and the next line then starts with its own motion. A picture without `wait` on a row of its own joins the next line, as the first example does.

A second picture written after one that waits starts once that wait is over, and still does not wait for the line's motion.

### Custom properties

A custom property is a CSS variable you name yourself. Write its name with a leading `__`: as an inline prop, `#__gutter=20px` sets it on that element and the elements inside it, and in a style, `__accent = "red"` sets it on every element the style applies to. Read it in a value with `var(__name)`, which also takes a fallback after a comma:

```sparkdown
override style.card {
  __accent = "red"
  border_color = "var(__accent)"
}

replace layout main {
  card #__gutter=20px {
    text "Score" #padding="var(__gutter, 8px)"
  }
}
```

Each theme entry is a custom property too, named `__theme_` followed by its kind and its name: the colour `sky40` is `__theme_color_sky40`. `var(__theme_color_sky40)` reads it, and `#__theme_color_sky40="#ff0000"` on an element replaces it for that element and the elements inside it.

---

### How to read these tables

- Some props have **short aliases** — `w` for `width`, `bg_color` for `background_color`. Either form works.
- In each Supported Values column, the **first value listed is the default**. If the first value is `<number>`, `<length>`, or `<time>`, the default is `0`.
- Keyword values appear as-is (`auto`, `bold`); data-types appear in angle brackets (`<length>`, `<color>`) — see [Data-Type Syntax](#data-type-syntax) at the end of this page.

---

## Appearance

| Prop Name    | What it does                                                           | Supported Values                                                |
| ------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `displayed`  | Controls if the element is displayed (and takes up space).             | `true`, `false`                                                 |
| `visible`    | Controls if the element is visible or invisible.                       | `true`, `false`                                                 |
| `overflow`   | Controls if content should overflow or be clipped to its bounding box. | `true`, `false`, `visible`, `hidden`, `clip`, `scroll`, `auto`  |
| `overflow_x` | Like `overflow`, for the left and right sides only.                    | `true`, `false`, `visible`, `hidden`, `clip`, `scroll`, `auto`  |
| `overflow_y` | Like `overflow`, for the top and bottom only.                          | `true`, `false`, `visible`, `hidden`, `clip`, `scroll`, `auto`  |
| `opacity`    | Controls how transparent the element is.                               | `1`, `0`, `<number>`                                            |

> For `overflow`, `true` is the same as `"visible"` and `false` the same as `"clip"`. Set `"auto"` to let the player scroll content that does not fit.

> Setting `visible` to `false` hides the element, but still reserves space for it. To remove it entirely from the layout so that no space is reserved for it, set `displayed` to `false` instead.

---

## Margin

| Prop Name              | What it does                                                    | Supported Values   |
| ---------------------- | --------------------------------------------------------------- | ------------------ |
| `margin`, `m`          | Sets the space _outside_ an element, separating it from others. | `<length>`, `auto` |
| `margin_top`, `m_t`    | Sets the margin above the element.                              | `<length>`, `auto` |
| `margin_right`, `m_r`  | Sets the margin to the right of the element.                    | `<length>`, `auto` |
| `margin_bottom`, `m_b` | Sets the margin below the element.                              | `<length>`, `auto` |
| `margin_left`, `m_l`   | Sets the margin to the left of the element.                     | `<length>`, `auto` |

> Multi-value shorthand can be used for `margin` and `m`:
>
> - `8px` → all sides
> - `8px 4px` → top/bottom and left/right
> - `8px 4px 2px 1px` → top, right, bottom, left (clockwise)

---

## Padding

| Prop Name               | What it does                                                    | Supported Values |
| ----------------------- | --------------------------------------------------------------- | ---------------- |
| `padding`, `p`          | Sets the space _inside_ an element, between content and border. | `<length>`       |
| `padding_top`, `p_t`    | Sets the padding above the content.                             | `<length>`       |
| `padding_right`, `p_r`  | Sets the padding to the right of the content.                   | `<length>`       |
| `padding_bottom`, `p_b` | Sets the padding below the content.                             | `<length>`       |
| `padding_left`, `p_l`   | Sets the padding to the left of the content.                    | `<length>`       |

> Multi-value shorthand can be used for `padding` and `p`:
>
> - `8px` → all sides
> - `8px 4px` → top/bottom and left/right
> - `8px 4px 2px 1px` → top, right, bottom, left (clockwise)

---

## Dimensions

| Prop Name             | What it does                                                          | Supported Values                   |
| --------------------- | --------------------------------------------------------------------- | ---------------------------------- |
| `width`, `w`          | Sets how much horizontal space an element takes up by default.        | `auto`, `<length>`, `<percentage>` |
| `width_min`, `w_min`  | Sets the minimum amount of horizontal space the element will take up. | `none`, `<length>`, `<percentage>` |
| `width_max`, `w_max`  | Sets the maximum amount of horizontal space the element will take up. | `none`, `<length>`, `<percentage>` |
| `height`, `h`         | Sets how much vertical space an element takes up by default.          | `auto`, `<length>`, `<percentage>` |
| `height_min`, `h_min` | Sets the minimum amount of vertical space the element will take up.   | `none`, `<length>`, `<percentage>` |
| `height_max`, `h_max` | Sets the maximum amount of vertical space the element will take up.   | `none`, `<length>`, `<percentage>` |

> A percentage width or height makes the element take up that share of its parent's width or height.

> By default, width and height include the content, padding, and border, but not the margin.

---

## Borders

| Prop Name                          | What it does                                         | Supported Values |
| ---------------------------------- | ---------------------------------------------------- | ---------------- |
| `border_width`, `b_width`          | Sets the width of the element’s border on all sides. | `<length>`       |
| `border_width_top`, `b_width_t`    | Sets the width of the top border.                    | `<length>`       |
| `border_width_right`, `b_width_r`  | Sets the width of the right border.                  | `<length>`       |
| `border_width_bottom`, `b_width_b` | Sets the width of the bottom border.                 | `<length>`       |
| `border_width_left`, `b_width_l`   | Sets the width of the left border.                   | `<length>`       |
| `border_color`, `b_color`          | Sets the border color on all sides.                  | `<color>`        |
| `border_color_top`, `b_color_t`    | Sets the top border color.                           | `<color>`        |
| `border_color_right`, `b_color_r`  | Sets the right border color.                         | `<color>`        |
| `border_color_bottom`, `b_color_b` | Sets the bottom border color.                        | `<color>`        |
| `border_color_left`, `b_color_l`   | Sets the left border color.                          | `<color>`        |

> Multi-value shorthand can be used for `border_width`:
>
> - `8px` → all sides
> - `8px 4px` → top/bottom and left/right
> - `8px 4px 2px 1px` → top, right, bottom, left (clockwise)

> An element's border takes up space, contributing to an element's width and height. If you wish to outline an element without the outline taking up space, use the `ring` or `shadow` utility props instead.

---

## Corners

| Prop Name                     | What it does                         | Supported Values             |
| ----------------------------- | ------------------------------------ | ---------------------------- |
| `corner`, `c`                 | Rounds all corners equally.          | `<length>`, `pill`, `circle` |
| `corner_top_left`, `c_tl`     | Rounds just the top-left corner.     | `<length>`, `pill`, `circle` |
| `corner_top_right`, `c_tr`    | Rounds just the top-right corner.    | `<length>`, `pill`, `circle` |
| `corner_bottom_left`, `c_bl`  | Rounds just the bottom-left corner.  | `<length>`, `pill`, `circle` |
| `corner_bottom_right`, `c_br` | Rounds just the bottom-right corner. | `<length>`, `pill`, `circle` |

> Set `corner` to `circle` to make the element a perfect circle.

> Set `corner` to `pill` to make the element pill-shaped.

> Multi-value shorthand can be used for `corner`:
>
> - `8px` → all corners
> - `8px 4px` → top-left/top-right and bottom-right/bottom-left
> - `8px 4px 2px 1px` → top-left, top-right, bottom-right, bottom-left (clockwise from top-left)

---

## Position

| Prop Name              | What it does                                                 | Supported Values                   |
| ---------------------- | ------------------------------------------------------------ | ---------------------------------- |
| `position`             | Sets whether or not an element takes up space in the layout. | `relative`, `absolute`             |
| `anchor`, `a`          | Anchors the element to its parent from all four sides.       | `auto`, `<length>`, `<percentage>` |
| `anchor_top`, `a_t`    | Anchors the top of the element to its parent.                | `auto`, `<length>`, `<percentage>` |
| `anchor_right`, `a_r`  | Anchors the right side of the element to its parent.         | `auto`, `<length>`, `<percentage>` |
| `anchor_bottom`, `a_b` | Anchors the bottom of the element to its parent.             | `auto`, `<length>`, `<percentage>` |
| `anchor_left`, `a_l`   | Anchors the left side of the element to its parent.          | `auto`, `<length>`, `<percentage>` |

> Set `position` to `absolute` to remove an element from the layout flow entirely (so it takes up no space in the layout).

> `anchor` supports multi-value shorthand:
>
> - `8px` sets all sides to 8px.
> - `8px 4px` sets top and bottom to 8px, and sets left and right to 4px.
> - `8px 4px 2px 1px` sets top to 8px, right to 4px, bottom to 2px, left to 1px (clockwise order).
> - Use `auto` to skip anchoring a side.
>   For example, `0 0 auto 0` anchors the element to the top, right, and left sides of its parent, but leaves the bottom unanchored.

> When using percentages, the direction matters:
>
> - `anchor_top` and `anchor_bottom` use a percentage of the element’s height
> - `anchor_left` and `anchor_right` use a percentage of the element’s width

---

## Layout

The `child_*` props go on the **parent** and arrange its children; `align`,
`grow`, `shrink`, `basis`, and `order` go on a **child** and control how it sits
among its siblings.

| Prop Name        | What it does                                                                                    | Supported Values                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `child_arrangement` | Arranges the children of this element into a row, a column or a grid.                           | `column`, `row`, `grid`                                            |
| `child_gap`, `gap` | Sets the space between children.                                                                | `<length>`                                                         |
| `child_align`    | Aligns children vertically inside a row or horizontally inside a column.                        | `stretch`, `start`, `end`, `center`                                |
| `child_justify`  | Aligns children horizontally inside a row or vertically inside a column.                        | `start`, `end`, `center`, `stretch`, `between`, `around`, `evenly` |
| `child_overflow` | Controls whether or not children will wrap when there isn't enough space.                       | `nowrap`, `wrap`, `wrap-reverse`                                   |
| `align`          | Aligns this element among its siblings.                                                         | `start`, `end`, `center`                                           |
| `grow`           | Controls how much this element should grow relative to siblings.                                | `0`, `1`, `<number>`                                               |
| `shrink`         | Controls how much this element should shrink relative to its siblings.                          | `1`, `0`, `<number>`                                               |
| `basis`          | Sets this element’s initial size before `grow` or `shrink` is applied.                          | `auto`, `0`, `<length>`                                            |
| `order`          | Controls where this element should appear relative to its siblings (sorted in ascending order). | `<number>`                                                         |

> `grow`, `shrink`, and `basis` work together to control how elements flexibly share space:
>
> - `grow` determines **how much the element should expand** to fill extra space.
>   - Set `grow` to `1` to make the element grow to fill available space.
> - `shrink` controls **how much it can shrink** when there’s not enough space.
>   - Set `shrink` to `0` to prevent the element from shrinking when there isn't enough space.
> - `basis` sets the **initial size** the element _tries to be_ before growing or shrinking.
>   - `auto` → size is based on the content (or `width`/`height` if set)
>   - `0` → starts at zero and grows only when needed
>   - `100px` → starts at 100px even if content is smaller

---

## Text

| Prop Name                   | What it does                                                      | Supported Values                       |
| --------------------------- | ----------------------------------------------------------------- | -------------------------------------- |
| `text_font`                 | Sets which font family to use.                                    | `sans`, `serif`, `mono`, `<font-name>` |
| `text_color`                | Sets the color of the text.                                       | `<color>`                              |
| `text_size`                 | Controls how large the text appears.                              | `<length>`                             |
| `text_leading`              | Controls the vertical spacing between lines of text.              | `normal`, `<number>`, `none`           |
| `text_tracking`             | Adjusts the spacing between individual letters.                   | `<length>`                             |
| `text_align`                | Aligns text inside its container.                                 | `left`, `center`, `right`, `justify`   |
| `text_overflow`             | Handles how text behaves when it’s too long to fit.               | `clip`, `wrap`, `ellipsis`, `visible`  |
| `text_weight`               | Determines if the text is bold or not.                            | `normal`, `bold`                       |
| `text_style`                | Determines if the text is italic or not.                          | `normal`, `italic`                     |
| `text_stroke`               | Adds an outline (stroke) around the text.                         | `<length>`, `<length> <color>`         |
| `text_decoration_line`      | Adds underlines or strikethroughs.                                | `none`, `underline`, `strikethrough`   |
| `text_decoration_color`     | Sets the color of the underline or strikethrough.                 | `<color>`                              |
| `text_decoration_thickness` | Sets the thickness of the underline or strikethrough.             | `<length>`                             |
| `text_underline_offset`     | Adjusts how far below the text the underline appears.             | `<length>`                             |
| `text_direction`            | Determines whether text is written left-to-right or right-to-left | `auto`, `ltr`, `rtl`                   |

> When using `ellipsis` for `text_overflow`, make sure the element has `overflow` set to `false` and a fixed width (not `auto`).

---

## Background

| Prop Name                        | What it does                                           | Supported Values                                                                                          |
| -------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `background_color`, `bg_color`   | Sets the background color of the element.              | `<color>`                                                                                                 |
| `background_image`, `bg_image`   | Displays an image behind the element.                  | `none`, `<asset-name>`                                                                                    |
| `background_repeat`, `bg_repeat` | Controls if the background image should tile (repeat). | `repeat`, `no-repeat`                                                                                     |
| `background_align`, `bg_align`   | Sets the starting position of the background image.    | `center`, `top`, `left`, `right`, `bottom`                                                                |
| `background_fit`, `bg_fit`       | Scales the background image to fit inside the element. | `cover`, `fill`, `contain`, `auto`, `<percentage> <percentage>`, `auto <percentage>`, `<percentage> auto` |

> `background_fit` controls how the image scales:
>
> - `cover` fills the element, cropping if needed
> - `fill` stretches to fit (may distort)
> - `contain` keeps the image fully visible
> - `auto` uses the image’s original size
> - `auto 100%` contains the image vertically (useful if the image will be panned left or right)
> - `100% auto` contains the image horizontally (useful if the image will be panned up or down)

A background is drawn still, and takes no options. To choose a layered picture's options, and to let it bend when they change, set [`image`](#image).

---

## Image

`image` sets the picture an element shows in its `image`, the same place where a script line's `[[show box ui_box:shape.action]]` shows one. The element needs an `image` inside it.

```sparkdown
replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

define style.box {
  image = image.ui_box
  (@showing(action)) { image = image.ui_box:shape.action }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}
```

`ui_box` is one layered picture whose `shape` group draws `dialogue`, its default, and `action`. While an action line shows, the box bends to its action shape, and it bends back when a dialogue line follows. The script writes nothing for the box.

- The value is a picture reference: `image.` and the picture's name, then a colon and an option for each thing to set, such as `image.ui_box:shape.action:header.on`. The name and its options are written as a script line writes them. In a style, a [named look](./Portraits.md#named-looks) works too, as `filteredimage.mia_party`. To show no picture, write `image = "none"` in a style, or `#image=none` on an element.
- `image` may be written wherever a style property may be: as the style's own property, under any condition or state, under `#variant=` and `#speaker=`, in a nested selector, and inline on an element as `#image=image.ui_box:shape.action`. The last block that holds wins. A bound value, `#image={…}`, is not read, and the editor warns "`image` takes a written picture, not a bound value."
- The picture is drawn the way a script line's picture is, so the morphs that fit it play on it. A looping morph plays from the moment the picture appears, and a [change morph](./PortraitMorphs.md#playing-on-a-change) plays when the value changes to other options of the same picture. A change to a different picture replaces the old one at once, and a picture that appears shows its state with no motion. When no block that holds sets `image`, the element shows no picture.
- A line's typed text waits for the bend of a picture in its own layout, or in a layout around it, unless its typewriter says otherwise ([When a text starts](./Variants.md#when-a-text-starts)). The bend starts with the line, beside what else the line removes, moves and adds. One click during the wait finishes the bend and the text together.
- The editor preview on a line, a step back, a loaded save, skipping and the click that finishes a line show the style's picture at once, with no bend.

Because any condition or state may choose the picture, the same property serves art outside the text box. This button bends to its raised shape while the pointer is over it, and to its pressed shape while it is held:

```sparkdown
layout menu {
  confirm {
    image
    text "Start"
  }
}

define style.menu {
  (>> confirm) {
    image = image.ui_button
    (@hovered) { image = image.ui_button:pose.raised }
    (@pressed) { image = image.ui_button:pose.pressed }
  }
}
```

### A script line and a style on one element

A script line may still show a picture in an element whose style sets `image`, such as `[[show box ui_box:shape.torn]]`. Its picture replaces the style's, with a change morph where the picture is the same, and stays until the style next writes or the element's layout closes. The style writes:

- when the element appears;
- each time a `@showing`, `@variant` or `@speaker` condition that one of its `image` blocks tests starts or stops holding;
- each time the picture its blocks choose changes for another reason, such as a hover or a change of screen size.

A condition that changes puts the style's picture back even when it is the picture the style showed before the line, so the editor's preview of a line shows what play shows. `[[hide box]]` hides the picture until the style next writes. A save, a checkpoint and a step back keep which picture each element shows and which one its style last wrote.

Each element keeps the script's picture on its own, and a script line holds only the elements its picture reaches. A condition puts the style's picture back only in the elements whose own styles test it, and a rule tests the elements its whole selector reaches. In `box.left` and `box.right` with rules of their own, `@showing(hud)` in the left one's rule ends the script's picture in the left box and leaves it in the right one. In the same way, `(@showing(hud)) { (>> frame > box) { image = image.ui_box:shape.action } }` tests the boxes inside `frame` and leaves a `box` elsewhere holding the script's picture. `[[show box#0 ui_box:shape.torn]]` holds the first box only.

The editor's preview of a line replays the story without drawing any style, so it counts an element whose style sets a picture under no condition or state as showing while it is drawn. After `[[hide box]]` it does not count the box, as in play, until a condition that the box's style tests changes, or the box appears again. It counts an element that a script line fills, an element whose layout writes its text or picture inside it, such as `emblem { image "DAY" }`, and the elements around each of them, the way play does. What a line, a layout or a style shows inside an element that is still hidden, because that element waits for content of its own, does not count, in the preview or in play. A `@showing` that holds only because a picture chosen under a condition or state is showing, such as one under `@hovered`, is not seen while the preview replays. Also not seen is text that a layout writes only as a value in braces, a `[[show box]]` without a picture on a box whose `#clear` is a value in braces, or what an element with `#clear` shows on the line that opens its layout again. In these cases the preview can differ from play.

### Slicing an image with `image_slice`

When an element's box grows or shrinks to fit its content — for example, a dialogue box that expands from 2 lines to 6 lines — `image_slice` pins borders and corners so only the middle band stretches:

```sparkdown
define style.box {
  image = image.ui_box
  image_slice = "13.5 0 6.5 0"

  (@showing(action)) {
    image = image.ui_box:rim.action
  }

  (@showing(phone)) {
    image = image.ui_box:rim.phone
    image_slice = "none"
  }
}
```

| Prop Name     | What it does                                                                  | Supported Values                                                 |
| ------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `image_slice` | 9-slices the picture drawn in this element's `image` slot without distorting borders, corners, or morphs. | `none`, 1 to 4 space-separated non-negative `<number>` or `<percentage>` values (`top [right [bottom [left]]]`) |

- **Shorthand expansion**: 1 value sets all four edges (`"16"`), 2 values set `top/bottom` and `right/left` (`"12 16"`), 3 values set `top`, `right/left`, and `bottom` (`"13.5 0 6.5"`), and 4 values set `top`, `right`, `bottom`, and `left` (`"13.5 0 6.5 0"`). Write `none` to disable slicing in a state override; all-zero values (`"0"`, `"0%"`, `"0 0 0 0"`) behave identically to `none`.
- **Units**: Unitless numbers are measured in the image's native coordinate space — SVG `viewBox` units (or natural dimensions if there is no `viewBox`) for vector images, and intrinsic pixels for raster images. Percentages (`%`) are measured against the image height (`top`, `bottom`) or width (`left`, `right`). Other units (such as `px` or `em`) and negative values produce a warning and fall back to unsliced rendering.
- **Scale & underflow**: Vertical-only slicing (`top`/`bottom` > 0, `left` = `right` = 0) scales pinned bands proportionally with the drawn width so responsive boxes keep exact header/footer proportions; horizontal-only slicing scales pinned endcaps with the drawn height; slicing both axes pins corners at 1:1 intrinsic CSS size. If the box is smaller than `top + bottom` or `left + right`, the middle band collapses to `0` and the pinned bands shrink proportionally without inverting or overlapping. If opposite source insets sum to `100%` or more of the source image (`top + bottom >= height` or `left + right >= width`), the insets clamp proportionally and expand to fill the box continuously with no empty center gap.
- **Vector & raster behavior**: Vector SVGs remap paths, basic shapes, `<clipPath>`/`<mask>` geometry, nested transforms, and `userSpaceOnUse` gradients in `viewBox` space — keeping diagonal edges straight with zero seam kink, preserving stroke proportions (uniform strokes on single-axis slicing and on 2-axis slicing when the SVG's natural and `viewBox` aspects match), and working seamlessly with both static SVGs and live morphs. Raster images (single-file and multi-layer PNG/WebP) draw up to 9 quads on canvas (3 for single-axis slicing).
- **Scoping**: `image_slice` applies only to the element's `image` picture slot (not CSS `background_image`) and does not inherit into nested descendants. Set it alongside `image` on the holder (`define style.box`) or directly on the `image` child (`(> image) { image_slice = ... }` or inline `#image_slice=...`). Quote multi-value inline shorthands (e.g. `#image_slice="13.5 0 6.5 0"`); single inline values such as `#image_slice=24` or `#image_slice=none` need no quotes.

### Warnings

- An option the picture does not draw, or a name that is no picture, gets the warning a script line gets.
- `image` in a style whose elements hold no `image`: "`box` has no `image` to show a picture in."
- `background_image` written with options: "A background image is drawn still and takes no options. Set `image` to choose a layered picture's options."
- An invalid `image_slice` value (negative number, more than 4 values, unsupported unit such as `px` or `em`, or non-numeric token) gets a warning and falls back to unsliced rendering.

---

## Effects

| Prop Name         | What it does                                                   | Supported Values                                                                                                                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shadow`          | Adds a soft shadow behind the element.                         | `none`, `<number>`, `<length> <length> <length> <length> <color>`                                                                                                                                                                                                         |
| `glow`            | Adds a soft glow around the element.                           | `none`, `<length> <color>`                                                                                                                                                                                                                                                |
| `ring`            | Adds a solid ring around the element.                          | `none`, `<length> <color>`                                                                                                                                                                                                                                                |
| `mask`            | Applies a mask shape to the element.                           | `none`, `<asset-name>`                                                                                                                                                                                                                                                    |
| `blend`           | Sets how this element blends with what’s underneath.           | `normal`, `plus-lighter`, `plus-darker`, `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`                                             |
| `filter`          | Applies a visual filter effect (e.g. blur, grayscale).         | `blur(<length>)`, `brightness(<number>)`, `contrast(<percentage>)`, `grayscale(<percentage>)`, `hue-rotate(<angle>)`, `invert(<percentage>)`, `opacity(<percentage>)`, `saturate(<percentage>)`, `sepia(<percentage>)`, `drop-shadow(<length> <length> <length> <color>)` |
| `backdrop_filter` | Applies filter effects to the background _behind_ the element. | Same as `filter`                                                                                                                                                                                                                                                          |

> `shadow` uses pre-defined levels (`1`, `2`, `3`, etc.) or a full specification of `<offset-x> <offset-y> <blur-radius> <spread-radius> <color>`. You can specify multiple shadows by separating them with commas like so: `3px 3px 3px 3px red, 4px 4px 4px 4px green`

> `glow` acts like a soft outline and is defined by specifying a blur-radius and color like so: `4px blue`. (It is shorthand for specifying a single shadow with no offset and no spread-radius)

> `ring` acts like a solid outline and is defined by specifying a spread-radius and color like so: `4px blue`. (It is shorthand for specifying a single shadow with no offset and no blur-radius)

> `filter` and `backdrop_filter` accept a space-separated list of built-in filters like:
> `brightness(3%) contrast(175%) saturate(30%)`.

> `blend` controls how an element's colors interact with what's beneath it (like layer blend modes in an image editing program).
>
> - `plus-lighter` is the default blend mode for images and allows two similar images to smoothly crossfade between each other without the background leaking through.

> `mask` can be used to create non-rectangular shapes or image-based reveals.

---

## Transforms

| Prop Name   | What it does                                                    | Supported Values                                                                                                               |
| ----------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `translate` | Moves the element along the X or Y axes.                        | `0 0`, `<length> <length>`, `<percentage> <percentage>`                                                                        |
| `rotate`    | Rotates the element clockwise around its pivot point.           | `0`, `<angle>`                                                                                                                 |
| `scale`     | Scales the size of the element along the X or Y axes.           | `1`, `<number>`, `<number> <number>`                                                                                           |
| `skew`      | Skews element along the X or Y axes.                            | `0 0`, `<angle> <angle>`                                                                                                       |
| `pivot`     | Sets the origin point for `rotate` and `scale` transformations. | `center`, `<length> <length>`, `<percentage> <percentage>`, `top left`, `bottom right`, `top`, `left`, `bottom`, `right`, etc. |

> `translate`, `rotate`, `scale`, and `skew` do **not** affect layout flow — they visually change an element’s appearance without moving surrounding elements.

> When using percentages in `translate`, the values are relative to the **element’s own size**, not its parent.
>
> - For example: setting `translate` to `50% 0` moves the element **half of its own width** to the right.
> - Setting `translate` to `0 100%` moves it **down by its own height**.

> `pivot` controls where transformations "originate" from. For example:
>
> - `pivot: center` rotates from the middle
> - `pivot: top left` rotates or scales from the top-left corner

---

## Interactivity

| Prop Name      | What it does                                                    | Supported Values                             |
| -------------- | --------------------------------------------------------------- | -------------------------------------------- |
| `interactable` | Determines if the element responds to mouse/touch input.        | `true`, `false`                              |
| `cursor`       | Sets what the cursor looks like when hovering over the element. | `default`, `pointer`, `text`, `<image-name>` |

> `cursor` lets you customize the pointer:
>
> - `pointer` indicates the element is clickable (default for buttons)
> - `text` shows the I-beam cursor (used for text fields)
> - `default` the normal arrow cursor

---

## Transitions

A transition smoothly animates a property's change in value when state changes.
For full keyframed motion sequences, see [Animation](#animation) below.

| Prop Name             | What it does                                          | Supported Values                                                                                            |
| --------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `transition_delay`    | How long to wait before starting a transition.        | `<time>`                                                                                                    |
| `transition_duration` | How long the transition takes once it begins.         | `<time>`                                                                                                    |
| `transition_easing`   | Controls the speed curve of the transition over time. | `ease`, `ease-in`, `ease-out`, `ease-in-out`, `linear`, `cubic-bezier(<number>,<number>,<number>,<number>)` |
| `transition_property` | Sets which properties will animate on change.         | `<property-name>`, `layout`                                                                                 |

> The following properties will be transitioned by default `opacity`, `translate`, `rotate`, `scale`, `filter`, `backdrop_filter`, `mix_blend_mode`, `box_shadow`, `color`, `background_color`, `border_color`, `text_decoration_color`.
>
> - Use `transition_property` to override which properties are transitioned.

> `transition_property`, `transition_delay`, `transition_duration`, and `transition_easing` can take **multiple comma-separated values** — one for each property.
>
> - For example, if `transition_property` is set to `background-color, opacity` and `transition_duration` is set to `0.5s, 1s`, the background-color will fade over 0.5 seconds while the opacity fades over 1 second.

> Transitions only work for numeric or color-based properties — they won't animate `display` or `visibility`.

### Animating place and size with `layout`

Name `layout` in an element's transition to animate any change in its place or size, whatever caused it: its text grew, a sibling was added, removed or moved above it, or a style changed its size. `layout` takes its own duration, easing and delay, wherever a transition names a property.

```sparkdown
override style.exchange {
  (>> lines) {
    transition = "layout 0.2s cubic-bezier(0.3, 1.6, 0.55, 1)"
  }
  (>> line) {
    transition_property = "opacity, layout"
    transition_duration = "0.4s"
  }
}
```

A box that fits its text grows to each new line's height, and lines in a column slide to make room for a new one instead of jumping.

- The element's real size changes during the motion, so its text, borders and corners keep their shape. A change of place is drawn with `translate`.
- A size that changes because its padding, border or `box-sizing` changed animates the same way, starting from the box's old size on screen.
- An element inside a rotated, skewed, mirrored or 3D-transformed element takes its new place and size at once. A `scale` or `transform` on the element itself, mirrored or not, and a positive scale on the elements around it still animate.
- The motion runs on the game's clock: pausing, stepping and scrubbing hold it.
- The editor preview on a line, a step back, a loaded save and skipping show the new place and size at once.

---

## Animation

Animations are full motion sequences, defined by an
[`animation` declaration](./AnimationTheme.md#82-defining-your-own-animation).

| Prop Name              | What it does                                                           | Supported Values                                                                                            |
| ---------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `animation`            | Plays a named animation with its declaration's timing.                 | `none`, `<animation-name>`                                                                                  |
| `animation_state`      | Controls whether the animation is running or paused.                   | `running`, `paused`                                                                                         |
| `animation_delay`      | Overrides how long to wait before the animation begins.       | `<time>`                                                                                                    |
| `animation_duration`   | Overrides how long each cycle of the animation takes.                  | `<time>`                                                                                                    |
| `animation_easing`     | Overrides the speed curve of the animation over time.                  | `ease`, `ease-in`, `ease-out`, `ease-in-out`, `linear`, `cubic-bezier(<number>,<number>,<number>,<number>)` |
| `animation_iterations` | Overrides how many times the animation should repeat.                  | `1`, `<number>`, `infinite`, etc.                                                                           |
| `animation_direction`  | Overrides whether the animation runs forward, backward, or alternates. | `normal`, `reverse`, `alternate`, `alternate-reverse`                                                       |
| `animation_fill`       | Overrides whether styles are applied before/after the animation runs.  | `none`, `forwards`, `backwards`, `both`                                                                     |

> `animation_delay`, `animation_duration`, `animation_easing`, `animation_iterations`, `animation_direction`, and `animation_fill` will override equivalent timing settings defined in an [animation declaration](./AnimationTheme.md#82-defining-your-own-animation) as long as they are set **after** the `animation` property is set.

- `animation=bounce animation_duration=3s` overrides the duration defined in `bounce`'s animation declaration, and the animation loops, as `bounce` declares
- `animation_duration=3s animation=bounce` — the animation plays with its default duration **(not 3s)**

> Set `animation_iterations` to `infinite` for looping effects.

> Set `animation_direction` to `alternate` to make the animation reverse on every other cycle.

> `animation_fill` defines how the element looks **before** or **after** the animation:
>
> - `forwards` keeps the final state
> - `backwards` shows the first frame even during delay
> - `both` combines both behaviors

---

## Data-Type Syntax

### `<number>`

Supports either floating points or integer literals. For example, `1` or `0.5`.

### `<length>`

Consists of a `<number>` followed by the unit (`px`) — e.g. `8px`.  
(The value `0` does not require a unit.)

The following size literals can also be used in place of a pixel size:

- `xs` = 2px
- `sm` = 4px
- `md` = 8px
- `lg` = 16px
- `xl` = 24px

### `<percentage>`

Consists of a `<number>` followed by the percentage sign (`%`) — e.g. `50%`.  
(The value `0` does not require a unit.)

### `<angle>`

Consists of a `<number>` followed by the unit (`deg`) — e.g. `180deg`.  
(The value `0` does not require a unit.)

### `<time>`

Consists of a `<number>` followed by the unit (`s`) for seconds or (`ms`) for milliseconds — e.g. `2s` or `200ms`.  
(The value `0` does not require a unit.)

### `<color>`

Supports the following literal color values and functions:

- A Hexadecimal value: `#FFFF00`, `#0F0`
- The RGB function: `rgb(255, 255, 0)`
- The RGBA function: `rgba(255, 255, 0, 1.0)`
- A named color keyword from the built-in palette (like `blue` or `white`)

<!-- TODO(docs): no reference exists yet for the palette color keywords or for `font`/`image` declarations — add links when one does. -->

### `<property-name>`

The name of a styling property — e.g. `background_color`, `opacity`, `scale`, etc.

### `<font-name>`

The name of a defined `font`.

### `<image-name>`

The name of a defined `image`.

### `<animation-name>`

The name of a [defined `animation`](./AnimationTheme.md#82-defining-your-own-animation).

---

## Advanced Usage & Compatibility Notes

If you're already familiar with CSS, you can use **standard CSS property names and property values** inside styles, writing each `-` in a name as `_`:

```sparkdown
define style.inventory {
  max_width = "100%"
  justify_content = "space-between"
}
```

You can also use standard CSS names and values **inline** on elements — as long as the property has a known equivalent in the Sparkle system:

```sparkdown
row #max_width=100% #justify_content=space-between
```

### Portability warning

These raw CSS values will work fine on the web — but they may not work on other platforms like game consoles or mobile devices.

For full cross-platform support, it’s best to stick to the **Sparkle prop names, value keywords, and data-type syntax** listed in this guide (like `width_max=100%`, `child_justify=between`, etc.).
