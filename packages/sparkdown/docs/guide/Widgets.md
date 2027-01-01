# 5. Interactive Widgets

Some elements are **controls** the player operates: buttons, text fields,
sliders, checkboxes, selects. They ship with default styling and behavior;
your job is wiring them to your state.

---

## 5.1 How binding works

Sparkle binding is **one-way** by design: a `#value` (or `#checked`) prop makes
the control **follow** your state. When the state changes, the control updates.

```sparkdown
input #value={player.name} -- the field always shows player.name
```

To send the player's input **back** into your state, add an event handler that
reads the `event` payload. This keeps the flow explicit — data goes out through
`#value`, and comes back through `@input` / `@change`:

```sparkdown
input #value={player.name} @input={ player.name = event.value }
```

The `event` payload carries `event.value`, `event.checked`, and `event.key`,
depending on the control.

A widget's quoted content, when given, is its **label**: `slider "Master Volume"`
labels the slider.

A labelled widget's classes and style props act on the whole widget, label and control together, so `slider.concealed "Master Volume"` with `(&.concealed) { displayed = false }` in `override style.slider` hides both. Attribute props such as `#value`, `#min` and `#checked`, and events, belong to the control. To style the control alone, nest the rule under `> control` in the style.

---

## 5.2 Button & link

Text plus a `@click`:

```sparkdown
button "Save" @click=save
link "Back" @click=go_back
```

Buttons ship with a filled, rounded default style; links are underlined.
Restyle either with classes (`button.primary`), inline props, or an
`override` of the built-in style. What you set wins in every state:

```sparkdown
override style.button {
  background_color = "black"
}
```

This button stays black while it is hovered, pressed or focused. A faint tint of
its text colour, drawn over its background or picture, shows those states. See
[What you set wins](./StyleProps.md#what-you-set-wins) and
[The hover and pressed tint](./StyleProps.md#the-hover-and-pressed-tint).

---

## 5.3 Text field

`input` shows a value and writes it back on `@input`:

```sparkdown
input #value={hero_name} #placeholder="Name your hero" @input={ hero_name = event.value }
```

- `#value` — the current text (one-way).
- `#placeholder` — hint text shown when empty.
- `@input` — fires on each keystroke; `event.value` is the new text.

---

## 5.4 Slider

A range control. Bind `#value`, and set the range with `#min` / `#max`:

```sparkdown
slider #value={volume} #min=0 #max=100 @input={ volume = event.value }
```

- `event.value` is numeric, so your state stays a number.
- The filled portion of the track follows the value automatically.

---

## 5.5 Checkbox

A boolean toggle. Bind `#checked`, and write back on `@change`:

```sparkdown
checkbox #checked={music_muted} @change={ music_muted = event.checked }
```

`event.checked` is `true` / `false`.

---

## 5.6 Select

A `select` holds `option` children in its block and binds the selected value.
It writes back on `@change`:

```sparkdown
select #value={difficulty} @change={ difficulty = event.value } {
  option "Easy" #value="easy"
  option "Normal" #value="normal"
  option "Hard" #value="hard"
}
```

- Each `option` has text content and an optional `#value` (it defaults to the
  option's text).
- The `select` shows whichever option matches the bound `#value`.

To open a menu of links or buttons instead, use the built-in component `dropdown`
(see [The built-in components](./Components.md#45-the-built-in-components)). It
takes no `option`: writing one directly in it is an error.

---

## 5.7 A settings panel, end to end

```sparkdown
store volume = 80
store music_muted = false
store difficulty = "normal"

function go_back() end

function save_settings() end

layout settings {
  column #child_gap=16 {
    text.headline "Settings"

    slider "Master Volume" #min=0 #max=100 #value={volume} @input={ volume = event.value }
    checkbox "Mute Music" #checked={music_muted} @change={ music_muted = event.checked }

    select #value={difficulty} @change={ difficulty = event.value } {
      option "Easy" #value="easy"
      option "Normal" #value="normal"
      option "Hard" #value="hard"
    }

    row #child_gap=16 #child_justify=space-between {
      button "Back" @click=go_back
      button "Apply" @click=save_settings
    }
  }
}
```

Next up: [Layouts & Navigation](./Layouts.md) — moving between full-screen layouts.
