# 1. Introduction

**Sparkle UI** is how you build your game's interface in Sparkdown — the same language you're already writing your story in. You declare what the UI looks like, and the engine keeps it in sync with your game state.

---

## A quick look

```sparkdown
scene start
  A storm rolls in. You have {hp} health.
end

store hp = 0

replace layout main {
  column #child_gap=12 {
    text "Health: {hp}"
    row #child_gap=8 {
      button "- Damage" @click={ hp = hp - 1 }
      button "+ Heal" @click={ hp = hp + 1 }
    }
  }
}
```

Here's what each piece does:

- **The story** starts in the scene named `start`, and its lines run in order.
- **State** lives in a `store` variable — here, `hp` starts at `0`.
- **Layouts** hold a tree of UI. A layout named `main` shows automatically. Sparkdown comes with one, so you write `replace` in front to put yours in its place; a layout with a new name needs no `replace`.
- **Elements** (`text`, `button`) build the parts; **layout classes** (`row`, `column`) arrange them.
- **Blocks** (`{ … }`) hold an element's children: the buttons sit in the `row`, and the `row` sits in the `column`.
- **Props** (like `#child_gap=12`) fine-tune spacing, size, and style.
- **Interpolation** (`{hp}`) drops a live value straight into your UI.
- **Events** (like `@click`) run code when the player interacts.

It's **reactive by default**: change `hp` — from a button, from your story logic, from anywhere — and every `{hp}` on screen updates itself. No redraw calls, no wiring.

As your UI grows, you'll add **classes** for styling, **components** for reuse,
and **`if` / `for` / `match`** to show and hide UI as state changes — all covered
in the pages ahead.

While you write, the Game Preview can show what an autocomplete suggestion would do before you accept it; see [Previewing Suggestions](./SuggestionPreview.md).

Next up: [Basic Concepts](./Structure.md) — layouts, elements, blocks, classes, content, props, and events.
