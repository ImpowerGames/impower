# 6. Layouts & Navigation

So far every example lived in one layout, `main`, which shows automatically. Real games often have more than one layout — a HUD over the action, a pause menu, a settings page. This page covers how to show, hide, and switch between them.

Navigation directives are written in your **story flow** (the same `[[ … ]]` directives you use for backdrops and sound), so your narrative drives what's on screen.

---

## 6.1 The `main` layout

A layout named `main` is shown from the start and stays up. It holds what is always visible over the story, such as the HUD. You don't have to open it. Sparkdown has an empty `main` layout of its own, so write `replace` before `layout main` to put yours in its place.

```sparkdown
store player = { hp = 8, max_hp = 10, gold = 20 }

replace layout main {
  row.hud #child_gap=12 {
    text "Health: {player.hp}/{player.max_hp}"
    text "Gold: {player.gold}"
  }
}
```

### The stage and the curtain

Two more built-in layouts are shown from the start and stay up. `stage` holds the pictures the story shows, in its `backdrop` and `portrait` elements. `curtain` holds the `screen` element, the layer a fade or a flash covers the game with. Neither is part of `main`, so a `main` of your own keeps both. A `backdrop`, `portrait` or `screen` written in `main` as well would be a second one, and gets a warning.

From back to front, the game draws `stage`, the text box, `main`, `curtain` and then the layouts you open. A `screenfade` therefore covers the pictures, the words and the HUD, and leaves an open menu uncovered.

To arrange the pictures yourself, replace `stage`:

```sparkdown
replace layout stage {
  backdrop { image }
  emblem { image }
  portrait #clear { image }
}
```

Here `[[show emblem crest]]` shows a picture in a place of its own, between the backdrop and the portrait.

To change only how they look, override its style. The looks of `backdrop` and `portrait` are nested in it:

```sparkdown
override style.stage {
  background_color = "#46536a"
  (>> portrait) { top = 0 }
}
```

Write `backdrop` and `portrait` in `stage`, not in `main`: the pictures of a story go to every element with the name, so a second one in `main` can show each picture twice. The editor warns about it.

### A layout for each kind of text

The text box is a layout of its own, `textbox`. Its body holds the box's background and the continue indicator, and its `slot` lists a layout for each kind of text: `dialogue`, `action`, `title`, `heading`, `transitional` and `exchange` ([6.3](#63-layouts-inside-a-layout) explains the list). A menu's option buttons are in a layout of their own, `choices` (see [Menus](#menus-the-choices-layout)).

You don't have to open the box: a line opens it by itself. Three rules decide where a line shows:

1. A line goes to every open layout that holds its kind, which means a [`content`](#where-a-lines-text-goes-content) that takes the kind: `dialogue`, `action`, `title`, `heading`, `transitional`, or a name of your own written to with `@name:`. A name of your own also goes to an element of that name. To write to a named element without spending a click or changing layouts — or to route bare `(text)` parentheticals into an element of their own — see [Writing Text to the Screen](./WritingText.md). Where the layout named after the kind is in the list of an open layout, the `slot` turns to it, so the box shows `dialogue` for one line and `action` for the next.
2. If no open layout takes it, the layout named after the kind opens by itself, inside the layout that lists it: a dialogue line opens `textbox` with `dialogue` in its slot. A layout in the list of several others opens inside `textbox` if that is one of them, and inside the first one declared if not; a layout in no list opens alone. What opened by itself closes when the next line belongs in a different layout, and when a layout you opened takes the line. A line labelled with a variant, such as `BUNNY [left]:`, opens the layout that holds a `content` of its kind limited to that variant instead, unless a layout you opened holds its kind. A layout of your own limited to the variant takes the line even from a text box you opened ([Variants](./Variants.md#a-layout-that-opens-for-a-variant)).
3. A beat with no text (only a picture, a sound or a pause) closes a layout that opened by itself, because it has nothing to show. The box opens again with the next line.

A beat that only runs directives and moves on at once, such as a line holding only `[[open hud]]`, leaves the box where it is.

A layout holds a kind only where the `content` is sure to be on screen when the line comes. A `content` given to a component counts where the component's `slot` puts it, and not at all when the component has no slot for it. One inside an `if`, `match` or `for` counts when the branch on screen holds it. Before the layout is on screen, or when two uses of a component or two turns of a loop are on different branches, it counts only when every branch holds one, `else` included; otherwise the line also opens the layout named after its kind. While such a branch is on screen, the line then shows in both boxes. Which branch the line would meet is not settled until the layout is on screen, and sending the line to that layout alone would leave it with nowhere to show whenever the branch is empty. A `content` limited with `#speaker` holds only that character's lines, and one whose `#variant` or `#speaker` is computed holds none.

A line goes to the elements its variant and speaker let in. Among those that take an `@note:` line, an element named exactly `note` takes it ahead of one that only carries `note` as a class, such as `paper.note`, in every open layout. A layout whose element only carries the name as a class still counts as holding the line when another open layout has an element of exactly that name that lets the line in; the line then shows in that other layout. Which of the two takes the line depends on what else is open, and counting the layout as holding it never leaves the line with nowhere to show.

```sparkdown
replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
  continuemark
}

replace layout dialogue {
  speakername #clear { text }
  speakerparen #clear { text }
  content { text }
}

replace layout action {
  content { text }
}

layout note {
  paper { content { text } }
}
```

With these, `@note: Buy milk` opens `note`. A dialogue line after it closes `note` and opens the box with `dialogue` inside the shared `frame`, and an action line after that turns the `slot` to `action` in the same `frame`, which stays on screen throughout. [The text box's shared elements](#the-text-boxs-shared-elements) says more about what the layouts share.

A line's words go into a `text` directly inside the element that takes the line. A component counts as the elements it is made of, with whatever its caller gives it standing where its `slot` is. A `text` with another element between it and the element that takes the line receives nothing: `framed` below is made of a `box`, so in `content { framed { text } }` the `box` stands between `content` and `text`, and the line shows nowhere. To show the line inside a component or a container, put the `content` directly around the `text` there:

```sparkdown
component framed {
  box {
    slot
  }
}

layout phone {
  framed {
    content #kind=dialogue { text }
  }
}
```

A [stream](./Streams.md) entry works the same way: in `stream { template.bubble #kind=dialogue { framed { content { text } } } }` dialogue lines make entries, and each line shows in that `content`, inside `framed`.

#### Where a line's text goes: `content`

`content` marks the place where a line's text is written. It takes the lines of the kind its layout is named after, so a layout for a kind of your own needs nothing else:

```sparkdown
layout note {
  paper {
    content #clear { text }
  }
}

scene start
  @note: Buy milk
end
```

`#kind` names the kind instead. A layout named after no kind needs it, and so does a layout that shows more than one:

```sparkdown
layout phone {
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
}
```

A `content` finds its kind in this order:

1. its own `#kind`;
2. the `#kind` of the `template` it is in ([Streams](./Streams.md#a-stream-adds-an-entry-for-each-line));
3. the name of the layout it is written in. In a component, that is the layout the component is used in.

The layout is always the one the `content` is written in, not one that its `slot` lists. In the box below, the first `content` takes only lines written with `@textbox:`, and the second takes dialogue lines:

```sparkdown
replace layout textbox {
  content.notice #clear { text }
  content.echo #kind=dialogue #clear { text }
  slot { dialogue | action }
}
```

Every `content` of the line's kind in an open layout takes the line, whatever classes it carries. A class on a `content` is only for its style: `content.dialogue` in `layout phone` takes no dialogue lines. The line's words go into the `text` directly inside the `content`; a `content` that holds no `text` shows and hides with the line and draws no words. `#variant`, `#speaker` and `#clear` work on a `content` as on any element that takes lines.

An element named after a built-in kind, such as `dialogue { text }`, takes no lines. The editor reports it as an error. Write `content #kind=dialogue { text }` in its place, or only `content { text }` in `layout dialogue`. `dialogue`, `action`, `title`, `heading` and `transitional` are names of layouts, not of elements.

A layout's style reaches its `content` by name, and `(#kind=dialogue)` picks the ones written with that `#kind`:

```sparkdown
define style.phone {
  (>> content) {
    text_color = "white"
    (#kind=action) { font_style = "italic" }
  }
}
```

`#kind` takes one written name, and works only on a `content` and on a `template`. A value that is not one name, such as `#kind=dialogue,action`, gets a warning and counts as unwritten: write a `content` for each kind. On any other element `#kind` does nothing, and the editor warns "`#kind` has no effect here. It names the lines that a `content` or a `template` takes." When a line is written to a name that nothing takes, such as `@note:` with no `note` anywhere, the editor suggests the layout to write.

#### Keeping the box on screen

A box that opened by itself is still a layout, and you can open and close it like any other:

```sparkdown
scene start
  [[open textbox]]
  The box stays up from here.
  [[show backdrop dusk]]
  It was there while the background changed.
  [[close textbox]]
  The box opens again for this line.
end
```

- `[[open textbox]]` keeps the box open until `[[close textbox]]`, through beats with no text too. If the box was closed, it opens with the first layout in its list, empty until a line comes. If a line had already opened it, nothing on screen changes and the box stays.
- `[[close textbox]]` closes the box, whoever opened it. The next line opens it again.
- A line labelled with a variant that one of your own layouts is limited to opens that layout beside the box, and the box shows none of the line's words ([A layout that opens for a variant](./Variants.md#a-layout-that-opens-for-a-variant)).
- A layout of your own that lists `dialogue` takes the dialogue lines while it is open, and the box closes. While your layout is closed, the box takes them.

`ui.layouts_initial` names the layouts that are open when a run or a preview starts, besides `stage`, `main` and `curtain`, which are always open. It is empty unless you fill it. With `"textbox"` in it, the box is up from the start, as if the story began with `[[open textbox]]`:

```sparkdown
override config.ui {
  layouts_initial = { "textbox" }
}
```

It takes the names of layouts that open on their own. The editor reports a layout that is in another layout's list, such as `dialogue`, and the game leaves it closed.

#### Menus: the `choices` layout

A menu is a kind like any other, and its kind is the option buttons, the elements named `choice`. When a menu comes up and no open layout holds them, the built-in `choices` layout opens by itself. It is not in the box's list, so the line that asks the question stays in its box while the options show, whether it is the line before `choose` or the menu's caption, the line written inside `choose` before its first option. It closes when an option is picked. Pick by clicking an option, by pressing its number, or with the arrow keys and Enter.

A layout of your own named `choices` takes the built-in one's place, and since the options arrive and leave with the layout, `@initial` and `@hide` give them a motion of their own:

```sparkdown
replace layout choices {
  choice.0 #clear { text }
  choice.1 #clear { text }
  choice.2 #clear { text }
}

override style.choices {
  transition = "opacity 0.2s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
```

The built-in `choices` layout holds six option buttons and has no motion. `@showing(choices)` is true while the menu is up, so any element can react to it:

```sparkdown
override style.textbox {
  (@showing(choices)) { opacity = 0.6 }
}
```

A project whose own open layout holds the option buttons, such as its own `main` layout, keeps its menus there and `choices` does not open. While the text page is open its menus are on the page.

#### Text in a layout of your own

A project that keeps its text elements in a layout of its own, such as its own `main` layout, keeps them there: by the first rule a line goes to the open layout that holds its kind, and no box opens beside it. Only a kind that no open layout holds opens the built-in box. A layout in `ui.layouts_initial` that holds a dialogue box (a `content` for dialogue) is not opened at the start when `main` already holds text elements, so a project with its own `main` layout and its own `layout textbox` shows each line once.

Each part of the built-in box is marked [`#clear`](./Structure.md#clear-content-that-lasts-one-line), so it shows only what the current line puts in it. A box of your own needs the same marks on every part a line can leave out, or the last speaker's name stays up through a line of action:

```sparkdown
replace layout main {
  talk_box {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
}

override style.main {
  (>> talk_box) {
    position = "absolute"
    bottom = 0
    left = 0
    right = 0
    display = "flex"
    flex_direction = "column"
    align_items = "center"
    color = "white"
  }
}
```

#### How the box is styled and stacked

A layout's name styles its root: `override style.textbox { … }` styles the box itself, and `override style.dialogue { … }` the `dialogue` layout. The parts of a layout, your own or a built-in one, are styled by rules inside that style. `(> content)` in the `dialogue` layout's style, for example, styles the layout's text:

```sparkdown
override style.dialogue {
  background_color = "#1b2a41"
  (> content) { text_align = "center" }
}
```

That `content` rule reaches only the text of the `dialogue` layout. A `content #kind=dialogue` in another layout takes its look from that layout's own style. A part has no style of its own: `define style.frame { … }` styles nothing when `frame` is an element of your `textbox`, and the editor warns and shows the rule to write in its place ([Styles](./StyleProps.md#styles)).

The box stacks above `stage` and below `main` and `curtain`, so a `screen` animation such as a fade or flash covers it. The other layouts you open stack above them all.

### A box that bends between kinds of text

The sample project in `packages/sparkdown/docs/samples/bending-box` draws its text box as one layered picture and lets the box change shape by itself as the kind of line changes: it tucks its rim in for action, turns into a black screen for a line of its own kind, raises a header wedge for an exchange and grows into a phone. Its story writes no directive to make the box bend; the one directive that names the box, near the end, shows a script line's picture sharing the box with the style. This section walks through how it is built; [The `image` property](./StyleProps.md#image) and [Naming the change](./PortraitMorphs.md#naming-the-change) are the reference for the parts it uses.

#### The art

`ui_box.svg` draws the box from a gold rim, a black frame, white paper and a black wedge. Each part is a shape with four points, three for the wedge, and each is drawn with the same points in every state, in the same order, so that a `match` morph carries every point to its counterpart ([How shapes change](./PortraitMorphs.md#how-shapes-change)). The layers are named like this, top layer first:

```
shape.phone
    paper
    frame
    rim
shape.box default
    screen.on
        paper
        frame
        rim
    screen.off
        wedge header.on
        wedge header.off
        paper
        frame
        rim rim.action
        rim rim.dialogue default
```

- `rim` draws two shapes: `dialogue`, its default, reaches out past the frame, and `action` sits just inside it, hidden behind the frame.
- `screen` is a switch. With it on, the rim and the frame are drawn on the paper's four points and the paper is black, so the box becomes one black screen.
- `header` is a switch. With it off, the wedge's three points lie on the frame's top edge, so it covers nothing; with it on, they rise above the frame on the right.
- `shape.phone` draws the rim, the frame and the paper on one black slab that fills the picture.

Every state draws `rim`, `frame` and `paper`, so any change of state pairs those three labels and bends each shape into its counterpart. Only the box with its screen off draws `wedge`. A change into the display screen or the phone leaves the wedge with no counterpart, so it goes through the morph's `fallback`, a fade ([Drawings that should not pair](./PortraitMorphs.md#drawings-that-should-not-pair)); with `header` off it lies flat on the frame's edge and the fade shows nothing, and with `header` on the raised wedge fades while the rest bends.

#### The box and its style

```sparkdown
replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange | display | phone }
    continuemark { image }
  }
}

layout display {
  content #clear { text }
}

layout phone {
  thread {
    stream #advance=auto {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
  }
}

override style.textbox {
  (>> frame) {
    position = "relative"
    width = "70%"
    min_height = "240px"
    transition = "layout 0.2s cubic-bezier(0.3, 1.6, 0.55, 1)"
  }
  (@showing(exchange)) { (>> frame) { width = "92%" } }
  (@showing(phone)) {
    (>> frame) {
      min_height = "min(510px, 62%)"
      transition = "layout 0.42s cubic-bezier(0.3, 1.25, 0.42, 1)"
    }
  }
}

define style.box {
  position = "absolute"
  inset = 0
  image = "ui_box"
  (@showing(action)) { image = "ui_box:rim.action" }
  (@showing(display)) { image = "ui_box:screen.on" }
  (@showing(exchange)) { image = "ui_box:header.on" }
  (@showing(phone)) { image = "ui_box:shape.phone" }
}
```

`box` fills the frame, and `slot` places the text of the layout that is showing over it. Two layouts of the sample's own, `display` and `phone`, are at the end of the list, so their lines show in the same box. A dialogue line shows `ui_box` with its defaults. An action line, a line written with `@display:`, an exchange of `[left]` and `[right]` lines in the built-in `exchange` layout ([Variants](./Variants.md#a-layout-that-opens-for-a-variant)) and a `[receive]` or `[send]` line in `phone` each make one `@showing` block hold, and that block names the whole picture to show. Only one layout in the list shows at a time, so only one block holds. The frame widens for the exchange and grows taller for the phone, to 510 pixels or 62% of the screen's height, whichever is smaller, through its `layout` transition ([Animating place and size](./StyleProps.md#animating-place-and-size-with-layout)), and the picture stretches with it. The sample also gives `dialogue` and `action` layouts of their own, so that their text sits on the paper.

#### The bends

```sparkdown
define morph.rim_in {
  method = "match"
  keyframes {
    (from) { rim { state = "dialogue" } }
    (to) { rim { state = "action" } }
  }
  timing {
    trigger = "change"
    duration = 0.04
    easing = "cubic-bezier(0.22, 1, 0.36, 1)"
    frame_rate = 120
  }
}

define morph.rim_out {
  method = "match"
  keyframes {
    (from) { rim { state = "action" } }
    (to) { rim { state = "dialogue" } }
  }
  timing {
    trigger = "change"
    duration = 0.08
    easing = "cubic-bezier(0.541, 1.65, 0.609, 1.65)"
    frame_rate = 120
  }
}

define morph.screen_on {
  method = "match"
  keyframes { (to) { screen { state = "on" } } }
  timing { trigger = "change", duration = 0.15 }
}

define morph.screen_off {
  method = "match"
  keyframes { (to) { screen { state = "off" } } }
  timing { trigger = "change", duration = 0.2 }
}

define morph.wedge_up {
  method = "match"
  keyframes { (to) { header { state = "on" } } }
  timing {
    trigger = "change"
    duration = 0.2
    easing = "cubic-bezier(0.541, 1.65, 0.609, 1.65)"
  }
}

define morph.wedge_down {
  method = "match"
  keyframes { (to) { header { state = "off" } } }
  timing {
    trigger = "change"
    duration = 0.2
    easing = "cubic-bezier(0.22, 1, 0.36, 1)"
  }
}

define morph.phone_in {
  method = "match"
  keyframes { (to) { shape { state = "phone" } } }
  timing {
    trigger = "change"
    duration = 0.42
    easing = "cubic-bezier(0.3, 1.25, 0.42, 1)"
  }
}

define morph.phone_out {
  method = "match"
  keyframes { (to) { shape { state = "box" } } }
  timing { trigger = "change", duration = 0.28 }
}
```

Each morph names the change it plays on, so every part and every direction has its own timing:

- The rim tucks in over 0.04 seconds and springs back out over 0.08. The way back uses an easing that goes above 1, so the rim swells past its dialogue shape and settles back onto it ([Timing](./PortraitMorphs.md#timing)). A bend this short has few frames, so the two rim morphs draw their poses at 120 frames a second.
- The screen closes over 0.15 seconds and opens over 0.2.
- When an exchange follows a line of action, the rim and the wedge change together. `rim_out` and `wedge_up` name different groups, so both play on that one change, and the rim settles in 0.08 seconds while the wedge is still rising.
- For the phone, the frame grows to the thread's size and the box bends into the slab over 0.42 seconds; it folds back over 0.28. Messages that type wait for both.

The bend a line causes starts in the frame the line starts, together with any change of size the line makes ([Appearing and leaving](./StyleProps.md#appearing-and-leaving)). Its letters start once their box has its size and shape; one click during the wait shows the settled box and the whole line ([When a text starts](./Variants.md#when-a-text-starts)). The `@display:` line types with a typewriter named after its kind, which the sample declares beside its characters as `define typewriter.display { letter_pause = 0.04 }` ([Typing a variant's lines](./Variants.md#typing-a-variants-lines) shows the same kind of declaration). Its letters, too, start once the bend has ended, so `PLATFORM 4 -- DEPARTING` types onto the settled screen.

#### Around the box

The continue indicator and a menu button are drawn as layered pictures too. The continue indicator is driven by `@initial`, `@show`, and `@hide` presence states rather than inline opacity: while a line is typing it rests in `@initial`, when the line finishes it plays `@show` and settles into its normal style, and on the next line it plays `@hide` (if it declares finite hide motion) before returning to `@initial`. Any idle morph (`trigger = "appear"`, the default) inside an element restarts its timing—including any `delay`—whenever that element appears via presence `show`, so `ui_arrow` can hold its rest pose during a reveal transition and begin bobbing right as it settles. The button's `ui_button` bends to a raised shape while the pointer is over it and to a pressed shape while it is held:

```sparkdown
override style.textbox {
  (>> continuemark) {
    image = "ui_arrow"
    (@initial) { opacity = 0 }
    (@show) { transition = "opacity 0.25s linear" }
    (@hide) { opacity = 0 }
  }
}

define morph.arrow_bob {
  method = "match"
  keyframes {
    (from) { bob { state = "up" } }
    (50%) { bob { state = "down" } }
    (to) { bob { state = "up" } }
  }
  timing {
    delay = 0.25
    duration = 0.65
    iterations = "infinite"
    easing = "linear"
  }
}

layout hud {
  menu_button {
    image
    label { text "Menu" }
  }
}

define style.hud {
  (>> menu_button) {
    image = "ui_button"
    (@hovered) { image = "ui_button:pose.raised" }
    (@pressed) { image = "ui_button:pose.pressed" }
  }
}
```

#### Previewing, stepping back and saves

Clicking a line in the editor shows the box in the state that line's kind gives it, at once and with no bend, and a step back and a loaded save do the same. A line inside the exchange or the phone shows the frame already at its widened or grown size.

One line of the story shows a picture in the box itself:

```sparkdown
scene start
  BEN: And it folds back into the box.
  [[show box ui_box:header.on]]
  BEN: A directive raises the wedge for this line.
  BEN: It stays up while the lines are still dialogue.
  The style takes the box back at this line of action.
end
```

The directive's picture stays through the next dialogue line, because nothing the style tests has changed, and the action line puts the style's picture back ([A script line and a style on one element](./StyleProps.md#a-script-line-and-a-style-on-one-element)). Clicking the second `BEN` line in the editor shows the wedge up, as play does.

### The `textstream` layout: Interactive Fiction

The built-in `textstream` layout shows the story as a page of text and choices that keeps growing, the way interactive fiction reads. Open it at any point with `[[open textstream]]`, and the page covers the stage. While it is open it holds every kind of line, so no box opens. `[[close textstream]]` goes back to the stage and the boxes. The run carries on either way. To start a game on the page, name it in `ui.layouts_initial`:

```sparkdown
override config.ui {
  layouts_initial = { "textstream" }
}
```

Each beat becomes an entry below the last:

- Narration is an italic paragraph.
- Dialogue is the speaker's name in small capitals above the line. The name is left out while the same speaker keeps talking.
- A title, a scene heading or a transition is a centred heading.
- A horizontal rule comes before the first entry of a new scene.
- A menu is a list of option buttons. Pick one by clicking it, by pressing its number (1 to 9), or by moving to it with the arrow keys and pressing Enter. The picked option stays on the page as a muted line marked ▸, and the others are removed. The number and arrow keys work in the `choices` layout's menus too.
- When the story ends, a centred line in small capitals at the foot of the page says how: "End of story" after `fin`, "Story ran out" when nothing is left to run, or "Stopped by an error" in the alert colour. Stepping back past the end or playing again removes it, and a save taken at the end loads with it.

Text is typed out with the same timing as the dialogue box, so pauses read as pauses, a click finishes the line, and bold, italic, underline, centring and the wavy, shaky and custom [text effects](./TextEffects.md) all show. Set the typing speed to 0 to show each entry at once.

Pictures and sounds still play on the stage and through the audio channels, and leave nothing on the page. The page is opaque, so the stage only shows through if a game restyles the page's ground to be see-through.

The page keeps growing across choices and scenes. Restarting the game clears it. Saves and checkpoints keep it, so loading a save shows the page as it was, and a preview or a step back shows the page the game would have at that line.

To start a fresh page, write `[[clear textstream]]`. Every entry is removed, and the line the directive is on becomes the first entry of the new page, typed out like any other:

```sparkdown
scene hall
  choose
    + [Go upstairs.]
      [[clear textstream]] The landing is dark.
    + [Stay down.]
      The hall stays quiet.
  end
end
```

A clear after a menu is a good place for one, when the next part of the story reads better on its own page. Saves and checkpoints taken after it keep the cleared page. `clear` works on `textstream` and on any layout that holds a stream (see [Streams](./Streams.md)): on any other layout the editor warns "`NAME` has no stream to clear." and the game ignores it.

The page follows the newest entry. Scroll up to reread, and it stays where you are until you scroll back to the bottom.

With both `textbox` and `textstream` in `ui.layouts_initial`, every beat goes to the page and the box behind it stays empty until `[[close textstream]]`. A layout of your own that the story opens beside the page still takes the lines it holds or lists.

The page draws every colour from the style of its layout, so a game re-themes the whole page with one `override style.textstream`. It sets five colours:

| In `style.textstream` | What it colours | Built-in value | Dark value |
| --- | --- | --- | --- |
| `background_color` | The page's ground | `neutral99` | `neutral10` |
| `text_color` | The text | `slate20` | `slate90` |
| `(>> accent) { text_color }` | Speaker names and option buttons | `orange30` | `orange80` |
| `(>> muted) { text_color }` | Headings, the picked option and the line that ends the story | `slate60` | `slate70` |
| `(>> alert) { text_color }` | The line that ends the story when an error stopped it | `red40` | `red80` |

```sparkdown
override style.textstream {
  background_color = "slate10"
  text_color = "slate95"
  color_scheme = "dark"
  (>> accent) { text_color = "orange80" }
  (>> muted) { text_color = "slate70" }
  (>> alert) { text_color = "red80" }
}
```

#### Light and dark

The page follows the reader's light or dark preference. The dark value in the table above applies when the reader's device is set to dark. `ui.color_scheme` decides which scheme a game uses:

| Value | The game uses |
| --- | --- |
| `"system"` (the default) | The reader's device setting. In the editor's preview, the scheme the preview simulates: the gear's **Device color scheme** matches the editor's theme unless you pick Light or Dark, and VS Code's Game Preview follows VS Code's theme. |
| `"light"` | The light values everywhere, whatever the device says. |
| `"dark"` | The dark values everywhere, whatever the device says. |

```sparkdown
override config.ui {
  color_scheme = "light"
}
```

`light` or `dark` pins the whole game. Any other value acts as `system`, and the play log says once per run: "ui.color_scheme must be system, light or dark. Using system."

Only styles with a dark variant change. Of the built-in layouts, only `textstream` has one, so the dialogue box and the other layouts look the same in both schemes. Give a style of your own a dark variant with `@theme(dark)`:

```sparkdown
layout note {
  text "Back by nine."
}

define style.note {
  text_color = "slate30"
  (@theme(dark)) {
    text_color = "slate80"
  }
}
```

`@theme` takes `(light)` or `(dark)`. Anything else, such as `@theme(darkness)` or `@theme[dark]`, gets a warning, because the block would never apply.

A page colour you set replaces its dark value too, so the page keeps your colour in both schemes: the example above shows the same dark page whatever the reader's setting. A colour you leave alone still follows the scheme, so set all five together, or none, to keep the page readable. To give your own colour a dark value, add an `@theme(dark)` block beside it.

The scheme is not part of a save or a checkpoint. Loading a save shows the same page in the scheme the reader has now. An exported game uses `ui.color_scheme` and the reader's device the same way.

The other parts of the page are `page` (the column of text inside the scrolling layout), `line` (one paragraph, whose `#kind` is `action`, `dialogue` or `heading`), `name` (a speaker's name), `rule`, `picks` and `pick` (the options), `chosen` (the option the reader picked) and `closing` (the line at the foot of the page saying how the story ended). Restyle them in the same style, as in `override style.textstream { (>> line) { (#kind=dialogue) { margin = "0 2em" } } }`. The `textstream` layout stacks with `textbox`: above `stage` and below `main` and `curtain`.

---

## 6.2 Overlays: `open` and `close`

Any other layout can be shown **on top of** what's already there — a dialog, an inventory panel, a tooltip — with `[[open]]`, and dismissed with `[[close]]`:

```sparkdown
layout inventory {
  column.panel #child_gap=8 {
    text.headline "Inventory"
    -- …
  }
}

scene explore
  You rummage through your pack.
  [[open inventory]]
  -- …later…
  [[close inventory]]
```

`open` mounts and reveals the layout; `close` hides and tears it down (freeing its state). Reopening builds it fresh: the pictures and text the script showed in it are gone, including a picture shown while it was closed, and an element whose style sets `image` shows the style's picture. Show them again after the `open` to bring them back. A layout that opens and closes by itself starts fresh in the same way.

The built-in `loading`, `cutscene` and `ending` layouts are engine-managed: `load` opens and closes `loading`, `[[play …]]` opens and closes `cutscene`, `fin` opens `ending`, navigation never closes any of them, and none is recorded in a checkpoint. They open by themselves, so none of them goes in another layout's `slot`. See [Loading & Preloading](./Loading.md), [Cutscenes](./Video.md#143-cutscenes) and [6.5 The ending screen](#65-the-ending-screen).

### One name for one thing

A layout, a component, an element and a class each have a name, and `override style.name`, a nested rule such as `(>> name)`, `[[open name]]` and `@showing(name)` all go by it. So a name belongs to one of them, and the editor reports an error where a second one takes it:

- A layout and a component cannot have the same name, and neither can take the name of a built-in one of the other kind: `layout card` is an error, because `card` is a built-in component.
- Neither can take the name of a built-in element, such as `box` or `button`, of an element the story fills in (`speakername`, `speakerparen`, `choice`, `portrait`, `backdrop`), or of a keyword of their bodies (`content`, `slot`, `fill`, `template`, `stream`, `cast`). Not even `replace component button` can: restyle `button` with `override style.button`, or build on it in a component of another name.
- An element cannot have the name of a layout. An element with the name of a component is a use of that component.
- A class cannot have the name of a layout, a component, a built-in element or an element the story fills in: write `text.stat_name`, not `text.label`.

Putting your own in the place of a built-in layout or component of the same kind, as in `replace layout main` or `replace component card`, is no clash.

---

## 6.3 Layouts inside a layout

A layout can hold other layouts that take turns, like the pages of a menu. Write `slot` in its body where they go, and list them between braces with a `|` between names:

```sparkdown
function start() end

function go_settings() end

function go_back() end

layout menu {
  panel {
    header { text "My Game" }
    slot { home | settings }
  }
}

layout home {
  button "Play" @click=start
  button "Settings" @click=go_settings
}

layout settings {
  text "Settings"
  button "Back" @click=go_back
}

scene start
  [[open menu]]
end
```

One of the listed layouts shows at a time, in the place of the `slot`. **The first one is the default**: `[[open menu]]` shows `menu` with `home` in it.

What `menu` holds around its `slot` stays on screen while the layout inside it changes: `panel` and its `header` appear when `menu` opens, stay the same elements while `settings` takes the place of `home`, and leave when `menu` closes. So a frame, a heading or a backdrop is written once.

A long list reads better with one name on each line, each led by a `|`. A single name needs no `|`.

```sparkdown
layout journal {
  slot {
    | quests
    | people
    | places
  }
}

layout quests {
  text "Quests"
}

layout people {
  text "People"
}

layout places {
  text "Places"
}

layout notebook {
  slot { journal }
}
```

A listed layout can have a list of its own, to any depth, as `journal` does inside `notebook`, and one layout can be in the lists of several layouts. A layout has one `slot`, and in a layout a `slot` always has its list. A [component's `slot`](./Components.md#43-slots) is the place for what the caller writes, and takes no list.

### Opening a layout inside another

Name the way to a layout with `to`:

```sparkdown
layout menu {
  slot { home | settings }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
  slot { audio | controls }
}

layout audio {
  text "Audio"
}

layout controls {
  text "Controls"
}

scene menus
  [[open menu]]
  -- the menu shows `home`
  [[open menu to settings]]
  -- `settings` takes the place of `home`, and shows `audio` in it
  [[open menu to settings to controls]]
  -- `controls` takes the place of `audio`
  [[close menu]]
end
```

- Each name after a `to` is in the list of the name before it. A layout that is not open yet opens with what the line names inside it, and any list the line does not reach shows its default.
- On a menu that is open, the line changes only what it names. `[[open menu]]` on an open `menu` changes nothing, and neither does `[[open menu to settings]]` while `settings` shows, whatever `settings` itself shows.
- A layout that leaves its place closes. It starts fresh the next time it shows, as a layout does that you close and open again: `settings` shows `audio` when you come back to it, and a message thread is empty.
- `[[close menu]]` closes `menu` and everything showing in it. Opened again, it starts from its defaults. `close` and `clear` take no `to`.

`to` goes right after the layout's name, before `using` and the line's other clauses. The editor offers `to` after a layout that has a list, and then the layouts in that list, with the default first.

A layout that is in a list opens by its full path. When you write `[[open controls]]`, the editor reports "`controls` shows inside `settings`: open it by its path, as `[[open menu to settings to controls]]`", and a quick fix writes that path for you, one fix for each way to the layout, with the line's other clauses kept. `[[close controls]]` is reported too: close the outer layout, or open another of its layouts.

The editor also reports a name after `to` that is not in the list ("`menu` does not list `hud` in its slot"), a name in a list that no layout has, a layout that would show inside itself, and `stage`, `main`, `curtain`, `loading`, `cutscene` or `ending` in a list, because those six open by themselves.

**Beside or in place of:**

- `[[open inventory]]` adds a layout that is in no list to what is showing, and `[[close inventory]]` takes it off again. Good for dialogs, HUD panels and popups.
- `[[open menu to settings]]` changes which layout shows inside `menu`. Good for the pages of a menu.

A layout's root element is named after the layout, so `define style.menu { … }` styles it. Checkpoints and saves restore an open layout with the layouts showing in it.

### The text box's shared elements

The built-in `textbox` is a layout with a list. What its body holds around the `slot` is shared by every kind of text, and stays on screen while the layouts in the list take turns. To change what they share, write `replace layout textbox { … }` with a `slot` and its list, as below. To change one kind of text, write `replace layout dialogue { … }`: the box's list names it, so yours shows in the box.

- A kind of your own joins the box by being in the list. Write the whole list with your name added, and `@whisper:` lines show in the box beside dialogue and action. A layout in no list, like `note` in [6.1](#a-layout-for-each-kind-of-text), opens as a box of its own.
- A kind you leave out of the list opens alone, without what the box holds around its `slot`.
- A text or picture part in the box's own body follows [`#clear`](./Structure.md#clear-content-that-lasts-one-line) as any layout's does.

The shared elements can hold a picture that changes with the kind of line showing. This box is drawn as one layered picture, `ui_box`, and its style chooses the picture's shape for an action line:

```sparkdown
replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}
```

The box bends to its action shape while an action line shows and back when a dialogue line follows. The bend starts in the frame the line starts, with any move or resize the line causes, and the line's typed text waits for it. [The `image` property](./StyleProps.md#image) describes the values it takes and how it shares the box with a script line's picture.

---

## 6.4 Transitions

A layout arrives and leaves by its own motion: the `@initial`, `@show` and `@hide` blocks of its styles, or the built-in `show` and `hide` when it has none. `open`, with or without a `to`, and `close` take the same optional clauses to change or add to that motion:

| Clause                | Meaning                                                              |
| :-------------------- | :------------------------------------------------------------------- |
| `using <transition>`  | arrive or leave by this transition instead (e.g. `using fade`)       |
| `with <animation>`    | an animation that plays beside the arrival or departure              |
| `over <time>`         | how long the line's own motion takes (`over 1s`, `over 300ms`)       |
| `after <time>`        | delay before the line's own motion starts (`after 0.2s`)             |
| `ease <ease>`         | the easing curve of the line's own motion (`ease ease_out`)          |
| `wait`                | hold the story until the motion of the line's layouts has ended     |

```sparkdown
scene start
  [[open inventory using fade over 0.3s]]
  [[close inventory using fade over 0.2s wait]]
  [[open menu to settings using fade over 0.25s ease ease_out]]
end
```

`using` takes the place of the layout's own motion for that one change: a layout that opens plays the transition's `on_show` animation and one that closes its `on_hide` animation, and the `@initial`, `@show` and `@hide` blocks are not used. The `over`, `after` and `ease` written before the first `with`, or after `using`, time it: `over` stretches the whole transition to that length: its longest part takes that length and the others keep their share of it, so `using screenfade over 2s` pulses the screen for 2 seconds and plays each half for 1 second. On `[[open menu to settings]]`, the layouts that close and the layout that opens play their halves at the same time, each lasting as long as the stretched transition makes it: `using fade over 2s` fades the old page out and the new one in over the same 2 seconds, and `using screenfade over 2s` changes the pages after 1 second, while the screen is black. With none of them, the transition plays its declared timing. A line takes one `using`, written anywhere on it; a second is reported.

A transition's other parts, such as the `screen` pulse of `screenfade`, play on the layer each part names, but only on a layer outside every layout that shows others in a `slot` and outside the layouts the line opens or closes: a layer in the body of `menu`, or in a layout showing inside it, never gets a part, and neither does a layer inside a layout the line opens or closes. Layers in `stage`, `main` and `curtain`, such as the `screen` layer in `curtain`, do. They start with the line, beside both halves, so `[[open menu to settings using screenfade]]` pulses the `screen` layer while the pages change.

Each `with` names an animation that starts with the line and plays beside the layout's own arrival or departure, whether that comes from its styles, from the built-in `show` and `hide`, or from `using`. A line can name several, and they all play at once. Each `with` takes the `over`, `after` and `ease` written after it; what it leaves out comes from the animation's own declaration.

A transition written after `with` is reported on its name: "`fade` is a transition: write `using fade`". The editor's quick fix rewrites the word to `using`.

```sparkdown
scene start
  [[open inventory with shake]]
  [[close inventory]]
  [[open inventory using fade over 0.3s with shake over 0.5s]]
  [[close inventory using fade over 0.2s with shake over 0.2s wait]]
end
```

The first line shakes the inventory while it arrives by its `@show` block, or by the built-in `show` when its styles have none. Once it has closed, the next `open` fades it in over 0.3 seconds while it shakes for half a second. An `open` of a layout that is already open changes nothing and plays nothing. On `[[open menu to settings]]`, the layout that opens and every layout that closes each get their half of the transition and play every `with`.

`wait` holds the story until the motion the line plays has ended: the layouts that close and open, by their `@show` and `@hide` blocks or by the `using` transition, the transition's other parts, every `with`, each with its `after`, and the stream entries a `clear` on the line removes, by their `@hide`. On a line with no words, what comes after the `wait`, pictures, sounds and pauses, starts once that motion has ended. With words written after the `wait`, it holds the line's words, and the line's sounds with them. With words only before it, they type at once with their sounds, a picture or a sound written after the `wait` comes at its place in the line, and the `wait` holds the end of the line, so the next line starts when both are done. To play a sound once the motion has ended, end such a line with `>>` and write the sound on the next. A click during the hold finishes the motion. A motion that repeats forever is not waited for. Without `wait`, a line's words wait neither for the layouts that open nor for the ones that close, only for their own box to have its size, as [Styling](./StyleProps.md#appearing-and-leaving) describes: the words of `[[close inventory]] You look up.` start while the inventory leaves, and those of `[[close inventory wait]] You look up.` start once it is gone. A picture written before the line's first word and before any `wait` or pause changes [as the line starts](./StyleProps.md#pictures-that-start-with-the-line): `[[show backdrop dusk]] [[open inventory wait]] You look inside.` changes the background at the click. A picture with a `wait` of its own holds the words beside that motion when it is on the same row as them, and holds the whole story when it has a row of its own. When the line has a `to`, the departing and the arriving half play at the same time:

```sparkdown
scene start
  [[open menu to settings using fade over 2s wait]]
end
```

The page open in `menu` fades out over the same 2 seconds in which the `settings` page fades in, so the line waits 2 seconds. The new page stands at its place from its first frame, drawn over the old one. The same line while `menu` is closed plays only its arriving half and also waits 2 seconds. `[[close menu]]` takes the menu's own elements with it, and `[[open menu to settings]]` changes only the page inside it. A line with nothing to play, such as an `open` of a layout that is already open, continues at once, with or without `wait`. A layout that closes is removed once its departure and its last `with` have ended.

A line with only directives and no `wait` ends in the frame it starts, so the next line starts beside its motion:

```sparkdown
scene start
  [[close inventory using fade over 0.4s]]
  [[open menu using fade over 0.4s]]
  Your pockets are empty.
end
```

The inventory fades out while the menu fades in, and the words type meanwhile. A click finishes what is still moving, whichever line started it, together with the words. Write `wait` on a line to have the next one start after it.

To play the two halves one after the other, write `#swap=wait` on the element around the `slot`:

```sparkdown
layout menu {
  page #swap=wait {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

scene start
  [[open menu]]
  [[open menu to settings using fade over 2s wait]]
end
```

The `home` page fades out over 2 seconds, and the `settings` page then fades in over 2 seconds, so the line waits 4 seconds. Without the `wait`, the next line starts at once: its words type while `home` fades out and `settings` then fades in, and only words inside the `settings` page start once that page is on screen. In a game that plays no transitions the line waits 4 seconds too, as long as `wait` is written out: a value in `{ }` counts as `together` there. See [One after the other](./StyleProps.md#one-after-the-other-with-swapwait).

---

## 6.5 The ending screen

When the story ends with `fin`, the engine opens the built-in `ending` layout over the last frame. By default it holds one element, `endmark`: a small ■ in the corner where the continue arrow (▼) sits while the game waits for a click. Its root is transparent and lets clicks through, so your own layouts stay visible and usable underneath.

```sparkdown
scene start
  Hello.
  fin
end
```

Every other ending holds the last frame without opening the ending screen: a `done` with nothing to return to, the closing `end` of a scene that nothing follows, running off the end of the script, and a runtime error. In each case the ▼ disappears and clicks no longer advance the story, because there is nothing left to show. To give players an ending screen, end the story with `fin`.

Replace the ending screen with `replace layout ending` (an empty one shows nothing), or restyle the default mark inside `override style.ending`:

```sparkdown
replace layout ending {
  column.thanks {
    text "Thanks for playing!"
  }
}

override style.ending {
  (>> endmark) { color = "sky60" }
  (>> thanks) {
    position = "absolute"
    inset = 0
    align_items = "center"
    justify_content = "center"
    background_color = "rgb(0 0 0 / 60%)"
  }
}
```

While the ending screen is open, `game.ending.active` is `true`, so any layout can react to it through a binding such as `{game.ending.active}`. A checkpoint keeps neither the open ending screen nor `game.ending.active`; it records only how the story ended, so a story that ended with `fin` opens its ending screen again when it resumes from there.

The ending screen opens with the transition named by `ending_transition` in `config.ui`, which is `"fade"` unless you change it:

```sparkdown
override config.ui {
  ending_transition = "fade"
}
```

---

## 6.6 Scaling with screen size

By default, Sparkdown scales your game UI uniformly from a `1920×1080` logical reference resolution so styles authored in `px` and `%` keep the same proportions across small editor preview panes, desktop windows, high-resolution monitors and mobile screens. Four fields in `config.ui` control this scaling:

| Field | Default | Meaning |
| --- | --- | --- |
| `scale_with_screen_size` | `true` | Scales `#game-ui` uniformly against `reference_resolution`. Set to `false` to keep `1px = 1` CSS pixel (scale factor `1`). |
| `reference_resolution` | `{ width = 1920, height = 1080 }` | The logical pixel canvas (`width` and `height`, both positive numbers) your `px` sizes are authored against. |
| `screen_match_mode` | `"match"` | How the scale factor is chosen from the viewport's width and height ratios: `"match"` blends them by `match`, `"expand"` uses the smaller ratio so the reference canvas fits inside the viewport, and `"shrink"` uses the larger ratio so the reference canvas covers the viewport. |
| `match` | `1` | A number in `[0, 1]` used when `screen_match_mode` is `"match"`. `1` scales purely with height, `0` scales purely with width, and `0.5` uses the geometric mean of both. |

```sparkdown
override config.ui {
  scale_with_screen_size = true
  reference_resolution = { width = 1920, height = 1080 }
  screen_match_mode = "match"
  match = 1
}
```

Invalid values fall back safely and log a warning once per run:

- A non-boolean `scale_with_screen_size` logs `"ui.scale_with_screen_size must be true or false. Using true."`
- Non-positive, non-numeric, or non-object `reference_resolution` values log `"ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback."` (each invalid or omitted `width` / `height` axis independently falls back to `1920` / `1080`; omitted axes do not log a warning).
- Any other `screen_match_mode` logs `"ui.screen_match_mode must be match, expand or shrink. Using match."`
- Finite `match` numbers outside `[0, 1]` log `"ui.match must be a number between 0 and 1. Clamping to [0, 1]."` and clamp to `[0, 1]`; non-numeric or non-finite values log the same warning and fall back to `1`.

The older `config.ui.root_text_size` property has been removed; use `reference_resolution`, `scale_with_screen_size`, `screen_match_mode`, and `match` instead.

Scaling settings are not part of a save or a checkpoint. Loading a save always scales the UI to the reader's current viewport using the game's `config.ui` settings.

Next up: [Styling](./StyleProps.md) — making it all look the way you want.
