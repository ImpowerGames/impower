# 27. Comments

A comment is a note to yourself that the game never shows. `//` starts a comment that runs to the end of its line, and `/*` and `*/` make a comment of everything between them, on every line of a script, of its title page and of a `.sdm` file.

Press Ctrl+/ (Cmd+/ on a Mac) in the web editor or in VS Code to comment out the lines you have selected. Press it again to bring them back.

## 27.1 Where a comment goes

A `//` needs no space after it. A `/* */` comment can stand inside a line or run over several, and it ends at the first `*/`. In story text, a tag and the title page it takes the spaces before it along, so `The /* note */Fare` reads "TheFare".

```sparkdown
---
title: The Fare // note: working title
---

// note: every line below holds a comment
store coins = 9 // note: the fare

define character.RAFFLES { // note: the lead
  name = "Raffles" // note: shown above his lines
}

function half(n) // note: rounds down
  /* note: a comment
     over two lines */
  return n \ 2
end

scene start // note: act one
  & coins \= 2 // note: now 4
  if coins > 3 then // note: enough for a ticket
    You have {half(coins) /* note: a pair each */} tickets. // note: play the chime
  end // note: both ways lead on
  The door /* note: oak */ is locked. # creak // note: after a tag
  RAFFLES: // note: to himself
    I have the key.
  /* note: these lines wait for the art
  A rat runs past.
  */
end
```

This shows "You have 2 tickets.", "The door is locked." and "I have the key." from Raffles. A comment after a cue, or after a mark such as `$:`, does not keep the lines under it from being that cue's lines.

A layout and a component take the same two forms:

```sparkdown
layout ticket_office { // note: opens at the station
  // note: closes when the train leaves
  box {
    text "Tickets" // note: painted sign
    /* note: no timetable yet
    text "Timetable" */
  }
}

component coin_badge {
  text "1" // note: its value
}
```

So does a `.sdm` file:

```luau
//!strict
// note: shared by every scene
local fare = 3 // note: in coins
/* note: the old price
local fare = 2 */
print(fare)
```

`//!strict`, `//!nonstrict` or `//!nocheck` on a `.sdm` file's first line sets how strictly its types are checked.

Inside `{…}` in a line of text, a `//` comment takes the closing brace with it. Write `/* */` there, or put the comment after the line. In the same way, a `//` in an alternator written on one line takes its other arms and its close, so use `/* */` there too.

A `/*` with no `*/` after it takes the rest of the script, and the editor reports it.

## 27.2 Showing two slashes

`//` and `/*` are text inside quotes, in a long string such as `[[ … ]]`, in a pattern such as `@/a\//` and between backticks. In a line of story text, in a tag and on the title page, a `\` before the slashes shows them too, and a tag keeps the backticks in its text:

```sparkdown
scene start
  Read `http://example.com/fares` first.
  Or open http:\//example.com/fares.
  She stopped -- and turned.
end
```

This shows both links whole. `--` in story text is a dash, and the player sees it.

## 27.3 Dividing and rounding down

`\` divides two numbers and rounds the answer down, so `7 \ 2` is `3`. `coins \= 2` divides `coins` in place.

## 27.4 Slashes that are easy to miss

Each of these is a comment, and nothing says so:

- `n // 2` in code is `n` and a comment. Luau code that divides with `//` needs `\` instead.
- `//note`, with no space, is a comment in a line of story text.
- A link written straight into a line of story text or into a `# tag` ends at its `//`. Put it in backticks, or write `\` before the slashes.
- `//word//` and `///word///` are comments. Italics are `/word/`.
- A link in a layout's attribute, as in `#src=https://example.com/a.png`, ends at its `//`. Put the value in quotes.
- On the title page, a `//` ends the value.
- In `f(a // b)` the comment takes the `)`, so the editor reports a missing `)`.
- After `until`, `match` or `plural`, `gold//2` is the value `gold` and a comment.
- In a menu option such as `* Take .. cycle |a // note|b .. now`, the comment takes the arm `b` and the `now`, and the option reads `Take a`.
