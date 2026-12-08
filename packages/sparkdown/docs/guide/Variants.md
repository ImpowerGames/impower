# 21. Variants

A word in a cue's brackets is the line's variant, a label on the line: `BUNNY [shout]:`, `RAFFLES [receive]:`, `BUNNY [right]:`. Layouts, styles and typewriters can use a line's variant, and its speaker, to treat it differently from other lines.

```sparkdown
define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end

scene start
  RAFFLES [<]: Well-- I mean--
  BUNNY [right]: Seriously???
  BUNNY [shout]: I'm busy!
end
```

`[<]` is short for `[left]` and `[>]` for `[right]`. A variant is one word of letters, digits and `_`; anything else in the brackets, such as `[two words]`, gets the warning "A variant uses letters, digits and `_`." A cue with no brackets has no variant. The variant follows the line's other cue parts: a line that carries on with `..` keeps the variant of the line it joins ([Joining Lines](./JoiningLines.md)).

## A template for one variant or one speaker

`#variant` and `#speaker` choose lines on a `template`. On a template directly inside a `stream`, `#variant=receive` limits it to lines of that variant and `#speaker=bunny` to lines that character speaks, and each line makes its entry from the template that fits it best ([A stream adds an entry for each line](./Streams.md#a-stream-adds-an-entry-for-each-line)). On a template in a `cast`, `#speaker=bunny` makes Bunny's entry ([A cast keeps one entry per character](./Streams.md#a-cast-keeps-one-entry-per-character)). `#speaker` takes the character's define name, the word after `define`, and a `#speaker` word that names no defined character is reported with a warning such as "No character is named `left`.", since that template would never take a line.

```sparkdown
layout phone {
  thread {
    stream {
      template.dialogue.bubble.incoming #variant=receive {
        character_name { text }
        text
      }
      template.dialogue.bubble.outgoing #speaker=bunny { text }
    }
  }
}
```

Here a `[receive]` line makes an incoming bubble with its speaker's name above the words, and any other line Bunny speaks makes an outgoing bubble. A template with both props takes only the lines that match both.

Written anywhere else, on an ordinary element or on an element inside a template, the two props are ignored, and the editor warns "`#variant` chooses lines only on a `template` in a stream, so it is ignored here." or "`#speaker` chooses lines only on a `template` in a stream or a cast, so it is ignored here." A `character_name` element outside a stream shows one name at a time. To place that one name on the speaker's side, style it with `@variant(left)` and `@variant(right)` ([Styling by variant and speaker](#styling-by-variant-and-speaker)). To show each line's speaker beside the line in a stream, put `character_name { text }` inside the line's template, as above.

## A layout that opens for a variant

A labelled line opens the layout that holds a stream template of its kind limited to its variant. The built-in `exchange` layout's stream holds `#variant=left` and `#variant=right` dialogue templates, so `[left]` and `[right]` lines open it by themselves, with no `[[open exchange]]`:

```sparkdown
define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end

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

If a layout you opened already holds the line's kind, the labelled line goes there and nothing opens. A layout holds a labelled line when it has an element of the line's kind, or a stream with a template the line would make its entry from, counted only where it is sure to be on screen ([A layout for each kind of text](./Screens.md#a-layout-for-each-kind-of-text)).

The built-in exchange looks plain: the lines sit on two sides, each with its speaker's name above it, older lines are dimmed, and nothing moves. It is written like any layout, so writing your own `layout exchange` replaces it:

```sparkdown
layout exchange in textbox {
  stream.exchange_lines {
    template.dialogue.exchange_line #variant=left {
      character_name { stroke; text }
      stroke
      text
    }
    template.dialogue.exchange_line #variant=right {
      character_name { stroke; text }
      stroke
      text
    }
  }
}

stream exchange {
  advance = auto
}
```

Its lines are a stream that advances by itself ([Streams](./Streams.md#a-stream-that-advances-by-itself)), so the whole exchange is gathered and its box is sized once. Each line's entry holds its speaker's name and its words, and the `exchange_line` style's `#variant=left` and `#variant=right` blocks put the entry, name included, on its line's side. The screenplay prints the two sides side by side, while the game types them in turn, each line starting after the one before it has finished.

A message thread uses the same rules with other names:

```sparkdown
layout phone {
  thread {
    stream {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send { text }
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

When two layouts hold stream templates of one kind limited to one variant, the editor warns "`left` dialogue lines could open `exchange` or `duel`. Limit only one layout's elements to a variant." and the line opens the one written first, which for a built-in layout is the built-in.

## Styling by variant and speaker

A style selects the elements that carry a label the same way it selects any prop, with `#name=value`: a stream template written with `#variant` or `#speaker`, and every stream or cast entry, which carries `#variant` and `#speaker` for its own line:

```sparkdown
style exchange_line {
  #variant=left { align-self = flex-start }
  #variant=right { align-self = flex-end }
}
```

`@variant(name)` and `@speaker(name)` test the newest line showing, anywhere in the game. They are true from the moment the line is shown until the next line replaces it, and a line with no variant, or no speaker, clears them. `@speaker` takes a character's define name:

```sparkdown
style character_name {
  @speaker(raffles) { text-color = red_40 }
  @speaker(bunny) { text-color = sky_60 }
}

style dialogue {
  @variant(shout) { text-size = 32px }
}
```

A box with one name element places it on the speaker's side the same way:

```sparkdown
style character_name {
  @variant(left) { align-self = flex-start }
  @variant(right) { align-self = flex-end }
}
```

Like `@showing(name)` ([What is on screen](./StyleProps.md#what-is-on-screen)), both hold across the whole game, so a frame in one layout can react to a line shown in another. They follow the same rule for where they may be written: as a state of the style's own selector, alone or beside other states, or as a nested block read together with the blocks it sits in. Anywhere else they get a warning and their block never applies.

## Typing a variant's lines

A typewriter named after a variant sets how that variant's lines type, ahead of the typewriter named after the line's kind. Here a `[receive]` line appears whole, while every other dialogue line types with the `dialogue` typewriter:

```sparkdown
define receive as typewriter with
  letter_pause = 0
end
```

The name and the parenthetical above the line keep their own typewriters.

## In the screenplay

The screenplay prints `[left]` and `[right]` lines, and `[<]` and `[>]` lines, side by side in two columns. A line with any other variant prints as ordinary dialogue.
