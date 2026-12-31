# 28. Lists, Tables and Page Elements

Some built-in elements are the parts of a page: lists, tables, headings, quotations, foldouts. A journal, an inventory or a help screen is quicker to build from them than from plain containers, because each one already looks like what it is, and a screen reader announces it as what it is.

In the editor, typing in a `layout` or `component` body offers every built-in element, and hovering over one describes it.

---

## 28.1 The elements

| Element | What it is | HTML tag |
| :-- | :-- | :-- |
| `h1` to `h6` | Headings, from the largest to the smallest | `<h1>` to `<h6>` |
| `paragraph` | A paragraph, with space below it | `<p>` |
| `strong`, `emphasis` | Bold and italic text | `<strong>`, `<em>` |
| `small`, `sub`, `sup` | Fine print, and text set below or above the line | `<small>`, `<sub>`, `<sup>` |
| `code`, `kbd`, `preformatted` | Code, a key to press, and text whose spaces are kept | `<code>`, `<kbd>`, `<pre>` |
| `quote`, `citation` | A quotation, and its source | `<blockquote>`, `<cite>` |
| `divider` | A horizontal line | `<hr>` |
| `list`, `orderedlist`, `item` | A plain list, a numbered list, and an entry of either | `<ul>`, `<ol>`, `<li>` |
| `table` | A table | `<table>` |
| `tablehead`, `tablebody`, `tablefoot` | A table's heading rows, main rows and closing rows | `<thead>`, `<tbody>`, `<tfoot>` |
| `tablerow`, `head`, `cell` | A row, a heading cell and a cell | `<tr>`, `<th>`, `<td>` |
| `foldout` | A part the player opens and closes | `<details>` |
| `article`, `section`, `header`, `footer` | A panel, a part of a page, and the top and bottom of either | the same names |
| `figure`, `picture`, `caption` | A picture with a caption | `<figure>`, `<img>`, `<figcaption>` |
| `form`, `fieldset`, `legend`, `label` | A group of controls, a smaller group, the group's name, and a control's name | the same names |
| `progress` | A progress bar | `<progress>` |
| `modal` | A dialog over the whole screen | `<dialog>` |

The names are one lowercase word each, with no underscore: `tablehead`, not `table_head`. A name the editor does not know makes a [plain container](./Structure.md#names-and-plain-containers), so a misspelt `orderdlist` shows its children with no numbers.

An element's name is also its class, so `override style.tablerow { … }` styles every table row (see [Styling](./StyleProps.md)). The controls the player operates, such as `button`, `input` and `slider`, are in [Interactive Widgets](./Widgets.md).

---

## 28.2 Lists

`list` and `orderedlist` hold `item` elements. An `orderedlist` numbers its items. A `list` shows no marks; add the class `bulleted` for dots:

```sparkdown
layout recipe {
  list.bulleted {
    item "Flour"
    item "Two eggs"
  }
  orderedlist {
    item "Mix them."
    item "Bake for an hour."
  }
}
```

An item can hold other elements in a block instead of quoted text, and a `for` loop can write one item for each entry of a table (see [Control Flow](./ControlFlow.md)).

---

## 28.3 Tables

A `table` holds up to three parts, each holding `tablerow` elements:

- **`tablehead`** has the rows that name the columns. Its cells are `head` elements.
- **`tablebody`** has the main rows. Their cells are `cell` elements.
- **`tablefoot`** has the closing rows, such as a total.

```sparkdown
layout inventory {
  table {
    tablehead {
      tablerow { head "Item"; head "Count" }
    }
    tablebody {
      tablerow { cell "Rope"; cell "2" }
      tablerow { cell "Lamp"; cell "1" }
    }
    tablefoot {
      tablerow { cell "Total"; cell "3" }
    }
  }
}
```

`#colspan=2` on a cell makes it two columns wide. `table.striped` shades every other row of the `tablebody`.

### Wide tables

A table with many columns can be wider than its place on a phone. Put it in a `scroller` as wide as its place, with `#overflow_x="auto"`, and the table scrolls sideways inside it:

```sparkdown
layout scores {
  scroller #width="100%" #overflow_x="auto" {
    table {
      tablebody {
        tablerow { cell "Chapter one"; cell "1200"; cell "Gold" }
      }
    }
  }
}
```

---

## 28.4 Foldouts

A `foldout` hides its children until the player clicks its label. The quoted text is the label:

```sparkdown
layout help {
  foldout "How do I save?" {
    paragraph "The game saves at the start of each chapter."
  }
}
```

`#open=true` starts it open, and `#open={expression}` follows your state.

### Styling the label: `foldoutlabel`

You do not write the label as an element. `foldout "Title"` makes it for you, as the foldout's first child: `<summary class="foldoutlabel">Title</summary>`. A `foldout` with no quoted text gets no `foldoutlabel`, and the player's browser shows a label of its own.

To change how labels look, nest a rule for `foldoutlabel` in `override style.foldout`. For one foldout, nest it in the rule for that foldout, in the style of its layout. `@opened` applies while the foldout is open. The built-in style greys an open foldout's label. A label colour you set applies open and closed; give the open label another under `@opened` if you want one:

```sparkdown
define style.riddle {
  (>> hint_box) {
    (> foldoutlabel) {
      text_color = "sky70"
    }
    (@opened) {
      (> foldoutlabel) {
        text_color = "white"
        text_weight = 700
      }
    }
  }
}

layout riddle {
  foldout.hint_box "Hint" {
    text "Look under the stairs."
  }
}
```

---

## 28.5 Choosing a file: `fileinput`

`fileinput` is a [built-in component](./Components.md#45-the-built-in-components) that lets the player choose a file. It is a button in the style of the game's other buttons, and quoted text labels it:

```sparkdown
layout portrait_picker {
  fileinput "Portrait"
}
```

---

## 28.6 Progress bars

`progress` shows how much of something is done. `#value` is how much, and `#max` is the whole:

```sparkdown
store health = 40

layout hud {
  progress #value={health} #max=100
}
```

Without `#value`, the bar moves from side to side, for a wait of unknown length.

### A bar of your own

When you want something inside the bar, or a fill of your own, build the bar from two containers: a track, and a filled part whose width follows the value.

```sparkdown
store stamina = 60

layout stamina_bar {
  box.stamina_track {
    box.stamina_fill #width="{stamina}%"
  }
}

define style.stamina_bar {
  (>> stamina_track) {
    width = "100%"
    height = "12px"
    corner = "6px"
    background_color = "slate30"
  }
  (>> stamina_fill) {
    height = "100%"
    corner = "6px"
    background_color = "sky60"
  }
}


```
