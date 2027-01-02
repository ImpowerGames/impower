# 29. Keywords in a Scene

A line of a scene or a branch is either text, a cue or a statement. The first word of the line tells which: a line that starts with a keyword is a statement, and it ends after what belongs to that keyword. Text goes on a line of its own.

## 29.1 A keyword line stands alone

| Keyword | What belongs to it |
| --- | --- |
| `choose`, `do`, `repeat`, `queue`, `cycle`, `chain`, `shuffle` | nothing more (`shuffle` may stand before `queue`, `cycle` or `chain`) |
| `if`, `elseif` | a condition and `then` |
| `for` | the loop's values and `do` |
| `while` | a condition and `do` |
| `match`, `plural` | a value |
| `else`, the `then` of a `choose`, `end` | nothing more |
| `until` | a condition |
| `label` | a name |
| `done`, `fin` | nothing more |

```sparkdown
store gold = 9

scene start
  choose
    Where to?
    * The inn
      label inn
      The fire is out.
    * The stables
      if gold > 5 then
        A horse looks up.
      else
        The door is locked.
      end
  end
  chain
    | I wait.
    | I tap my fingers on the table.
  end
  done
end
```

Anything else on the line is an error, and the message says where it goes. A menu's caption, such as "Where to?" above, stands under `choose`. A block that would fit on one line, such as `if gold > 5 then gold = 0 end`, takes a line for each part.

Only a `//` comment may follow a keyword, and a `--` comment the value of an `until`, a `match` or a `plural` (see [Comments](./Comments.md)).

`label` can also stand after the `*` or `+` of an option, where it [names the option](./Choices.md#labels-name-a-place-or-an-option), and the same rule holds for the rest of that line. Every other keyword after an option's mark is text.

Three places keep their text or their short form:

- An arm of an alternator holds its text after its `|` or its `=>`, as in `| I wait.` and `| rain => It rains.` A keyword there follows the same rule as at the start of a line.
- Inside braces a block fits in a line of text: `{if won then "Hooray!" else "Oh no."}` and `{cycle | "red" | "blue" end}`.
- A function's body is Luau code, where `if x > 3 then return x end` is one line. So is the rest of a line that starts as code, as in `& if rich then gold = 0 end` and `local n = 1; if rich then n = 2 end`. An alternator there holds code in its arms, and one that shows text goes on a line of its own.

A keyword right after an arm's mark does what it does on a line of its own. A block that opens there has its lines below, and its closing word on a line of its own:

```sparkdown
store rich = true

scene start
  queue
    | if rich then
        The guard bows.
      end
    | [[show guard]]
    | done
  end
  The gate is open.
end
```

So `| do not go.` and `| if rich then gold = 0 end` are errors as well. A `scene` or a `branch` can't start on an arm's line at all.

## 29.2 Text that starts with a keyword

A line of text that starts with a keyword is an error too. Write a `\` before the word, and the line is shown as text, without the `\`:

```sparkdown
scene start
  \do not go.
  \if you dare, come in.
  This is the end.
  Done.
end
```

This shows "do not go.", "if you dare, come in.", "This is the end." and "Done." The last two need no `\`: a keyword counts only at the start of a line, and only in lower case.

The first word of a line is everything up to the first character that is not a letter, a digit or `_`, so `chain-smoking is bad.` starts with the keyword `chain` and needs the `\`, and `ending on a high note.` does not.

The same goes for an arm: `| \do not go.` shows "do not go."

A line under a cue is what the character says, whatever word it starts with:

```sparkdown
define character.GUIDE {
  name = "Guide"
}

scene start
  GUIDE:
    do not go.
end
```
