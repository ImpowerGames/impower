# Sparkle UI Guide

Build game UI — menus, HUDs, dialogs, inventory panels — in Sparkdown, the same language you write your story in.

Read in order:

1. **[Introduction](./Introduction.md)** — what Sparkle is and why.
2. **[Basic Concepts](./Structure.md)** — layouts, elements, blocks, classes, content, props, events, and how scripts make up a project.
3. **[Control Flow](./ControlFlow.md)** — `if` / `for` / `match` for dynamic UI.
4. **[Components](./Components.md)** — reusable UI with parameters and slots.
5. **[Interactive Widgets](./Widgets.md)** — buttons, fields, sliders, checkboxes, dropdowns.
6. **[Layouts & Navigation](./Layouts.md)** — `open` and `close`, and `[[open menu to settings]]` for the pages of a menu.
7. **[Styling](./StyleProps.md)** — styles, selectors, breakpoints, and the full style-prop reference.
8. **[Animation & Theme](./AnimationTheme.md)** — movement and shared design values.
9. **[Loading & Preloading](./Loading.md)** — what loads ahead of need, the `load` arrow, and the loading screen.
10. **[Character Portraits](./Portraits.md)** — layered portraits and backgrounds, attributes, named looks, and image-file layers.
11. **[Previewing Suggestions](./SuggestionPreview.md)** — the Game Preview shows an autocomplete suggestion before you accept it.
12. **[Type Checking](./TypeChecking.md)** — warnings about the types in your Luau, and how strict they are.
13. **[Joining Lines](./JoiningLines.md)** — `..` at the end and start of a line, beside a `>` break, `>>` to carry on without a click, and the `<speed>` and `<wait>` tags.
14. **[Video](./Video.md)** — movies on a layer, full-screen cutscenes, their sound, and video formats.
15. **[Previewing a Line](./PreviewingALine.md)** — the route the Game Preview takes to your line: playing its beat, the route button, the route list and the five kinds of decision, played choices, starting values and played values.
16. **[Portrait Morphs](./PortraitMorphs.md)** — portraits that move between their drawn states, such as a blink: preparing the layers, keyframes, clips, timing and the "Show idle animations" switch.
17. **[Fonts](./Fonts.md)** — font files, and the `@bold`, `@italic` and `@bolditalic` files of a family.
18. **[The Web Editor](./WebEditor.md)** — writing, playing and sharing your story in the browser: Story, Scripts, Assets, Share and Settings, on a computer and on a phone.
19. **[Framings](./Framings.md)** — pan and zoom a layer's picture: `define framing.NAME { … }`, the built-in framings, `at` on a line that shows a picture and `to` on `animate`.
20. **[Streams and Casts](./Streams.md)** — `stream` in a layout adds an entry for each line that goes to it: templates, `clear`, `@latest`, scrolling, `#advance` and `#pause` for a stream that advances by itself, replacing at each run with `#replace`, `#carry` and `@carried`, stacking from the bottom with `#stack`, `#add=after` for a template that adds its entry when its line ends, `#from` for an entry that starts level with a named element and moves to its place, and the built-in `chat` layout with `avatar`, `@typing` and `@speaker_repeated`; `cast` keeps one entry per character: whose entry a picture goes to, `#speaker`, `#variant` and how long an entry stays.
21. **[Variants](./Variants.md)** — a word in a cue's brackets labels the line: elements limited to a variant or a speaker, @variant and @speaker in a style, and a variant's own typewriter.
22. **[Text Boxes, Streams and Casts](./TextBoxes.md)** — the parts put together: when an element is on screen, how it appears and leaves, a layout for each kind of text, an exchange and a message thread built step by step, a cast that follows the speaker, and what the preview, stepping back and skipping show, then a phone thread that stacks from the bottom with a reply strip. Its sample projects are `packages/sparkdown/docs/samples/text-boxes` and `packages/sparkdown/docs/samples/phone-thread`.
23. **[Styling Text](./TextStyling.md)** — `*bold*`, `/italic/`, `_underlined_`, `-struck-`, `^centred^`, `~~wavy~~` and `::shaky::` marks, the tags they stand for, how strength stresses a voice, and where a span opens and closes.
24. **[Choices](./Choices.md)** — a `choose` block's options, what the menu shows and what a picked option echoes, options in an `if` or another block, square brackets, and a speaker cue that makes the echo a character's dialogue line.
25. **[Writing Text to the Screen](./WritingText.md)** — `(write TARGET text)` and `(erase TARGET)` to write or clear a named element without a click, `#clear`, writing before a layout opens, and when to bind an element to a variable instead.
26. **[Text Effects](./TextEffects.md)** — letter-by-letter effects on story text with `~~`, `::` and `<name>text</name>`, defining custom `texteffect` blocks with `keyframes`, `timing`, `stagger_delay` and `as`, looping vs. one-time effects, combining nested effects, `tilde_effect` and `colon_effect` on typewriters, and the built-in `wavy`, `shaky`, `rainbow` and `pop` effects.
27. **[Comments](./Comments.md)** — which marker comments out which line: `//` and `/* */` in story text, `--` and `--[[ ]]` in Luau code and interface bodies, why `--` in the story is a dash, and the quick fix for a `//` written in Luau code.
28. **[Lists, Tables and Page Elements](./Elements.md)** — the built-in elements for lists, tables, headings, quotations and foldouts, the `foldoutlabel` a `foldout` makes from its quoted text, and the classes `overflowauto`, `fileinput` and `progressfill`.
29. **[Keywords in a Scene](./Keywords.md)** — which words start a statement in a scene, why such a line ends after them, and the `\` that shows a line of text starting with one.

> Syntax at a glance: an element is `element[.class …] [ "content" ] [ #prop=value ] [ @event=handler ] [ { children } ]`; each class takes a **`.`**; inline props take a **`#`**; an element's children go in **`{ … }`** blocks, whose entries are separated by a new line or **`;`**; a data or config kind, such as a character, a style or an animation, is declared with `define KIND.NAME { … }`, whose fields are separated by a new line or `,` and take quoted text values, with a style's nested rules and an animation's keyframes as parenthesised keys such as `(@hovered) { … }`; `layout` and `component` are declared with `KIND NAME { … }`; control flow uses `then` / `do` / `end`.

---

_For the engine/design specification (audience: contributors), see
[`docs/sparkle/reactive-sparkle-spec.md`](../../../../docs/sparkle/reactive-sparkle-spec.md)._
