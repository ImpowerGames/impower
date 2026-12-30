import { MORPH_CLAUSE_DOC } from "@impower/sparkdown/src/compiler/morph";
import { directiveKind, type DirectiveBracket } from "@impower/sparkdown/src/compiler/syntax";
import { isLayoutVerb, type LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";

export type DirectiveClausePlace = "image" | LayoutVerb | "load" | "cutscene" | "audio";

const AFTER_A_WITH = "Written after a `with`, it times that animation instead.";

const LAYOUT_TIMING = {
  over: `How long the line's own motion takes, such as its \`using\` transition: \`over 1s\` or \`over 300ms\`. ${AFTER_A_WITH}`,
  after: `How long to wait before the line's own motion starts, such as \`after 0.2s\`. ${AFTER_A_WITH}`,
  ease: `The easing curve of the line's own motion, such as \`ease linear\`. ${AFTER_A_WITH}`,
};

const LAYOUT_CLAUSES = {
  ...LAYOUT_TIMING,
  with: "Plays an animation beside the layout's arrival or departure, such as `with shake`. A line can have several, and they all start with the line. The `over`, `after`, `ease`, `loop` and `once` written after a `with` belong to that animation.",
  using:
    "The transition the layout arrives or leaves by, in place of its own motion, such as `using fade`. A line takes one.",
  wait: "Holds the story until the longest motion the line plays has ended. With words after it, it holds the words; otherwise it holds the end of the line, so the next line starts after the motion. A line with only directives and no `wait` moves on at once. A click finishes the motion, and a motion that repeats forever is not waited for.",
  morph: "Picks a portrait's speech morph on a line that shows a picture. It does nothing on a line that opens or closes a layout.",
  loop: "Repeats the animation of the `with` it is written after, without end. `wait` does not wait for it.",
  once: "Plays the animation of the `with` it is written after through one time, whatever its definition says.",
};

const clearIsNotTimed = (word: string) =>
  `Does nothing on a \`clear\` line: \`${word}\` does not time how the entries leave. Each entry leaves by its own \`@hide\`.`;

const loadTakesOnlyUsing = (word: string) =>
  `Does nothing on a \`load\` line: \`using\` is the only clause it reads, so \`${word}\` changes nothing.`;

export const DIRECTIVE_CLAUSE_DESCRIPTIONS: Readonly<Record<DirectiveClausePlace, Readonly<Record<string, string>>>> = {
  image: {
    over: `How long the line's own motion takes: its show or hide, its \`using\` transition or the travel of \`to\`. Write \`over 2s\` or \`over 300ms\`. ${AFTER_A_WITH}`,
    after: `How long to wait before the line's own motion starts, such as \`after 0.5s\`. ${AFTER_A_WITH}`,
    ease: `The easing curve of the line's own motion, such as \`ease linear\`. ${AFTER_A_WITH}`,
    with: "Plays an animation on the picture, such as `with shake`. A line can have several, and they all start with the line. The `over`, `after`, `ease`, `loop` and `once` written after a `with` belong to that animation.",
    using:
      "The transition the picture arrives or leaves by, in place of the line's own show and hide, such as `using fade`. A line takes one.",
    wait: "Holds the story until the longest motion the line plays has ended: its own motion and every `with`. With words after it, it holds the words; otherwise it holds the end of the line, so the next line starts after the motion. A line with only directives and no `wait` moves on at once. An animation that repeats counts one pass.",
    morph: MORPH_CLAUSE_DOC,
    at: "The framing the picture appears at, such as `at left`. It goes on a line that shows a picture.",
    to: "The framing the picture already on the layer moves to, such as `animate backdrop to left over 4s`. It goes on an `animate` line that names no picture. Without `over`, the picture arrives at once.",
    loop: "Repeats without end. Before the first `with` or after `using`, it is for the video the line shows, which loops anyway; after a `with`, it is for that animation.",
    once: "Plays through one time. Before the first `with` or after `using`, it is for the video the line shows, which then holds its last frame; after a `with`, it is for that animation.",
    mute: "Plays the video the line shows with no sound.",
  },
  open: {
    ...LAYOUT_CLAUSES,
    to: "Opens the layout named next inside the one before it, as in `[[open menu to settings]]`, closing the other layouts open there. It goes right after the layout's name, before the line's other clauses.",
  },
  close: {
    ...LAYOUT_CLAUSES,
    loop: "Does not repeat on a `close` line: the animation of the `with` it is written after plays through one time, as with `once`, so that the layout can leave.",
  },
  clear: {
    over: clearIsNotTimed("over"),
    after: clearIsNotTimed("after"),
    ease: clearIsNotTimed("ease"),
    wait: "Holds the story until the entries the line removes have left, by their `@hide`. With words after it, it holds the words; otherwise it holds the end of the line. A line with only directives and no `wait` moves on at once.",
    morph: "Picks a portrait's speech morph on a line that shows a picture. It does nothing on a `clear` line.",
  },
  load: {
    using:
      "The transition that opens and closes the loading screen for this load, in place of `loading_transition`, such as `using fade`. A line takes one.",
    over: loadTakesOnlyUsing("over"),
    after: loadTakesOnlyUsing("after"),
    ease: loadTakesOnlyUsing("ease"),
    wait: "Not needed on a `load` line, which always holds the story until the load has ended.",
    morph: loadTakesOnlyUsing("morph"),
  },
  cutscene: {
    loop: "Repeats the cutscene until the player clicks. Without it, the cutscene plays once.",
    mute: "Plays the cutscene with no sound.",
    using: "The transition the cutscene arrives by, and leaves by when it ends, such as `using fade`. A line takes one.",
  },
  audio: {
    over: "How long the change in volume takes, such as `over 2s`: a sound that starts fades in, one that stops fades out, and `fade` moves to its new level.",
    after: "How long to wait before the line takes effect, such as `after 0.5s`.",
    to: "The level the sound plays at or fades to, where `0` is silent and `1` is full, such as `fade music to 0.5`.",
    loop: "Repeats the sound until it is stopped.",
    once: "Plays the sound through one time, even on a channel that loops its sounds.",
    mute: "Sets the sound's level to `0`, as `to 0` does. The sound keeps playing, unheard.",
    unmute: "Sets the sound's level back to `1`, as `to 1` does.",
    now: "Takes effect at once, instead of at the next of the looping sound's `cues`.",
    wait: "Holds the rest of the line for as long as the sound's `after` and `over` take. It does not wait for the sound to finish playing.",
  },
};

export const directiveClausePlace = (bracket: DirectiveBracket, control: string): DirectiveClausePlace => {
  const kind = directiveKind(bracket, control);
  if (kind === "layout" && isLayoutVerb(control)) return control;
  return kind === "load" || kind === "cutscene" || kind === "audio" ? kind : "image";
};

export const directiveClauseDescription = (
  bracket: DirectiveBracket,
  control: string,
  clause: string,
): string | undefined => {
  const descriptions = DIRECTIVE_CLAUSE_DESCRIPTIONS[directiveClausePlace(bracket, control)];
  return Object.hasOwn(descriptions, clause) ? descriptions[clause] : undefined;
};
