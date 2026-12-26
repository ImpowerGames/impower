# 4. Components

When you find yourself writing the same little cluster of elements over and
over, wrap it in a **component**. A component is a reusable, named piece of UI —
your own element, built from the built-in ones.

---

## 4.1 Defining a component

Use the `component` keyword. Everything between `{` and `}` is the
component's body:

```sparkdown
component divider_line {
  box.line
}
```

Then use it anywhere by name, just like a built-in element:

```sparkdown
replace layout main {
  text "Above"
  divider_line
  text "Below"
}
```

---

## 4.2 Parameters

A component becomes reusable when it takes **parameters** — values the caller
passes in. Declare them in parentheses after the name, and reference them inside
the body like any other value:

```sparkdown
component stat_row(label, value) {
  row.stat {
    text.stat_name "{label}"
    text.amount "{value}"
  }
}
```

> Pick class names of your own (`stat_name`, `amount`, `panel`). A class named
> after something built in, such as `title` or `caption`, also gets what the
> engine gives that name.

Call it with arguments in parentheses:

```sparkdown
store player = { str = 14, agi = 12, hp = 8, max_hp = 10 }

layout sheet {
  column #child_gap=4 {
    stat_row("Strength", player.str)
    stat_row("Agility", player.agi)
    stat_row("Health", "{player.hp}/{player.max_hp}")
  }
}
```

Arguments are evaluated in the **caller's** scope, so they can read the caller's
state (and loop variables). If you pass a reactive value, the component updates
when that value changes:

```sparkdown
for enemy in enemies do
  stat_row(enemy.name, enemy.hp) -- updates as each enemy's hp changes
end
```

---

## 4.3 Slots

Parameters pass in **values**. To pass in **UI** — children the caller supplies
— use a **slot**. Mark where caller content should land with `slot`, and the
children in the caller's block render there:

```sparkdown
component card(title) {
  box {
    text.card_title "{title}"
    slot -- caller's children appear here
  }
}

layout sheet {
  card("Inventory") {
    text "10 / 20 slots" -- fills the card's slot
  }
}
```

### Named slots

A component can expose more than one slot by naming them. The caller targets a
named slot with `fill`:

```sparkdown
function sort_bag() end

component card(title) {
  box {
    text.card_title "{title}"
    slot -- the default slot
    slot footer -- a named slot
  }
}

layout sheet {
  card("Inventory") {
    text "10 / 20 slots" -- unnamed children fill the default slot
    fill footer {
      button "Sort" @click=sort_bag
    }
  }
}
```

- **`slot`** marks the default slot; **`slot <name>`** marks a named one.
- On the caller side, unnamed children in the block fill the default slot;
  **`fill <name> { … }`** targets a named slot.
- The word after `slot` or `fill` on its line is the name, and the line takes
  nothing else before its block: a class, prop, event, text or parenthesised
  value there is ignored, with a warning. To write an element after the default
  slot on one line, put a `;` between them: `box { slot; text "after" }`.
- Slot content is written in the **caller's** scope, so it reads the caller's
  state — not the component's parameters.

---

## 4.4 Classes, props and events on a use

The element a component's body is made of is its **outer element**: the `box`
in the `card` above. It carries the component's name as a class, so
`style.card` styles every card and the body doesn't repeat the name. The name
doesn't change which lines the element takes.

Classes, `#props` and `@events` written where you use a component go to its
outer element, so you can place, size or restyle one use without adding a
parameter for it:

```sparkdown
store opened = 0

component tile(name) {
  box #padding=8 {
    text "{name}"
    slot
  }
}

layout sheet {
  row #child_gap=8 {
    tile("Map")
    tile("Bag").wide #padding=16 @click={ opened = opened + 1 } {
      text "Opened {opened} times"
    }
  }
}
```

The second tile is a `box` with the classes `tile` and `wide`, a padding of 16
and a click handler.

- **Classes add up.** The outer element keeps its own, then takes the
  component's name and the use's.
- **The use's prop wins** when the use and the body set the same one. The body
  keeps the props the use leaves out.
- **Both handlers run** when the use and the body handle the same event: the
  component's own first, then the use's.
- Props and events on a use are read in the **caller's** scope, like arguments,
  and a prop updates when its value changes.
- Every prop goes the same way, including the ones that decide which lines an
  element shows, such as `#variant`, `#speaker` and `#clear`.

When the body starts with an `if` or a `match`, the branch that is showing is
the outer element, and in a `for` each pass is one. When the outer element is
another component, what the use says goes on to that component's outer element.

A body with **several** elements side by side gives each of them the name and
the use's classes, but a prop or an event has no single element to go to. It is
not applied, and the editor warns where it is written. A body that is only a
`slot` has no outer element at all: its props and events get the same warning,
and there is nothing to carry the name or the classes either. When only one
branch of a body is like this, the warning says when the prop or event is lost.
Wrap the body in one element to fix any of them:

```sparkdown
component labelled_bar(label, value) {
  column {
    text "{label}"
    progress #value={value} #max=100
  }
}
```

Quoted text after a component's name isn't shown, and the editor warns about it.
Text is an argument like any other, so pass it in parentheses, straight after
the name and before any class: `tile("Bag").wide`, not `tile.wide "Bag"`.

Next up: [Interactive Widgets](./Widgets.md) — controls the player can operate.
