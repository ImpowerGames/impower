# 27. Comments

A comment is a note to yourself that the game never shows. A script holds two languages, and each has its own marker: story text is commented with `//`, and Luau code is commented with `--`. Which one to write depends on where the line sits.

| Where the line sits | To comment out the line | After something on the line | Over a span |
| --- | --- | --- | --- |
| Story: the top level, a scene, a story `if` body, dialogue | `//` | `//` | `/* */` |
| A story line that starts with a keyword, such as `if x then`, `else`, `for i = 1, 3 do`, `choose`, `label inn`, `done` or `end` | `//` | `//` | `/* */` around whole lines |
| A story line that ends with the value of an `until`, a `match` or a `plural` | `//` | `--` | `/* */` around whole lines |
| A statement on a story line, such as `& x = 1` or `store x = 1` | `//` | `--` | `/* */` around whole statements, `--[[ ]]` inside one |
| The first line of a scene, a function or a `define` | `//` | `--` | `/* */` around the whole block |
| Inside a function body, a `define` body or a table that runs over lines | `--` | `--` | `--[[ ]]` |
| Inside a `layout` or `component` body | `--` | `--` | `--[[ ]]` |
| A `.luau` file | `--` | `--` | `--[[ ]]` |

You do not have to remember the table to comment out a line. Press Ctrl+/ (Cmd+/ on a Mac) in the web editor or in VS Code, and the editor writes the marker that fits the line. Press it again to take the marker away.

## 27.1 In the story

`//` comments out the rest of its line, on a line of its own or after some text. `/*` and `*/` comment out everything between them, on one line or over several.

```sparkdown
define character.RAFFLES {
  name = "Raffles"
}

scene start
  // note: the lamp goes out in the next scene
  The stairs creak. // note: play the creak here
  /* note: these lines wait for the art
  A rat runs past.
  */
  RAFFLES: Mind your head. // note: whispered
  The door /* note: oak */ is locked.
  RAFFLES: // note: to himself
    I have the key.
end
```

This shows "The stairs creak.", "Mind your head." from Raffles, "The door is locked." and "I have the key." from Raffles. A comment after a cue, or after a mark such as `$:`, does not keep the lines under it from being that cue's lines.

Leave a space after `//`, or end the line there. Without the space it is text, which is what lets a link such as `http://example.com` appear in a line.

### `--` is a dash

In story text, `--` is a dash and is shown to the player, wherever it stands in the line:

```sparkdown
scene start
  -- I never said that.
  She stopped -- and turned.
end
```

Both lines are shown as they are written. This is why story text has a marker of its own.

## 27.2 Statements on a story line

A line such as `& x = 1` or `store x = 1` is a story line that holds Luau code. The line starts in the story, so `//` at its start comments it out. After the code begins, the comment is a Luau one, `--`:

```sparkdown
store coins = 1 -- note: the price of a ticket
// store coins = 50

scene start
  // & coins = 20
  & coins = 5 -- note: found on the bench
  & coins = coins --[[ note: the fare ]] - 2
  /* & coins = 30
  & coins = 40 */
  You have {coins} coins.
end
```

This shows "You have 3 coins."

### Lines that open and close a block

After a word that opens or closes a block of the story, such as `then`, `else`, `do`, `choose`, `cycle` or `end`, and after an arm's `|` or `=>`, the marker is `//`. After a [keyword](./Keywords.md) nothing else can follow on the line:

```sparkdown
store coins = 5

scene start
  // note: enough for a ticket
  if coins > 3 then // note: two tickets
    // note: the guard is asleep
    You board the train.
  else // note: not enough
    You wait on the platform.
  end // note: both ways lead on
  The whistle blows.
end
```

This shows "You board the train." and "The whistle blows." A `--` or a `/* */` after a keyword is an error, and its message shows the comment written with `//`.

### First lines of scenes, functions and defines

After the first line of a scene, a function or a `define`, write `--`. The same goes for the `end` of a function and the `}` of a `define`. After the `end` of a scene, write `//`.

```sparkdown
define character.raffles { -- note: the lead
  name = "Raffles"
} -- note: his friends call him A. J.

function fare() -- note: in coins
  return 3
end -- note: the same every day

scene start -- note: act one
  The fare is {fare()} coins.
end // note: the train leaves

// function old_fare()
//   return 2
// end

/* scene Unused
  Nobody comes here.
end */
```

## 27.3 In Luau code

Inside a function body, a `define` body or a table that runs over lines, every line is Luau code. `--` comments out the rest of its line, and `--[[` and `]]` comment out everything between them:

```sparkdown
define character.bunny {
  -- note: the narrator
  name = "Bunny" -- note: his school nickname
  --[[ avatar = "bunny_face"
  aliases = { "B" } ]]
}

store fares = {
  2, -- note: single
  -- 9,
  4,
  --[[ 7,
  8, ]]
}

function total()
  -- note: add up both fares
  local sum = fares[1] + fares[2] -- note: in coins
  --[[ note: no discount
  sum = sum - 1 ]]
  return sum
end

scene start
  Both tickets cost {total()} coins.
end
```

This shows "Both tickets cost 6 coins."

A `.luau` file is Luau code from its first line to its last, so `--` and `--[[ ]]` are its only markers:

```luau
-- note: shared by every scene
local fare = 3 -- note: in coins
--[[ note: the old price
local fare = 2 ]]
print(fare)
```

### `//` divides

In Luau code, `//` is floor division: `7 // 2` is `3`. A `//` written there as a comment is read as a division by the words after it, so the editor reports something that does not mention comments. `local x = 1 // tweak later` in a function reports that it cannot find a variable named `tweak`, and that `later` is an incomplete statement. When only one word follows, as in `local x = 1 // tweak`, there is only the warning about the variable, and the division fails when the game runs it.

The report offers the quick fix "Comment with `--` (`//` is floor division in Luau code)", which changes the marker for you. Put the cursor on the marked words and press Ctrl+. (Cmd+. on a Mac), or press the lightbulb beside the line. In the web editor it is also a button in the message that opens over the marked words. It is offered when only plain words follow the `//` on its line and the code does not go on from them on the next line, or when the line is a single commented-out entry such as `// size = 2,`. Anywhere else, change the marker by hand, and check that no code follows it on the line, since `--` comments out everything up to the line's end.

Inside `{…}` in a line of text, a `--` comment would take the closing brace with it. Write `--[[ ]]` there, or put the comment after the line.

## 27.4 In a layout or component

The body of a `layout` or a `component` is commented like Luau code: `--` on a line of its own or after an entry, and `--[[ ]]` over a span:

```sparkdown
layout ticket_office {
  -- note: opens at the station
  -- note: closes when the train leaves
  box { -- note: the counter
    text "Tickets" -- note: painted sign
    --[[ note: no timetable yet
    text "Timetable" ]]
  }
}

component coin_badge {
  -- note: one coin
  text "1" -- note: its value
  --[[ note: no picture yet ]]
}
```

`//` and `/* */` are not comments in these bodies. In an expression, such as `if coins // 2 > 1 then` or `#child_gap={coins // 2}`, `//` is floor division, and in a value such as `#src=https://example.com/a.png` it is part of the text. Anywhere else the editor reports it, and offers the quick fix to `--`.

The quick fix is not offered where a `{` or `}` follows on the line, since `--` would comment the brace out too. In `row #child_gap=16 // 2 {`, put braces around a value to compute, `#child_gap={16 // 2}`, or write a note as `--[[ ]]`.
