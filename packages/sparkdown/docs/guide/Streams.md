# 20. Streams and Casts

A `text` element holds one line, and the next line replaces it. A `stream` keeps every line that goes to it: for each one, it adds a copy of a `template` written inside it after the copies before. Each copy is an entry. A message thread, a log or a page of narration is a stream. A `cast` keeps one entry per character instead (see [A cast keeps one entry per character](#a-cast-keeps-one-entry-per-character)).

## A stream adds an entry for each line

```sparkdown
layout phone {
  thread {
    stream {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> bubble) {
    text_color = "white"
  }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  BUNNY: Anything you can do about it?
  [[clear phone]] RAFFLES: maybe
  [[close phone]]
end
```

The `template` elements written directly inside a `stream` are its templates. `#kind` says which lines a template takes: `#kind=dialogue` takes dialogue lines, `#kind=action` takes action lines, and `#kind=note` takes the lines you write with `@note:`. A template writes the line to its own `text`, or to the [`content`](./Layouts.md#where-a-lines-text-goes-content) inside it when it holds one. A stream may hold a template for each kind it shows:

```sparkdown
layout log {
  stream {
    template.said #kind=dialogue {
      speakername { text }
      content { text }
    }
    template.narrated #kind=action { text }
  }
}
```

Here dialogue lines make `said` entries, with the name and the line in their own elements, and action lines make `narrated` entries. A `content` in a template takes the template's kind unless it has a `#kind` of its own, and a template also takes the lines of every `content` inside it, at any depth. So a template holding `content #kind=dialogue { text }` and `content #kind=action { text }` takes lines of either kind. A name of your own works as an element or a class too: `template.note { text }` takes `@note:` lines.

Only a `template` makes entries. Any other element written directly inside a stream makes none, and the editor warns on it with the `template.` form to write instead: for `bubble { text }`, "A stream makes its entries only from `template` elements, so `bubble` makes none. Write `template.bubble`." A kind as a template's class, as in `template.dialogue { text }`, is an error with the `#kind` to write instead. A template with no kind, and none on anything inside it, can take no line, and the editor warns on it too. A `template` anywhere outside a stream or a cast is ignored, with a warning.

A template can be limited to a variant or a speaker ([Variants](./Variants.md)). A line makes its entry from the template whose `#variant` and `#speaker` both match it, then one whose `#variant` matches and that has no `#speaker`, then one whose `#speaker` matches and that has no `#variant`, and then one with neither. Between two templates that fit equally, the first written wins. A template with no `#variant` therefore takes every line that no template limited to its variant takes:

```sparkdown
layout phone {
  thread {
    stream {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
      template.bubble #kind=dialogue { text }
    }
  }
}
```

Here `RAFFLES [receive]:` makes an incoming bubble, `BUNNY [send]:` an outgoing one, and a line with any other variant, or none, a plain bubble. Without the last template those lines would add nothing. Every entry carries `#variant` and `#speaker` for its own line, whichever template made it, so `(#variant=send) { … }` and `(#speaker=bunny) { … }` in a style select it.

A line of a kind with no template adds nothing to the stream. Each line adds one entry after the last, and types into its entry as it would into a box: the speaker's name goes to a `speakername` inside the entry, the line to a `text` directly inside the element that takes it, and a click finishes the typing. In a template built from a component, the `content` goes directly around the `text`, as in `template.bubble #kind=dialogue { framed { content { text } } }`: each line shows in that `content`, inside `framed` ([A layout for each kind of text](./Layouts.md#a-layout-for-each-kind-of-text)). Each line waits for a click before the next one, as a line in a box does, unless the stream advances by itself (see [A stream that advances by itself](#a-stream-that-advances-by-itself)).

Whatever a line writes into its entry stays there as long as the entry does. Entries stay until `[[clear phone]]` or `[[close phone]]`, unless the stream's own `#replace` or `#clear` takes them away sooner (see [Replacing at each run](#replacing-at-each-run) and [`#clear` on a stream](#clear-on-a-stream)). After a clear, the line the clear is on becomes the first entry, after any entries the stream's `#carry` keeps (see [Replacing at each run](#replacing-at-each-run)); after a close, the layout opens empty the next time. `clear` works on any layout that holds a stream, and on `textstream` (see [Layouts & Navigation](./Layouts.md)). On a layout with no stream, the editor warns "`card` has no stream to clear." and the game ignores it.

An entry appears and leaves as any element does (see [Appearing and leaving](./StyleProps.md#appearing-and-leaving)): a new entry arrives from its `@initial` look, and a clear plays each entry's `@hide` before removing it. A line that extends the line before it adds to that entry, which stays on screen.

The newest entry is `@latest`, so a style can set it apart from the entries before it:

```sparkdown
define style.phone {
  (>> bubble) {
    text_color = "white"
    opacity = 0.5
    (@latest) { opacity = 1 }
  }
}
```

A stream is an element like any other, so it takes classes and props, and a rule in its layout's style reaches it by name or by class: `(>> stream)` or `(>> thread)`. It scrolls to keep its newest entry in view, as the text page does, when the stream or the element around it is given a height and lets its content scroll:

```sparkdown
layout phone {
  stream.thread #height=240px {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> thread) {
    overflow_y = "auto"
    pointer_events = "auto"
  }
}
```

`pointer_events = "auto"` lets the reader scroll the stream with the wheel or a finger. Scroll up to reread, and it stays where you are until you scroll back to the bottom. A stream with `#stack=bottom`, [described below](#stacking-from-the-bottom), scrolls the same way: its first entry can be scrolled into view, it stays at its end as each line lands, and the entries you are rereading stay where they are while a run makes room for its lines and while those lines land. Each new line lands at the bottom, so the stream holds its end without scrolling, even when its style asks for smooth scrolling. An `order` you give the entries can place the newest one above the end, and the stream still holds its end.

While you reread, the stream's own entries keep your place. When the element that scrolls holds other content beside the stream, such as a heading or a footer, and no entry of the stream is in view, that content isn't tracked: a run that makes room in the stream can move it.

Only your own scrolling of the thread decides whether it follows its end: the wheel, a finger, dragging its scrollbar, or a scroll key while the thread has focus. When something else scrolls the thread, such as a button or a resized window, the stream keeps your place and doesn't start following. Scroll the thread to its end yourself to have it follow the newest entry again.

Saves and checkpoints keep the entries. The preview on a line and a step back show the entries the game would have at that line.

With the text box and a stream both open, a line shows in both.

## A stream that advances by itself

Props written on a `stream` set how it shows its lines. With `#advance=auto`, each line follows the one before it by itself:

```sparkdown
layout phone {
  thread {
    stream #advance=auto #pause=0.6s {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  BUNNY: Anything you can do about it? >
  RAFFLES: maybe
  BUNNY: You know how to pick locks?? >
end
```

| Prop | Values | Without it | What it does |
| --- | --- | --- | --- |
| `#advance` | `click`, `auto` | `click` | Whether each line waits for a click or follows the one before it. |
| `#pause` | a time, such as `0.6s` or `600ms` | `0.4s` | With `auto`, how long after a line finishes typing the next one starts. |
| `#replace` | `run` | the stream adds to what it holds | Each new run replaces the entries of the runs before it. |
| `#carry` | a count | `0` | How many of the newest entries stay through a replace and through `[[clear NAME]]`. |
| `#stack` | `top`, `bottom` | `top` | With `bottom`, each line arrives at the bottom of the stream and the entries before it move up. |
| `#swap` | `together`, `wait` | `together` | With `wait`, a new page starts once the entries that leave are gone, instead of while they leave. |
| `#clear` | written with no value, or a live `true` or `false` | the stream keeps its entries | The stream empties when the story shows a line it has no template for. |

The props belong to the stream they are written on, so two streams in one layout can differ. `#clear` works on [every element](./Structure.md#clear-content-that-lasts-one-line), and `#swap` on [every element whose contents trade places](./StyleProps.md#one-after-the-other-with-swapwait). The rest work only on a stream, and on any other element the editor warns "`#advance` only applies to a `stream`." A value a prop does not take gets a warning that says what it takes.

A stream that advances by itself starts each line `#pause` after the one before it finishes typing. The words start with their entry, while the entries above it may still be moving, so a motion longer than the typing and the `#pause` is still running when the next line starts. It waits for a click at the last line before the story leaves the layout's streams, where the next line goes elsewhere, a menu comes up or the story ends, and at any line that ends with `>`, the mark that already means "wait for a click". A click before a wait shows every line up to that wait at once. A line that ends with `>>` is followed at once by the next one, with no `#pause` (see [Carrying on without a click](./JoiningLines.md#133-carrying-on-without-a-click)).

When more than one stream takes the same line, the line follows on by itself only when every stream that shows and takes it has `#advance=auto`, and it waits the longest of their pauses. If any of them waits for a click, the line waits. A stream that is hidden, such as one inside an `if` that is not true, keeps collecting its lines and does not set the pace. When none of the streams that take a line shows, all of them set the pace.

### Runs are gathered

A run is every line a stream shows from one point where the story waits for the player to the next. It also ends before a line that no stream of its layout has a template for, since that line goes elsewhere. A line that another stream of the layout takes is part of the run, so lines that alternate between the streams of one layout are one run. With `#advance=click` every line that does not end with `>>` waits, so each such line is a run of its own.

The game reads a run's lines before it shows any of them, as it reads a menu's options, makes room for all of them, and then shows them in order. The stream has the size its gathered entries need before the first line shows, and each entry takes its place when its line starts, so a box around the stream is sized once rather than growing with each line. The stream's `#stack` decides where each line lands: with `top` each entry takes its own place in the room kept for the run, and with `bottom` each line lands under the entries already shown, which move up to make room (see [Stacking from the bottom](#stacking-from-the-bottom)). A stream that scrolls keeps the newest line that has started in view, not the room kept for the lines after it.

- A stream in a layout that opened by itself (see [Layouts & Navigation](./Layouts.md)) is gathered to that layout's close, so its box is sized once even when each line waits for a click or a line ends with `>`.
- A stream in a layout you opened with `[[open NAME]]` is gathered to its next wait.
- With `#advance=click` in a layout you opened, each line is gathered on its own, so a page of text still grows line by line.
- With `#replace=run`, a stream is gathered to its next replace, in a layout that opened by itself as well as in one you opened, so each page is sized on its own.
- A line that ends with `>>` is not a wait, so a run is gathered through it, in a stream that waits for a click as well.
- Reading stops at a menu.
- The game reads at most 100 lines ahead. A longer run, such as lines written in an endless loop, is gathered in parts of up to 100 lines, and each part makes its room when its first line starts, so the stream grows once at the 101st line, once at the 201st, and so on. A stream that advances by itself goes on into the next part with no click. A click shows the lines up to the end of the part on screen, not past it, and a click on a part's last line moves to the next line as at a wait. In a stream that waits for a click, a run gathered through lines that end with `>>` waits at its hundredth line, and that wait ends the run. In a layout with more than one stream, a line waits there only when it is the hundredth line of a stream that shows, takes it and waits for a click.

Pictures, sounds and directives written on a line happen when that line starts, not when it is read. Game logic between gathered lines runs before the first of them shows; to make a line wait for that logic, end the line before it with `>`.

An empty element beside the stream holds room the same way for the run's next line that writes to it. The line has to be one a stream of the layout takes: a line that none of them has a template for goes elsewhere, so the run ends before it and nothing holds room for it. A reply strip therefore holds room for a `[send]` reply only when a stream beside it also has a template for that variant, such as `template.bubble.outgoing #kind=dialogue #variant=send { text }` beside `template.bubble.incoming #kind=dialogue #variant=receive { text }`. From the start of the run, or from the moment it becomes empty during the run, the element takes the size that line's words will take, with nothing visible, so a reply strip under a thread is already as tall as a reply that wraps, and the messages above it do not move when the reply starts. When the line starts, its words show in the room already there and the element keeps its size. The element plays `@initial` and `@show` when the line starts, not when the room is held, and nothing inside it, such as a rule drawn in a reply strip, shows while the room is held. An element that still holds an earlier line's words gets no room until it is empty, for example when `#clear` empties it. Room is held for words only: a picture written to an element is placed when its line starts. A run that is not gathered holds no room, so with `#advance=click` in a layout you opened, the element is written when its line starts; a line before it that ends with `>>` gathers the run through it, and then the element holds its room from that earlier line. In the built-in `exchange` layout the second speaker's name holds its room from the run's first line.

Each wait is one step: stepping back from a line after a run returns to the wait before it, and a save taken at a wait loads with the lines shown up to it. The preview on a line inside a run makes room for every gathered line, holds the room an element beside the stream would hold there, and shows the lines up to the one you picked. A click during a run shows every line up to its wait and leaves no room held.

### Replacing at each run

With `#replace=run`, each new run turns the stream to a fresh page: when the first line of a run starts, the entries of the runs before it leave. `#carry` keeps that many of the newest entries through the replace, so a thread can start its next page with the last message at the top:

```sparkdown
layout phone {
  thread {
    stream #advance=auto #pause=0.6s #replace=run #carry=1 {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@show) { transition_duration = "0.2s" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
    (@carried) { background_color = "neutral95" }
  }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  BUNNY: Anything you can do about it? >
  RAFFLES: maybe
  BUNNY: You know how to pick locks?? >
end
```

When `RAFFLES: maybe` starts, three things happen at once: the first two messages fade over 220ms, BUNNY's question rises to the top over 380ms with the look of a carried entry, and "maybe" arrives under it. The next message follows 0.6s after "maybe" is typed. The fades need `opacity` in the transition's properties: a transition that names only `layout` moves the entries but lets their `@initial` and `@hide` looks change at once.

Everything in a page turn starts together, in the frame the line starts, and `[[clear NAME]]` written on that line turns the page the same way. On a line of its own, `[[clear NAME]]` empties the stream first, and the line after it starts on the emptied page. The leaving entries play their `@hide` where they stand, drawn under the new page. The carried entries move to their new place by their `layout` transition (see [Appearing and leaving](./StyleProps.md#appearing-and-leaving)), and the line's own entry arrives. No separate transition exists for a replace or a clear: `@hide` on the entries is it.

With `#swap=wait` on the stream, the new page comes once the old one is gone. In this thread the old messages are gone before the next page starts:

```sparkdown
layout phone {
  thread {
    stream #advance=auto #pause=0.6s #replace=run #carry=1 #swap=wait {
      template.bubble #kind=dialogue { text }
    }
  }
}
```

The leaving entries play their `@hide` first, and nothing else in the stream changes until they are removed. Then the carried entries move and the line's entry arrives, together, and its words start as they do in any entry. The rest of the line, such as a portrait it changes, does not wait and starts with the line. After a line of text that ends with `>>`, the next line does not start before the old entries are gone. A `[[clear NAME]]` on a line of its own holds nothing: the next line starts at once, and only what it puts into the stream comes after the old entries. `[[clear NAME wait]]` holds the story until the old entries are gone, with or without `#swap=wait`. `#swap=wait` changes nothing on a line where no entry leaves, and an entry whose `@hide` plays nothing makes nothing wait.

The stream's box changes size once as the page turns, in the frame the new page starts, so a box that fits its stream never makes room for both pages at once. The leaving entries give up their room in that frame, and a stream that scrolls shows the new page's newest entry while they keep their place on the screen, cut off at the stream's edges. The room for the run's later lines is there from that frame too. `@carried` and `@latest` move to their new entries with it, so a style on those states, or one that counts entries such as `@last`, changes as the new page starts, while an entry on its way out keeps the look it had. A line that continues the carried entry adds to it at that moment too, and the entry moves to its new place as any carried entry does; a continuation that changes the entry's speaker or variant is built anew from its template at its new place instead, since the template reads those labels. The entries' own `@hide` and `@initial` looks still apply: a look that changes an entry's size, such as a padding in `@initial`, changes the box with it while that entry arrives.

With `#swap=wait`, the leaving entries keep their room, and the box and every look stay as they are until the old page is gone. A padding in `@hide` changes the box while its entry leaves.

- One click while the page turns finishes the turn, with either `#swap`, and shows the page the run ends on.
- A line that goes elsewhere leaves the old page up. The page turns when the next line that a stream of the layout takes starts.
- In a layout with more than one stream, each stream with `#replace=run` turns its page when the first line of a new run starts, whichever of the streams takes that line. A line between two waits turns no page.
- `[[clear NAME]]` empties every stream of the layout, and each stream keeps the newest entries its own `#carry` names, with or without `#replace`. `[[close NAME]]` empties them whatever `#carry` says.
- `@carried` is true on an entry that was kept through a replace or through `[[clear NAME]]`, and on no other. A carried entry keeps what its line wrote and the template it was made from, and it is no longer `@latest` once a newer entry arrives.
- With `#advance=click`, every line that does not end with `>>` waits for a click, so each such line ends a run, and with `#replace=run` the line after it starts a fresh page.
- In a stream that advances by itself, a run longer than 100 lines keeps one page: the 101st line adds to it rather than turning to a fresh one. In a stream that waits for a click, the wait at the hundredth line of a run gathered through `>>` lines ends that run, so the line after it starts a fresh page.
- A line that continues the newest entry (see [Joining Lines](./JoiningLines.md)) keeps that entry through the replace and adds to it, even with no `#carry`; the entry is then `@carried`.
- A picture or name a cast shows with a line stays while that line's entry is carried.
- A `#carry` larger than the number of entries keeps all of them.

The preview on a line, a step back and a loaded save show the entries the game would have at that line: the carried ones and the run's lines up to it.

### `#clear` on a stream

With `#clear`, a stream's entries do not outlast the lines that wrote them. The stream empties when the story shows a line it has no template for:

```sparkdown
layout phone {
  stream.thread #advance=auto #clear {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  [[open phone]]
  MIA: slight problem
  MIA: doors locked
  The street is empty.
  MIA: still here?
end
```

The thread shows both of Mia's messages, is empty while the narration shows in its own layout, and then holds "still here?" alone. Without `#clear` the two messages stay up over the narration, and "still here?" is added under them.

This is the rule `#clear` has on any element (see [`#clear`: content that lasts one line](./Structure.md#clear-content-that-lasts-one-line)), applied to the stream's entries:

- A line the stream has a template for never empties it. That includes a line whose template carries `#add=after`, before its entry joins (see [Adding an entry when its line ends](#adding-an-entry-when-its-line-ends)).
- A beat with no words, such as a wait or a picture shown by itself, empties it, unless an `#add=after` entry joins at that beat.
- A beat that carries on in the same box after a `>` break, and a picture shown while that box waits, leave the entries alone. So does a directive that only opens, closes or clears a layout.
- A menu shown by itself leaves the entries alone, unless its choices are in the stream's own layout.
- Every entry leaves by its `@hide`, and the stream's box changes size once, as at a `[[clear NAME]]`: as they start to leave, or with `#swap=wait` once they are gone. `#carry` keeps none of them.
- In a layout with more than one stream, a line only one of them takes empties the others that are marked `#clear`.
- When a layout draws one stream more than once, by a component used twice or a `for` loop around it, each drawing reads its own `#clear` value. The same line can then empty one drawing and leave the entries in another. A drawing inside an `if` that is not true goes by its value too, so it shows what it kept when it comes back.
- A picture or name a cast shows with `#clear` leaves with the entry of its line.

`#clear` and `#replace=run` are independent. `#replace=run` decides what a new run does to the entries of the runs before it, and `#clear` decides what a line that goes elsewhere does to them:

| | A line the stream takes | A line that goes elsewhere |
| --- | --- | --- |
| neither | added | kept |
| `#replace=run` | added; a new run's first line removes the earlier runs' entries first | kept |
| `#clear` | added | emptied |
| `#replace=run #clear` | added; a new run's first line removes the earlier runs' entries first | emptied |

The preview on a line, a step back and a loaded save show the stream empty where `#clear` emptied it. `#clear` on an element inside a stream's template does nothing, and the editor warns on it: an entry keeps what its line wrote for as long as the entry stays.

### Stacking from the bottom

With `#stack=bottom`, each line arrives at the bottom of the stream and the entries before it move up, as messages do in a phone's chat:

```sparkdown
layout phone {
  thread {
    stream #advance=auto #pause=0.6s #stack=bottom {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
  }
}

scene start
  [[open phone]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  RAFFLES: any ideas
end
```

The thread has the height of all three bubbles from the start. "slight problem" lands at the bottom, "doors locked" lands under it as it moves up, and "any ideas" lands under both. Each new bubble starts to arrive in the frame its line starts, together with the ones that move up. It is drawn over the last one, which still stands there when they start.

- A gathered run still makes room for every line before the first one shows. The room for the lines that have not started sits above every shown entry, including the entries of earlier runs when no `#replace` takes them away, so the shown entries are together at the bottom.
- A new entry arrives at its own place from its `@initial` look. It never travels down from the room that was kept for it. The entries above it move up at the same time, by their `layout` transition when they have one, and jump when they have none. When the next line starts while they still move, they go on from where they are.
- The entries stay in line order, so a style that counts them, such as `@nth_child(2)` or the `+` selector, counts them as the script wrote them. An `order` you give the entries still applies: the room for the lines that have not started stays above every shown entry, and the shown entries are placed by your `order`, so `(@nth_child(2)) { order = -1 }` puts the second line above the first once it shows.
- A stream taller than its entries holds them at its bottom, whether or not it is gathered. A style on the stream that sets its own alignment, such as `justify_content = "flex-start"`, wins. A stream whose entries overflow it can still be scrolled back to its first entry.
- At a replace (see [Replacing at each run](#replacing-at-each-run)), the first line of the new run arrives at the bottom, and the carried entries go straight to the place just above it, in line order, in one move. Each later line pushes them up, so they are at the top of the page once the run's last line has landed. The preview on a line inside the run, a step back and a loaded save show the carried entries and the run's lines up to that line at the bottom, with the room for the later lines above them.
- A click during a run shows the remaining lines at once, settled.
- The built-in `exchange` layout fills from the top.

### Live values

`#advance`, `#pause`, `#replace`, `#carry`, `#stack` and `#swap` take a live value written with `{ }`, as any prop does:

```sparkdown
store message_pause = "0.6s"
store thread_mode = "auto"

layout phone {
  stream.thread #advance={thread_mode} #pause={message_pause} {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  [[open phone]]
  MIA: slight problem
  MIA: doors locked >
  MIA: maybe
  MIA: could try picking it
end
```

"doors locked" follows the first line after 0.6 seconds. If the story sets `message_pause = "1.5s"` before "maybe", the last line follows that one after 1.5 seconds.

A stream reads its settings when a line starts, so a change applies from the next line the stream takes. It never changes a line that is already showing:

- `#advance` and `#pause` decide how that line moves on to the one after it.
- `#replace` decides whether the next run turns the page, and `#carry` how many entries stay when it does.
- `#swap` is read when the page turns.
- `[[clear NAME]]` reads `#carry` when it runs.
- `#stack` stacks the whole stream the new way when that line starts.

Game logic between the lines of a run runs before the run's first line shows (see [Runs are gathered](#runs-are-gathered)), so a change made inside a run applies to the whole run. End a line with `>` where a change should take hold.

A value that is nil or empty text counts as the prop not written. A value the prop does not take is reported while the game runs, as a warning in the Problems panel, and the story plays on with what the stream does without the prop. When `thread_mode` holds `"fast"`, the warning is "`#advance` got `fast`. It should be `click`, where each line waits for a click, or `auto`, where each line follows the one before it. This stream waits for a click." Each stream reports the same wrong value of a prop once, not at every line.

`#clear` takes a live value too, on a stream as on [every element](./Structure.md#clear-content-that-lasts-one-line). It is read when a line the stream has no template for shows: `true` empties the stream, and `false` or nil keeps its entries. Any other value is reported in the same way, and the stream keeps its entries.

### Adding an entry when its line ends

A template with `#add=after` adds its entry when its line ends instead of when it starts. While the line is on screen it shows wherever else an element is named for it, such as a reply strip under a thread, and when the story moves on its entry joins the stream, so a reply typed in the strip joins the thread when it is sent:

```sparkdown
layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s #replace=run #stack=bottom {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
      continuemark "▶"
    }
  }
}

define style.phone {
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
  (>> draft) {
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  MIA [receive]: could try picking it
  SAM [send]: Got it. > >
  [[close phone]]
  Sam puts the phone away.
end
```

SAM's question types in the draft, and the thread holds nothing for it. A click on it empties the draft and fades the two messages while the question's bubble arrives at the place above the bottom slot, where "maybe" then arrives.

A line ends when the story moves on from it: when the next beat starts, whether that beat is another line, a directive such as `[[close phone]]`, or the end of the scene. A line that has finished typing and waits at a `>` has not ended.

- The entry holds the whole line as it was shown, with its `#variant` and `#speaker`. Nothing is typed again.
- The entry takes its place in line order and belongs to the run in which it joins. With `#replace=run` it joins the new page as its first entry, the page's box is sized with it included, and it leaves at the replace after that unless `#carry` keeps it. Without `#replace` it joins after the entries already shown.
- A run holds no room for the line it ends on, since that line's entry joins the next run. When the line is followed by more lines of the same run, as when it does not end with `>` in a stream that advances by itself, the entry joins part-way through the run, and the run's box holds room for it from the start.
- It arrives at its own place by `@initial` and `@show`, as any entry does, whether or not its transition names `layout`.
- It arrives first, and the next line's own entry follows once it is in place, so a sent reply is in the thread before the answer to it. Only that entry and its words wait. The rest of the next line, such as a portrait it changes, starts at once.
- At a replace or a `[[clear NAME]]`, the entry arrives with the new page: while the leaving entries play `@hide`, the box takes its new size and the carried entries move. With `#swap=wait` on the stream, all of that starts once the leaving entries are gone, so the old page, the reply and the answer come one after the other.
- It is `@latest` only while no newer entry exists, and `@carried` when a replace or a `[[clear NAME]]` keeps it, as any entry is.

The join comes before whatever takes the stream away. When the next beat closes the stream's layout, or the story ends, the entry joins at once and complete, with no `@initial` or `@show` of its own, and the draft is emptied with it: a reply written `SAM [send]: Got it. >` and followed by `[[close phone]]` shows the click, the bubble in the thread and the strip empty, and then the phone closing by its own exit. A join at a close or at the end of the story never turns the page, whatever the stream's `#replace` and `#carry`: the entry joins after the entries already shown, and the whole thread stays, at a close until the layout's exit takes it. When the next beat clears the stream with `[[clear phone]]`, the entry joins the fresh page as at a replace.

A reply written with a second wait, `SAM [send]: Got it. > >`, as in the example, waits twice: after the first click the reply is a bubble on a fresh page, the strip is empty and the arrow waits in it, and the second click moves on. The part between the two `>` is a beat with no words, and two rules make that ending clean:

- A beat with no words adds no entry to a stream, for any template, with or without `#add=after`. It still ends the line before it. A stream marked `#clear` empties at such a beat, except when the line it ends joins the stream there: here the reply's bubble is added at the first click, so a `#clear` thread would keep its entries through the second wait.
- An element marked `#clear` counts as empty during a beat that writes no words to it, so it leaves by its `@hide` as it does when `#clear` empties it. The rule drawn inside the draft therefore fades out at that click as it does at any send.

The preview on a line, a step back and a loaded save show an `#add=after` entry for every line that has ended by that point, settled, and none for the line shown. A click during a run leaves every entry that would have joined by the run's end in place.

`#add` takes a live value written with `{ }`, as in `#add={reply_timing}`. It is read when the entry's line starts: the entry is added when that line ends if the value is `after`, and when the line starts if it is nil or empty text. The lines of a run are read when the run's first line shows, as a stream's own settings are (see [Live values](#live-values)). A value that is not `after` is reported while the game runs, as a warning in the Problems panel, and that entry is added when its line starts.

`#add` takes one value, `after`; without it the entry is added when its line starts. `#add` on an element that is not a stream's template, or on a cast's template, gets a warning that says where it applies, and any other value gets "`#add` should be `after`, where the entry is added when its line ends; without `#add` it is added when its line starts".

#### A visible backlog

An ordinary box and a stream whose templates carry `#add=after` make a backlog: the box shows the line being read, and the stream above it keeps every line that has been read, each added as the story moves past it:

```sparkdown
replace layout main {
  backlog {
    stream.history {
      template.said #kind=dialogue #add=after {
        speakername { text }
        content { text }
      }
      template.narrated #kind=action #add=after { text }
    }
  }
  box {
    speakername { text }
    content #kind=dialogue { text }
    content #kind=action { text }
  }
}

override style.main {
  (>> history) {
    overflow_y = "auto"
    pointer_events = "auto"
  }
}
```

The line in the box is never in the backlog at the same time, so the backlog holds only what the reader has already passed.

### Starting level with another element

A template with `#from=NAME` makes its entry start level with the element `NAME` names and move to its own place, so a reply added with `#add=after` rises from the strip it was typed in:

```sparkdown
layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s #replace=run #stack=bottom {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
      continuemark "▶"
    }
  }
}

define style.phone {
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
  (>> outgoing) {
    (@initial) { opacity = 1, translate = "0 0" }
  }
  (>> draft) {
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  MIA [receive]: could try picking it
  SAM [send]: Got it. > >
  [[close phone]]
  Sam puts the phone away.
end
```

A click on the first reply empties the draft and fades the two messages while the bubble rises from the strip to the place above the bottom slot, where "maybe" then arrives. The rule for `outgoing` sets `@initial` to the settled look, so the rise is a sent bubble's only motion.

The word names an element by its name or by one of its classes, as `(>> name) { … }` does in a style (see [Names and plain containers](./Structure.md#names-and-plain-containers)): `draft` names `dialogue.draft`, and `compose` would name the strip. The element is the first one written in the stream's own layout that carries the word; the entry itself does not count.

- The entry starts at the place the element had just before the entry arrived, so an element the same beat empties still gives its place. At a send, the click that adds the bubble also empties the `#clear` draft, and the bubble starts where the draft was.
- On the stream's stacking direction the entry's centre starts at that element's centre. Across the stream it is at its own place throughout, and it has its final size throughout.
- The move takes the duration, easing and delay of the entry's `layout` transition. With no `layout` in its transition the entry is at its own place at once.
- The entry's `@initial` and `@show` play as any entry's do.
- When the element was not on screen just before the entry arrived, the entry arrives as any entry does.

With `#add=after` the entry moves when it is added, which is when its line ends. At a replace or a `[[clear NAME]]`, it travels while the leaving entries play `@hide`, the box takes its new size and the carried entries move, or with `#swap=wait` on the stream, once the leaving entries are gone. The next line's own entry follows when it is in place. A close of the stream's layout starts after the move ends, so `SAM [send]: Got it. >` followed by `[[close phone]]` shows the bubble rise into the thread before the phone closes.

A template without `#add=after` moves its entry when its line starts. In a gathered run the room kept for the entry stays at the entry's place, and the entry travels to it. Here each of SAM's lines types in a status bar at the top of the screen and drops from it into the log:

```sparkdown
layout log {
  screen_top {
    status.typing #variant=send { text }
  }
  stream.history {
    template.said #kind=dialogue #variant=send #from=typing { text }
    template.heard #kind=dialogue #variant=receive { text }
  }
}

define style.log {
  (>> said) {
    transition_property = "layout"
    transition_duration = "0.3s"
  }
}
```

The preview on a line, a step back and a loaded save show the entry at its own place with no move, and a click during a run leaves it at its own place.

`#from` takes a live value written with `{ }`, as in `#from={reply_origin}`. It is read when the entry is added, and nil or empty text gives the entry no element to start from. A value that names no element in the layout is reported while the game runs, as a warning in the Problems panel, and that entry arrives as any entry does:

```sparkdown
store reply_timing = "after"
store reply_origin = "draft"

layout phone {
  stream.thread #advance=auto {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
    template.bubble.outgoing #kind=dialogue #variant=send #add={reply_timing} #from={reply_origin} { text }
  }
  compose {
    content.draft #kind=dialogue #variant=send #clear { text }
  }
}
```

`#from` on an element that is not a stream's template, or on a cast's template, gets a warning that says where it applies. `#from` with no value, or with a word that no element written in the same layout carries, gets a warning such as "No element in `phone` has the name or class `drft`."

## A cast keeps one entry per character

A stream keeps one copy of a template for each line; a `cast` keeps one for each character. Each copy is an entry, and it belongs to its character for as long as it stays:

```sparkdown
replace layout stage {
  backdrop { image }
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
}
```

Each entry is a copy of a `template` written directly inside the cast, so `cast { template.actor { portrait { image }; speakername { text } } }` gives each character a picture and a name. The template is chosen once, when the character's entry is made: a template with `#speaker=mia` makes Mia's entry, and the first template without `#speaker` makes every other character's. A character with no template of their own and no template without `#speaker` gets no entry. A cast does not choose its template by `#variant`, because a character's variant changes while the entry lasts, so `#variant`, `#add` and `#from` on a cast's template get a warning; `#variant=` in a style still selects an entry by its character's newest line. As in a stream, only a `template` makes entries, and the editor warns on any other element written directly inside a cast.

```sparkdown
replace layout stage {
  cast {
    template.actor { portrait #clear { image } }
    template.actor.tall #speaker=mia { portrait #clear { image } }
  }
}
```

Here Mia's entry is a tall actor and every other character's is a plain one. A picture goes to the entry of the character it shows. The name before `@` already says whose picture it is, so `[[mia@happy]]` goes to Mia's entry, making one if she has none, and a later `[[mia@sad]]` changes her picture in place. A picture shown on a line nobody speaks makes an entry too. A name written to a text element inside the cast, such as a `speakername`, goes to the entry of the line's speaker. An element of the same name outside the cast shows the picture or the name as it would without one.

### Hiding and animating one character

`hide` and `animate` take a character's name wherever they take a layer's name, and act on that character's entry alone:

```sparkdown
scene start
  [[mia@happy at left]]
  [[sam@calm at right]]
  MIA: You came.
  [[animate mia to center over 1s]]
  SAM: I said I would.
  [[animate sam with shake]]
  [[hide mia]]
  SAM: Fine. Go.
  [[hide portrait]]
end
```

`[[hide mia]]` removes Mia's entry, which plays its `@hide`, and leaves Sam's. `[[animate mia to center over 1s]]` moves only Mia's picture, and `[[animate sam with shake]]` shakes only Sam's. A layer's name reaches every entry in a cast that holds that layer: `[[animate portrait with shake]]` shakes them all, and `[[hide portrait]]` removes them all. Written while a `[[hide]]` with an `over` or `after` is still fading a character's picture out, a plain `[[hide]]` takes its place, as [on a plain layer](./StyleProps.md#appearing-and-leaving): where the style of the picture or of the entry has a `@hide` that fades its opacity, that fade plays from the look the picture has at that moment, and otherwise the picture is hidden at once. A character with no entry on screen is left alone, as hiding an empty layer is.

Each entry is its own layer for [framings](./Framings.md), so `[[mia@happy at left]]` frames only Mia's picture and `[[sam@calm at right]]` frames only Sam's. A framing moves the picture inside its own element, and a style places the element, so the two add up. A character keeps their framing in the cast: a later picture of Mia with no `at` stays at `left`, so a side written once lasts through every line after it. The framing changes only when a line writes `at` again for that character or moves them with `[[animate mia to right]]`, and it ends when the script hides the character or the layer, with `[[hide mia]]` or `[[hide portrait]]`. To put a character back at the default, write `at center`: the built-in `center` draws the same view as the default, centred at zoom 1. A plain layer outside a cast works differently, and a picture shown on it without `at` is at the default framing.

A character also keeps the pose a `with` leaves them in. An animation whose `fill` is `"both"` or `"forwards"` holds the frame its play ends on, and when that frame differs from the one the play starts on, or the play stops partway because `iterations` is a fraction, the animation is a pose: after `[[mia@happy with crouch]]`, a later `[[mia@sad]]` with no `with` arrives already lowered, with no motion, and so does each picture of Mia after it. An animation that ends where it started, such as `shake` or `whitepulse`, plays once on the line that writes it. A looping animation, written with `loop` or declared with `iterations = "infinite"`, is kept like a pose and goes on running on each later picture. `once` sets the count to a single play, and that play is then judged like any other animation: `with bob once`, which ends where it started, leaves nothing kept, while `with crouch once` still leaves Mia lowered. A later picture whose `with` names an animation replaces the kept pose with what that animation leaves, so `[[mia@sad with flip]]` holds the flip instead, and `[[mia@sad with shake]]` shakes her and leaves her at rest. A picture brought in by a transition and no `with`, such as `[[mia@sad using fade]]`, arrives with the pose still held. Hiding the character or the layer ends the pose, as it ends the framing.

When a character and a layer share a name, the layer wins, and the editor warns "`mia` names a layer and a character. `hide` and `animate` use the layer." After `hide` and `animate`, the editor offers the characters that have pictures beside the layers.

### What a style can tell about an entry

- `#speaker=mia` selects the entry Mia's pictures go to, whether or not she has spoken. It takes the character's define name.
- `#variant=left` selects an entry whose character's newest line is labelled `[left]` (see [Variants](./Variants.md)). It changes when that character next speaks.
- `@latest` is true on the entry of whoever is speaking now, and on none during a line with no speaker or one whose speaker has no entry.

```sparkdown
override style.stage {
  (>> actor) {
    left = "62%"
    transition_property = "left, translate"
    transition_duration = "0.18s"
    (@initial) { translate = "64px 0" }
    (#variant=left) {
      left = "24%"
      scale = "-1 1"
      (@initial) { translate = "-64px 0" }
    }
    (#variant=right) { left = "76%" }
    (@latest) { (> portrait) { filter = "none" } }
  }
  (>> portrait) {
    filter = "brightness(55%) saturate(85%)"
    transition = "filter 0.26s"
  }
}
```

With this style a single speaker stands at one spot, the two speakers of an exchange stand left and right with the one not speaking dimmed, and a speaker who carries on after the exchange slides from their exchange spot to the single spot, because it is the same entry.

### How long an entry stays

An entry is on screen while it has content, and [`#clear`](./Structure.md#clear-content-that-lasts-one-line) on its picture says how long that is:

- Without `#clear`, the picture stays until the script hides it. This suits a game that keeps several characters on screen.
- With `#clear`, the picture lasts as long as the line that showed it is on screen: one line in a dialogue box, and as long as that line's entry stays in a stream, which keeps both speakers of an exchange up. It leaves when `[[clear NAME]]`, or a `#replace` or `#clear` on the stream, removes that entry.
- If the next line shows a picture of the same character, the picture is replaced, not emptied, so the entry stays and only its `#variant` changes.
- When an `if` in the template chooses between elements, only the ones drawn when the next line shows count. An element without `#clear` in a branch that is not drawn does not keep the entry.
- When a layout draws the cast more than once, by a component used twice or a `for` loop around it, each drawing reads its own `#clear` value. A character's entry can then be gone from one drawing and still show in another.

When the speaker changes, the new entry arrives while the old one plays its `@hide`, and the line's words wait for neither. The old entry gives up its room at once, so in a cast whose entries stand side by side the new one is at its final place from its first frame, and the old one leaves from where it stood, drawn under the new one. The entries of a stream trade places by the same rule (see [Replacing at each run](#replacing-at-each-run)).

A character who speaks again while their old entry is still leaving turns round. When a player clicks quickly from Mia to Sam and back to Mia, her entry goes on from the look it has at that moment, with the picture of the new line, and she is never on screen twice (see [Appearing and leaving](./StyleProps.md#appearing-and-leaving)). A cast with `#swap=wait` does the same, and her return does not wait for the entry it goes on from.

With `#swap=wait` on the cast, the new entry arrives once the old one is gone, and the old one keeps its room until then:

```sparkdown
replace layout stage {
  cast #swap=wait {
    template.actor {
      portrait #clear { image }
    }
  }
}
```

Words outside the cast still start with the line. [One after the other](./StyleProps.md#one-after-the-other-with-swapwait) has the whole rule.

An emptied entry stays, unseen, until a line shows another character in the cast or the script hides it. The character's framing and pose outlast both the emptied entry and its removal by another character's arrival, so when Mia returns after Sam's lines with a picture that writes no `at` and no `with`, her new entry is at the side and in the pose she last held. Only hiding her or the layer ends it. With the two-level template above, a speaker who returns after a line of narration appears in place, and a different speaker slides in, because the new entry's `@initial` plays. When the portrait's own style has an `@initial`, such as the [fade on a portrait](./StyleProps.md#appearing-and-leaving), both speakers play it: the one who returns fades back in where they were, and the new one fades in while the entry slides. A property named in an `@initial` block moves only when the element's transition names it, as `translate` is named here. A one-level template, `cast { template.portrait #clear { image } }`, suits a game where every appearance should slide.

Saves and checkpoints keep the entries, with each character's framing and pose. The preview on a line and a step back show the cast the game would have at that line, with each kept pose already reached.

The built-in `stage` layout keeps its plain `portrait` slot. Write your own with `replace layout stage` to use a cast.

## The built-in chat

`chat` is a built-in layout for a story told as a phone conversation. Open it, give each character an `avatar` picture, and write ordinary lines:

```sparkdown
define character.RAFFLES {
  name = "Raffles"
  avatar = image.raffles_face
}

define character.BUNNY {
  name = "Bunny"
  avatar = image.bunny:face.smile
}

scene start
  [[open chat]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  The lights flicker.
  BUNNY [send]: Anything you can do about it?
  choose
    * [Pick the lock]
      BUNNY [send]: Pick the lock.
    * [Wait for help]
      BUNNY [send]: Someone will come.
  end
end
```

- The thread scrolls, with the newest message at the bottom. Its stream advances by itself and stacks from the bottom (see [Stacking from the bottom](#stacking-from-the-bottom)), so every message stays, the thread follows the newest one, and it stays where the reader is while they scroll up to reread.
- Each message slides up into place and the messages above it move up.
- A line is not typed letter by letter. While it would be typing, its bubble shows three moving dots, and when the line has typed, the whole message replaces them. The bubble already has its message's size while the dots show, so nothing in the thread moves when the words appear. A click shows the whole message at once, as it shows a whole line anywhere.
- A `[send]` line is the player's own message: it sits on the right, with no name and no avatar. Every other speaker's line sits on the left, with the speaker's `avatar` beside the bubble and the speaker's name above it. The name shows only when the speaker changes, so two messages in a row from Raffles show his name once.
- A line with no speaker shows as a small centred note with no bubble.
- A menu's options show as replies in a strip under the thread. The strip keeps the height of one reply when it is empty, so the thread does not move when replies appear. Write the reply the player sends as a `[send]` line under its option, with the option's own text in brackets so it is not shown twice.

A character's `avatar` is a picture, written `image.` and the picture's name: `avatar = image.raffles_face` shows the picture `[[show portrait raffles_face]]` would. The picture's [options](./Portraits.md#writing-it-in-the-script) follow it, each after a colon, as in a script line: `avatar = image.bunny:face.smile` shows what `[[show portrait bunny:face.smile]]` would. A name no picture has gets the warning "Cannot find image named `raffles_fcae`", and an option the picture does not have gets the warning a script line gets. A picture with no options may also be written as its name in quotes (`avatar = "raffles_face"`). A character with no `avatar` has an empty space where it would be, so their bubbles still line up with everyone else's.

`chat` is opened like any layout, and closed with `[[close chat]]`. While it is open it takes every line of dialogue and narration and every menu, so the text box does not show for them.

### Restyling the chat

The chat and its parts are styled in one style, `style.chat`, with a block for each part, as for any built-in layout:

```sparkdown
override style.chat {
  background_color = "black"
  (>> bubble) {
    background_color = "#3a3a3c"
    padding = "10px 16px"
  }
  (>> avatar) {
    width = "48px"
    height = "48px"
  }
  (>> thread) { gap = "12px" }
}
```

A property written outside every block, such as the `background_color` above, is the whole chat's. The parts are:

| Part | What it is |
| --- | --- |
| `thread` | The stream that holds the messages: its spacing and padding. |
| `message` | One message: its side, its arrival and its states. |
| `row` | The avatar and the message, side by side. |
| `body` | The speaker's name above the bubble, so the name lines up with the bubble whatever size the avatar is. |
| `name` | The line above an incoming message that holds the speaker's name: its spacing, size and opacity. |
| `speakername` | The speaker's name in that line: its weight. |
| `avatar` | The speaker's picture. |
| `bubble` | The bubble around the message. |
| `typing` | The row of dots shown while a line types. |
| `dot` | One dot. Its motion is the `dotpulse` animation. |
| `content` | The message's words. |
| `note` | A line with no speaker. |
| `replies` | The strip of replies under the thread. |
| `choice` | One reply. |

The thread's pacing is written on the layout's own stream, `stream.thread #advance=auto #stack=bottom`. A chat with other pacing, such as a longer `#pause` between messages, is a `replace layout chat` of your own, which takes the built-in one's place; write the props you want on its stream (see [A stream that advances by itself](#a-stream-that-advances-by-itself)).

The chat's look comes from three states of an entry, which any stream's entries have:

- `@typing` holds on an entry while its line types, from the moment the line starts until its last letter is typed or a click shows the whole line. The chat shows `typing` over the bubble and hides `content` under it, keeping its room.
- `@speaker_repeated` holds on an entry whose speaker is the speaker of the entry just before it. The chat hides `name` under it. An entry after a line with no speaker is never `@speaker_repeated`.
- `#variant=send` selects the player's own messages.

An element named `avatar` in any stream's template shows the picture its entry's speaker names with `avatar`, so a thread of your own can show avatars too: `template.bubble #kind=dialogue { avatar { image }; text }`.
