# 23. Styling Text

Story text takes its look from marks written around words and from tags written in angle brackets. Each mark is a shorthand for a tag, so `*word*` and `<b=1>word</b>` show and sound the same.

## 23.1 The marks

| Write | Shows | The same as |
| --- | --- | --- |
| `*word*` | bold | `<b=1>word</b>` |
| `/word/` | italic | `<i=1>word</i>` |
| `_word_` | underlined | `<u=1>word</u>` |
| `-word-` | struck through | `<s>word</s>` |
| `^word^` | centred | `<align=center>word</align>` |
| `~~word~~` | wavy | `<wavy=1>word</wavy>` |
| `::word::` | shaky | `<shaky=1>word</shaky>` |
| `` `word` `` | exactly as written, with no marks, tags or `{ }` read inside | |

Write more marks for more strength: `**word**` is `<b=2>`, `///word///` is `<i=3>`, `--word--` is `<s=2>` and `~~~word~~~` is `<wavy=2>`. A speaking character stresses bold, italic, underlined and struck-through words, and each extra mark stresses the word more. Wavy and shaky words type more slowly as their strength grows: `<wavy=2>` types at half the speed of `<wavy=1>`. Strikethrough takes one or two dashes. For custom letter-by-letter effects, `<name>text</name>` tags, and changing what `~~` and `::` play on a typewriter, see [Text Effects](./TextEffects.md).

Marks of different kinds nest two deep: `*/word/*` is bold and italic (23.2 says what happens with a third). Write the star outside, since `/*` starts a comment.

```sparkdown
scene Hallway
  BUNNY: I /told/ you, **don't** touch ___that___ -- -never mind-!
  The door creaks ~~slowly~~ open.
end
```

## 23.2 Where a mark opens and closes

A mark opens a span where no letter or digit stands right before it, the next character is neither a space nor another of the same mark, and its closing marks follow later in the same line's text. It closes at the same number of marks with no space before them and no letter or digit after them. Punctuation on either side is fine, inside the marks or outside them: `"*qualms*"`, `*"No money"*`, `/(softly)/`, `/Moonlight/.` and `_BANG_!` are all styled.

A mark that no closing mark follows is plain text, and shows as written: `Go *far away` shows its star. Slashes right after a letter's colon and a dash before a number never open a span, so `Visit http://example.com today.` keeps its slashes and `It is -5 degrees` keeps its minus sign, inside a span too: `//Visit http://example.com today//` is italic and `-It is -5 degrees-` is struck through.

These stay as plain text too:

- A mark inside a word or a number: `foo_bar`, `Strong-willed`, `50/50`, `5*6`, `word--word`.
- Slashes right after a colon that follows a letter or digit, and a dash before a number: `http://`, `-5`, `-.5`. Slashes after a run of colons do open, so `::/word/::` is shaky and italic. To strike a number through, write the tag: `<s>5</s>`.
- A mark with a space after it: `2 * 3`, `a - b`, `a -- b`.
- A run of marks with nothing after it: `***`, `Sign here: _____`.
- Three or more dashes: `---`. `->` is an arrow.
- A single `~` or `:`.

A line's text for a span ends at a `>` or `>>` break, a `\` that starts a new line, an arrow, a `//` comment or a tag at the end of the line. A closing mark after one of these closes nothing:

```sparkdown
scene Hallway
  *Wait > for me*
end
```

Both stars show, on both beats. Write `*Wait* > *for me*` to make both parts bold.

A closing mark closes the nearest opening mark of its kind before it, and only when both have the same number of marks: `*a *b* c*` shows `*a `, then `b` in bold, then ` c*`, and `**a *b* c**` shows `**a `, then `b` in bold, then ` c**`. So a span holds no opening mark of its own kind: write a `\` before one to keep it inside as text, as in `**a \*b c**`.

A span can hold any `{ }`, whatever its code: `*{if won then "yes" else "no"}*` shows `yes` or `no` in bold. Code with a mistake in it can end the span early: in `*a {) > b} c*` the code ends at the `)`, so the bold ends at the `>` after it. Marks around a `{` that nothing closes on its line show as themselves.

A span holds a span of another kind only when that span closes inside it. Where two spans cross, the first to close wins, and the other mark is plain: `*a /b* c/` shows `a /b` in bold and then ` c/`. A span inside another holds no span itself, so in `*/_x_/*` the stars show.

To show marks as themselves where they would open and close a span, write a `\` before the opening one: `\*not bold*` shows both stars.

## 23.3 Tags

A tag goes in angle brackets, and a closing tag with a `/` ends it: `<b>word</b>`. These tags set how text looks:

| Tag | Shows |
| --- | --- |
| `<b>`, `<b=N>` | bold, stressed with strength N |
| `<i>`, `<i=N>` | italic, stressed with strength N |
| `<u>`, `<u=N>` | underlined, stressed with strength N |
| `<s>`, `<s=N>` | struck through, stressed with strength N |
| `<align=center>` | centred |
| `<wavy>`, `<wavy=N>` | wavy, typed N times as slowly |
| `<shaky>`, `<shaky=N>` | shaky, typed N times as slowly |

A bare `<b>`, `<i>` or `<u>` only changes the look: its strength is 0, and a character's voice does not stress it. A bare `<s>`, `<wavy>` or `<shaky>` has strength 1. The strength of `<b>`, `<i>`, `<u>` and `<s>` is a number of at least 0, and that of `<wavy>` and `<shaky>` a number greater than 0. Any other value, such as `<u=abc>` or `<wavy=0>`, is reported as a warning, and the tag takes its bare strength.

Typing `<` in a line or a choice lists every tag, and pointing at a tag or a mark in the editor says what it does and what value it takes.

A tag lasts until its closing tag, or until its line ends. A line ends at a new line, at a `\` that starts a new line, and at a `>` or `>>` break, so `<b>First > second` shows only `First` in bold, just as writing `<b>First` and `second` on two lines would. The `<speed>` and `<pitch>` tags last the same way; `<speed>` is described with `<wait>` in [Joining Lines](./JoiningLines.md) 13.4.

Two tags change the pitch of a speaking character's typing voice, and both end at `</pitch>`:

| Tag | What it does |
| --- | --- |
| `<pitch=N>`, or `<p=N>` with `</p>` | Sets the pitch of the text to N semitones above the voice's usual pitch, or below it when N is negative. |
| `<pitch*=N>` | Multiplies the pitch the line works out for the text by N: the rise and fall of the sentence, and what marks and capital letters add (23.4). |

```sparkdown
define character.BUNNY {
  name = "Bunny"
}

scene start
  BUNNY: I said <pitch*=2>*no*</pitch>, and I meant it.
  BUNNY: <pitch=-3>Lower now,</pitch> and back in my own voice.
  BUNNY: <pitch=4>La, <pitch=7>la, <pitch=11>laaa!
end
```

The first line raises the stressed word twice as far as `*no*` alone does. The second sets a pitch for two words, then returns to the pitch the line works out for itself. The third is a melody: each tag takes over from the one before, and the last lasts to the end of the line.

One pitch tag is in force at a time. A tag inside another replaces it until its own `</pitch>`, and then the outer one is in force again: in `<pitch=4>One <pitch*=2>*two*</pitch> three</pitch>`, `two` has twice its own pitch, not twice 4. `<pitch*=1>` changes nothing, `<pitch*=0>` holds the voice at its usual pitch, and a negative N turns a rise into a fall. On a line no character speaks, `<pitch*=N>` changes nothing, because such a line works out no pitch to multiply. Write `*=` right after `pitch`, with no space before it.

## 23.4 How a voice stresses a mark

When a character speaks, a bold, italic, underlined or struck-through word, and a word in capitals, can raise the voice's pitch and pause after it. The typewriter that types the line sets how much, with a pitch scale and a pause scale for each kind of mark:

| Setting | Default | Sets |
| --- | --- | --- |
| `bold_pitch_scale` | `1` | how far each point of bold strength raises the pitch |
| `bold_pause_scale` | `10` | how many letter pauses each point of bold strength waits after the word |
| `italic_pitch_scale` | `0.5` | how far each point of italic strength raises the pitch |
| `italic_pause_scale` | `10` | how many letter pauses each point of italic strength waits after the word |
| `underline_pitch_scale` | `0.5` | how far each point of underline strength raises the pitch |
| `underline_pause_scale` | `10` | how many letter pauses each point of underline strength waits after the word |
| `strikethrough_pitch_scale` | `0` | how far each point of strikethrough strength raises the pitch |
| `strikethrough_pause_scale` | `0` | how many letter pauses each point of strikethrough strength waits after the word |
| `yelled_pitch_scale` | `0.5` | how far a word in capitals raises the pitch |
| `yelled_pause_scale` | `0` | how many letter pauses a word in capitals waits after it |
| `lilt_pause_scale` | `10` | how many letter pauses a word ending in `~`, such as `Hi~`, waits |

A word's pitch rises by its strength times the mark's pitch scale, added up over every mark on the word: `**word**` rises twice as far as `*word*`, and `*/word/*` rises by both. A word in capitals has strength 1, and a struck-through word has its `<s>`'s strength: 1 for `-word-` and 2 for `--word--`. The pause after a word is the typewriter's `letter_pause` times the largest of the strength times the pause scale among the marks that end there, so `**word**` waits twice as long as `*word*`. A mark with strength 0, such as a bare `<b>`, neither raises the pitch nor pauses.

Set a mark's two scales to 0 in the base typewriter to make it change only the look, everywhere:

```sparkdown
override typewriter {
  bold_pitch_scale = 0
  bold_pause_scale = 0
}
```

A typewriter named after a variant can set its own scales for that variant's lines ([Typing a variant's lines](./Variants.md#typing-a-variants-lines)).

## 23.5 In the screenplay

The screenplay prints bold, italic, underlined, struck-through and centred text from both marks and tags. Wavy and shaky text, and the pacing tags, print as plain text.

## 23.6 Story text in code

A value a script computes shows as it is written. When a line shows `{name}`, a `*`, a `<b>` or a `[[show portrait hero]]` inside `name` is text: it neither styles the line nor shows a picture. The same holds for a string given to `display` and for every quoted string.

To build text with marks, tags and directives in code, write a story-text literal: `@` and a pair of backticks around the text, written as a line is.

```sparkdown
store badge = @`<color=amber_60>*WANTED*</color>`
store reveal = @`[[show portrait bunny]]`

scene start
  The poster reads {badge}.
  The room {reveal}spins.
end
```

The editor colours and checks a literal's text as it does a line's: an unknown tag or a missing picture in it is reported, and the pictures and sounds it names load with the scene that shows it. A `{ }` inside it shows a value, written as it is. A literal is one line's text, so `>`, `>>` and `->` inside it are text, and a backtick ends it; write `` \` `` for a backtick.

A literal joins with `..`, `table.concat` and `:concat`, with strings and numbers too, into another literal's text. Two literals are equal when they show the same text with the same marks and tags, and a literal is never equal to a string or a table. `#` counts the characters it shows, and `tostring`, `string.format("%s", …)` and a quoted string's `{ }` give the text it shows. Functions that work on a string's characters, such as `string.upper`, take a string: pass `tostring(x)`.

A character's `name` can be a literal, and a cue that spells the name it shows finds that character. A literal in a `define` holds text, marks and tags but no directive, since a define's values show wherever they are used; write the directive on the line:

```sparkdown
define character.mia {
  name = @`<color=red>MIA</color>`
}
```

A literal also styles a layout's `text {x}`, and a stored literal is kept in a save.
