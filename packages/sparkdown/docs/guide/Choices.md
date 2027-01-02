# 24. Choices

A `choose` block offers the player a menu. Each option starts with `*`, or with `+` for an option that stays on offer after it is picked, and the lines indented under it run when the player picks it. When an option is picked, its text plays as the next line of the story, its echo.

```sparkdown
define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}

scene start
  RAFFLES: The door's locked.
  choose
    * BUNNY [send]: Pick the lock
      RAFFLES: You know how to pick locks?
    * BUNNY [send]: [Wait] Let's just wait for help.
      RAFFLES: Someone will come.
    * [Say nothing]
  end
end
```

## What the menu shows and what the echo says

Square brackets split an option's text between the menu and the echo. Text before the brackets is in both, text inside them is only in the menu, and text after them is only in the echo. So `* Hello[ there]!` shows `Hello there` in the menu and echoes `Hello!`. An option whose text is all inside the brackets, such as `* [Say nothing]`, echoes nothing.

A value in the text before the brackets, such as `{gold}`, a function call or an alternator, is worked out once, when the menu shows the option, and the echo shows that same value. So `+ Go {cycle | 'left' | 'right' end}` echoes `Go left` when the menu showed `Go left`, and shows `Go right` the next time the menu comes up. The text of an option cannot hold a divert of its own: `+ Go {cycle | -> left | 'right' end}` is an error, and the divert goes on a line under the option.

## Options that are not always offered

Put an option in an `if` to offer it only when a condition holds. The `if` can stand anywhere in the menu, before, between or after the other options:

```sparkdown
store gold = 10

scene start
  choose
    * Stay at the inn
    if gold > 5 then
      * Buy a horse
    end
    * Leave
  end
end
```

This menu offers Stay at the inn, Buy a horse when `gold` is more than 5, and Leave. An `elseif` and an `else` can hold options too, and so can a `do` block, a `for`, `while` or `repeat` loop, and an alternator: a `queue`, `cycle`, `chain`, `shuffle`, `match` or `plural`. This menu offers the horse the first time it shows and the mule the next time:

```sparkdown
scene start
  choose
    * Stay at the inn
    cycle
      | * Buy a horse
          It neighs.
      | * Buy a mule
    end
    * Leave
  end
end
```

An option belongs to the nearest `choose` around it. That decides how the lines after an option are read:

| After an option | Is read as |
| --- | --- |
| an `if`, `do`, loop or alternator that holds options | the end of the option's lines. Its options join the menu where they stand. |
| an `if`, `do`, loop or alternator without options | part of what runs when the player picks the option |
| a `choose … end` | a menu of its own, shown when the player picks the option |
| anything between the `end` of a block that holds options and the next option | part of what runs before the menu shows |

In an arm of an alternator, the lines after an option run when the player picks it, up to the next option, the next block that holds options or the next `|`.

### Asking whether the player was somewhere

The name of a scene, a branch or a label stands for the number of times the story has reached it, so compare it with a number:

```sparkdown
scene start
  choose
    * label inn
      Stay at the inn
      -> town
    if inn > 0 then
      * Ask about last night
    end
    if shop > 0 then
      * Go back to the shop
    end
  end
end

scene town
  The town is quiet.
end

scene shop
  The shop is shut.
end
```

`if shop then` is not the same: it is true before the first visit too, because in Luau every number counts as true, 0 included.

### An option whose text starts with "if"

A condition is only written as an `if … end` around options. On an option's own line, `if` is a word like any other, so this menu shows `if you dare`:

```sparkdown
scene start
  choose
    * if you dare
    * Leave
  end
end
```

## Labels name a place or an option

`label NAME` on a line of its own names the place where it stands. `-> NAME` goes there and plays what comes after the label, and `count.visits(-> NAME)` is the number of times the story has reached it.

A label names an option too, in one of two places:

```sparkdown
scene start
  choose
    * label sore
      "Damn right[."] I'm sore.
      He nods.
    * ["Fine."]
      label fine
      "I'm fine," I reply.
  end
  if count.visited(-> sore) then
    He hands me the ice.
  end
end
```

- After the option's mark, with the option's text on the next line. `-> sore` plays the option's echo and then its lines, as picking it does.
- Under the option. `-> fine` plays only what follows the label.

Either label counts how often the option was picked. An option can have both, and one pick counts once for each.

### The text of an option with a label

Only a `//` comment may follow the label's name on its line, as after every [keyword](./Keywords.md). The option's text is the first line of text below, and empty lines and `//` lines before it are skipped. Brackets, tags and a cue work there as they do after the mark:

```sparkdown
define character.bunny {
  name = "BUNNY"
}

scene start
  choose
    * label lock // the quiet way
      BUNNY [send]: Pick the lock
    * label shout
      [Shout for help.]
      Nobody comes.
  end
end
```

An option with a label and no text below it is an error, and the line that follows is read as it would be without the option. That is the case when the next line is another option, an `end`, a `then`, an `else`, the `|` of an arm, a keyword line or a line of code. A jump is the exception: `* label home` with `-> town` below it is an option that never shows in the menu and that the story takes when no other option is left.

The text starts its line, so a `\` goes before text that begins with a keyword: `\if you dare`.

An option whose text begins with the word "label" needs the `\` as well: `* \label maker` shows `label maker`. No other keyword is read after an option's mark.

### A label between two options

Indent a label further than the option it belongs to. Between two options, a label at the options' own level is an error, because it could mean either of them. That holds wherever the menu stands, and when the next option is inside an `if`, a loop or an alternator. After the last option there is no second option it could mean, so there a label at the options' level belongs to the last one.

### A label where the options meet

To name the place where the story goes on after every option, write the label below `then`:

```sparkdown
scene start
  choose
    * Tea
    * Coffee
  then
    label served
    The cup is hot.
  end
end
```

## An option spoken by a character

An option can start with a speaker cue, written as on a dialogue line: the character's name, then optionally a parenthetical such as `(O.S.)` and a variant in brackets such as `[send]`, then a colon and a space. The menu shows the option's text without the cue. When the option is picked, its echo plays as that character's dialogue line, with the cue's variant, so layouts and styles that look at a line's speaker or variant treat it as they treat that character's other lines. An option without a cue echoes as narration.

In the example at the start of this chapter, the first option shows `Pick the lock` in the menu, and picking it plays `BUNNY [send]: Pick the lock`. The brackets work on the text after the cue: the second option shows `Wait` in the menu and plays `BUNNY [send]: Let's just wait for help.`. The third option has no cue and echoes nothing.

When the option has a [label](#labels-name-a-place-or-an-option) after its mark, its cue starts the next line.

The option's text starts with a cue wherever a colon followed by a space comes after a name, as on a dialogue line, so `* Note: the door is open` is an option spoken by a character named `Note`. Write `\:` to keep such a colon in the option's text: `* Note\: the door is open` shows and echoes `Note: the door is open`. A colon with no space after it, as in `* Meet at 10:30`, or a space before it, as in `* Wait : I have an idea`, starts no cue.

A cue's name holds no square brackets, `#`, `<`, `>` or braces; its only brackets are the variant's, right before the colon (so `* BUNNY [send] (quietly): ...`, with the parenthetical after the variant, is no cue), and a variant holds a word, or `<` or `>` alone, not a comment, a tag, a text command, an arrow or braces. So a colon inside an option's bracketed text, a tag, a text command or an interpolation never starts a cue: `* Ask about [Chapter 1: The Key] the key`, `* Pick the lock # sfx: click` and `* Pick the lock -> next # note: later` are options without a cue, as they read without this feature. An option that starts with a bracket, an arrow or a `((` sound command starts with that, not with a cue.

In the editor, typing a name at the start of an option offers the characters the story knows, and picking one writes its colon and space, as at the start of a dialogue line.

For how a variant changes where and how a line shows, see [Variants](./Variants.md); for the menu's buttons, see "Menus: the `choices` layout" in [Layouts & Navigation](./Layouts.md).
