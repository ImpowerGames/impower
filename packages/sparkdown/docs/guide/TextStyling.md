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

Write more marks for more strength: `**word**` is `<b=2>`, `///word///` is `<i=3>` and `~~~word~~~` is `<wavy=2>`. A speaking character stresses bold, italic and underlined words, and each extra mark stresses the word more. Wavy and shaky words type more slowly as their strength grows: `<wavy=2>` types at half the speed of `<wavy=1>`.

Marks of different kinds nest: `*/word/*` is bold and italic. Write the star outside, since `/*` starts a comment.

```sparkdown
scene Hallway
  BUNNY: I /told/ you, **don't** touch ___that___ -- -never mind-!
  The door creaks ~~slowly~~ open.
end
```

## 23.2 Where a mark opens and closes

A mark opens a span where no letter or digit stands right before it and the next character is neither a space nor another of the same mark. It closes at the same number of marks with no space before them and no letter or digit after them. Punctuation on either side is fine, inside the marks or outside them: `"*qualms*"`, `*"No money"*`, `/(softly)/`, `/Moonlight/.` and `_BANG_!` are all styled.

These stay as plain text:

- A mark inside a word or a number: `foo_bar`, `Strong-willed`, `50/50`, `5*6`.
- A mark with a space after it: `2 * 3`, `a - b`.
- A run of marks with nothing after it: `***`, `Sign here: _____`.
- Two or more dashes: `--` is a dash and `->` an arrow.
- A single `~` or `:`.

A span ends at the end of its line's text even when no closing mark comes. So `Go *far away` shows `far away` in bold. A span also ends before a `>` or `>>` break, a `\` that starts a new line, an arrow, a `//` comment or a tag at the end of the line:

```sparkdown
scene Hallway
  *Wait > for me*
end
```

`Wait` shows bold. After the break, `for me*` is plain, and its star shows.

A span of one mark does not open inside another of the same mark, so the first closing mark closes it: `*a *b* c*` shows `a *b` in bold and then ` c*`.

To show a mark as itself where it would open a span, write a `\` before it: `:\-)` keeps its dash, `It is \-5 degrees` keeps its minus sign rather than striking through `5 degrees`, and `INT.\/EXT.` keeps its slash. A web address such as `http://example.com` needs one too (`http:\//example.com`), since the `//` there opens an italic span.

## 23.3 Tags

A tag goes in angle brackets, and a closing tag with a `/` ends it: `<b>word</b>`. These tags set how text looks:

| Tag | Shows |
| --- | --- |
| `<b>`, `<b=N>` | bold, stressed with strength N |
| `<i>`, `<i=N>` | italic, stressed with strength N |
| `<u>`, `<u=N>` | underlined, stressed with strength N |
| `<s>` | struck through |
| `<align=center>` | centred |
| `<wavy>`, `<wavy=N>` | wavy, typed N times as slowly |
| `<shaky>`, `<shaky=N>` | shaky, typed N times as slowly |

A bare `<b>`, `<i>` or `<u>` only changes the look: its strength is 0, and a character's voice does not stress it. A bare `<wavy>` or `<shaky>` has strength 1. The strength of `<b>`, `<i>` and `<u>` is a number of at least 0, and that of `<wavy>` and `<shaky>` a number greater than 0. Any other value, such as `<u=abc>` or `<wavy=0>`, is reported as a warning, and the tag takes its bare strength.

A tag lasts until its closing tag, or until its line ends. A line ends at a new line, at a `\` that starts a new line, and at a `>` or `>>` break, so `<b>First > second` shows only `First` in bold, just as writing `<b>First` and `second` on two lines would. The `<speed>`, `<pitch>` and `<wait>` tags end there too ([Joining Lines](./JoiningLines.md) 13.4).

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
| `strikethrough_pitch_scale` | `0` | how far a struck-through word raises the pitch |
| `strikethrough_pause_scale` | `0` | how many letter pauses a struck-through word waits after it |
| `yelled_pitch_scale` | `0.5` | how far a word in capitals raises the pitch |
| `yelled_pause_scale` | `0` | how many letter pauses a word in capitals waits after it |
| `lilt_pause_scale` | `10` | how many letter pauses a word ending in `~`, such as `Hi~`, waits |

A word's pitch rises by its strength times the mark's pitch scale, added up over every mark on the word: `**word**` rises twice as far as `*word*`, and `*/word/*` rises by both. A struck-through word and a word in capitals have strength 1. The pause after a word is the typewriter's `letter_pause` times the largest of the strength times the pause scale among the marks that end there, so `**word**` waits twice as long as `*word*`. A mark with strength 0, such as a bare `<b>`, neither raises the pitch nor pauses.

Set a mark's two scales to 0 in the base typewriter to make it change only the look, everywhere:

```sparkdown
define typewriter with
  bold_pitch_scale = 0
  bold_pause_scale = 0
end
```

A typewriter named after a variant can set its own scales for that variant's lines ([Typing a variant's lines](./Variants.md#typing-a-variants-lines)).

## 23.5 In the screenplay

The screenplay prints bold, italic, underlined, struck-through and centred text from both marks and tags. Wavy and shaky text, and the pacing tags, print as plain text.
