# 22. Text Boxes, Streams and Casts

This chapter puts the parts of a game's text UI together: a box that appears, changes with the kind of line and leaves; an exchange between two speakers; a message thread; and portraits that follow who is speaking. Each part has its own reference text in an earlier chapter, linked from each section here. This chapter adds the worked examples and shows how the parts combine.

The finished project is the sample in `packages/sparkdown/docs/samples/text-boxes`. Every example in 22.1 to 22.12 comes from it, and its story plays each behaviour in turn: a heading, a box that changes between dialogue and action, an exchange, a phone thread and two characters in a cast. Open it in the web editor to try each line. Section 22.13 builds a second sample, `packages/sparkdown/docs/samples/phone-thread`, a phone thread that stacks from the bottom, and its examples come from that project.

## 22.1 When an element is on screen

An element is on screen while it has content: text a line wrote into it, or a picture. An element with no content is not on screen, so nothing of it shows, and an element around it that holds nothing else is not on screen either.

How long content lasts is up to [`#clear`](./Structure.md#clear-content-that-lasts-one-line):

```sparkdown
replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout heading {
  content { text }
}
```

- With `#clear`, content lasts as long as the line that wrote it is on screen. The speaker's name empties at the next line that writes no name, so a line of narration never shows the last speaker's name.
- Without `#clear`, content stays until a line replaces it or the script hides it, for as long as its layout is open. The heading here has no `#clear`, but its layout opened by itself for the heading, so the layout closes at the next line that belongs in another layout and the heading leaves with it.
- A line that writes to the element again replaces its content, so the element stays on screen.

## 22.2 How an element appears and leaves

Three blocks in a style give an element its arrival and its departure ([Appearing and leaving](./StyleProps.md#appearing-and-leaving)): `@initial` is the look it appears with, `@show` applies while it arrives, and `@hide` is the look it leaves to. The box in the sample is a `frame` inside the `textbox` layout, so its look is a rule in that layout's style ([Styles](./StyleProps.md#styles)). It fades in over 280ms, takes 80ms for any later change of look, and fades out over 200ms:

```sparkdown
override style.textbox {
  (>> frame) {
    opacity = 1
    transition_property = "opacity, background-color"
    transition_duration = "0.08s"
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "0.28s, 0.08s" }
    (@hide) { opacity = 0, transition_duration = "0.2s" }
  }
}
```

A transition moves only the properties it names, so an `@initial` look whose property the transition does not name is skipped at once.

Everything a line changes starts when the line starts: what it removes leaves while what it adds arrives. Only its typed words may wait, and only for the size of their own box ([When a text starts](./Variants.md#when-a-text-starts)). When a line goes from dialogue to action, the old words fade out where they stand while the new ones fade in at their place. The sample's first line of dialogue types while its box fades in, since a fade does not change the box's size, and the heading before it leaves at once:

```sparkdown
override style.heading {
  opacity = 1
  transition = "opacity 0.6s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0, transition_duration = "0s" }
}
```

One click while the box arrives or the words type finishes the motion and shows the whole line.

## 22.3 Reacting to what is showing

`@showing(name)` holds while a layout or an element named `name` is on screen, anywhere in the game ([What is on screen](./StyleProps.md#what-is-on-screen)). The sample's box turns dark for a line of action:

```sparkdown
override style.textbox {
  (>> frame) {
    background_color = "#f8f4ea"
    color = "#111111"
  }
  (@showing(action)) {
    (>> frame) {
      background_color = "#222222"
      color = "#f8f4ea"
    }
  }
}
```

The box is the same element for both kinds of line, so it changes colour in place, over the 80ms its transition gives `background_color`.

## 22.4 Changes of place and size

Naming `layout` in a transition animates every change in the element's place or size ([Animating place and size with `layout`](./StyleProps.md#animating-place-and-size-with-layout)). The sample's box springs to each new size, whether a longer line, a line of action or an exchange changed it.

A style's `transition_property` is one list, and a later one replaces an earlier one, so the frame's full transition names every property it animates: the fade from 22.2, the colour from 22.3, the lean toward a speaker from 22.8, and `layout`. Each property takes the duration and easing at the same place in its list, and the `@show` list does the same for the arrival:

```sparkdown
override style.textbox {
  (>> frame) {
    width = "70%"
    transition_property = "opacity, background-color, translate, layout"
    transition_duration = "0.08s, 0.08s, 0.2s, 0.2s"
    transition_easing = "ease, ease, cubic-bezier(0.3, 1.6, 0.55, 1), cubic-bezier(0.3, 1.6, 0.55, 1)"
    (@show) { transition_duration = "0.28s, 0.08s, 0.2s, 0.2s" }
  }
  (@showing(exchange)) { (>> frame) { width = "92%" } }
}
```

The easing of the last two overshoots and settles, so the box bounces a little as it grows and as it leans.

## 22.5 A layout for each kind of text

A line goes to every open layout that holds its kind, in a [`content`](./Layouts.md#where-a-lines-text-goes-content) that takes it, and when none does, the layout named after the kind opens by itself, inside `textbox` when the box lists it, and closes at the next line that belongs elsewhere ([A layout for each kind of text](./Layouts.md#a-layout-for-each-kind-of-text)). The body of `textbox` holds the elements those layouts share, and its `slot` lists the layouts that take turns there ([The text box's shared elements](./Layouts.md#the-text-boxs-shared-elements)):

```sparkdown
replace layout textbox {
  frame {
    slot { dialogue | action | title | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

replace layout heading {
  content { text }
}
```

The frame is the box's own element, so it stays on screen while `dialogue` and `action` take turns inside it. It plays its `@initial` when the first line of either kind opens the box, and its `@hide` when a line goes to a layout that the box does not list, such as `heading` here, or when a beat has no text.

A menu's options go to the `choices` layout, which opens by itself when a menu comes up and closes when an option is picked ([Menus](./Layouts.md#menus-the-choices-layout)). The box does not list it, so the question stays in its box while the options show.

To keep the box on screen through beats with no text, write `[[open textbox]]`. It then stays until `[[close textbox]]`, and the line after that opens it again ([Keeping the box on screen](./Layouts.md#keeping-the-box-on-screen)).

## 22.6 Variants and speakers

A word in a cue's brackets is the line's variant: `MIA [left]:`, `SAM [send]:` ([Variants](./Variants.md)). `[<]` is short for `[left]` and `[>]` for `[right]`.

- In a layout, `#variant=left` limits an element to lines of that variant, and `#speaker=mia` to Mia's lines ([An element for one variant or one speaker](./Variants.md#an-element-for-one-variant-or-one-speaker)). `#speaker` takes the character's define name, the word after the dot in `define character.NAME`, never a word from a cue's brackets: `#speaker=left` matches no character, so the element it is on takes no lines at all.
- A labelled line opens the layout that holds a `content` or a `template` of its kind limited to its variant ([A layout that opens for a variant](./Variants.md#a-layout-that-opens-for-a-variant)). A layout of your own takes the line even while the story holds the text box open ([A layout of your own for a variant](./Variants.md#a-layout-of-your-own-for-a-variant)).
- In a style, `(#variant=left) { … }` selects the elements that carry that prop, and `@variant(left)` and `@speaker(mia)` hold while the newest line showing has that variant or speaker ([Styling by variant and speaker](./Variants.md#styling-by-variant-and-speaker)).
- A typewriter named after a variant types that variant's lines ([Typing a variant's lines](./Variants.md#typing-a-variants-lines)).

The sample's received messages appear whole, because their variant has its own typewriter:

```sparkdown
define typewriter.receive {
  letter_pause = 0
}
```

Every typewriter — `dialogue`, `action`, `speakername`, `speakerparen` and any variant typewriter — also takes `prefix` and `suffix` strings (plain text and `<tags>`), typed before the first text and after the last text of each box or stream entry ([Prefix and suffix](./Variants.md#prefix-and-suffix)). Setting `prefix` or `suffix` on a built-in typewriter keeps the rest of its built-in fields.

## 22.7 Streams

A `text` element holds one line. A `stream` adds a copy of one of the `template` elements written inside it for each line that goes to it, and each copy is an entry ([Streams and Casts](./Streams.md)). Props on the `stream` set how it shows its lines ([A stream that advances by itself](./Streams.md#a-stream-that-advances-by-itself)):

```sparkdown
layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s #replace=run #carry=1 {
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
  }
}
```

- With `#advance=auto`, each line starts `#pause` after the one before it finishes, and the stream waits for a click at a line that ends with `>` and at the last line before the story leaves the stream.
- A run is the lines the stream shows from one wait to the next. The game reads a run before showing it, and the stream makes room for all of its lines at once ([Runs are gathered](./Streams.md#runs-are-gathered)).
- A line that ends with `>>` carries on at once, with no click and no `#pause` ([Carrying on without a click](./JoiningLines.md#133-carrying-on-without-a-click)). A `<wait=0.6>` before it gives a beat first ([Pacing a line](./JoiningLines.md#134-pacing-a-line-with-speed-and-wait)).
- `#stack` decides where each line lands: with `top`, as without the prop, each entry takes its own place in the room kept for the run; with `bottom`, each line lands under the entries already shown, which move up ([Stacking from the bottom](./Streams.md#stacking-from-the-bottom)).
- With `#replace=run`, each new run replaces the entries of earlier runs, and `#carry` keeps that many of the newest through the replace ([Replacing at each run](./Streams.md#replacing-at-each-run)). `[[clear phone]]` clears it by hand, and keeps the entries `#carry` names too.
- `@latest` holds on the newest entry and `@carried` on an entry kept through a replace or a clear. Every entry carries `#variant` and `#speaker` for its own line.

## 22.8 An exchange, step by step

Two speakers trade lines in one box, each on their own side. Start with a layout that holds dialogue limited to `left` and `right`. The box lists `exchange`, so it shares the frame:

```sparkdown
replace layout exchange {
  names {
    speakername #variant=left { text }
    speakername #variant=right { text }
  }
  stream.lines #advance=auto {
    template.line #kind=dialogue #variant=left { text }
    template.line #kind=dialogue #variant=right { text }
  }
}

```

`exchange` is the built-in layout's name, so this layout takes its place. A `[left]` or `[right]` line opens it, and the first line that belongs elsewhere closes it. The lines are a stream that advances by itself, so the whole exchange is one run: the box is sized for every line before the first one types, and does not grow as lines land. The names have no `#clear`, so each stays from its side's first line to the end of the exchange, and the right name appears with the right side's first line, because until then it has no content.

Then style the lines so each slides in from its own side and the older ones step back:

```sparkdown
override style.exchange {
  (>> line) {
    max_width = "60%"
    opacity = 0.5
    scale = 0.9
    transition_property = "opacity, scale, translate, layout"
    transition_duration = "0.4s"
    (@latest) { opacity = 1, scale = 1 }
    (@initial) { scale = 0.85 }
    (#variant=left) {
      align_self = "flex-start"
      (@initial) { translate = "-225px 0" }
    }
    (#variant=right) {
      align_self = "flex-end"
      (@initial) { translate = "225px 0" }
    }
    (@show) {
      transition_duration = "0.26s"
      transition_easing = "cubic-bezier(0.3, 1.6, 0.55, 1)"
    }
  }
}
```

Each line arrives from 225px off its side over 260ms with a little overshoot, and when the next line lands it dims and shrinks over 400ms. The room for every line is made before the first one shows, so each line appears in its own place and the lines before it stay where they are.

Last, the frame widens for the exchange and leans toward whoever is speaking, the two names share one row with one at each end, and each name dims when its side is not speaking:

```sparkdown
override style.textbox {
  (@showing(exchange)) { (>> frame) { width = "92%" } }
  (@variant(left)) { (>> frame) { translate = "-9px 0" } }
  (@variant(right)) { (>> frame) { translate = "9px 0" } }
}

override style.exchange {
  (>> names) {
    display = "flex"
    flex_direction = "row"
    justify_content = "space-between"
  }
  (>> speakername) {
    opacity = 0.5
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
  }
  (@variant(left)) {
    (>> speakername) {
      (#variant=left) { opacity = 1 }
    }
  }
  (@variant(right)) {
    (>> speakername) {
      (#variant=right) { opacity = 1 }
    }
  }
}
```

An element lays out its children in a column unless its style says otherwise, so without the `names` rule the right name would appear under the left one and push the lines down when it arrives.

The story writes the exchange as ordinary dialogue with a variant on each cue:

```sparkdown
scene start
  MIA [left]: Well-- I mean--
  SAM [right]: Seriously???
  MIA [left]: Don't.
  SAM [right]: I wasn't going to.
  SAM: Fine. Let's go.
end
```

`SAM: Fine.` has no variant, so it belongs in `dialogue`. The exchange closes, the frame narrows back to 70% and leans to neither side, and Sam's line types in the ordinary box.

## 22.9 A message thread, step by step

A phone thread is the same parts with other names. Received messages are `[receive]` lines and sent ones `[send]` lines, and the thread opens by itself at the first of them:

```sparkdown
layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s #replace=run #carry=1 {
      template.bubble.incoming.typing #kind=dialogue #variant=receive {
        dots "• • •"
        text
      }
      template.bubble.incoming #kind=dialogue #variant=earlier { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
  }
}
```

The typing dots are a child of the received bubble that shows only while the bubble arrives. An arrival lasts as long as the longest transition it starts, so a `@show` that gives the bubble a 900ms transition holds the dots up for 900ms, and the text appears when they go:

```sparkdown
define style.phone {
  (>> dots) {
    display = "none"
  }
  (>> typing) {
    (@show) {
      transition_duration = "0.9s"
      (> dots) { display = "block" }
      (> text) { display = "none" }
    }
  }
}
```

The bubbles fade up into place as they arrive and fade out when the thread clears. The layout already has a style, so `override` adds the rule to it:

```sparkdown
override style.phone {
  (>> bubble) {
    opacity = 1
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 18px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
    (#variant=earlier) {
      (@initial) { opacity = 1, translate = "0 0" }
    }
  }
}
```

The received messages appear whole because of the `receive` typewriter from [22.6](#226-variants-and-speakers), and the earlier ones need a typewriter of their own that does not pause between letters either ([Typing a variant's lines](./Variants.md#typing-a-variants-lines)). Without it, they would type at the dialogue typewriter's pace:

```sparkdown
define typewriter.earlier {
  letter_pause = 0
}
```

A project defines each typewriter once, so keep the `receive` definition from 22.6 rather than writing it again.

With the props on its stream, described in [22.7](#227-streams), this story plays a whole conversation:

```sparkdown
scene start
  MIA [earlier]: change of plan >>
  MIA [earlier]: don't get on the train >>
  SAM [send]: Why not? >
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  SAM [send]: You know how to pick lo-- >>
  MIA [receive]: don't ask
  SAM [send]: Fine. >
end
```

- The `[earlier]` messages are already there when the thread opens. Their variant has a typewriter with `letter_pause = 0`, its template has no typing dots, and its `@initial` is its settled look, so each one is on screen the moment it starts, and `>>` moves straight on to the next.
- Sam's reply types out and waits for a click, because it ends with `>`.
- Each received message shows its typing dots, then its text. A message after a line that waits, such as `slight problem` after `Why not? >`, starts when the reader clicks. A message after a line that ends with `>>` starts the moment that line finishes. Any other message starts `#pause` after the line before it finishes, so `doors locked` follows `slight problem` 0.6s later.
- At `maybe`, a new run starts and replaces the page: the older messages fade out over 220ms while Sam's last question, which is carried, moves to the top by its `layout` transition and the dots for `maybe` appear under it.
- `You know how to pick lo--` is cut off: it ends with `>>`, so Mia's answer follows it at once, with no pause and no click.

The thread fills from the top, as a stream does without `#stack`. Each run's room is made before its first message shows, so every message appears in its own place below the ones before it. For a thread where each new message lands at the bottom and the older ones move up, add `#stack=bottom` to the stream ([Stacking from the bottom](./Streams.md#stacking-from-the-bottom)). The built-in `chat` layout is a finished thread of this kind, with avatars, typing dots and a reply strip ([The built-in chat](./Streams.md#the-built-in-chat)).

## 22.10 Casts

A `cast` keeps one entry per character, so a character's picture is one element that moves between spots ([A cast keeps one entry per character](./Streams.md#a-cast-keeps-one-entry-per-character)):

```sparkdown
replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
}
```

- `#clear` on the picture makes it last as long as its line is on screen: one line in the box, or the whole exchange, since each line stays as an entry in the exchange's stream. A cast whose pictures stay up until `[[hide mia]]` leaves `#clear` off.
- `[[mia@happy]]` goes to Mia's entry, making one if she has none. `[[hide mia]]` and `[[animate mia to center over 1s]]` act on her entry alone ([Hiding and animating one character](./Streams.md#hiding-and-animating-one-character)).

The style places each entry by the variant of its character's newest line, slides a new entry in, and dims everyone but the speaker:

```sparkdown
override style.stage {
  (>> actor) {
    left = "50%"
    transition_property = "left, translate"
    transition_duration = "0.18s"
    (@initial) { translate = "96px 0" }
    (#variant=left) {
      left = "26%"
      scale = "-1 1"
      (@initial) { translate = "-96px 0" }
    }
    (#variant=right) { left = "74%" }
    (@latest) { (> portrait) { filter = "none" } }
  }
  (>> portrait) {
    filter = "brightness(55%) saturate(85%)"
    transition_property = "filter"
    transition_duration = "0.26s"
  }
}
```

In the sample this gives:

- A newcomer slides in. Sam's first picture makes a new entry, which arrives from its `@initial`, 96px to the side.
- The speaker who is not talking is dimmed, because only the speaker's entry is `@latest`.
- A speaker slides between spots. In the exchange Sam's newest line is `[right]`, so his entry stands at 74%; at `SAM: Fine.` his newest line has no variant and the same entry slides to 50% over 180ms.
- A speaker who returns after a line of narration appears in place: the entry stayed, unseen, while its picture was empty. To fade them back in, write the transition on the line that shows the picture again, `[[mia@happy using fade]]`, as the sample does ([Bringing a portrait in and out](./Portraits.md#bringing-a-portrait-in-and-out)).

## 22.11 The editor preview, stepping back and skipping

- The editor preview on a line, a step back and a loaded save show the settled picture at once, with no motion. On a line inside an exchange or a thread, the stream shows the entries up to that line, in a box already sized for the whole run.
- Playing forward shows every motion, and one click during a line's motion or typing finishes both.
- Skipping shows no motion and no pauses. The player skips by holding the Skip forward button, which goes through the lines already seen and then through new ones, and stops at a choice and at the end of the story. Holding Skip back goes back a line at a time.

## 22.12 How the sample differs from the prototype

The sample rebuilds a prototype drawn by hand in HTML. A few of the prototype's touches are not built from these parts:

- A reply is a bubble that types and waits for a click; there is no bar to tap to send it.
- Sound effects show in the line as text, not as chips inside a sentence.
- A bubble that wraps keeps its full width rather than shrinking to its longest line.
- The sample's bubbles do not tilt. Tilts written with `nth-child` rules would repeat in a cycle rather than vary at random.
- Portraits stand at fixed spots and do not spread wider in a longer exchange.

## 22.13 A phone thread that stacks from the bottom

The second sample, in `packages/sparkdown/docs/samples/phone-thread`, builds a phone thread like a chat app's: each message arrives at the bottom and the earlier ones move up, received messages show typing dots first, and the reader's reply types in a strip under the thread and rises into it when it is sent. Every part is one an earlier chapter documents, linked from each step below, and the sample adds no code of its own.

### The layout

```sparkdown
layout phone {
  handset {
    contact {
      contact_name {
        spade "♠"
        who "MIA"
      }
      header_rule
    }
    stream.thread #advance=auto #pause=0.4s #replace=run #swap=wait #stack=bottom {
      template.bubble.incoming #kind=dialogue #variant=receive {
        dots "• • •"
        text
      }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
      continuemark "►"
    }
  }
}
```

- The thread is a stream with a template for each side ([A stream adds an entry for each line](./Streams.md#a-stream-adds-an-entry-for-each-line)). `[receive]` lines make incoming bubbles. `[send]` lines make outgoing ones.
- The strip under the thread is `compose`. Its `draft` takes the same `[send]` lines, so a reply types there first. The outgoing template's `#add=after` adds its bubble only when the reply ends, which is when the reader sends it ([Adding an entry when its line ends](./Streams.md#adding-an-entry-when-its-line-ends)), and `#from=draft` makes the bubble start where the draft was and rise to its place ([Starting level with another element](./Streams.md#starting-level-with-another-element)).
- `#clear` on the draft empties it when the reply ends, and the `rule` inside it is on screen only while the draft is.
- The continue indicator sits in the strip, so the arrow the reader clicks waits at the strip's right.
- The header, `contact` with its `contact_name`, `spade` and `header_rule`, is plain styling; its styles are in the sample. Every other style the sample uses is shown below.

### Pages and stacking

The props on `stream.thread` pace the conversation. With `#advance=auto` the messages follow each other `#pause` apart, and the thread waits for a click at each reply, which ends with `>` in the story ([A stream that advances by itself](./Streams.md#a-stream-that-advances-by-itself)). `#replace=run` turns to a fresh page at each run, so each page holds the messages from one reply to the next, and with `#swap=wait` a page starts once the one before it has faded out ([Replacing at each run](./Streams.md#replacing-at-each-run)). With `#stack=bottom` each message lands at the bottom of the thread and the messages before it move up ([Stacking from the bottom](./Streams.md#stacking-from-the-bottom)). No `#carry` is needed: the sent reply's bubble joins the next page as its first entry because of `#add=after`.

### A handset sized to each page

```sparkdown
define style.phone {
  position = "absolute"
  inset = 0
  display = "flex"
  flex_direction = "column"
  justify_content = "flex-end"
  align_items = "center"
  padding_bottom = "76px"
  (>> handset) {
    width = "95%"
    max_width = "1350px"
    padding = "1.3em 0 1.45em"
    font_size = "38px"
    background_color = "#0c0a08"
    translate = "0 0"
    transition_property = "translate, layout"
    transition_duration = "0.42s, 0.26s"
    transition_easing = "cubic-bezier(0.3, 1.25, 0.42, 1)"
    (@initial) { translate = "0 120%" }
    (@hide) { translate = "0 120%", transition_duration = "0.28s" }
  }
}
```

The styles in this section add up: each `override style.phone` below adds its rules to this one. The `phone` layout's own element fills the screen and holds the handset at its bottom centre, 76px in the `1920×1080` reference frame (about 7% of its height) above the edge, so a handset that grows or shrinks keeps its bottom where it is. The handset sets no height. Each page's run is gathered before its first message shows, so the thread already has the page's height and the handset fits it from the start ([Runs are gathered](./Streams.md#runs-are-gathered)). At a send, the handset keeps the old page's height while those messages leave, then takes the new page's height in one move by its `layout` transition. The handset slides up from below the screen when the thread opens and drops away when it closes ([How an element appears and leaves](#222-how-an-element-appears-and-leaves)).

The handset sets `font_size = "38px"` in `1920×1080` reference pixels, and the header, the bubbles, the strip and the spacing between them are sized in `em`, so the whole phone scales uniformly with `config.ui`'s screen scaling across small preview panes, desktop windows and phones.

### The bubbles

Both templates carry the `bubble` class, so one rule in the layout's style gives every message its shape and its motion, and the `incoming` and `outgoing` rules below add each side's look:

```sparkdown
override style.phone {
  (>> bubble) {
    position = "relative"
    max_width = "72%"
    padding = "0.34em 0.6em"
    line_height = 1.22
    transition_property = "opacity, translate, layout"
    transition_duration = "0.2s, 0.2s, 0.3s"
    transition_easing = "ease, cubic-bezier(0.2, 0.9, 0.3, 1), cubic-bezier(0.2, 0.9, 0.3, 1)"
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}
```

- `position = "relative"` makes the bubble the box the typing dots are laid over.
- The transition names `opacity` and `translate`, which the received bubbles' `@initial` look changes, and `layout`, which moves the bubbles already shown up the thread by 0.3s as each new one lands ([Animating place and size with `layout`](./StyleProps.md#animating-place-and-size-with-layout)).
- `@hide` fades every bubble out over 220ms when a send clears the page.

### Typing dots in a bubble that already has its size

```sparkdown
override style.phone {
  (>> incoming) {
    align_self = "flex-start"
    background_color = "#b22a38"
    color = "#ffffff"
    (@initial) { opacity = 0, translate = "-39px 0" }
    (@show) {
      (> dots) { display = "flex", animation = "typing" }
      (> text) { opacity = 0 }
    }
    (+ incoming) { margin_top = "-0.2em" }
  }
  (>> dots) {
    display = "none"
    position = "absolute"
    inset = 0
    align_items = "center"
    padding = "0 0.6em"
    color = "#f2e6c9"
    letter_spacing = "0.1em"
  }
}

define animation.typing {
  keyframes {
    (from) { translate = "0 0" }
    (50%) { translate = "0 -0.2em" }
    (to) { translate = "0 0" }
  }
  timing {
    duration = 0.5
    iterations = 2
  }
}
```

A received bubble arrives with its message's words already laid out, so it has the size of its message from its first frame. While it arrives, its `@show` lays the dots over the bubble and hides the words, and when the arrival ends the dots go and the words show in the same place, so nothing around the bubble moves. An arrival lasts as long as the longest transition or finite animation it starts ([Appearing and leaving](./StyleProps.md#appearing-and-leaving)): the bubble fades in over 0.2s, and the dots bounce twice for half a second each, so they show for a second. Hiding the words with `display = "none"`, as the first sample's thread does, would size the bubble to its dots instead.

Received messages appear whole rather than typing, because their variant has a typewriter with no pause between letters ([Typing a variant's lines](./Variants.md#typing-a-variants-lines)):

```sparkdown
define typewriter.receive {
  letter_pause = 0
}
```

### Grouping messages from one sender

The thread lays its bubbles out in a column with a gap between them:

```sparkdown
override style.phone {
  (>> thread) {
    display = "flex"
    flex_direction = "column"
    gap = "0.42em"
    padding = "0.52em 9.5% 0"
  }
}
```

`(+ incoming) { margin_top = "-0.2em" }` in the `incoming` rule selects an incoming bubble that comes straight after another one and takes 0.2em off that gap, so two or more messages from Mia in a row sit 0.22em apart while a message after Sam's reply keeps the full 0.42em ([Styling an element by the one before it](./StyleProps.md#styling-an-element-by-the-one-before-it)). Entries keep the order the script wrote them in, even in a stream that stacks from the bottom, so the selector reads the thread as the conversation runs.

### The reply strip

```sparkdown
override style.phone {
  (>> compose) {
    position = "relative"
    min_height = "2.5em"
    margin = "0.15em 9.5% 0"
  }
  (>> draft) {
    display = "flex"
    flex_direction = "column"
    align_items = "flex-end"
    transition = "opacity 0.22s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
    (> text) {
      max_width = "72%"
      padding = "0.5em 0.6em 0"
      line_height = 1.22
      color = "#f2e6c9"
    }
  }
  (>> rule) {
    align_self = "stretch"
    height = "6px"
    background_color = "#e5bd2f"
  }
  (>> continuemark) {
    position = "absolute"
    right = "-1.65em"
    top = "0.5em"
    width = "1.5em"
    height = "1.5em"
    display = "flex"
    align_items = "center"
    justify_content = "center"
    background_color = "#e5bd2f"
    color = "#000000"
    font_size = "0.7em"
    line_height = 1
    animation = "0.5s infinite bounce"
    (@initial) { opacity = 0 }
    (@show) { transition = "opacity 0.25s linear" }
    (@hide) { opacity = 0 }
  }
}
```

- The draft holds room for the page's reply from the page's first message, with nothing visible, so the strip is as tall as the reply will be, even one that wraps, and the messages above do not move when the reply starts to type ([Runs are gathered](./Streams.md#runs-are-gathered)).
- When the reply starts, the draft fades in with its rule over 220ms. The rule is inside the draft, so it fades in with it.
- `min_height` gives the strip its height on a page with no reply, so the arrow has room there.
- The continue indicator is placed against the strip, `position = "relative"` on `compose`, just past its right edge, so the arrow waits beside the reply. It shows only while the story waits for a click.

### The send

A click on a finished reply sends it. The draft empties and fades with its rule while the page's messages fade out over 220ms. The stream's `#swap=wait` keeps the next page back until they are gone, and then, together, the handset takes the next page's height and the reply's bubble rises from the strip to its place in the thread, just above the room for the first message of the next page:

```sparkdown
override style.phone {
  (>> outgoing) {
    align_self = "flex-end"
    background_color = "#f2e6c9"
    color = "#161311"
    transition_duration = "0.2s, 0.2s, 0.38s"
  }
}
```

The outgoing rule's `transition_duration` list replaces the bubble's, in the same order as `transition_property`, so its `layout` transition takes 380ms. The outgoing bubble has no `@initial` look, so that rise is its only motion. The first message of the next page arrives below it once it is in place, and each later one pushes it up.

### The ends of pages

A page that ends on a received message keeps the strip, empty and without its rule, with the arrow in it, because the draft has nothing to show and the continue indicator shows at the wait. The thread's last reply is written with a second wait, `SAM [send]: Got it. > >`: the first click sends it, the bubble rises into a fresh page, the rule fades and the arrow waits in the empty strip, and the second click moves on to the next line, which closes the phone ([Adding an entry when its line ends](./Streams.md#adding-an-entry-when-its-line-ends)).

### The story

```sparkdown
scene start
  Sam's phone buzzes.
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  MIA [receive]: could try picking it
  SAM [send]: You know how to pick locks?? >
  MIA [receive]: im a man of many talents
  MIA [receive]: i also lose my keys
  MIA [receive]: frequently
  SAM [send]: Anything I could do to help? Anything at all? I am standing right here. >
  MIA [receive]: could give you a copy
  SAM [send]: You know what I meant. >
  MIA [receive]: tap once: pick lock. tap twice: hide
  SAM [send]: Got it. > >
  Sam puts the phone away. Ten minutes pass, and it buzzes again.
  MIA [receive]: i have a plan b
  MIA [receive]: meet me outside
  Sam looks up at the window.
end
```

The phone layout opens by itself at the first `[receive]` line and closes at the next line of action ([A layout that opens for a variant](./Variants.md#a-layout-that-opens-for-a-variant)). The second conversation ends on Mia's message, so its last page keeps the empty strip with the arrow, and the click on it closes the phone.

### How the sample differs from the prototype

The sample rebuilds the phone thread of a prototype drawn by hand in HTML. These touches of the prototype are not built from these parts:

- The bubbles are plain boxes, not cut shapes with tails, and Mia's do not tilt.
- The typing dots are one line of text that bounces together, not three squares that bounce in turn, and they show for the same second before every message.
- The typing bubble has the size of its message; the prototype's has the message's height and the dots' width.
- A reply that wraps keeps the full width of its bubble and of its draft rather than shrinking to its longest line.
- The sample uses the game's own fonts, has no scene behind the phone, and does not tilt the handset or cut its corners.
- The arrow that sends a reply and the arrow at the end of a page are the same continue indicator, and it does not bob.
