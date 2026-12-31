# Portrait morphs

A portrait drawn with layers already has its states: eyes open and eyes closed, a mouth open and shut, a door ajar and a door closed. [Character Portraits](./Portraits.md) shows how the script chooses one. A `morph` makes the portrait move between them on its own: the drawings of one state bend, fade or scale into the drawings of the next. Wherever a morph is not moving its portrait it holds it in its rest, the state its last pose shows unless the morph names another. A morph that stops after a set number of plays holds the pose its final play ends on: the last pose with the default `direction = "normal"`, the first with `reverse`, and for the alternating directions whichever end the final play reaches.

A morph knows nothing about eyes. It drives whatever attribute groups its keyframes name, on every portrait that has those groups. A morph marked `trigger = "change"` drives the groups whose state a directive changes, and its keyframes, when it has them, name which of those changes it plays on ([Playing on a change](#playing-on-a-change)). This chapter uses a blink as its worked example because it is the most common use, but the same rules serve a mouth, a flickering lamp or a curtain.

The chapter covers what the art needs, how to declare the morph, how it chooses portraits, how it times its plays, and how to read its warnings and errors.

## A first morph

Mia's eyes are drawn twice, once open and once closed, as [Character Portraits](./Portraits.md) describes:

```
eyelash_left eyes.closed
eyelash_left eyes.open default
eyelash_right eyes.closed
eyelash_right eyes.open default
```

This morph closes them and opens them again:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (0%) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (100%) {
      eyes {
        state = "open"
      }
    }
  }
}
```

That is all the script needs. Every portrait with an `eyes` group that draws `open` and `closed` now blinks once when it appears and then rests with its eyes open, except a look whose eyes are closed. Nothing in a scene has to mention the morph: `[[mia]]` and `[[mia:happy]]` both play it.

Reading it:

- `define morph.blink { … }` declares a morph named `blink`. Like a style or an animation, it is written at a script's top level.
- `keyframes` lists the poses. Each pose names a group as a container, `eyes { … }`, and the `state` it shows there. The last pose, `open`, is where the morph rests.
- `method = "bend"` says how a drawing changes shape into its counterpart. The methods are described below; a morph that changes shapes has to name one.
- `unless = "eyes.closed"` keeps the morph off a look whose eyes are closed, such as `[[mia:eyes.closed]]` or a face drawn with `eyes.closed:default`, so a sleeping face stays asleep. Without it the blink plays there too and rests the eyes open ([Which portraits a morph plays on](#which-portraits-a-morph-plays-on)).

The drawings that change are found from the artwork, by their labels: the open `eyelash_left` becomes the closed `eyelash_left`, and the open `eyelash_right` becomes the closed `eyelash_right`.

## Preparing the art

A morph pairs drawings by their labels, so the art has to be labelled with that in mind. A drawing program that exports one SVG per portrait, with layer names in `data-name`, is the starting point ([Drawing programs](./Portraits.md#drawing-programs)). Expect to edit the drawing: a portrait drawn only to be looked at rarely qualifies unchanged.

### Matching labels

The label is the first word of a layer's name, when that word holds no dot: `eyelash_left` in `eyelash_left eyes.open default`. A drawing whose layer has no label of its own takes the label of the nearest labelled layer around it. A drawing with no label anywhere above it never pairs.

Give the drawing that changes the same nonempty label in each state. `eyelash_left eyes.open` and `eyelash_left eyes.closed` pair. `lash_left eyes.open` and `lid_left eyes.closed` do not, and each leaves or arrives by itself through the morph's `fallback` instead, a fade unless the morph sets another.

Each drawn element is one pairing unit. When a label holds one drawing in one state, every drawing of that label in the other state pairs with it. When it holds the same number of drawings in both states, they pair by position: the two drawings nearest each other pair first, then the nearest of the rest, and so on, so the top lash becomes the top lash whatever order the elements are in. Drawings at equal distances pair in the order they are drawn, so the same art always moves the same way. A label with different numbers of drawings in the two states, more than one on each side, does not pair at all: each of its drawings uses the fallback, with a warning on the artwork. A shape split across several elements pairs element by element.

### Two open lashes, one closed lash

An open eye is often drawn with a top lash and a bottom lash, while the closed eye is one line. Give both open lashes the label of the closed lash:

```
eyelash_right eyes.closed
eyelash_right eyes.open default
eyelash_right eyes.open default
```

Both open drawings then move onto the one closed drawing. Two drawings sharing one destination give two moving edges, which meet at the closed line. They do not make a single opening out of three drawings.

A side label is what keeps the left lashes from pairing with the right ones. Repeat the side in every label that belongs to it.

### Drawings that should not pair

A drawing with no counterpart in the other state is valid. It uses the morph's `fallback`, a fade by default, and nothing is reported. Leaving the shine on an open eye unpaired, so it fades away as the eye closes, is a deliberate choice.

### The eyeball under the lids

As lashes close, the eyeball between them has to disappear with them. The morph does that with a clip, which is described below; the art has to give it something to clip.

- Draw the eyeball whole, as if the lids were not there, rather than cut to the open eye's outline. A clip shows less of a drawing, never more.
- Keep any mask the artist drew. The morph's clip is applied on top of it, and the two intersect.
- Label each side's pieces separately, so a clip can name them: the reference project below uses `eyeball_white_left`, `eyeball_shadow_left` and `pupil_left`, and the same with `_right`.

### Art the morph can read

The morph reads the artwork's own markup, so some export settings stop it. An artwork the morph cannot read safely shows without the morph, still, with an error on the artwork file:

- A style sheet: a `<style>` or `<link>` element anywhere in the file, even an empty one or one whose rules touch nothing, an `<?xml-stylesheet ?>` instruction, or a `<!DOCTYPE>` with an internal subset in square brackets. Export styling as inline `style` attributes or presentation attributes, which are read.
- An inline `style` the morph cannot read safely: one using `all`, `var()`, comments, escapes, character references or strings, anything outside plain ASCII, a `!` other than `!important`, or an opacity that is not a number or a percentage.
- A `transform` attribute the morph cannot read: the six SVG transform functions with plain numbers are read, separated by spaces, tabs, line breaks or commas.

A single shape the morph cannot follow fades instead of moving, with a warning naming its layer, while the rest of the portrait still moves: a shape whose geometry is set in units or styles the morph cannot read exactly, such as `cx="50%"`, `r="1em"` or a `d` or `r` set in its `style`, and a shape moved by a transform the morph cannot follow, such as a CSS `transform` or `rotate` in its `style`, or a `transform-origin` attribute, on the shape or a layer around it.

## Declaring a morph

A morph's body has these parts. Each is optional except `keyframes`, and `method` wherever shapes morph. A morph marked `trigger = "change"` needs no `keyframes`, and its keyframes hold only `from` and `to` ([Playing on a change](#playing-on-a-change)).

```sparkdown
define morph.blink {
  blend = "morph"
  method = "bend"
  fallback = "fade"
  unless = "eyes.closed"

  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }

  timing {
    duration = 0.25
    iterations = "infinite"
    iteration_delay_min = 2
    iteration_delay_max = 6
  }
}
```

The editor completes the field names in each block and shows what each one does when you hover over it.

### Keyframes and states

A pose can be placed in several ways:

- By percentage, `(50%) { … }`, or with `(from)` for `(0%)` and `(to)` for `(100%)`.
- As an entry with an `offset` from 0 to 1: `{ offset = 0.5, eyes { state = "closed" } }`.
- As entries with no position at all, `{ … }`. The first sits at 0, the last at 1, and the ones between are spaced evenly between their nearest placed neighbours.

The poses can be written on one line each:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
```

A `state` is always the name of an option, never a variable or a number, so `state = "closed"`, `state = "01"` and `state = "open_wide"` are each read as written. It may also be qualified with its group, `state = "eyes.closed"`, the way a script line writes it. The qualifier has to be the container's own group: `state = "mouth.closed"` inside `eyes { … }` is an error. After you type `eyes.`, the editor completes the states the project's portraits draw.

Every group the morph drives needs its `state` in the first pose; a morph whose group first appears in a later pose is an error and plays nowhere. Each group rests in the state of the last pose that names it, or in the state the morph's `rest` gives it ([Where a morph rests](#where-a-morph-rests)). A morph whose first and last poses are both its rest comes back to rest seamlessly whichever direction it plays in; between the rest and a first or last pose that differs, the portrait cuts, whatever the morph's `blend`. As in CSS keyframes, a group whose first pose sits after `0%`, or whose last pose sits before `100%`, holds the morph's rest there.

In a pose, `offset` is always the position. A portrait group or layer named `offset` cannot be posed, so give it another name in the artwork.

States match exactly ([The naming rules](./Portraits.md#the-naming-rules)): a morph whose poses name `open` shows the `open` drawings, and `open_wide` is a state of its own. A folder that draws only `open_wide` does not fit a morph that names `open`.

### How shapes change

`blend` says what happens between poses, for every drawing that changes:

| `blend` | Between poses |
| --- | --- |
| `morph` | Each paired drawing changes shape into its counterpart, by the `method`. The default. |
| `fade` | The leaving drawing fades out while the arriving one fades in. |
| `cut` | The leaving drawing holds until the pose is reached, then the arriving one shows. |
| `scale` | The leaving drawing shrinks to nothing while the arriving one grows from nothing. |

`method` says how a pair morphs, and has to be written wherever `blend = "morph"` applies:

| `method` | Use it for |
| --- | --- |
| `match` | Two drawings made of the same points in the same order, such as a shape and an edited copy of it. When the `easing` goes above 1 or below 0, the shape carries on past its end drawing, each point along the straight line between its two positions. |
| `bend` | A thin shape with two pointed ends, such as a lash, a brow or a mouth line. It bends while its ends keep their shape. |
| `trace` | Any closed shape, when nothing simpler fits. |

`fallback` says what happens to a drawing under `blend = "morph"` that has no counterpart, or whose pair the method cannot morph: `fade` (the default), `cut` or `scale`. A method that cannot morph a pair it was asked to is reported on the artwork, and that pair uses the fallback, so the portrait still moves.

### Per-layer settings

`layers` changes those settings for the drawings of one label:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  layers {
    creases {
      fallback = "scale"
    }
    shine {
      blend = "fade"
    }
  }

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
```

Each field is taken from the nearest setting: the label's own, else the morph's. A label under `layers` may set `blend`, `method`, `fallback`, `depth`, `spread` and `partner`. A label that morphs under a morph whose `blend` is not `morph` needs its own `method`.

Two more settings help art whose drawings overlap. `depth` chooses which pose's layer order a moving drawing keeps between poses: `rest`, the default, keeps the order the still portrait shows, and a state such as `depth = "eyes.closed"` keeps that pose's order. `spread` grows (positive) or shrinks (negative) a drawing's outline by a number of screen pixels while it is between poses, such as `spread = "-1px"`, so an edge that lands on another drawing's outline hides under it.

`spread` grows or shrinks fills only: a drawing that paints a stroke, its own or a `paints` entry's, keeps its own size. Growing also skips a fill that is a pattern or a gradient whose stops differ in opacity, and a `polyline`. A drawing shrinks only when it is a single contour that does not overlap itself and has no `mask` of its own; split a drawing of several contours into one layer per contour. A drawing `spread` skips keeps its own size between poses, with a warning on the artwork.

`partner` names the labels whose drawing a label's drawings take in a pose that draws none of its own. In the reference project the open eyeball shadow has no closed drawing, so it takes the shape of the nearest closed lash and stays there while the eye is closed:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  layers {
    eyeball_shadow_left {
      partner {
        "eyelash_left"
      }
      spread = "-1px"
    }
  }

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
```

`partner` may also list several labels in priority order. In each pose the first listed label that pose draws decides which drawing the label takes, and the label's own name in the list pairs by name at that rank. The reference project lists two lashes for its right shadow, so a look whose right lash is labelled `eyelash_top_right` still gives the shadow a shape, while `eyelash_right` decides wherever a pose draws it:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  layers {
    eyeball_shadow_right {
      partner {
        "eyelash_right"
        "eyelash_top_right"
      }
      spread = "-1px"
    }
  }

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
```

A pose that draws neither the label nor any label its `partner` lists leaves the drawing no shape to take: there it uses its fallback, or holds while the opening moves if a clip targets it, with a warning on the artwork.

### Clips

A `clips` entry cuts an opening from the edges of the drawings its `between` labels name, and shows its `targets` only inside that opening. As the edges move, the opening moves with them:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }

  clips {
    {
      between {
        "eyelash_left"
      }
      targets {
        "eyeball_white_left"
        "eyeball_shadow_left"
        "pupil_left"
      }
    }
    {
      between {
        "eyelash_right"
        "eyelash_top_right"
        "eyelash_bottom_right"
      }
      targets {
        "eyeball_white_right"
        "eyeball_shadow_right"
        "pupil_right"
      }
    }
  }
}
```

The rules for an entry:

- An entry applies to a portrait only when the portrait draws at least one layer labelled as one of its `targets`, in any pose of the groups the morph drives. A portrait that draws none of them, such as a face drawn without separate eyeballs, skips the entry with nothing reported on its artwork and plays the rest of the morph. An entry whose targets a portrait draws keeps every rule below there.
- `between` lists the labels the entry accepts as edges. A portrait uses the ones it draws, so one morph serves a portrait whose two right lashes are both `eyelash_right` and one whose lashes are `eyelash_top_right` and `eyelash_bottom_right`. Listing different labels does not make them counterparts: drawings still pair by their own labels, and distinct labels keep lashes from pairing across each other.
- The edges have to be bend morphs: two moving edges that form the opening. A lone edge, an edge that never moves, three edges sharing their tips, or an edge inside its own target is an error on the artwork, and the morph does not play on that portrait.
- Each entry is its own opening. Give each eye its own entry, naming that side's edges and targets, so one eye's lashes never clip the other eye.
- The opening applies to the targets in the still portrait too, and is laid over any mask the artwork already gives them.
- An entry's `spread` sets how far the opening reaches past its outline, under the edges drawn around it: `1px` by default, `0` for none, and a negative value to pull it inside the edges.
- An opening that closes to nothing, as a closed eye's does, is valid.

A target need not be an eyeball. Any drawing that should show only between two moving edges can be one, such as a shadow inside an opening mouth.

### Colours at a pose

A `paints` entry recolours the drawings of its `targets` labels at one pose: the colour moves in as the pose approaches and away as it leaves. `state` names the pose with its group. The entry's own `when`, unlike the morph's, limits only the entry, to portraits that draw a layer needing another group's state, such as a mask switched on:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }

  paints {
    {
      targets {
        "eyelash_left"
        "eyelash_right"
      }
      state = "eyes.closed"
      when = "mask.on"
      fill = "#c9c9c9"
      span = "40%"
    }
  }
}
```

An entry sets at least one of `fill`, `stroke` and `opacity`. `span` is how much of each neighbouring segment the change takes, `100%` by default.

### A second group in the same poses

A pose can set the state of more than one group. This blink drops the brows to their `down` drawing while the eyes close:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  layers {
    brow_left {
      blend = "fade"
    }
  }

  keyframes {
    (from) {
      eyes { state = "open" }
      brows { state = "up" }
    }
    (50%) {
      eyes { state = "closed" }
      brows { state = "down" }
    }
    (to) {
      eyes { state = "open" }
      brows { state = "up" }
    }
  }
}
```

- Every group a morph drives has its `state` in the first pose. A group whose first `state` comes in a later pose is an error on that `state`, and the morph plays on no portrait until it is fixed.
- Each group moves between the nearest poses that set it, on the same timing as the others, and rests in its own rest: here the eyes rest `open` and the brows `up`.
- A morph plays all of its groups or none. A look one of whose folders cannot show a state the morph names in any group stays as drawn, with a warning, and a `when` or `unless` keeps the whole morph off a look: a morph never moves half a face.
- A drawing belongs to at most one group the morph drives. A layer whose showing depends on two or more of them together, such as a crease drawn only while the eyes are closed and the brows are down, keeps the portrait still with a `mixed-groups` error on the artwork. Draw it under one group.

### Moving layers

A container named after a layer label, rather than a group, moves the drawings with that label. It takes CSS's 2D transform properties and opacity:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) {
      eyes { state = "closed" }
      eyebrows { translate = "0 8px" }
      nose {
        translate = "0 -2px"
        rotate = "2deg"
        transform_origin = "center bottom"
      }
    }
    (to) { eyes { state = "open" } }
  }
}
```

| Property | Value | At rest |
| --- | --- | --- |
| `translate` | One or two lengths, `x y`: `0 8px`, `-2px`, `50% 0`. | `0` |
| `rotate` | One angle: `5deg`, `-0.02turn`, `0`. | `0deg` |
| `scale` | One or two factors, `x y`: `1.1`, `1 0.9`, `95%`. | `1` |
| `transform` | A list of 2D functions with commas between their arguments: `translate()`, `translateX()`, `translateY()`, `scale()`, `scaleX()`, `scaleY()`, `rotate()`, `skew()`, `skewX()`, `skewY()` and `matrix()`, such as `skewX(4deg) translate(0, -1px)`. | `none` |
| `transform_origin` | The point the layer turns and scales around: one or two of `left`, `center`, `right`, `top`, `bottom` and lengths, horizontal first, such as `left top` or `50% 100%`. | `center` |
| `opacity` | From 0 to 1, or a percentage. | `1` |

A length is written in `px`, as a percentage, or as a `calc()` of the two, such as `calc(50% + 2px)`. A bare number other than `0` is an error, since a browser would ignore it. An angle is in `deg`, `rad`, `grad` or `turn`.

`px` are units of the artwork's own coordinates, those of the group the layer sits in, not pixels on the screen. For a layer at the top of the artwork they are the units of its `viewBox`: a portrait 2000 units tall shown 600 pixels tall moves `translate = "0 8px"` about 2.4 pixels on screen. A layer inside a scaled group moves in that group's units. On a portrait made of image files `px` are the picture's own pixels, and a percentage and the origin are of the whole picture ([Moving a layer file](#moving-a-layer-file)).

A percentage is of the moved layer's own box, the bounds of what it draws in that frame: `translate = "0 50%"` moves a layer down by half its own height, and the default origin is the centre of that box. A percentage of an eyebrow's box is not a fraction of the eye's height, so a movement meant to follow the eyes is written in `px` and tuned by looking.

When several properties are set they apply in CSS's order: `translate`, then `rotate`, then `scale`, then `transform`, all about `transform_origin`. Within `transform` the functions apply as written, so `rotate(90deg) translate(10px, 0)` moves along the turned axis while `translate = "10px 0"` with `rotate = "90deg"` moves sideways. A `transform` the artwork already gives the layer stays on it, and the movement is added around it.

Each property moves between the nearest poses that set it. A first or last pose that leaves a property out uses its rest value from the table, so the layer returns to where it is drawn. The movement follows the same progress as the shapes and openings: `easing` applies once to the whole play, so under `steps(3)` the brows step with the lids.

- Every drawing with the label moves, with everything inside it. A label that also appears inside itself moves once, from the outermost.
- A container whose name is both a group and a label can set the group's `state` and move the layers with that label in one place.
- The edges and targets of a clip cannot move: their opening is cut where the artwork draws the edges. A moved layer that draws part of one holds still, with a warning on the artwork. So does a moved layer that a `<use>` or a clip path outside it draws again, since that copy would stay behind.
- 3D is refused where it is written: `rotateX()`, `translate3d()`, `perspective()` and the other 3D functions, a third value of `translate`, `scale` or `transform_origin`, and a rotation axis such as `rotate = "x 30deg"`. Any other field in a container is an unknown field.
- A label no portrait draws is reported on its container. A label only some portraits draw is fine: the others play without moving it, so one morph can move a nose drawn on a mask that only some looks wear.
- Changing a distance or angle prepares nothing again; only which labels move is part of the prepared portrait.

### Building on another morph

`define morph.slow as blink { … }` starts from `blink` and changes what it writes. Here only the timing changes:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}

define morph.slow as blink {
  timing {
    duration = 1
  }
}
```

A problem in the parent is reported where the parent writes it.

## Which portraits a morph plays on

A morph finds its portraits itself; nothing connects them by name. The rules below are for a morph with another trigger; a change morph plays on any portrait a directive shows again with other options, as [Playing on a change](#playing-on-a-change) describes.

- A portrait is considered when it has at least one of the groups the keyframes name. One with none of them, such as a background, is ignored silently.
- It is compatible when it has every one of those groups, and every state the keyframes and `rest` name in them. A portrait missing a group or a state is reported on the morph, naming the portrait and what it lacks.
- Each compatible portrait is then checked as each look the script asks for: the plain portrait, every named look built on it and every script line that selects attributes.

For each look:

- If the morph's `unless` or `when` keeps it off the look, the look shows exactly what the script and the art choose, and nothing is reported.
- Otherwise every visible folder that draws a group the morph drives has to draw each state the keyframes and `rest` name for that group. If one does not, the look is skipped, with a warning on the morph naming the folder and the state it lacks.
- A switch, a group whose only states are `on` and `off`, needs no layer for `off`: a folder that draws `lids.on` fits a morph that goes to `lids.off`, and the `off` pose shows none of the group's `on` layers. An overlay drawn over a base picture is a switch of this kind. `on` still has to be drawn, and a group with named states, such as `eyes.open` and `eyes.closed`, needs a layer for each state the morph names.
- Otherwise the morph plays on the look, whatever the look rests in. `[[mia:eyes.closed]]` blinks, and so does a face whose eyes are marked `eyes.closed:default`, unless the morph keeps itself off them.

A morph that drives several groups plays all of them or none: one skipped group skips the whole look.

### Keeping a morph off a look

`unless` names states that keep the morph off a look, and `when` names states a look needs for the morph to play there. Each is one state written with its group, or a block of several:

```sparkdown
define morph.blink {
  method = "bend"
  unless {
    "eyes.closed"
    "mask.on"
  }

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
}
```

- With `unless`, the morph does not play on a look where any listed state is active.
- With `when`, the morph plays only on a look where every listed state is active.
- A state is active on a look when the script line or a named look chooses it, or failing that the art's `default` does, in any visible folder that draws the group.
- A condition may name a group the morph drives, as the blink's `unless = "eyes.closed"` does, or any other group, such as `mask.on`.
- Conditions are judged on the look as the script and the art give it, before the morph's rest replaces anything.
- A child morph that writes `when` or `unless` replaces its parent's. There is no way to clear an inherited one.
- A state no portrait the morph could play on draws, or a group none of them has, is reported where it is written.

Nothing else keeps a morph off a look. A blink that should leave closed eyes closed writes `unless = "eyes.closed"`; without it a face drawn asleep opens its eyes to blink.

### Where a morph rests

While a morph plays on a look it owns the groups it drives:

- During a play they show its keyframes.
- In a gap between plays, and after the last of a set number of plays, they hold the pose the last play ended on.
- Before the first play, while its `delay` runs, they show the pose that play starts from, so a morph that plays once does not show its end state first.
- When playback is off, with "Show idle animations" off or `iterations = 0`, they show the morph's rest.

Each driven group's rest is the state the morph's `rest` gives it, or else the state of the last pose that names the group. `rest` is a block of group containers, each with a `state`, written like a keyframe's pose:

```sparkdown
define morph.talk_smile {
  blend = "cut"
  when = "mouth.teeth"

  rest {
    mouth { state = "teeth" }
  }

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }
}
```

This morph plays only on looks whose mouth shows its teeth, flaps between `closed` and `open`, and shows the teeth whenever it is not moving.

- A rest state need not appear in the keyframes. Going from the rest into a first pose that differs, and from a last pose that differs back to the rest, is a cut, whatever the morph's `blend`.
- Where a clip cuts the eyes with their lids, a rest state outside the keyframes is cut by the lids that state draws: two lids whose tips meet make the opening, and a single lash on its own closes the eye. If that state draws a clipped eye with no lids around it, or lids that cannot make an opening, the portrait shows that look as drawn, without the morph, and the error names the clip.
- A group the keyframes leave unset at the start or end of a play, because its first pose sits after `0%` or its last before `100%`, holds its rest there.
- `rest` holds group states only. A layer movement field in it, such as `translate`, is an error: a moved layer rests where it is drawn. A group the keyframes do not drive is an error too.

### The look a portrait shows

The look a portrait shows is the script's and the art's choices, except in the groups a playing morph drives, where the morph's rest replaces them. A speech morph plays only on its character's lines, so on any other line its groups show the script's and the art's choices ([Where the mouth rests](#where-the-mouth-rests)). The image shown when hovering over a portrait directive or one of its suggestions shows the directive's own look: its choices and the art's, with each morph that is not a speech morph at rest, and no speech morph, whatever line the directive is shown with. A portrait used as a mask shows the look the line shows, at rest. While the morph is being prepared the line waits, and the portrait appears on the pose its moving drawing shows first.

A script line or named look that chooses a state in a group a playing morph drives, other than the morph's rest, therefore does not show that state. The choice gets a warning naming the morph, the group and the rest shown instead. A speech morph's rest gives no warning, on a script line or a named look, since a speech morph plays only on lines its character speaks and the editor does not decide which line a directive is shown with:

```sparkdown
scene nap
  [[mia:eyes.closed]]
end
```

Under a blink with no `unless`, this warns that `blink` rests `eyes` on `open`. Add `eyes.closed` to the blink's `unless` to keep the blink off such looks, or route them to another morph that rests on the state, with that morph's `when`. A state the art's `default` chooses is not reported.

A group is driven by its name. Renaming a group, `eyes` to `lids` say, takes those portraits out of a blink that drives `eyes`; change the script lines and named looks that select `eyes.closed` to match, or they select a group that no longer exists.

Several morphs can play on one portrait at once, each on its own timing, so a face can blink while its mouth moves. They play together when they drive different groups, move different labels and name different labels in their clips' `between` and `targets`. If any two of them share a group, a moved label or a clip label, none of them plays: the portrait stays still, with a warning that names the morphs and what they share. A drawing whose showing depends on groups that two of the morphs drive, such as a crease conditioned on `eyes.closed` inside a `mouth.open` layer, also keeps the portrait still, with an error on the artwork.

## Timing

Timing is set in `timing { … }`. Every value is optional:

| Field | Default | Meaning |
| --- | --- | --- |
| `trigger` | `appear` | What starts the plays: `appear` when the portrait appears, `speech` while its character speaks ([Talking](#talking)), `change` when the options of a portrait already on screen change ([Playing on a change](#playing-on-a-change)). |
| `sync` | `none` | On a speech morph, `beep` starts each play on one of the character's voice beeps ([Flapping on the beeps](#flapping-on-the-beeps)). |
| `duration` | `0.25` | Seconds one play lasts, at least `0.001` (one millisecond). |
| `delay` | `0` | Seconds before the first play only. Meanwhile the portrait shows the pose that play starts from. |
| `iterations` | `1` | How many plays in all: a whole number, or `infinite`. `0` turns playback off, and the portrait shows the morph's rest. |
| `iteration_delay_min` | none | Shortest quiet time, in seconds, from the end of one play to the start of the next. |
| `iteration_delay_max` | none | Longest such time. |
| `direction` | `normal` | `normal`, `reverse`, `alternate` or `alternate-reverse`, as in CSS. A morph with a set number of plays stops on the pose its final play ends at. |
| `easing` | `ease-out` | The timing curve over a whole play: a CSS name, `cubic-bezier(…)`, `steps(…)` or `linear(…)`. A `cubic-bezier(…)` or `linear(…)` that goes above 1 or below 0 carries `match` pairs past their end drawings; everything else holds its end meanwhile. |
| `frame_rate` | `60` | Frames a second the morph's poses are [drawn at before its line shows](./Portraits.md#how-pictures-are-drawn-before-a-line-shows): a number greater than 0. A short morph needs a high rate to have any pose between its ends; a `0.04`-second morph with `linear` easing has one pose drawn between its ends at `60` and none at `24`. An easing that goes above 1 or below 0 also draws a pose at its peaks and at each of its own stops, whatever the rate, and when memory for drawn poses runs short a morph gets fewer poses than its rate asks for. The screen shows a drawn pose only when one of its frames falls while the morph is near that pose, so a pose this short can be passed over when frames are late. A `steps(…)` easing draws one pose a step instead. |

`iteration_delay_min` and `iteration_delay_max` are written together. Each gap is drawn independently and evenly between them, so a blink with `2` and `6` never settles into a rhythm. Without them, plays follow each other with no gap.

`easing` applies once, to the whole play, not to each segment between poses: `steps(3)` gives the whole blink three visible steps.

An easing that overshoots carries the shapes of `match` pairs past their end drawings and back:

```sparkdown
define morph.rim_out {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
    easing = "cubic-bezier(0.541, 1.65, 0.609, 1.65)"
  }
}
```

A rim that returns to its dialogue shape under this morph swells past that shape and settles back onto it. Past the end of the play a morph continues the segment that reaches its last pose, and before the start the segment that leaves its first; a last pose written before `100%` holds until the end of the play and then carries on the same way. A play whose curve goes above 1 or below 0 always settles on the end drawing when it finishes, even when its last value, such as the `1.2` of `linear(0, 1.5 50%, 1.2)` or the `0.8` of `linear(0, 1.5 50%, 0.8)`, is not that drawing. Pairs morphed with `bend` or `trace`, fades, cuts, scales, colours, gradients, clip openings, `spread` and moved layers hold their end while the easing is past it. A `match` pair whose two drawings are painted in ways the morph cannot blend, such as a gradient and a solid colour, or outlined differently, such as strokes of different widths, carries on only past the end whose paint and outline its moving drawing already shows, and holds the other.

### Playing on a change

A morph marked `trigger = "change"` plays when the options chosen for a portrait already on screen change, so a face bends from one expression into the next instead of cutting:

```sparkdown
define morph.bend {
  method = "match"

  timing {
    trigger = "change"
    duration = 0.08
  }
}

scene gasp
  [[mia:mouth.open]]
  Mia gasps.
  [[mia:mouth.closed]]
  Then she collects herself.
end
```

On the second directive the mouth bends from `open` to `closed` over 0.08 seconds.

- A change morph with no keyframes plays once, from the drawing on screen to the drawing the new options choose, and moves each group whose state changes that no other change morph takes.
- It uses the morph's `method`, `blend`, `fallback`, `layers`, `clips`, `duration`, `delay` and `easing`, as the other triggers do. The pair of drawings is prepared when the change happens, and the play starts once it is ready. Until then, and while its `delay` runs, the portrait keeps the drawing that was on screen. It takes no `iterations`, `direction`, `iteration_delay_min`, `iteration_delay_max` or `replay`.
- It plays only when the same portrait stays on screen and its options change. A named look built on the portrait is the same portrait. Showing a different portrait, or the same options again, plays nothing.
- `when` and `unless` are judged on the new look, as they are for any morph, and each folder that draws a changed group has to draw both of its states.
- A group that another morph playing on the new look drives stays with that morph, and the change morphs move the other changed groups. Two equally specific change morphs for one group's change share it, so neither plays on that group and it cuts to its new drawing, with a warning that names them, while the other changed groups still play.
- A change that comes while another change is still playing on the portrait, and goes back to the drawing that change started from, turns back from the frame on screen when the same morph plays both ways. It picks up the new play at the point that draws that frame, holds the frame while its `delay` runs, and needs no new pair of drawings, so a quick back-and-forth stays continuous however many times the options flip. Under an easing that overshoots, the frame on screen can lie past an end drawing where the new play never goes; the new play then starts from that frame and eases into its own course over its duration, never drawing a shape that neither play draws. This needs that change morph to be the only morph playing on the portrait: with another morph on it, such as a blink, with a different morph playing the way back, and for a change to any other drawing, the change starts from the drawing the interrupted change ends on, and plays to the drawing the new options choose.
- Previewing a line, stepping back, loading a save and the click that finishes a line show the new drawing at once.
- A style can choose a picture's options too, by condition, with [`image`](./StyleProps.md#image). A change morph plays on the changes a style makes as it does on a script line's, so a text box drawn as one layered picture bends between shapes with no directive beside its lines.
- A pair of drawings is checked when it plays. Once a change plays in the game, the editor reports any problem with its pair, such as two drawings the method cannot pair, on the artwork, as it does for the other triggers. The report stays until the script or the artwork changes.

#### Naming the change

Keyframes in a change morph name the change it plays on, so one direction can be quicker than the other and each group can keep its own timing:

```sparkdown
define morph.mouth_open {
  method = "match"
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
  timing {
    trigger = "change"
    duration = 0.04
  }
}

define morph.mouth_close {
  method = "match"
  keyframes {
    (from) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }
  timing {
    trigger = "change"
    duration = 0.08
  }
}

define morph.brows_raise {
  method = "match"
  keyframes {
    (to) { brows { state = "up" } }
  }
  timing {
    trigger = "change"
    duration = 0.2
  }
}
```

A directive that opens the mouth and raises the brows plays `mouth_open` on the mouth over 0.04 seconds and `brows_raise` on the brows over 0.2 seconds, together. Closing the mouth again plays `mouth_close` over 0.08 seconds.

- The keyframes hold a `from` pose, a `to` pose or both. Each pose names one or more groups and the `state` of each.
- The morph plays on a change in which a group it names arrives at its `to` state and leaves its `from` state, where `from` names the group. A pose that is left out matches any state.
- It moves only the groups its keyframes name. Change morphs that name different groups play together on one change, each on its own timing.
- For each changed group the most specific morph plays: one that names both ends, then one that names one end, then one with no keyframes, which moves every changed group that no other change morph takes. A change in a direction no keyframed morph names is played by the morph with no keyframes, or cuts when there is none.
- `when` and `unless` keep their meaning and are judged on the new look.
- A change morph's keyframes hold only `from` and `to`: a pose at a percentage, at an `offset` or with no position is refused. They name states, so a layer movement such as `translate` or `opacity` in them is refused. A group whose `from` and `to` states are the same names no change and is refused.

### Replaying part of a play

A `replay` block gives each play a chance to go back over part of its keyframes before it finishes. It doubles a blink now and then, and it varies a mouth flap's rhythm:

```sparkdown
define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (0%)      { eyes { state = "open" } }
    (33.333%) { eyes { state = "closed" } }
    (100%)    { eyes { state = "open" } }
  }

  timing {
    duration = 0.25
    easing = "steps(3)"
    iterations = "infinite"
    iteration_delay_min = 2
    iteration_delay_max = 6
  }

  replay {
    chance = "12%"
    delay_min = 0.17
    delay_max = 0.35
  }
}
```

About one blink in eight is double. The pause of 0.17 to 0.35 seconds, holding the open pose at `to`, is added to the play's own frames on either side of it: the play's last, half-open frame before it and the replay's first, open frame after it. So the eyes stay fully open for about 0.25 to 0.42 seconds between the two closures.

| Field | Default | Meaning |
| --- | --- | --- |
| `from` | `0%` | The keyframe position a replay resumes from. |
| `to` | `100%` | The keyframe position a play turns back at. |
| `chance` | required | How likely each replay is: a percentage from `0%` to `100%`, or a number from 0 to 1. `0%` never replays. |
| `count` | `1` | The most replays this range makes in one play: a whole number from 1 to 1000. |
| `delay_min` | none | Shortest pause, in seconds, before a replay starts. |
| `delay_max` | none | Longest such pause. |

`from` and `to` are percentages from `0%` to `100%` or numbers from 0 to 1, and `from` is below `to`. `delay_min` and `delay_max` are written together, as `iteration_delay_min` and `iteration_delay_max` are.

- When a play starts, it rolls `chance` up to `count` times and stops at the first roll that fails. With `chance = "50%"` and `count = 2` a play makes no replay half the time, one a quarter of the time and two a quarter of the time. `chance = "100%"` makes exactly `count` replays.
- Each time the play reaches `to` with a replay still to make, it holds the pose at `to` for a pause drawn evenly between `delay_min` and `delay_max` (no pause without them), then continues from `from`. With no replay left it runs on to its end.
- Each play's rolls and each replay's pause are drawn independently of every other play and replay, and a play keeps them however it is watched: scrubbing a preview back and forth shows the same replays at the same moments. A play keeps nothing for each of its replays, so a large `count` takes no more memory than a small one.
- `from` and `to` are the positions the keyframes are written at, whatever the easing. The play reaches `to` at the first moment its eased position is at or past it, and resumes at the first moment its eased position is at or past `from`. `to = "100%"` is the end of the play. Under `steps(3)` a replay of the whole play shows the three frames twice, each for its full time.
- A replay makes its play longer by the time the play took between `from` and `to`, plus its pause. `duration` stays the time of one straight pass, so the morph moves at the speed you tuned.
- Where the poses at `to` and `from` differ, the portrait cuts between them, whatever the morph's `blend`.
- A replay is part of its play: `iterations` counts plays, and the gap before the next play runs from the play's actual end.
- A play that `direction` runs backwards runs the same path backwards: from 100% back to `from`, a cut to `to`, the pause holding `to`, then back from `to` to 0%.
- A child morph's `replay` overrides its parent's field by field, as `timing` does, so `replay { chance = "0%" }` switches an inherited replay off.
- Adding or changing a `replay` prepares nothing again: the portrait's movement is the same, and the morph's plays restart from its rest, as a timing change does.

On a speech morph a replay begins only while the character speaks. This talk morph shows teeth, open, teeth, closed on half its flaps and teeth, open, teeth, open, teeth, closed on the other half:

```sparkdown
define morph.talk {
  blend = "cut"

  keyframes {
    (0%)      { mouth { state = "teeth" } }
    (33.333%) { mouth { state = "open" } }
    (66.667%) { mouth { state = "teeth" } }
    (100%)    { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.35
    easing = "linear"
    iteration_delay_min = 0.10
    iteration_delay_max = 0.233333
  }

  replay {
    from = "0%"
    to = "66.667%"
    chance = "50%"
  }
}
```

The replay goes back from `teeth` to `teeth`, so the jump does not show. A flap lasts 0.35 seconds without a replay and about 0.58 seconds with one. When the flap reaches `to` after the speech has stopped, the replay is skipped and the flap runs on to `closed`, so no replay starts after the line's last voiced letter. A flap in progress still always finishes. With `sync = "beep"` a flap that replays lasts longer, so it skips the beeps that land during it.

#### Several ranges

A morph with more poses can have more than one stretch worth repeating, each with its own chance. Write each range as a `{ … }` entry inside `replay`, with the same fields and defaults as a single block. In this talk morph `wide` is a mouth state the art draws:

```sparkdown
define morph.talk {
  blend = "cut"

  keyframes {
    (0%)   { mouth { state = "mouth.teeth" } }
    (20%)  { mouth { state = "mouth.open" } }
    (40%)  { mouth { state = "mouth.teeth" } }
    (60%)  { mouth { state = "mouth.wide" } }
    (80%)  { mouth { state = "mouth.teeth" } }
    (100%) { mouth { state = "mouth.closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.5
    easing = "linear"
  }

  replay {
    { from = "0%", to = "40%", chance = "50%" }
    { from = "40%", to = "80%", chance = "25%", count = 2 }
  }
}
```

Half the flaps repeat the small teeth, open, teeth flap once, and a quarter repeat the wide one up to twice.

- When a play starts, each entry rolls its own chance up to its own `count`, and each of its replays draws its own pause. Each time the play reaches an entry's `to` with one of that entry's replays still to make, it pauses and goes back to that entry's `from`.
- An entry's `count` covers the whole play. When another entry carries the play back over an entry's stretch, that entry makes no more replays than it has left, so a play makes at most the total of its entries' counts.
- When two entries turn back at the same position, the one written first makes all of its replays before the next makes any.
- Ranges may overlap, sit one inside another, or repeat.
- A `replay` holding one entry plays exactly as the same fields written directly in the block.
- A block holds either fields or entries. Writing both in one block is an error, and so is anything in it that is neither a field nor a `{ … }` entry.
- A child morph's list of entries replaces its parent's `replay`, and a child's single block replaces a parent's list. Only a single block over a single block overrides field by field.

## Talking

A morph marked `trigger = "speech"` plays while its portrait's character speaks, so a mouth flaps through a line and rests between lines. This script gives Raffles three ways of talking and blinks his eyes throughout:

```sparkdown
define character.raffles {
  name = "RAFFLES"
}

define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }

  timing {
    iterations = "infinite"
    iteration_delay_min = 2
    iteration_delay_max = 6
  }
}

define morph.talk {
  blend = "cut"
  default = true
  unless = "mouth.teeth"

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.16
    iteration_delay_min = 0
    iteration_delay_max = 0.08
  }
}

define morph.talk_gritted as talk {
  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "teeth" } }
    (to) { mouth { state = "closed" } }
  }
}

define morph.talk_smile {
  blend = "cut"
  when = "mouth.teeth"

  rest {
    mouth { state = "teeth" }
  }

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.16
  }
}

scene start
  RAFFLES:
    [[raffles@confident]]
    Yes yes, I'm fine...

  RAFFLES:
    [[raffles@confident morph talk_gritted]]
    I said I'm fine.

  RAFFLES:
    [[raffles@happy:mouth.teeth]]
    ((play voice raffles_laugh))
    Anyway!

  RAFFLES (V.O.):
    [[raffles@confident:mouth.closed morph none]]
    He was not fine.

  [[raffles@confident:mouth.open]]
  Raffles stared at the door, mouth open.
end
```

The first line flaps between `open` and `closed` and rests closed. The second flaps between `teeth` and `closed` and rests closed. On the third the mouth shows its teeth, so `talk` keeps off the look and `talk_smile` flaps between `open` and `closed` for as long as the laugh plays, then rests on the teeth. The fourth plays no speech morph, so the line's own closed mouth shows. The fifth is narration, which Raffles does not speak, so no speech morph plays on his portrait and the open mouth it chooses shows. The blink plays on every line, since it drives `eyes` and the talking drives `mouth`.

### Marking a speech morph

`trigger = "speech"`, in `timing`, marks the morph. On a speech morph:

- `duration`, `easing` and `direction` shape each play as on any morph, and `iteration_delay_min` and `iteration_delay_max` set the gap between plays, with no gap when they are absent.
- `delay` and `iterations` are errors, on the field, since speech decides when the plays start and how many there are. A child morph that inherits either from its parent is reported where it names the parent.
- `sync = "beep"` starts each play on a voice beep instead of playing again and again ([Flapping on the beeps](#flapping-on-the-beeps)). `sync = "none"`, the default, is written to switch a parent's `sync = "beep"` back. `sync` on a morph that is not a speech morph is an error on the field.
- `when`, `unless` and `rest` work as on every morph ([Which portraits a morph plays on](#which-portraits-a-morph-plays-on), [Where a morph rests](#where-a-morph-rests)).

Changing `trigger` or `sync` changes only when the morph plays, so the portrait's movement is not prepared again.

### Who is speaking

A line's cue names its character the way the rest of the story does: by the define's own name or its `name` field, so `RAFFLES:` names `raffles` above. A cue with no `define character.NAME { … }` behind it names nobody, and narration names nobody, so no mouth moves for them.

A character who speaks under another name lists it in `aliases`:

```sparkdown
define character.raffles {
  name = "RAFFLES"
  aliases = { "STRANGER", "STRANGER?" }
}

scene doorway
  STRANGER? (O.S.):
    Bunny--?
end
```

A cue that is one of a character's aliases names that character, so `STRANGER? (O.S.):` is Raffles speaking: his portraits flap and the line uses his voice, while the name box shows `STRANGER?` as written. An alias matches the cue's name exactly, case and punctuation included, and the parenthetical and the variant are not part of it. Several characters may list the same alias, such as `???`; a cue that is an alias of more than one character names nobody, with a warning that names the characters. An empty alias, an alias listed twice, and an alias that is the character's own name or define name or another character's are errors on the alias.

A cue says who speaks under a shared name, or under any name at all, by ending its name with `as` and the character's define name:

```sparkdown
define character.raffles {
  name = "RAFFLES"
  aliases = { "???" }
}

define character.bunny {
  name = "BUNNY"
  aliases = { "???" }
}

scene reunion
  ??? as raffles:
    You don't remember me?

  ??? as bunny (O.S.) [<]:
    It can't be.

  BUNNY as raffles:
    I can do his voice, you know.
end
```

The text before `as` is the name the box shows, and the word after it is the character who speaks, whatever the shown name would name by itself: `??? as raffles:` shows `???` while Raffles's portraits flap and his voice speaks, and `BUNNY as raffles:` shows `BUNNY` with Raffles speaking. The parenthetical and the variant ([Variants](./Variants.md)) follow the character, as on any cue. The word after `as` is a define name only, never a `name` or an alias; a word that names no character gets a warning on that word, and the line names nobody. The screenplay prints the shown name and the parenthetical, never the `as` part. A shown name that itself ends in `as` and a word keeps a backslash before `as`: `Dressed \as santa:` shows `Dressed as santa` and names nobody.

An image is a character's portrait when its name, up to its first `@`, is the character's define name: `raffles`, `raffles@confident` and `raffles@happy` are all Raffles. A project that keeps one file per expression names its files that way ([Character Portraits](./Portraits.md)). A named look whose own name names no character belongs to the character of the image it is built on.

A line is a character's when its cue names that character, whether or not the line has voiced characters or a `voice` clip, so `RAFFLES:` with `. . .` is still his line. A speech morph acts on a portrait only on a line its character speaks: there it plays, flaps while the character speaks and rests between, wherever the portrait was shown. On every other line, narration or another character's line, no speech morph plays on the portrait shown there, so a listener's portrait shows the look its directive and its art give while another character talks. Morphs that are not speech morphs, such as a blink, play on every line.

A directive on a line of its own, with no text beside it, belongs to the next line the story shows as it runs. Blank lines, comments, lines holding only tags and statements between them are passed over, and a choice menu is itself the next line shown, which nobody speaks. A `[[load ...]]` or a cutscene such as `[[play intro]]` is shown on a beat of its own, so a directive just above one stays on its own line, which nobody speaks. Inside a dialogue block, every directive belongs to that character's line. So `[[raffles@confident]]` written just above `RAFFLES:` is shown on Raffles's line and flaps, the same directive above a narration line or another character's cue is not, and one with no line after it names nobody. A comment beside the directive does not count as text, and neither does a cue holding nothing but a directive, so the directive in `RAFFLES: [[raffles@confident]]` belongs to the line after it. In a composition such as `[[raffles@confident + bunny@yanking]]`, or a layered image built from both their portraits, each portrait follows its own character, so on Raffles's line only his portrait flaps.

A portrait is cleared every beat unless the beat shows one. Where the portrait layer persists, a kept portrait keeps the look it was given on the line that showed it; to have it flap, show the portrait again on the line its character speaks.

### When the mouth flaps

When the line's block plays a clip on the `voice` channel, as the third line plays `raffles_laugh`, the mouth flaps for as long as the clip is heard: from its start until it ends, or until the next line stops it. The text does not matter then, so skipping the typing leaves the clip and the mouth going, and the mouth keeps flapping through silences inside the clip. A voice clip that cannot play counts as no clip.

Otherwise the mouth flaps while the line's voiced characters type: the characters the typewriter's `voiced` pattern matches, letters, digits and the apostrophe unless the typewriter sets another, the same characters that make the character's voice beep. Each counts for its own letter pause, the typewriter's `letter_pause` divided by the text speed in force.

- Other punctuation, spaces and the extra time a typewriter pause adds, such as a run of spaces, a dash or a spaced ellipsis, are not speech, so a pause in the typing is a pause in the flap.
- The character name and any text directive — `(write ...)`, a bare `(text)`, or a cue parenthetical (`NAME (text):`), whether written to an element or typed inside the line's box — are not speech, so they do not sound the speaker's voice or move a portrait's mouth.
- A line with no voiced character, such as `. . .`, does not move the mouth. In `...AND THEN YOU DIE!` the mouth starts at the `A`.
- Skipping the typing, so that the whole line shows at once, ends the speech.

While speech lasts the morph plays again and again, unless it flaps on the beeps ([Flapping on the beeps](#flapping-on-the-beeps)): each play takes `duration`, and the gap before the next is drawn between `iteration_delay_min` and `iteration_delay_max`. The first play starts as the speech starts. Between plays the mouth holds the pose the last play ended on. A play in progress always finishes, but none starts once the speech has stopped, so after the last letter, during a pause in the typing or after a skip the mouth finishes its flap and shows its rest.

### Flapping on the beeps

A speech morph with `sync = "beep"` opens the mouth in time with the character's voice beeps instead of on its own rhythm:

```sparkdown
define morph.talk {
  blend = "cut"

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    sync = "beep"
    duration = 0.12
  }
}
```

- A play starts on a beep when no play of the morph is in progress on the portrait. A beep that arrives during a play is skipped, so the mouth always opens on a beep and never faster than its `duration`. With the default typewriter a beep falls about every 75 ms, so a `duration` of `0.16` opens the mouth on every third beep. To open it on more of them, shorten `duration` or raise the typewriter's `min_syllable_length`.
- A beep at the moment a play ends starts the next play. The first play starts on the line's first beep, its first voiced letter. A play in progress always finishes, and none starts after the last beep or after a skip.
- The beeps follow the typewriter: its `min_syllable_length`, its `letter_pause`, the text speed in force and its pauses. The morph has no speed of its own.
- The beeps that count are the character's voice beeps, the ones the typewriter makes on a voiced syllable. They count whether or not they are heard, so a typewriter with no sound, muted audio and audio the browser has not allowed yet move the mouth the same. The ticks of a punctuated pause such as `. . .` are not speech and do not move it.
- When the line's block plays a clip on the `voice` channel there are no beeps, and the morph's plays follow one another with no gap for as long as the clip is heard. A voice clip that cannot play counts as no clip, so the beeps move the mouth.
- `iteration_delay_min` and `iteration_delay_max` are errors on the field, since the beeps decide when the plays start. A child morph that inherits either from a parent it makes beep-synced is reported where it names the parent.

A project can keep both kinds and pick one per line: a `define morph.talk_beep as talk` whose `timing` sets `sync = "beep"`, beside a looping `talk` that sets no quiet time, and `[[raffles@confident morph talk_beep]]` on the lines that should flap on the beeps.

### Where the mouth rests

A speech morph rests like any morph: each group it drives rests on the state its `rest` gives, or else the state of its last keyframe. `talk` rests on `closed`, its last keyframe, and `talk_smile` rests on the `teeth` its `rest` names.

On a line its character speaks, a speech morph owns the mouth between plays too, so a directive under that cue that chooses a mouth state the morph does not rest on shows the morph's rest instead during play. The editor gives no warning for it and its hover shows the directive's own look ([The look a portrait shows](#the-look-a-portrait-shows)). To keep a choice there, route it to a morph that honours it, as `talk_smile`'s `when = "mouth.teeth"` and `talk`'s `unless = "mouth.teeth"` route the smile, or pick `morph none` on the line.

On a line its character does not speak, the portrait shows its look as if the line had written `morph none`: the mouth state the directive chooses shows, with no warning, and a mouth the directive leaves unset shows the art's own default state, not the morph's rest. A `morph` clause on such a line changes nothing, since no speech morph plays there.

`when` and `unless` route other looks the same way. A portrait whose mask covers the mouth can keep the flap off itself with a condition on its mask group:

```sparkdown
define morph.talk {
  blend = "cut"
  unless {
    "mouth.teeth"
    "mask.on"
  }

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.16
  }
}
```

### Picking the morph

Several speech morphs can fit one face, as `talk` and `talk_gritted` both fit Raffles's confident face. A line chooses among them with a `morph` clause after the image's name:

- `[[raffles@confident morph talk_gritted]]` plays `talk_gritted`.
- `[[raffles@confident:mouth.closed morph none]]` plays no speech morph on the line's images, so the line's and the art's own choices show in the mouth.
- Without a clause, the morph marked `default = true` plays. A speech morph that is the only one fitting the look needs no mark.
- In a `+` composition, the clause applies to every image in the line that the morph plays on.
- On a line the portrait's character does not speak, no speech morph plays whatever the clause names ([Where the mouth rests](#where-the-mouth-rests)).

`default` is written at the morph's root and is not passed on through `as`, so `talk_gritted` above is not a default although its parent is. A named look cannot carry a `morph` clause; the line that shows it can.

When several speech morphs drive the same group on one face, none is picked and none or more than one is marked `default = true`, none of them plays there. The morphs carry one warning, naming a face where it happens. Mark exactly one of them `default = true`.

### Talking and blinking together

A speech morph plays beside the face's other morphs, each on its own clock, under the rule every morph shares ([The look a portrait shows](#the-look-a-portrait-shows)): they play together when they drive different groups, move different labels and name different labels in their clips. A blink on `eyes` and a talk on `mouth` share none of them. A talk that also moves the eyebrows a blink moves still overlaps it, and the face stays still with a warning naming both.

## Portraits made of image files

A morph also plays on a painted portrait kept as image files (PNG, WebP, JPEG): a portrait folder, a picture with layer files beside it, or a `layeredimage` written in the script. It binds by the rule a drawn portrait uses ([Which portraits a morph plays on](#which-portraits-a-morph-plays-on)): the picture has every group and state the keyframes and `rest` name, and `when` and `unless` admit the look.

A painted face usually has open eyes in its base picture and one overlay file for the closed lids. Name the overlay as a switch, and a morph between `off` and `on` blinks it:

```
assets/Images/Portraits/
  ava.png
  ava lids.on.png
  ava mouth.closed default.png
  ava mouth.open.png
```

```sparkdown
define character.ava {
  name = "AVA"
}

define morph.blink {
  blend = "cut"

  keyframes {
    (from) { lids { state = "off" } }
    (50%) { lids { state = "on" } }
    (to) { lids { state = "off" } }
  }

  timing {
    iterations = "infinite"
    iteration_delay_min = 2
    iteration_delay_max = 6
  }
}

define morph.talk {
  blend = "cut"

  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "open" } }
    (to) { mouth { state = "closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.16
  }
}

scene start
  AVA:
    [[ava]]
    Good morning.
end
```

Ava blinks on her own, and her mouth flaps while her line types and rests between lines. `lids.off` needs no file of its own: `off` shows none of the group's `on` layers.

Files with names of their own become the same picture through a `layeredimage` whose `assets` are keyed by each layer's name, read as a layer file's name is, bottom layer first:

```sparkdown
define layeredimage.kit {
  assets = {
    ["base"] = image.kit_base,
    ["mouth.closed default"] = image.kit_closed,
    ["mouth.open"] = image.kit_open,
    ["lids.on"] = image.kit_lids,
  }
}
```

A list without keys, such as `assets = { image.kit_base, image.kit_lids }`, gives its layers no names, so they belong to no group and no morph plays on them.

A file has no outline, so a morph shows, hides and fades whole layers. On a layer file:

- `blend = "cut"` swaps the layers at the end of each step, and `blend = "fade"` crossfades them.
- `blend = "morph"` takes the layer's `fallback`, as an `<image>` inside a drawn portrait does, with no warning. A morph with no `blend` still needs a `method`, so a project of image files writes `blend = "cut"` or `blend = "fade"`. A morph that serves drawn and painted portraits gives its painted layers `blend = "cut"` by label under `layers`.
- `blend = "scale"` and `spread` keep the warnings they give an image.
- `timing`, speech, `rest`, `when`, `unless`, picks and the `morph none` clause work as on a drawn portrait.
- Layer movement and keyframe `opacity` move and fade layer files by label ([Moving a layer file](#moving-a-layer-file)).
- A `paints` entry's `opacity` fades its layer files at its pose. Its `fill` and `stroke` do nothing there, and `partner` and `depth` do not apply.

The picture's size is its bottom layer's pixel size, and every layer covers the whole picture. A morph plays only when every layer file has that size; a picture with a layer file of another size stays still, and both editors warn on each such file when a morph fits the picture. Export every layer of a painted portrait at the canvas size.

A picture also stays still, with a warning in the game naming the file, when one of its layer files is animated (an animated GIF, WebP or PNG) or carries a colour profile whose colours reach beyond sRGB, such as Display P3 or Adobe RGB: its layers could not be drawn together the way the browser draws them alone. Export layers as still sRGB images. A layer file the game cannot read to check this, such as an image on another site that does not allow it, keeps the picture still with a warning too.

A layer that is an SVG keeps its own morphs. In a stack of a drawn portrait `ava.svg` that blinks and a painted overlay `hat.on` that a second morph switches, both move: the picture's morph shows, hides and fades the drawn layer as a whole, as it would a layer file, and the drawn layer's own morphs keep playing inside it on their own clock. A layer the picture's morph hides draws nothing, and its own morph keeps its place in its cycle, as a portrait's does when its expression changes. A morph that fits both the picture and one of its drawn layers plays once on each, each with its own cycle. When two of the picture's morphs share a group, a drawn layer it shows at rest keeps playing its own morphs. When the picture stays still for one of the reasons above, its drawn layers hold still with it, and a picture with a drawn layer whose files cannot be drawn together shows a placeholder in the previews and nothing in an exported game.

An SVG layer is painted on the picture's canvas together with the image layers, whether or not it plays morphs of its own, so its edges line up with theirs on any screen.

A portrait folder that groups its files in [layer folders](Portraits.md#layer-folders) is one picture to a morph, and each folder is a group around its files, as a group is in a drawing. In a folder `70 head/` holding `50 skin.png` and the face folders `60 face.happy/` and `60 face.neutral default/`, each with its own `40 lids.on.png`, a blink plays on `[[mia]]` and on `[[mia:happy]]`, and each look closes the lids of the face it shows. A face folder must draw every state the morph names: one with `mouth.closed` and no `mouth.open` keeps `talk` off the looks that show that face, with the warning naming the folder. A file with no label of its own, such as `lids.on.png`, takes the label of the nearest labelled folder around it, for `layers` settings and for movement, so `head { translate = "0 4px" }` moves everything under `70 head/` together, once, however often `head` repeats inside it. A file inside a hidden folder stays hidden in every pose.

Before its first play a painted portrait loads every file any pose can show, and shows its still until they are ready. Problems found while preparing it appear on the layer file they name, or else on the picture's bottom file.

### Moving a layer file

A container named after a layer label moves every layer file with that label, with the properties of [Moving layers](#moving-layers):

```sparkdown
define morph.blink {
  blend = "cut"

  keyframes {
    (from) { lids { state = "off" } }
    (50%) {
      lids { state = "on" }
      brows { translate = "0 8px" }
    }
    (to) { lids { state = "off" } }
  }
}
```

With a layer file `ava brows.png`, the brows drop 8 of the picture's pixels as the lids close.

- `px` are the picture's own pixels. A picture 2000 pixels tall shown 600 pixels tall moves `translate = "0 8px"` about 2.4 pixels on screen.
- A percentage and `transform_origin` are of the picture's whole rectangle, because a layer file covers it: `translate = "0 10%"` moves a layer a tenth of the picture's height, and `transform_origin = "center"` is the centre of the picture, not of the painted eyebrow. Write an origin in `px` when the layer should turn about a point on what it paints, such as `transform_origin = "410px 620px"` for a brow painted there.
- The part of a layer moved past the picture's edge is cut off.

## Seeing it play

In the editor, the Game Preview plays morphs as soon as it shows a portrait.

- While the preview is stopped, morphs play on their own clock; nothing in the story advances. Nothing types there, so a speech morph shows its rest, except while the preview plays a beat ([Playing a beat](PreviewingALine.md#playing-a-beat)): then the mouth flaps as the beat's letters type and rests when the beat ends.
- During PLAY a speech morph flaps while its character speaks and rests between lines. After a load, a rewind or a restart the mouth rests until the next line speaks.
- During PLAY they follow the story's clock: pausing the story freezes each morph on its frame, and stepping moves it.
- Changing the expression of a character who is already on screen keeps the morph's place in its cycle. A different character, an edited morph, a restart or previewing another line starts it again from rest.
- Moved layers follow the same clock as the shapes: they freeze when the story pauses, return to where they are drawn when playback is off, and are let go with the portrait.
- The image shown when hovering over a portrait, and a portrait used as a mask, show the look at rest with its clips applied ([The look a portrait shows](#the-look-a-portrait-shows)). They do not move.

The "Show idle animations" switch in the Game Preview's settings menu, and in the Preview section of Settings, turns playback off and on. Off returns every morph to its rest and holds it there; on starts each one on a fresh cycle. The choice is yours, not saved with the project, and it does not change what players of the game see. While "Auto-play beats" is on, the switch is checked and cannot be changed ([Playing a beat](PreviewingALine.md#playing-a-beat)).

A portrait is drawn on a canvas, and the line that shows it waits until its morph's poses are drawn, so it appears on the pose its moving drawing shows first, or at rest while playback is off. If they are not ready when the wait runs out, it shows its rest until they are, and it shows the rest for good if the morph cannot be prepared.

## When something looks wrong

Problems with the declaration itself appear on the morph's `define`, at the field that has them: a missing `method`, an unknown field or value, a state qualified with another group, `iteration_delay_max` without `iteration_delay_min` or below it, a `paints` entry with no `state`, a `when` or `unless` state written without its group, a layer movement field inside `rest`. Problems with how the morph fits the project's portraits also appear on the block, naming each portrait: a missing group or state, a folder that lacks a state the morph names. A state in `rest`, `when` or `unless` that no portrait the morph could play on draws is reported where it is written. A script line or named look whose choice a playing morph's rest replaces is warned on the choice. A label the morph names, in `layers`, `clips` or `paints`, that no portrait it plays on draws is reported where it is written, such as `No image the morph applies to has a layer labelled eyelash_top_right`; a label only some portraits draw is fine.

Problems found while preparing a portrait's movement appear on the artwork file, naming the morph, the layer and the looks it affects: a pair the method could not morph, a clip whose edges cannot form an opening, art the morph cannot move, a layer whose showing depends on two driven groups, a moved layer that draws part of a clip. They show once per artwork, even for art the script has not used yet.

When only part of a portrait moves, read the artwork's warnings and errors first. The usual causes are:

- Labels that differ between states, so the drawings take the fallback instead of changing shape. Give them the same label.
- A label with two drawings in one state and three in the other, which pairs none of them. Make the counts equal, or one on one side.
- Lashes on both sides sharing one label, so they pair across the face. Repeat the side in each label.
- An eyeball cut to the open eye's outline, which shows its cut edge as the eye closes. Draw it whole.
- A look that should keep a state the morph drives, such as closed eyes, but shows the morph's rest instead: add the state to the morph's `unless`. The warning on the script line or named look that chooses it names the morph; a speech morph gives no such warning. A face drawn with that state as its `default` gets no warning, so check its art too.
- A morph that plays nowhere you expect: check its `when` and `unless`, which are judged on the look before the rest applies.
- A portrait that shows still with an error on the artwork: it carries a style sheet, an inline style or a `transform` attribute the morph cannot read safely ([Art the morph can read](#art-the-morph-can-read)), or a clip's edges cannot form an opening ([Clips](#clips)).
- A single shape that fades instead of moving: its geometry or transform is one the morph cannot follow, and the warning names its layer.
- A warning that `spread` does not apply or changes nothing: the drawing paints a stroke, has a fill or shape `spread` cannot grow, or is not a single contour without overlaps or its own mask, so it keeps its own size; or none of its drawings moves between poses, so the `spread` changes nothing; or a clip's `spread` cannot apply to an opening cut in a target's own coordinates.
- A warning that a layer keeps its place in the rest pose: the `depth` names a state of a group the label does not change with, or a pose that draws none of the label's moving shapes, so they keep their place in the rest pose.
- A warning that a pose draws none of the labels a drawing takes its shape from: a pose the label moves to or from draws neither it nor any label its `partner` lists. Add a drawing there, or list a label that pose draws.
- A `paint-target-missing` warning: a `paints` entry names a label its pose does not draw, so nothing takes that paint. Check the label's spelling, or the entry's `state`.
- A clip that cuts nothing on one portrait while the rest of the morph plays: that portrait draws none of the entry's `targets` in any pose the morph drives, so the entry is skipped there ([Clips](#clips)). Check the targets' labels in its artwork. A label no portrait the morph plays on draws is reported where the morph writes it.
- A look that is skipped for a folder that draws no `off`: the group has a state other than `on` and `off`, so it is not a switch and each state the morph names needs a layer.
- A painted portrait that stays still with a warning on one of its layer files, such as `Layer file "ava lids.on.png" is 480×640 pixels, but picture "ava" is 512×768, the size of its bottom layer "ava.png"`: that file was exported at another size, often because its painting program cropped it to the painted area (Krita's "Adjust export size to layer content"). Export every layer at the document size. A file whose size the editor cannot read gets no warning, and the game keeps the picture still if its files turn out to differ.
- A painted portrait with a message in VS Code that one of its layer files `was not checked for its pixel size`: that JPEG or PNG carries Exif data (camera and photo-editor metadata), which can change the size it is drawn at. The web editor opens such a file and checks the size it is drawn at, so it shows the size warning above when the file is another size and no message when it is not. The VS Code extension cannot open the picture, so it tells you that the file was not checked. The message does not stop the morph: if the files are the same size, it plays. To have the file checked, turn metadata off in your painting program's export settings and export it again.
- A moved layer that stays put: it draws part of a clip's edges or targets, something outside it draws it again by reference (a `<use>` of it), or this look does not draw a layer with its label (check the label's spelling in the artwork).

For a speech morph:

- `delay` or `iterations` on a speech morph is an error on the field: speech decides when the plays start and how many there are.
- `default` on a morph that is not `trigger = "speech"` is an error, and so is a `default` that is not `true` or `false`.
- A `morph` clause naming no morph, or a morph that is not a speech morph, is an error on the clause. One naming a speech morph that plays on none of the line's images, because it does not fit them or its `when` or `unless` keeps it off their looks, is a warning.
- A warning on the morphs that they play on one image and drive the same group: none of them plays there until a line picks one or exactly one is marked `default = true`.
- A mouth that never moves: check that the cue names a `define character.NAME { … }` by its define name, its `name` or one of its `aliases`, that the portrait's name up to its first `@` is that define's name, and that the line has voiced characters or a `voice` clip.
- A mouth that shows the morph's rest during play instead of the line's choice, on a line the character speaks: route the look with `when` or `unless`, or add `morph none` to the line. The editor gives no warning for a speech morph's rest. On narration or another character's line, including a directive on its own line just above either, no speech morph plays, so the choice shows ([Where the mouth rests](#where-the-mouth-rests)).

For a `replay` block:

- `replay` written as a value, a block with no `chance`, and a `chance`, `from` or `to` that is not a percentage from `0%` to `100%` or a number from 0 to 1 are errors. A block with no `chance` is reported on the block, the rest on the field.
- A `from` at or past its `to` is an error on `to`. A `count` that is not a whole number from 1 to 1000 is an error on `count`.
- `delay_min` without `delay_max`, or the other way round, or a `delay_max` below its `delay_min`, is an error on the field, worded as for `iteration_delay_min` and `iteration_delay_max`.
- A field the block does not take, and a `replay` field written outside the block, are told where they belong.
- A value a child morph inherits from its parent's `replay` is reported where the child names its parent.
- Fields and `{ … }` entries written together in one block are an error on the `replay` block, which holds one range's fields or `{ … }` entries, one range each, not both. An item in the block that is neither a field nor an entry is an error on that item.
- A warning on the block that its stretch takes no time: under a step easing, `from` and `to` can fall on the same step, so the play gets from one to the other in no time and never replays. Move them onto different steps.

`morph` is a built-in type name, so a variable called `morph` is reported, as `style` or `animation` would be.

## The reference project

The project these rules were developed on declares its blink like this. Its art follows the preparation above: matching side labels, both open right lashes listed as edges, whole eyeballs as `eyeball_white_*`, `eyeball_shadow_*` and `pupil_*`, and shadows that take the closed lash's shape:

```sparkdown
define morph.blink {
  blend = "morph"
  method = "bend"
  fallback = "fade"
  unless = "eyes.closed"

  layers {
    creases {
      fallback = "scale"
    }
    eyeball_shadow_left {
      partner {
        "eyelash_left"
      }
      spread = "-1px"
    }
    eyeball_shadow_right {
      partner {
        "eyelash_right"
        "eyelash_top_right"
      }
      spread = "-1px"
    }
  }

  keyframes {
    (0%) {
      eyes {
        state = "eyes.open"
      }
    }
    (33.333%) {
      eyes {
        state = "eyes.closed"
      }
      eyebrows {
        translate = "0 8px"
      }
      nose {
        translate = "0 -2px"
      }
      masked_nose {
        translate = "0 -2px"
      }
    }
    (100%) {
      eyes {
        state = "eyes.open"
      }
    }
  }

  timing {
    duration = 0.25
    easing = "steps(3)"
    delay = 0.7
    iterations = "infinite"
    iteration_delay_min = 0.2
    iteration_delay_max = 6
  }

  clips {
    {
      between {
        "eyelash_left"
      }
      targets {
        "eyeball_white_left"
        "eyeball_shadow_left"
        "pupil_left"
      }
      spread = "1px"
    }
    {
      between {
        "eyelash_right"
        "eyelash_top_right"
        "eyelash_bottom_right"
      }
      targets {
        "eyeball_white_right"
        "eyeball_shadow_right"
        "pupil_right"
      }
      spread = "1px"
    }
  }

  paints {
    {
      targets {
        "eyelash_left"
        "eyelash_right"
      }
      state = "eyes.closed"
      when = "mask.on"
      fill = "#c9c9c9"
      span = "40%"
    }
  }
}
```

Its timing is the project's own tuning, still provisional, not a recommendation: the eyes close in the first third of a quarter-second play, `steps(3)` gives the blink a drawn, three-frame look, and the gaps range from a fifth of a second to six seconds.

With each closing the eyebrows drop 8 units and the nose, and the nose drawn on a mask, lift 2 units, by `translate` in the artwork's own units (each portrait is 3240 units tall). The prototype the blink was designed from moved them by 6% and 1.5% of each face's eye height, which across the project's five characters comes to 4.5 to 13.5 units for the brows and 1.1 to 3.4 for the nose; 8 and 2 sit in the middle of the characters' typical figures. One morph moves every face by the same distance, so a face with small eyes scrunches a little more than the prototype did and a face with large eyes a little less.
