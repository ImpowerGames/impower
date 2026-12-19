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
