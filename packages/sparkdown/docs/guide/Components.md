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

A component, a layout and a class cannot share a name; [One name for one
thing](./Layouts.md#one-name-for-one-thing) gives the rule.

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

Quoted text after the component's name is its **first argument**, so
`name_tag "Mia"` means `name_tag("Mia")`, and any `{…}` in it is
read in the caller's scope:

```sparkdown
store hero = "Mia"

component name_tag(name) {
  box.tag {
    text "{name}"
  }
}

layout crew {
  name_tag "{hero}"
}
```

The editor warns when the text has nowhere to go: the component has no
parameter, or parentheses already give the first argument.

An argument the caller leaves out has no value. Ask for it with an `if` before
you show it, because text that reads a parameter with no value is an error:

```sparkdown
component note(title) {
  box.paper {
    if title then
      text.note_title "{title}"
    end
    slot
  }
}

layout desk {
  note {
    text "No title on this one."
  }
}
```

---

## 4.3 Slots

Parameters pass in **values**. To pass in **UI** — children the caller supplies
— use a **slot**. Mark where caller content should land with `slot`, and the
children in the caller's block render there:

```sparkdown
component panel(title) {
  box {
    text.panel_title "{title}"
    slot -- caller's children appear here
  }
}

layout sheet {
  panel("Inventory") {
    text "10 / 20 slots" -- fills the panel's slot
  }
}
```

### Named slots

A component can expose more than one slot by naming them. The caller targets a
named slot with `fill`:

```sparkdown
function sort_bag() end

component panel(title) {
  box {
    text.panel_title "{title}"
    slot -- the default slot
    slot footer -- a named slot
  }
}

layout sheet {
  panel("Inventory") {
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
in the `panel` above. It carries the component's name as a class, so
`style.panel` styles every panel and the body doesn't repeat the name. The name
doesn't change which lines the element takes.

The elements inside the body are parts of the component. Style each by a rule in
the component's style:

```sparkdown
component stat(label, value) {
  row #child_gap=8 {
    text.stat_label "{label}"
    text.stat_value "{value}"
  }
}

define style.stat {
  padding = "4px 8px" -- the row
  (>> stat_label) { text_color = "neutral60" }
  (>> stat_value) { text_weight = "bold" }
}

layout sheet {
  stat("Courage", 7)
  stat("Luck", 3)
}
```

A `define style.stat_label { … }` of its own would style nothing, and the editor
warns there and shows the rule to write.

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

An argument in parentheses goes straight after the name, before any class, and
quoted text goes after the classes: `tile("Bag").wide` and `tile.wide "Bag"` are
the same tile.

---

## 4.5 The built-in components

Some components come with the engine. Use them like your own:

| Component   | What it is                                                                    |
| :---------- | :---------------------------------------------------------------------------- |
| `card`      | A panel that sets its children apart from the page                            |
| `badge`     | A small label that marks something, such as a count                           |
| `nav`       | A bar of links, with a `list` for each group of them                          |
| `grid`      | Columns of equal width, side by side                                          |
| `group`     | Controls joined into one bar                                                  |
| `container` | A centred column that keeps its children from growing too wide to read        |
| `prose`     | Longer text                                                                   |
| `hint`      | A short, quiet line of help                                                   |
| `dropdown`  | A button that opens a menu below it; the quoted text is its label             |
| `search`    | A text field for looking something up; the quoted text labels it              |
| `fileinput` | A button that lets the player choose a file; the quoted text labels it        |

```sparkdown
store query = ""

layout library {
  nav {
    list {
      item { link "Home" }
      item {
        dropdown "Theme" {
          list {
            item { link "Light" }
            item { link "Dark" }
          }
        }
      }
    }
  }
  search #placeholder="Find a book" #value={query} @input={ query = event.value }
  card.wide #child_gap=8 {
    row #child_gap=8 #child_align=center {
      h3 "Shelves"
      badge "3"
    }
  }
}
```

Each one is a body with a style of the same name. Change the look with
`override style.card { … }`. To build one your own way, write
`replace component card { … }`: yours starts with **none** of the built-in
`style.card`, so it looks the way you style it.

Next up: [Interactive Widgets](./Widgets.md) — controls the player can operate.
