# 21. Variants

A word in a cue's brackets is the line's variant, a label on the line: `BUNNY [shout]:`, `RAFFLES [receive]:`, `BUNNY [right]:`. Layouts, styles and typewriters can use a line's variant, and its speaker, to treat it differently from other lines.

```sparkdown
define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}

scene start
  RAFFLES [<]: Well-- I mean--
  BUNNY [right]: Seriously???
  BUNNY [shout]: I'm busy!
end
```

`[<]` is short for `[left]` and `[>]` for `[right]`. A variant is one word of letters, digits and `_`; anything else in the brackets, such as `[two words]`, gets the warning "A variant uses letters, digits and `_`." A cue with no brackets has no variant. The variant follows the line's other cue parts: a line that carries on with `..` keeps the variant of the line it joins ([Joining Lines](./JoiningLines.md)). An option in a `choose` block can start with a cue too, and its echo then plays with that cue's speaker and variant ([Choices](./Choices.md)).

## An element for one variant or one speaker

In a layout, `#variant=left` on a text element limits it to lines of that variant, and `#speaker=bunny` limits it to lines that character speaks. `#speaker` takes the character's define name, the word after the dot in `define character.NAME`, and a `#speaker` word that names no defined character is reported with a warning such as "No character is named `left`.", since that element would never take a line. Other lines do not write to a limited element, so in this box the left name element takes Raffles' name and the right one Bunny's:

```sparkdown
replace layout main {
  box {
    speakername #variant=left #clear { text }
    speakername #variant=right #clear { text }
    content #kind=dialogue #clear { text }
  }
}
```

An element with both props takes only the lines that match both. An element with neither takes every line of its kind. Both props work the same way on a [`content`](./Layouts.md#where-a-lines-text-goes-content): `content #kind=dialogue #variant=left { text }` takes the `[left]` dialogue lines.

A limited element without `#clear` keeps what it shows until a line it takes replaces it, so a left name stays while the right side speaks. With `#clear`, as in the box above, it empties at the next line that does not write to it.

## A layout that opens for a variant

A labelled line opens the layout that holds a `content` or a `template` of its kind limited to its variant. The built-in `exchange` layout holds `#variant=left` and `#variant=right` dialogue, so `[left]` and `[right]` lines open it by themselves, with no `[[open exchange]]`:

```sparkdown
define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}

scene start
  RAFFLES [<]: Well-- I mean--
  BUNNY [>]: Seriously???
  RAFFLES [<]: Don't.
  BUNNY [>]: I wasn't going to.
  Raffles looks away.
  BUNNY: Fine.
end
```

The four labelled lines are one exchange. It closes at the first line that belongs in a different layout, here the action line, and the plain dialogue line after it opens the ordinary dialogue box. A pair after the action line would start a fresh exchange. If no layout holds the variant, the line opens the layout named after its kind, and `@variant(name)` is true there, so `BUNNY [shout]:` stays in the ordinary box and only changes its style. Only variants pick a layout; speakers do not.

If a layout you opened already holds the line's kind, the labelled line goes there and nothing else opens. A box you opened with `[[open textbox]]` lists `exchange`, so it turns to `exchange` for a `[left]` or `[right]` line. An open text box gives way only to a layout of your own ([below](#a-layout-of-your-own-for-a-variant)). A layout holds a labelled line when it has a `content` or a `template` of the line's kind with no `#variant` or with the line's own, counted only where it is sure to be on screen ([A layout for each kind of text](./Layouts.md#a-layout-for-each-kind-of-text)).

The built-in exchange looks plain: the lines sit on two sides, older lines are dimmed, each name is on its own side, and nothing moves. It is written like any layout, so `replace layout exchange` puts your own in its place:

```sparkdown
replace layout exchange {
  names {
    speakername #variant=left { stroke; text }
    speakername #variant=right { stroke; text }
  }
  stream.lines #advance=auto {
    template.line #kind=dialogue #variant=left { stroke; text }
    template.line #kind=dialogue #variant=right { stroke; text }
  }
}
```

Its lines are a stream that advances by itself ([Streams](./Streams.md#a-stream-that-advances-by-itself)), so the whole exchange is gathered and its box is sized once. Each name appears when its side's first line starts, because an element is on screen only while it has content, and both stay until the exchange closes. The screenplay prints the two sides side by side, while the game types them in turn, each line starting after the one before it has finished.

To show each speaker's name above every line they say instead of in one row, put the name in the line's template, beside a `content` that holds the words:

```sparkdown
replace layout exchange {
  stream.lines #advance=auto {
    template.line #kind=dialogue #variant=left {
      speakername { stroke; text }
      content { stroke; text }
    }
    template.line #kind=dialogue #variant=right {
      speakername { stroke; text }
      content { stroke; text }
    }
  }
}
```

The words keep their own element so each outline stays on the text it belongs to.

A message thread uses the same rules with other names:

```sparkdown
layout phone {
  thread {
    stream {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
  }
}

scene start
  RAFFLES [receive]: slight problem
  BUNNY [send]: Anything you can do about it? >
  Bunny looks up from the screen.
end
```

The first line opens `phone`, and the action line closes it. To keep the phone up through narration, write `[[open phone]]` first; it then stays until `[[close phone]]`, and the labelled lines go to it.

### A layout of your own for a variant

A layout of your own limited to a variant takes its lines ahead of the built-in text box and the layouts in its list, for any word, including `left` and `right`:

```sparkdown
layout duel {
  content.first #kind=dialogue #variant=left { text }
  content.second #kind=dialogue #variant=right { text }
}

scene start
  [[open textbox]]
  RAFFLES: Listen.
  RAFFLES [left]: Well-- I mean--
  BUNNY [right]: Seriously???
  BUNNY: Fine.
end
```

`duel` opens for the two labelled lines and closes at the last one. It opens alone, without the text box's background or continue mark. The text box that the story opened stays on screen and shows none of the words of a line `duel` takes; closed, it stays closed. To show the layout inside the box, list it in the `slot` of a text box of your own: `replace layout textbox { frame { slot { dialogue | action | duel } } }`.

Three things still come first:

- while the [`textstream`](./Layouts.md#the-textstream-layout-interactive-fiction) layout is open, it takes every line;
- a layout you opened that is not the text box, such as `[[open chat]]` or one of your own, keeps the lines it holds;
- a layout that replaces a built-in one, such as `replace layout exchange`, stands where the built-in stood, so `duel` takes a `[left]` line ahead of it.

In a stream, `#variant` and `#speaker` go on the `template` and choose which lines it takes ([Streams and Casts](./Streams.md#a-stream-adds-an-entry-for-each-line)). On an element inside a template they limit nothing, and the editor warns that they limit the lines of an entry only on its `template`.

When two of your layouts limit elements of one kind to one variant, the editor warns "`left` dialogue lines could open `duel` or `pair`. Limit only one layout's elements to a variant." and the line opens the one written first. A layout that replaces a built-in one counts as yours in the warning, and gives way to the other. A layout of yours beside a built-in one gets no warning, because yours takes the line.

## Styling by variant and speaker

A style selects the elements written with a prop the same way it selects any prop, with `#name=value`:

```sparkdown
override style.exchange {
  (>> speakername) {
    (#variant=left) { align_self = "start" }
    (#variant=right) { align_self = "end" }
  }
}
```

`@variant(name)` and `@speaker(name)` test the newest line showing, anywhere in the game. They are true from the moment the line is shown until the next line replaces it, and a line with no variant, or no speaker, clears them. `@speaker` takes a character's define name:

```sparkdown
override style.dialogue {
  (@variant(shout)) { text_size = "32px" }
  (@speaker(raffles)) {
    (>> speakername) { text_color = "red40" }
  }
  (@speaker(bunny)) {
    (>> speakername) { text_color = "sky60" }
  }
}
```

`@speaker(none)` holds while the newest line has no speaker, such as an action line, a heading or a transition, and `@variant(none)` while it has no variant. Both also hold before the first line shows. Here the portraits hide on every line that nobody speaks:

```sparkdown
override style.stage {
  (>> portrait) {
    (@speaker(none)) { opacity = 0 }
  }
}
```

A cue whose name has no `define character` sets no speaker, so `@speaker(none)` holds on its line too. `none` always means that there is no speaker or no variant, so a character defined as `none` or a `[none]` line cannot be tested by name. The editor warns on both names, at the character's define and at the cue.

Like `@showing(name)` ([What is on screen](./StyleProps.md#what-is-on-screen)), both hold across the whole game, so a frame in one layout can react to a line shown in another. They follow the same rule for where they may be written: as a state of the style's own selector, alone or beside other states, or as a nested block read together with the blocks it sits in. Anywhere else they get a warning and their block never applies. To change a part of a layout, write the part's rule inside the block, as `(@speaker(raffles)) { (>> speakername) { … } }` does above.

## Typing a variant's lines

A typewriter named after a variant sets how that variant's lines type, ahead of the typewriter named after the line's kind. Here a `[receive]` line appears whole, while every other dialogue line types with the `dialogue` typewriter:

```sparkdown
define typewriter.receive {
  letter_pause = 0
}
```

Set `word_pause` (a unitless number in seconds, default `0`; do not add a unit suffix like `s`) to pause between words. With `letter_pause = 0` and `word_pause > 0`, a line reveals one whole word at a time — for example, an act title card:

```sparkdown
override typewriter.title {
  letter_pause = 0
  word_pause = 0.26
}
```

When both `letter_pause` and `word_pause` are positive, `word_pause` adds an extra pause at each word boundary on top of letter-by-letter typing. Built-in typewriter targets are `typewriter` (base defaults), `typewriter.title`, `typewriter.heading`, `typewriter.transitional`, `typewriter.dialogue`, `typewriter.action`, `typewriter.speakername`, `typewriter.speakerparen`, `typewriter.parenthetical`, and `typewriter.portrait`; any other name (such as `typewriter.receive`) targets lines with that variant.

The name above the line keeps its own typewriter (`typewriter.speakername`), and the cue's parenthetical uses the typewriter named after `config.interpreter.fallbacks.text_cue` (`typewriter.speakerparen` by default; see [Writing Text to the Screen](./WritingText.md#speaker-cue-parentheticals-and-the-text_cue-fallback)).

### When a text starts

A typewriter's `start_after` says what its text waits for:

| Value | The text starts |
| --- | --- |
| `"resize"` | when its box has its size and shape |
| `"motion"` | when nothing in its box is moving |
| `"nothing"` | when the line starts |

Without it, text that types waits as with `"resize"`, and text that shows all at once waits for nothing. So letters never type into a box that is still growing, and a box that does not change types its line from the first moment.

```sparkdown
override typewriter.title {
  start_after = "motion"
}

define typewriter.receive {
  letter_pause = 0
  start_after = "resize"
}
```

- The box of a text is every element that holds it, up to and including its outermost layout. For a line in the text box that is `textbox` itself, whichever layout has its turn in the `slot`. The box is changing while one of those elements changes size, by a `layout` transition or by a transition or an animation of its own width, height, padding or border, or while a [picture its style draws](./StyleProps.md#image) in that outermost layout bends to another. A box that only fades, slides or scales is not changing size, and a portrait, a background, a looping picture or a `filter` transition does not count.
- `"motion"` also waits for everything else that is moving in that outermost layout, such as the fade of a portrait there. An animation that never ends holds nothing.
- An entry of a stream arrives once the others have left and moved. Its text starts no earlier than the entry does, and waits for the entry's own arrival as `start_after` says ([Appearing and leaving](./StyleProps.md#appearing-and-leaving)).
- A picture that a box keeps while it arrives, with `(@show) { image = … }`, bends when the arrival has ended, and the text does not wait for that bend.
- Each text follows its own typewriter, so a name can show at once above words that wait. The sounds, the voice, the shakes and the flashes written on the line start with the last of its texts, and the time to an automatic advance counts from there. A picture before the first word that says `wait` still holds the words until its motion has ended ([Pictures that start with the line](./StyleProps.md#pictures-that-start-with-the-line)).
- One click while a text waits shows the whole line, and the next one moves on. The editor preview on a line, a step back and a loaded save wait for nothing.
- Another value gets a warning in the editor, and the text then starts as if `start_after` were not written.

### Prefix and suffix

Every typewriter takes two string properties, `prefix` and `suffix`, both empty by default except `parenthetical` and `speakerparen`, which ship with `(` and `)`. A typewriter types its `prefix` before the first text of a box and its `suffix` after the last, at the typewriter's own pace. A cue's name (`speakername`) and parenthetical (`text_cue`, `speakerparen` by default) are each their own box, and each entry in a stream is its own box. A box that types no text, such as hidden text after `<!>` or a line that holds only directives, gets no pair.

```sparkdown
override typewriter.dialogue {
  prefix = "“"
  suffix = "”"
}
```

With `prefix = "“"` and `suffix = "”"` on `typewriter.dialogue`:

| Script | The box shows |
| --- | --- |
| `MC: Hello.` | “Hello.” |
| `MC: One. > Two.` | “One.” then, after the click, “Two.” |
| `MC: Hold on .. > .. tight.` | “Hold on, then after the click “Hold on tight.” |

A `prefix` and `suffix` may hold plain text and `<tags>`. A look opened in the `prefix` lasts to the end of the `suffix`, whether closed or not, and covers every part of a carried box:

```sparkdown
define typewriter.whisper {
  prefix = "<color=blue><i>("
  suffix = ")</i></color>"
}
```

Setting only `prefix` or `suffix` on a built-in typewriter keeps all of its other built-in settings. The screenplay export never prints a typewriter's `prefix` or `suffix`.

## In the screenplay

The screenplay prints `[left]` and `[right]` lines, and `[<]` and `[>]` lines, side by side in two columns. A line with any other variant prints as ordinary dialogue.
