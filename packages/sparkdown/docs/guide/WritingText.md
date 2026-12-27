# 25. Writing Text to the Screen

To put text into a named element on screen without stopping for a click, write **`(write TARGET text)`** in your story text, and **`(erase TARGET)`** to clear it:

```sparkdown
layout hud {
  location { text }
  day { text }
}

scene start
  -> Beach
end

scene Beach
  [[open hud]]
  (write location Beach)
  (write day Saturday)
  We're at the beach!
  (erase day)
end
```

`TARGET` names a declared layout element that holds text. The text after `TARGET` is story text: it can hold styling marks (`*bold*`, `/italic/`), `<tags>`, `{values}` and nested parentheses.

## No click, and no box change

Unlike `@location: Beach` (which is a story line of its own and waits for a click), `(write location Beach)` and `(erase day)` never spend a click and never open or close a layout:

- Written on lines of their own, they ride on the next line of story text. In the scene above, `location` shows `Beach` and `day` shows `Saturday` while `We're at the beach!` waits for a click.
- Written in the middle of a line, `(write TARGET text)` runs when the line reaches it, using `TARGET`'s own typewriter (`define typewriter.TARGET { ... }`), including its `letter_pause`, `prefix` and `suffix`. The rest of the line waits until the write finishes, and the write never plays the speaker's voice or moves a portrait's mouth.
- A second write to the same target replaces the first.
- `(erase TARGET)` empties `TARGET` without a click. An empty `(write TARGET)` warns and writes nothing; write `(erase TARGET)` instead.
- If `TARGET` does not match any declared element, the editor warns (`write-target`) and the story shows the parentheses as written.
- Inside choice labels (`+ [...]`), `(write ...)` and `(erase ...)` stay literal text rather than running as directives.

```sparkdown
define typewriter.location {
  letter_pause = 0.05
  prefix = "["
  suffix = "]"
}

layout hud {
  location { text }
}

scene start
  [[open hud]]
  Welcome to (write location Harbor) the coast!
end
```

## Keeping or clearing with `#clear`

By default, an element keeps whatever was written to it until another `(write ...)` replaces it or `(erase ...)` clears it. Mark the element **`#clear`** if you want its text to last only for the line that writes to it:

```sparkdown
layout hud {
  location { text }
  hint #clear { text }
}

scene start
  [[open hud]]
  (write location Harbor)
  (write hint Press Space to continue.)
  The fog lifts over the docks.
  A ferry horn sounds in the distance.
end
```

Here `location` keeps `Harbor` on the second line, while `hint` clears when the second line does not write to it.

## Writing before a layout opens

Writing to an element inside a closed layout does not open that layout. The engine remembers the text, and it appears as soon as the layout opens with `[[open ...]]`:

```sparkdown
layout hud {
  location { text }
}

scene start
  (write location Beach)
  The sun comes up.
  [[open hud]]
  The ocean stretches out ahead.
end
```

Written text and erasures are saved with checkpoints and saves, and step back cleanly.

## Binding a variable vs. writing once

You have two ways to put a changing value in a layout element:

1. **Bind the element to a variable** with `text "{current_location}"` inside the layout. The element always follows `current_location`: whenever your script changes the variable, the element updates automatically.
2. **Write with `(write location {current_location})`** from a scene. A write evaluates `{current_location}` once and copies that result into `location`; later changes to the variable do not alter what was already written until you write again.

```sparkdown
store current_location = "Harbor"

layout hud {
  bound_location { text "{current_location}" }
  stamped_location { text }
}

scene start
  [[open hud]]
  (write stamped_location {current_location})
  & current_location = "Pier"
  Now bound_location reads Pier while stamped_location still reads Harbor.
end
```

Use a variable binding for live HUD counters such as health, gold or the current location. Use `(write TARGET text)` for narrative stamps, timed mid-line updates, styled text or labels driven directly by the story beat.

## Bare parentheses `(text)` and the `text` fallback

A bare `(text)` anywhere in story text — alone on a line or inside a sentence, in dialogue, action, headings, titles, transitionals or `@name:` lines — is shorthand for `(write T text)`, where `T` is the `text` entry of `config.interpreter.fallbacks`. The built-in entry is `"parenthetical"`:

```sparkdown
override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "speakerparen" }
}

scene start
  (sighs)
end
```

Where a bare `(text)` goes depends on whether any layout in your project declares an element named `T`:

1. **Typed where written (default):** No built-in layout declares a `parenthetical` element, so by default a bare `(text)` is typed right inside its line's box, under the line's click, by the `parenthetical` typewriter (which has the `dialogue` pace and `prefix = "("`, `suffix = ")"`). It sits inside the line's own typewriter pair wherever it sits in the box, and it does not sound the speaker's voice or move a portrait's mouth.
2. **Written to an element:** When any layout declares an element named `T` (for example `parenthetical #clear { text }` in `layout dialogue`, or setting `text = "speakerparen"`), a bare `(text)` writes to that element instead of adding text to the line's box, with `T`'s typewriter pair typed round it. A dialogue box whose only line is `(sighs)` then writes to `parenthetical` and types no dialogue pair. If a bare `(text)` sits on a line whose layout does not hold `T` while another layout declares it, the editor warns that it is written off screen.

A longhand `(write X ...)` or `(erase X)` whose target `X` no layout declares also falls back to a bare `(text)` and warns (`write-target`), so a thought such as `(write this down.)` still shows as typed. A bare `(text)` after `<!>` shows and writes nothing in the game, while screenplay export prints it as a parenthetical when alone on a dialogue line.

### Literal parentheses

Parentheses stay plain text — never a text directive — in five places:

- Escaped parentheses: `\(` and `\)`, such as `A young man \(age 18\) looks up.`
- Inside a backtick span: `` `(not a directive)` ``
- An unmatched `(` with no closing `)` on its line (a directive ends at its matching `)`, so `(she said (quietly))` is one directive)
- Inside an inserted `{value}`'s text
- Inside a choice label (`+ [Go (quietly) upstairs.]`)

### Recipe: thoughts in blue italics

Restyle the built-in `parenthetical` typewriter so every mid-line thought shows in blue italics while the speech round it keeps its own look and pace:

```sparkdown
define character.MC {
  name = "MC"
}

override typewriter.parenthetical {
  prefix = "<color=blue><i>("
  suffix = ")</i></color>"
}

scene start
  MC: I mean I could just tell her. (Not that she would care.) Anyway, let's go.
end
```

### Recipe: centred, instant parenthetical

To show body parentheticals centred and all at once (the screenplay look), set `prefix`, `suffix` and `letter_pause = 0` on the `parenthetical` typewriter:

```sparkdown
define character.MC {
  name = "MC"
}

override typewriter.parenthetical {
  letter_pause = 0
  prefix = "<align=center>("
  suffix = ")</align>"
}

scene start
  MC:
    (sighs)
    Fine.
end
```

### Sending body parentheticals to their own element

Point `fallbacks.text` at an element your layout declares, such as `speakerparen` or a dedicated `parenthetical #clear { text }` element:

```sparkdown
define character.MC {
  name = "MC"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen", text_cue = "speakerparen" }
}

scene start
  MC:
    (sighs)
    Fine.
end
```

## Speaker cue parentheticals and the `text_cue` fallback

In a speaker cue, `BUNNY (whispering): Hello?` is shorthand for `(write C whispering)`, where `C` is the `text_cue` entry of `config.interpreter.fallbacks`. The built-in entry is `"speakerparen"`:

```sparkdown
define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "speakerparen" }
}

scene start
  BUNNY (whispering): Hello?
end
```

- **Brackets from the typewriter pair:** The built-in `typewriter.speakerparen` has `letter_pause = 0`, `prefix = "("` and `suffix = ")"`, so with the built-in settings `(whispering)` appears at once beside the speaker's name. Changing `prefix` and `suffix` on `typewriter.speakerparen` changes the brackets on every cue parenthetical:

```sparkdown
define character.bunny {
  name = "BUNNY"
}

override typewriter.speakerparen {
  prefix = "["
  suffix = "]"
}

scene start
  BUNNY (whispering): Hello?
end
```

- **Routing to another element:** Point `fallbacks.text_cue` at any declared element (such as `aside`) to write the cue's parenthetical there instead and leave `speakerparen` empty. The target element uses its own typewriter (`typewriter.aside`), whose `prefix` and `suffix` are empty by default, so define `prefix` and `suffix` on that typewriter if you want brackets around the text:

```sparkdown
define character.bunny {
  name = "BUNNY"
}

override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "aside" }
}

define typewriter.aside {
  prefix = "("
  suffix = ")"
}

layout hud {
  aside #clear { text }
}

scene start
  [[open hud]]
  BUNNY (whispering): Hello?
end
```

- **Brackets close before the colon:** A colon inside the brackets is part of the parenthetical when no space follows it, so `BUNNY (at 10:30): Hi.` shows `(at 10:30)` beside the name. With a space after it, as in `BUNNY (note: noon): Hi.`, the line is no cue. Write `\:` to keep such a colon in the parenthetical: `BUNNY (note\: noon): Hi.`
- **Undeclared `text_cue`:** When no layout declares the element `text_cue` names, the cue's parenthetical is typed at the start of the dialogue box, inside the dialogue typewriter's pair, using `text_cue`'s typewriter and without sounding the speaker's voice or moving a portrait's mouth.
- **Sharing one element with body parentheticals:** When `fallbacks.text` and `fallbacks.text_cue` both name `speakerparen`, a body `(beat)` replaces the cue's `(whispering)` in `speakerparen` when the line's typing reaches it, and each shows one pair of brackets from `typewriter.speakerparen`.
- **Carried boxes:** A box carried on with `.. > ..` under the same cue does not re-type the cue's parenthetical; a continuation under a cue with a different parenthetical replaces it.
- **Screenplay export:** The screenplay prints a cue's parenthetical as written, never using a typewriter's `prefix` or `suffix`.

## In the editor

Both the web editor and VS Code assist while writing text directives and typewriter pairs:

- **Element completion:** After `(write ` or `(erase `, the editor offers every element name declared by your project's layouts, screens and components, together with the layout that declares it. Names that belong only to a style class are omitted, and no element list is offered after `\(` or inside a backtick span.
- **Directive and target hover:** Hovering `write` or `erase` explains that the directive adds no click and uses the typewriter named after its target. Hovering a target element name shows the layout that declares it.
- **Bare and cue parenthetical hover:** Hovering a bare `(text)` shows which `fallbacks.text` target it uses and whether that target is written to a declared element or typed where written. Hovering a speaker cue's `(text)` shows the same for `fallbacks.text_cue`.
- **Fallback and typewriter field hover:** Hovering `text` or `text_cue` inside `override config.interpreter { fallbacks = { ... } }`, or `prefix` or `suffix` inside a `typewriter` definition, explains what each field sets.
