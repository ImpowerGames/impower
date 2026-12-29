import { TEXT_COMMAND_CONTENT } from "../../language/sparkdown.text-command";

export const DELIVERY_TAGS: readonly string[] = [
  "speed",
  "pitch",
  "pitch*",
  "p",
  "wait",
  "w",
  "!",
  "/!",
];

export const EFFECT_TAGS: readonly string[] = ["wavy", "shaky"];

const STRESS_TAGS: readonly string[] = ["b", "i", "u"];

export const LOOK_TAGS: readonly string[] = [
  "b",
  "i",
  "u",
  "s",
  "uppercase",
  "allcaps",
  "lowercase",
  "smallcaps",
  "nobr",
  "color",
  "mark",
  "size",
  "align",
  "alpha",
  "font-weight",
  "line-height",
  "cspace",
  "voffset",
  "indent",
  "sub",
  "sup",
  "br",
];

export interface StoryTagArgument {
  form: string;
  required: boolean;
  takes: string;
}

export interface StoryTagHelp {
  does: string;
  argument?: StoryTagArgument;
  closes: boolean;
  closedBy?: string;
}

const COLOR: StoryTagArgument = {
  form: "COLOR",
  required: true,
  takes: "`COLOR` is a color, such as `red`, `amber_60` or `#ff8000`.",
};

const length = (example: string): StoryTagArgument => ({
  form: "LENGTH",
  required: true,
  takes: `\`LENGTH\` is a length, such as ${example}.`,
});

const STRESS: StoryTagArgument = {
  form: "N",
  required: false,
  takes:
    "`N` is how strongly a speaking character stresses the text: a number of at least 0. Without it the strength is 0, which only changes the look.",
};

const SLOWNESS: StoryTagArgument = {
  form: "N",
  required: false,
  takes: "The text types `N` times as slowly: a number greater than 0. Without it `N` is 1.",
};

const INNER_PITCH = "A pitch tag inside it takes over until that tag closes.";

const PITCH: StoryTagHelp = {
  does: `Sets the pitch of the typing voice for the text up to its closing tag, or to the end of the line. ${INNER_PITCH}`,
  argument: {
    form: "N",
    required: true,
    takes: "`N` is a number of semitones above the voice's usual pitch, or below it when negative.",
  },
  closes: true,
};

const PITCH_MULTIPLIER: StoryTagHelp = {
  does: `Multiplies the pitch of a speaking character's typing voice for the text up to \`</pitch>\`, or to the end of the line: the rise and fall of the sentence, and what marks and capital letters add. ${INNER_PITCH}`,
  argument: {
    form: "N",
    required: true,
    takes:
      "`N` is any number: `2` doubles the rise or fall, `1` changes nothing, `0` holds the voice's usual pitch and a negative number turns a rise into a fall.",
  },
  closes: true,
  closedBy: "pitch",
};

const WAIT: StoryTagHelp = {
  does: "Pauses the typing before the text after it.",
  argument: { form: "N", required: true, takes: "`N` is a number of seconds, such as `0.5`." },
  closes: false,
};

const UPPERCASE: StoryTagHelp = { does: "Shows the text in capital letters.", closes: true };

export const STORY_TAG_HELP: Readonly<Record<string, StoryTagHelp>> = {
  speed: {
    does: "Sets how fast the text types up to its closing tag, or to the end of the line. A `<speed>` inside it takes over until that tag closes.",
    argument: {
      form: "N",
      required: true,
      takes:
        "`N` multiplies the typewriter's own pace: `0.5` is half speed, `2` is twice the speed and `0` shows the text at once.",
    },
    closes: true,
  },
  pitch: PITCH,
  "pitch*": PITCH_MULTIPLIER,
  p: PITCH,
  wait: WAIT,
  w: WAIT,
  "!": { does: "Hides the text after it, until `</!>` or the end of the line.", closes: false },
  "/!": { does: "Shows text again after `<!>` hid it.", closes: false },
  wavy: { does: "Moves the letters in a wave.", argument: SLOWNESS, closes: true },
  shaky: { does: "Shakes the letters.", argument: SLOWNESS, closes: true },
  b: { does: "Shows the text in bold.", argument: STRESS, closes: true },
  i: { does: "Shows the text in italics.", argument: STRESS, closes: true },
  u: { does: "Underlines the text.", argument: STRESS, closes: true },
  s: {
    does: "Strikes the text through.",
    argument: {
      ...STRESS,
      takes:
        "`N` is how strongly a speaking character stresses the text: a number of at least 0. Without it the strength is 1.",
    },
    closes: true,
  },
  uppercase: UPPERCASE,
  allcaps: UPPERCASE,
  lowercase: { does: "Shows the text in small letters.", closes: true },
  smallcaps: { does: "Shows the small letters of the text as small capitals.", closes: true },
  nobr: { does: "Keeps the text on one line, with no break between its words.", closes: true },
  color: { does: "Sets the color of the text.", argument: COLOR, closes: true },
  mark: { does: "Highlights the text with a color behind it.", argument: COLOR, closes: true },
  size: { does: "Sets the size of the text.", argument: length("`24px` or `1.5em`"), closes: true },
  align: {
    does: "Aligns the text in its box.",
    argument: {
      form: "SIDE",
      required: true,
      takes: "`SIDE` is `left`, `center`, `right` or `justify`.",
    },
    closes: true,
  },
  alpha: {
    does: "Makes the text see-through.",
    argument: {
      form: "HEX",
      required: true,
      takes: "`HEX` is two hexadecimal digits, from `#00` (invisible) through `#80` (half) to `#ff` (solid).",
    },
    closes: true,
  },
  "font-weight": {
    does: "Sets how thick the letters are.",
    argument: {
      form: "WEIGHT",
      required: true,
      takes: "`WEIGHT` is `normal`, `bold` or a number, such as `300`.",
    },
    closes: true,
  },
  "line-height": {
    does: "Sets the height of the text's lines.",
    argument: {
      form: "N",
      required: true,
      takes: "`N` multiplies the size of the text, such as `1.5`.",
    },
    closes: true,
  },
  cspace: { does: "Sets the space between letters.", argument: length("`2px` or `0.1em`"), closes: true },
  voffset: {
    does: "Raises the text above its line, or lowers it when the length is negative.",
    argument: length("`0.5em` or `-4px`"),
    closes: true,
  },
  indent: { does: "Adds space before the text.", argument: length("`4px` or `2em`"), closes: true },
  sub: { does: "Shows the text as a subscript: small and low on the line.", closes: true },
  sup: { does: "Shows the text as a superscript: small and high on the line.", closes: true },
  br: { does: "Starts a new line.", closes: false },
};

const TAG_CONTENT = new RegExp(TEXT_COMMAND_CONTENT);

export interface StoryTag {
  name: string;
  known: boolean;
  closes: boolean;
  argument?: string;
  effect?: boolean;
}

export interface ParsedStoryTag {
  name: string;
  closes: boolean;
  argument?: string;
}

export type EffectNameLookup = Pick<ReadonlySet<string>, "has">;

export function isBuiltInTagName(name: string): boolean {
  return DELIVERY_TAGS.includes(name) || LOOK_TAGS.includes(name.toLowerCase());
}

const knownBuiltInTag = (name: string): { name: string; effect?: boolean } | undefined => {
  if (DELIVERY_TAGS.includes(name)) return { name };
  const lower = name.toLowerCase();
  if (LOOK_TAGS.includes(lower)) return { name: lower };
  if (EFFECT_TAGS.includes(lower)) return { name: lower, effect: true };
  return undefined;
};

const knownName = (
  name: string,
  effectNames?: EffectNameLookup,
  allowEffect = true,
): { name: string; effect?: boolean } | undefined =>
  knownBuiltInTag(name) ?? (allowEffect && effectNames?.has(name) ? { name, effect: true } : undefined);

export function hasColonTagSyntax(content: string): boolean {
  return /^[^=]*:/.test(content);
}

export function hasUnreadTagSyntax(content: string): boolean {
  return matchTagContent(content).hasUnread;
}

const matchTagContent = (
  content: string,
): {
  written: string;
  hasColonUnread: boolean;
  hasUnread: boolean;
  argument: { argument?: string };
} => {
  const match = TAG_CONTENT.exec(content);
  const written = match?.[2] ?? "";
  const unread = match ? (match[7] ?? "") + content.slice(match.index + match[0].length) : "";
  return {
    written,
    hasColonUnread: /^\s*:/.test(unread),
    hasUnread: unread.trim().length > 0,
    argument: match?.[4] ? { argument: (match[6] ?? "").trim() } : {},
  };
};

export function readStoryTag(content: string, effectNames?: EffectNameLookup): StoryTag {
  const { written, hasColonUnread, hasUnread, argument } = matchTagContent(content);
  if (hasColonUnread) return { name: written, known: false, closes: false };
  const allowEffect = !hasUnread;
  const open = knownName(written, effectNames, allowEffect);
  if (open) {
    return {
      name: open.name,
      known: true,
      closes: false,
      ...argument,
      ...(open.effect ? { effect: true } : {}),
    };
  }
  const closed = written.startsWith("/")
    ? knownName(written.slice(1), effectNames, allowEffect)
    : undefined;
  if (closed && !STORY_TAG_HELP[closed.name]?.closedBy) {
    return {
      name: closed.name,
      known: true,
      closes: true,
      ...argument,
      ...(closed.effect ? { effect: true } : {}),
    };
  }
  return { name: written, known: false, closes: false, ...argument };
}

export function parseStoryTag(content: string): ParsedStoryTag | undefined {
  if (hasColonTagSyntax(content)) return undefined;
  const { written, hasUnread, argument } = matchTagContent(content);
  if (!written || hasUnread) return undefined;
  if (written.startsWith("/")) {
    const name = written.slice(1);
    if (!name) return undefined;
    return { name, closes: true };
  }
  return { name: written, closes: false, ...argument };
}

interface TagLevel {
  level: number;
  refused?: { value: string; least: number; inclusive: boolean; fallback: number };
}

const levelOf = (tag: StoryTag, fallback: number, least: number, inclusive: boolean): TagLevel => {
  const written = tag.argument?.trim() ?? "";
  if (written === "") return { level: fallback };
  const level = Number(written);
  const valid = Number.isFinite(level) && (inclusive ? level >= least : level > least);
  return valid ? { level } : { level: fallback, refused: { value: written, least, inclusive, fallback } };
};

export function storyTagLevel(tag: StoryTag): TagLevel | undefined {
  if (tag.closes) return undefined;
  if (STRESS_TAGS.includes(tag.name)) return levelOf(tag, 0, 0, true);
  if (tag.name === "s") return levelOf(tag, 1, 0, true);
  if (EFFECT_TAGS.includes(tag.name)) return levelOf(tag, 1, 0, false);
  return undefined;
}
