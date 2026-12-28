import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { LAYOUT_VERBS } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { createSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import {
  DIRECTIVE_CLAUSE_WORDS,
  DIRECTIVE_CONTROL_WORDS,
  DIRECTIVE_FLAG_WORDS,
  directiveOwners,
  directiveValueKind,
  readDirective,
  readSourceDirectives,
  type SourceDirective,
} from "@impower/sparkdown/src/compiler/syntax";
import { getTimeValue } from "../../src/game/core/utils/getTimeValue";
import { compareEngines } from "@impower/sparkdown/test/compiler/scopeEquality";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { layoutStreams } from "@impower/sparkdown/src/compiler/syntax";
import { beforeAll, describe, expect, test } from "vitest";
import { MAIN_URI, compileUI, createHarness } from "../ui/harness/uiTestHarness";
import { choicesOf } from "@impower/sparkdown/test/vmReads";
import { messageText } from "@impower/sparkdown/test/reportText";

const STRAY_CLAUSE_CODES: ReadonlySet<string> = new Set([
  "second-layout-name",
  "in-between-layouts",
  "missing-to-between-layouts",
  "unknown-clause",
  "unread-clause-text",
  "second-morph-name",
  "second-clause-value",
  "value-after-bare-clause",
]);

const CLAUSE_WITHOUT_VALUE: Readonly<Record<string, string | undefined>> = {
  "missing-animation-name": "with",
  "missing-modulation-name": "with",
  "missing-transition-name": "using",
  "missing-ease-name": "ease",
  "missing-clause-time": undefined,
  "missing-framing-name": undefined,
  "missing-fade-level": "to",
  "missing-inner-layout": "to",
};

type Bracket = "image" | "audio";
type Row = readonly [label: string, bracket: Bracket, text: string];

const PUNCTUATION = [..."!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"];

const SEPARATOR_CONTEXTS: readonly (readonly [context: string, bracket: Bracket, before: string, after: string])[] = [
  ["name with a clause word after", "image", "mia", "morph"],
  ["name with a clause word before", "image", "morph", "x"],
  ["value with a clause word after", "image", "mia with x", "morph"],
  ["value with a clause word before", "image", "mia with morph", "x"],
  ["word after a flag with a clause word after", "image", "mia wait x", "morph"],
  ["word after a flag with a clause word before", "image", "mia wait morph", "x"],
  ["word after a complete clause with a clause word after", "image", "mia with shake x", "morph"],
  ["word after a complete clause with a clause word before", "image", "mia with shake morph", "x"],
  ["audio name with a clause word after", "audio", "play music x", "with"],
  ["audio value with a clause word after", "audio", "play music theme with x", "over"],
  ["audio word after a flag with a clause word after", "audio", "play music theme loop x", "with"],
];

const SEPARATOR_ROWS: Row[] = PUNCTUATION.flatMap((c): Row[] =>
  SEPARATOR_CONTEXTS.map(([context, bracket, before, after]): Row => [
    `${context} ${JSON.stringify(c)}`,
    bracket,
    `${before}${c}${after}${after === "morph" ? " talk" : ""}`,
  ]),
);

const KINDS: readonly (readonly [kind: string, bracket: Bracket, plain: string])[] = [
  ["image", "image", "mia"],
  ["image with a control", "image", "show backdrop mia"],
  ["audio", "audio", "play music theme"],
  ["open (layout)", "image", "open menu"],
  ["close (layout)", "image", "close menu"],
  ["clear (layout)", "image", "clear menu"],
  ["open to", "image", "open main to menu"],
  ["load", "image", "load mia"],
  ["cutscene", "image", "play intro"],
];

const KIND_ROWS: Row[] = KINDS.flatMap(([kind, bracket, plain]): Row[] => {
  const verb = plain.split(" ")[0]!;
  const rest = plain.split(" ").slice(1).join(" ");
  return [
    [`${kind}: plain`, bracket, plain],
    [`${kind}: a value spelled like a clause word`, bracket, `${plain} with wait`],
    [`${kind}: a tag`, bracket, `${plain} # note`],
    [`${kind}: a word after a complete clause`, bracket, `${plain} with shake garbage`],
    [`${kind}: a flag, then a value spelled like a clause word`, bracket, `${plain} wait with over`],
    [`${kind}: opens with a clause word`, bracket, rest ? `${verb} with ${rest}` : `with ${plain}`],
    [`${kind}: opens with a flag`, bracket, rest ? `${verb} wait ${rest}` : `wait ${plain}`],
  ];
});

const CONTROL_ROWS: Row[] = [...DIRECTIVE_CONTROL_WORDS, ...LAYOUT_VERBS].flatMap((control): Row[] => [
  [`control \`${control}\` in an image directive`, "image", `${control} pane mia with shake`],
  [`control \`${control}\` in an audio directive`, "audio", `${control} music theme with echo`],
  [`control \`${control}\` before a clause word`, "image", `${control} with mia`],
  [`control \`${control}\` before a clause word in an audio directive`, "audio", `${control} with theme`],
]);

const CLAUSE_WORD_ROWS: Row[] = DIRECTIVE_CLAUSE_WORDS.flatMap((word): Row[] => [
  [`clause word \`${word}\` in an image directive`, "image", `mia ${word} x`],
  [`clause word \`${word}\` in an audio directive`, "audio", `play music theme ${word} x`],
]);

const DELIMITER_ROWS: Row[] = [
  ["doubled image opener inside a name", "image", "mia[[morph talk"],
  ["doubled audio opener inside a name", "image", "mia((morph talk"],
  ["doubled image opener inside an audio name", "audio", "play music x[[loop"],
  ["doubled audio opener inside an audio name", "audio", "play music x((loop"],
  ["backslash before the image closer", "image", "mia with x\\]] morph talk"],
  ["backslash before the audio closer", "audio", "play music x\\)) loop"],
  ["escaped closer characters", "image", "mia with x\\]\\] morph talk"],
  ["single closer character in a name", "image", "mia]x morph talk"],
  ["single closer character in an audio name", "audio", "play music x)y loop"],
  ["hash attached on the left of a word", "image", "mia# note morph none"],
  ["hash attached on the right of a word", "image", "mia #note morph none"],
  ["hash after a clause value", "image", "mia morph talk#"],
  ["hash attached in an audio directive", "audio", "play music theme# loop"],
  ["two hashes", "image", "mia ## note morph none"],
  ["no-break space inside a clause", "image", "mia morph talk"],
  ["no-break space after a clause value", "image", "mia morph talk wait"],
  ["vertical tab after a clause value", "image", "mia morph talk\u000bwait"],
  ["form feed after a clause value", "image", "mia morph talk\u000cwait"],
  ["em space after a clause value", "image", "mia morph talk wait"],
  ["ideographic space after a clause value", "image", "mia morph talk　wait"],
  ["no-break space in an audio directive", "audio", "play music theme loop"],
  ["tab between words", "image", "mia\tmorph\ttalk"],
  ["several spaces between words", "image", "mia  morph   talk "],
  ["quoted name", "image", `"mia"`],
  ["quoted target after a control", "image", `show "mia"`],
  ["quoted name after a target", "image", `show backdrop "mia"`],
  ["quoted name before a clause", "image", `"mia" morph talk`],
  ["quoted name with a doubled image opener", "image", `"mia[[morph"`],
  ["single-quoted name", "image", `'mia'`],
  ["quoted sound name", "audio", `play music "theme"`],
  ["quoted sound name before a flag", "audio", `play music "theme" loop`],
];

const OPENING_ROWS: Row[] = [
  ["image opens with `with`", "image", "with shake"],
  ["image opens with `wait`", "image", "wait"],
  ["image opens with `morph`", "image", "morph talk"],
  ["image opens with `over`", "image", "over 1s"],
  ["audio opens with `with`", "audio", "with echo"],
  ["audio opens with `loop`", "audio", "loop"],
  ["audio opens with `to`", "audio", "to 0.5"],
];

const CLAUSE_ROWS: Row[] = [
  ["with", "image", "mia with shake"],
  ["after and over", "image", "mia after 0.5 over 1s"],
  ["ease", "image", "mia ease linear"],
  ["morph", "image", "mia morph talk"],
  ["morph none", "image", "mia morph none"],
  ["two morph clauses", "image", "mia morph talk morph shout"],
  ["to", "image", "mia to 0.5"],
  ["at a framing", "image", "show backdrop mia at left"],
  ["to a framing", "image", "animate backdrop to sofa over 1s"],
  ["at that is not a name", "image", "show backdrop mia at 5"],
  ["at on a layout", "image", "open menu at left"],
  ["audio at", "audio", "play music theme at left"],
  ["morph named like a flag", "image", "mia morph wait"],
  ["morph named like a clause word that takes a value", "image", "mia morph over"],
  ["ease named like itself", "image", "mia ease ease"],
  ["after named like a word that takes a value", "image", "mia after morph"],
  ["flags", "image", "mia wait loop once mute unmute now"],
  ["tag before any clause", "image", "mia # note morph none"],
  ["number after a flag", "image", "mia wait 1s"],
  ["empty value", "image", "mia morph"],
  ["empty `with`", "image", "mia with"],
  ["empty `ease`", "image", "mia ease"],
  ["empty audio `with`", "audio", "play music theme with"],
  ["empty value after a value", "image", "mia with shake over"],
  ["value that is not a name", "image", "mia morph = talk"],
  ["clause word as a qualified state", "image", "mia:mouth.morph"],
  ["clause word after a tilde, as one unknown name", "image", "mia~mouth.morph"],
  ["clause after a qualified state", "image", "mia:mouth.morph with shake"],
  ["target and composition", "image", "show backdrop mia + bunny morph talk with shake"],
  ["composition without a control", "image", "mia+bunny morph talk"],
  ["open with a clause before `to`", "image", "open main with shake to menu"],
  ["open to a number", "image", "open main to 3"],
  ["open with `to` and no name", "image", "open main to"],
  ["open to a name with a stray word", "image", "open main to menu extra"],
  ["open to two names", "image", "open main to menu to pane"],
  ["open to a name, then to a number", "image", "open main to menu to 3"],
  ["close to a name", "image", "close main to menu"],
  ["clear to a name", "image", "clear textstream to menu"],
  ["clear the textstream", "image", "clear textstream"],
  ["play without a video", "image", "play"],
  ["play two videos", "image", "play intro+outro"],
  ["play with a second name", "image", "play intro outro"],
  ["play with a name after a flag", "image", "play intro loop extra"],
  ["a time that is not a time", "image", "mia after soon"],
  ["a negative volume", "image", "mia to -1"],
  ["an animation that is not a name", "image", "mia with 3"],
  ["a flag with a number", "image", "mia now 2"],
  ["filtered names in a composition", "image", "mia + bunny:mouth.open~eyes.closed"],
  ["audio volume that is not a number", "audio", "fade music theme to loud"],
  ["audio to and over", "audio", "fade music theme to 0.5 over 2s"],
  ["audio flags", "audio", "play music theme loop mute now"],
  ["audio with named like a clause word", "audio", "play music theme loop with over"],
  ["audio tag between words", "audio", "play music theme # note loop"],
  ["none as a name", "image", "none"],
  ["none as a name after a target", "image", "show pane none with shake"],
  ["none in a composition", "image", "mia + none+bunny morph talk"],
  ["none inside longer names", "image", "#none nonexistent x.none"],
  ["none with a filter", "image", "none:mouth.open"],
  ["none as a sound name", "audio", "play music none loop"],
  ["two `with` clauses", "image", "animate portrait with shake with spin"],
  ["two `with` clauses on a bare picture line", "image", "mia with spin with shake"],
  ["two `with` clauses on a layout line", "image", "open menu with spin with shake"],
  ["timing before a `with`", "image", "animate backdrop to left over 1s after 2s ease linear with shake"],
  ["timing after a `with`", "image", "animate backdrop to left with shake over 1s after 2s ease linear"],
  ["timing on each side of a `with`", "image", "animate backdrop to left over 1s with shake over 2s ease ease_out"],
  ["timing on each side of two `with` clauses", "image", "animate portrait over 2s with shake ease linear with spin over 5s"],
  ["`after` before one `with` and none after it", "image", "animate backdrop to left after 1s with shake"],
  ["`over` after one `with` and none before it", "image", "animate backdrop to left with shake over 1s"],
  ["every timing word before one `with`", "image", "animate backdrop to left over 4s after 1s ease linear with shake"],
  ["timing words on each side of two `with` clauses, none on the second", "image", "show portrait mia over 1s with spin after 2s with shake"],
  ["timing words after the second of two `with` clauses only", "image", "open menu with spin with shake over 0.5s ease linear"],
  ["`loop` and `once` after a `with`", "image", "animate portrait with shake loop with spin over 2s once"],
  ["`loop` and `once` before a `with`", "image", "show backdrop mia loop once with shake"],
  ["`using` before a `with`", "image", "show portrait mia using fade over 2s with shake"],
  ["`using` after a `with`", "image", "show portrait mia with shake over 1s using fade after 2s"],
  ["`using` between two `with` clauses", "image", "show portrait mia with shake using fade over 1s with spin ease linear"],
  ["timing words after `using`", "image", "hide portrait with spin using fade over 1s ease linear"],
  ["a second `using`", "image", "show portrait mia using fade with shake using screenfade"],
  ["`using` on an `animate` that names no picture", "image", "animate portrait using fade using screenfade"],
  ["`using` on `open`", "image", "open menu using fade over 0.3s with shake over 0.5s"],
  ["`using` on `close`", "image", "close menu with shake using fade after 1s"],
  ["`using` on `open … to …`", "image", "open main to menu using fade ease linear"],
  ["a second `using` on `open`", "image", "open menu using fade with shake using screenfade"],
  ["a second `using` on `open … to …`", "image", "open main to menu using fade using screenfade"],
  ["`using` on `clear`", "image", "clear textstream using fade using screenfade"],
  ["an empty `with` between two", "image", "animate portrait with shake with with spin"],
  ["two `with` clauses on a `load` line", "image", "load mia with fade with shake"],
  ["two `with` clauses on a `play` line", "image", "play intro with fade with shake"],
  ["`using` on a `load` line", "image", "load mia using fade"],
  ["`using` on a `play` line", "image", "play intro loop using fade"],
  ["a second `using` on a `load` line", "image", "load mia using fade using screenfade"],
  ["a second `using` on a `play` line", "image", "play intro using fade mute using screenfade"],
  ["a second `with` on a sound line", "audio", "play music theme with echo with reverb"],
  ["a transition after `with`", "image", "show portrait mia with fade over 1s with shake"],
  ["a transition after `with` on a screen line", "image", "open menu using fade with screenfade"],
  ["a transition after `with` on an `animate` that names no picture", "image", "animate portrait with fade"],
];

const ROWS: Row[] = [
  ...CLAUSE_ROWS,
  ...KIND_ROWS,
  ...CONTROL_ROWS,
  ...CLAUSE_WORD_ROWS,
  ...DELIMITER_ROWS,
  ...OPENING_ROWS,
  ...SEPARATOR_ROWS,
];

const directive = (bracket: Bracket, text: string) => (bracket === "image" ? `[[${text}]]` : `((${text}))`);

const lines = ["scene start", ...ROWS.flatMap(([, bracket, text], i) => [`  ${directive(bracket, text)}`, `  Line ${i + 1}.`]), "end", ""];
const source = lines.join("\n");
const lineOf = (i: number) => 1 + i * 2;

const variables = GRAMMAR_DEFINITION.variables as unknown as Record<string, string[]>;
const BRACKET_CONTROLS = [
  ...variables["IMAGE_CONTROL_KEYWORDS"]!,
  ...LAYOUT_VERBS,
  ...variables["LOAD_CONTROL_KEYWORDS"]!,
  ...variables["MOVIE_CONTROL_KEYWORDS"]!,
];
const AUDIO_CONTROLS = variables["AUDIO_CONTROL_KEYWORDS"]!;
interface Reading {
  links: string[];
  pick?: string;
  strays: string[];
  valueErrors: string[];
  flagArguments: string[];
  clearWarning: boolean;
  playArity: boolean;
  unrecognizedControl?: string;
  implicitNames: string[];
  extraWiths: string[];
  extraUsings: string[];
  usingLineWiths: string[];
  withTransitions: string[];
  timing: string[];
}

const empty = (): Reading => ({
  links: [],
  strays: [],
  valueErrors: [],
  flagArguments: [],
  clearWarning: false,
  playArity: false,
  implicitNames: [],
  extraWiths: [],
  extraUsings: [],
  usingLineWiths: [],
  withTransitions: [],
  timing: [],
});

const TIMING_WORDS = ["over", "after", "ease"];

const timingOf = (owner: string, values: Record<string, unknown>) =>
  TIMING_WORDS.flatMap((keyword) => (values[keyword] === undefined ? [] : [`${owner} ${keyword} ${values[keyword]}`]));

const writtenTiming = (owner: string, clauses: readonly { word: { text: string }; value?: { text: string } }[]) => {
  const values: Record<string, unknown> = {};
  for (const { word, value } of clauses) {
    values[word.text] = word.text === "ease" ? value?.text : getTimeValue(value?.text);
  }
  return timingOf(owner, values);
};

const isName = (text: string) => directiveValueKind(text) === "name";
const isLookedUpName = (text: string) =>
  isName(text) || /^[_\p{L}][0-9_\p{L}-]*(?:@[0-9_\p{L}][0-9_\p{L}-]*)*(?:~[0-9_\p{L}][0-9_\p{L}.-]*)+$/u.test(text);
const isAmount = (text: string) => {
  const kind = directiveValueKind(text);
  return kind === "time" || kind === "number";
};

interface Chunk {
  tag: string;
  control: string;
  target?: string;
  to?: string[];
  assets: string[];
  clauses: Record<string, unknown>;
  with?: { name: string; after?: number; over?: number; ease?: string }[];
}

interface Parsed {
  word: { text: string };
  takesValue: boolean;
  value?: { text: string };
}

function expected(bracket: Bracket, content: string, chunk: Chunk, parsed: readonly Parsed[]): Reading {
  const reading = empty();
  const words = content.split(/[ \t]+/);
  const written = (word: string | undefined) => !!word && words.includes(word);
  const controlWritten = words.filter(Boolean)[0] === chunk.control;
  const target = written(chunk.target) && controlWritten ? chunk.target : undefined;
  const clauses = chunk.clauses;
  const value = (key: string) => (Object.hasOwn(clauses, key) && typeof clauses[key] === "string" ? (clauses[key] as string) : undefined);
  const link = (role: string, text: string) => reading.links.push(`${role}:${text}`);
  const imageNames = () => {
    for (const asset of chunk.assets) {
      const base = asset.split(":")[0]!;
      if (!isLookedUpName(base) || base === "none") continue;
      if (/^[^:]+(?::[^:\s]+)+$/u.test(asset)) link("filteredimage", asset);
      link("filteredimage", base);
    }
  };
  if (chunk.tag === "audio") {
    if (target) link("channel", target);
    for (const asset of chunk.assets) if (isName(asset) && asset !== "none") link("layeredaudio", asset);
    const modulation = value("with");
    if (modulation && isName(modulation)) link("modulation", modulation);
  } else {
    if (chunk.tag === "layout") {
      if (target) link("layout", target);
      for (const step of chunk.to ?? []) link("layout", step);
      reading.strays.push(...chunk.assets.filter((asset) => isName(asset.split(":")[0]!)));
    } else if (chunk.tag === "load") {
      if (target) link("load", target);
      for (const asset of chunk.assets) {
        const base = asset.split(":")[0]!;
        if (isLookedUpName(base) && base !== "none") link("load", base);
      }
    } else if (chunk.tag === "cutscene") {
      if (target && !target.includes("+")) link("video", target);
    } else {
      if (target) link("layer", target);
      imageNames();
    }
    const withNames = (chunk.with ? chunk.with.map((entry) => entry.name) : [value("with")]).filter(
      (name): name is string => !!name && isName(name),
    );
    const usingLine = chunk.tag === "load" || chunk.tag === "cutscene";
    for (const name of withNames) link(usingLine ? "transition" : "animation", name);
    if (!usingLine) {
      reading.withTransitions = withNames.filter((name) => !context?.animation?.[name] && !!context?.transition?.[name]);
    }
    for (const clause of parsed) {
      if (clause.word.text === "using" && clause.value && isName(clause.value.text)) link("transition", clause.value.text);
    }
    for (const ease of [value("ease"), ...(chunk.with ?? []).map((entry) => entry.ease)]) {
      if (ease && isName(ease)) link("ease", ease);
    }
    if (chunk.tag === "image") {
      for (const key of ["at", "to"]) {
        const framing = value(key);
        if (framing && isName(framing)) link("framing", framing);
      }
    }
    if (chunk.tag !== "layout") reading.implicitNames = chunk.assets.filter((asset) => asset.includes(":"));
  }
  if (chunk.tag === "image" && parsed.some((clause) => clause.word.text === "morph")) {
    const pick = clauses["morph"];
    if (pick === undefined) reading.pick = "(missing)";
    else if (pick !== "none") reading.pick = String(pick);
  }
  let last: Parsed | undefined;
  parsed.forEach((clause, index) => {
    const keyword = clause.word.text;
    if (DIRECTIVE_CLAUSE_WORDS.includes(keyword)) {
      last = clause;
      if (DIRECTIVE_FLAG_WORDS.includes(keyword)) {
        const next = parsed[index + 1];
        if (next && !next.takesValue && !DIRECTIVE_CLAUSE_WORDS.includes(next.word.text) && isAmount(next.word.text)) {
          reading.flagArguments.push(`${keyword} ${next.word.text}`);
        }
      }
      if (!clause.takesValue || keyword === "morph" || (bracket === "audio" && keyword === "ease")) return;
      if (keyword === "at" && chunk.tag !== "image") return;
      const given = clause.value?.text;
      if (given === undefined) {
        reading.valueErrors.push(`${keyword}:missing`);
        return;
      }
      const kind = directiveValueKind(given);
      const invalid =
        keyword === "after" || keyword === "over"
          ? kind !== "time" && kind !== "number"
          : (keyword === "at" || keyword === "to") && chunk.tag === "image"
            ? kind !== "name"
            : keyword === "to" && chunk.tag === "layout"
            ? true
            : keyword === "to"
            ? kind !== "number" || Number(given) < 0
            : kind !== "name";
      if (invalid) reading.valueErrors.push(`${keyword}:invalid`);
      return;
    }
    if (chunk.tag === "cutscene") return;
    if (last && !last.takesValue && isAmount(keyword)) return;
    reading.strays.push(keyword);
  });
  if (chunk.tag === "audio") {
    reading.extraWiths = parsed.filter((clause) => clause.word.text === "with").slice(1).map((clause) => clause.word.text);
  }
  if (chunk.tag === "load" || chunk.tag === "cutscene") {
    reading.usingLineWiths = parsed
      .filter((clause) => clause.word.text === "with")
      .map((clause) => `${clause.word.text} ${clause.value?.text ?? ""}`.trim());
  }
  if (
    (chunk.tag === "layout" && chunk.control !== "clear") ||
    (chunk.tag === "image" && !(chunk.control === "animate" && chunk.assets.length === 0)) ||
    chunk.tag === "load" ||
    chunk.tag === "cutscene"
  ) {
    reading.extraUsings = parsed.filter((clause) => clause.word.text === "using").slice(1).map((clause) => clause.word.text);
  }
  if (chunk.tag === "layout" && controlWritten && chunk.control === "clear") {
    reading.clearWarning =
      !chunk.target ||
      (chunk.target !== "textstream" &&
        Boolean(sparkle?.layouts?.[chunk.target]) &&
        layoutStreams(sparkle, chunk.target).length === 0);
  }
  if (chunk.tag === "cutscene") {
    const strayName = parsed.some((clause) =>
      clause.takesValue
        ? !["with", "using", "ease"].includes(clause.word.text) && !!clause.value && isName(clause.value.text)
        : !DIRECTIVE_CLAUSE_WORDS.includes(clause.word.text) && isName(clause.word.text),
    );
    reading.playArity = !target || target.includes("+") || chunk.assets.length > 0 || strayName;
  }
  if (controlWritten && !(bracket === "image" ? BRACKET_CONTROLS : AUDIO_CONTROLS).includes(chunk.control)) {
    reading.unrecognizedControl = chunk.control;
  }
  reading.timing.push(
    ...timingOf("line", chunk.clauses),
    ...(chunk.with ?? []).flatMap((entry, i) => timingOf(`with ${i + 1}`, entry)),
  );
  return normalize(reading);
}

const sorted = (list: string[]) => [...new Set(list)].sort();

function normalize(reading: Reading): Reading {
  return {
    ...reading,
    links: sorted(reading.links),
    strays: sorted(reading.strays),
    valueErrors: sorted(reading.valueErrors),
    flagArguments: sorted(reading.flagArguments),
    implicitNames: sorted(reading.implicitNames),
    extraWiths: sorted(reading.extraWiths),
    extraUsings: sorted(reading.extraUsings),
    usingLineWiths: sorted(reading.usingLineWiths),
    withTransitions: sorted(reading.withTransitions),
    timing: sorted(reading.timing),
  };
}

const CHOICE_DIRECTIVES: readonly (readonly [label: string, text: string])[] = [
  ["choice brackets", "Go ((a [x] b)) now"],
  ["choice brackets inside braces", "Go ((a {[x]} b)) now"],
  ["a long-string bracket", "Go ((a {[[a]]} b)) now"],
  ["a levelled long-string bracket", "Go ((a {[=[a]=]} b)) now"],
  ["a long comment bracket", "Go ((a {1 --[[c]] + 1} b)) now"],
  ["an indexing bracket", "Go ((a {t[1]} b)) now"],
  ["a comment after the choice brackets", "Go ((a [x] /* c */ b)) now"],
  ["clauses after the choice brackets", "Go ((play music theme [x] loop)) now"],
  ["an image directive after the choice brackets", "Go [x] [[mia {t[1]} morph talk]] now"],
  ["a directive closed before the choice brackets", "Go ((a b)) [x] now"],
  ["a directive closed inside the choice brackets", "Go ((a [b)) c] d"],
  ["a directive closed both inside and after the choice brackets", "Go ((a [x)) y] z)) now"],
  ["a closer inside a tag after the choice brackets", "Go ((a [x] # note)) now"],
  ["an opener split by the choice brackets", "Go ([x](b)) now"],
  ["a directive closed right inside the choice brackets", "Go [[[mia with shake]]] now"],
  ["an opener split by a comment and the choice brackets", "Go (/* c */[x](b)) now"],
  ["an opener split by the choice brackets and a comment", "Go ([x]/* c */(b)) now"],
  ["an opener split by a comment inside the choice brackets", "Go ([/* c */(b))] now"],
  ["a directive left open inside the choice brackets", "Go [((play music theme] now"],
  ["an image directive left open at the line's end", "Go [x] [[mia with shake"],
  ["an audio directive left open at the line's end", "Go [x] ((play music theme loop"],
  ["a directive left open at the line's end without choice brackets", "Go [[mia with shake"],
  ["an image opener left open inside a styled span", "Go *a [[mia with shake* now"],
  ["an audio opener left open inside a styled span", "Go *a ((play music theme* now"],
];

const UNREAD_CHOICE_DIRECTIVES = [
  "choice brackets",
  "a long-string bracket",
  "a levelled long-string bracket",
  "a long comment bracket",
  "a comment after the choice brackets",
  "clauses after the choice brackets",
  "a directive closed inside the choice brackets",
  "a directive closed both inside and after the choice brackets",
  "a closer inside a tag after the choice brackets",
  "an opener split by the choice brackets",
  "an opener split by a comment and the choice brackets",
  "an opener split by the choice brackets and a comment",
  "an opener split by a comment inside the choice brackets",
  "a directive left open inside the choice brackets",
  "an image directive left open at the line's end",
  "an audio directive left open at the line's end",
  "a directive left open at the line's end without choice brackets",
  "an image opener left open inside a styled span",
  "an audio opener left open inside a styled span",
];

const CHOICE_ROWS: (readonly [label: string, text: string])[] = CHOICE_DIRECTIVES.flatMap(([label, text]) => [
  [label, text] as const,
  [`${label}, with a divert`, `${text} -> next`] as const,
]);

const CHOICE_LINE = 2;

const choiceSource = (text: string) =>
  ["scene start", "  choose", `    + ${text}`, "      Body.", "      done", "  end", "end", "scene next", "  Next.", "  done", "end", ""].join("\n");

function compilerReadingsOf(text: string, keep: (line: number, from: number) => boolean): Map<number, Reading> {
  const readings = new Map<number, Reading>();
  const documents = new SparkdownDocumentRegistry(["references", "implicits"]);
  documents.set({ textDocument: { uri: MAIN_URI, text, version: 1, languageId: "sparkdown" } });
  const doc = documents.get(MAIN_URI)!;
  const reading = (line: number) => {
    let found = readings.get(line);
    if (!found) readings.set(line, (found = empty()));
    return found;
  };
  const annotations = documents.annotations(MAIN_URI);
  const references = annotations.references.iter();
  while (references.value) {
    const ref = references.value.type as any;
    const types: string[] = ref.selectors?.[0]?.types ?? [];
    const role = ref.usage === "divert" ? "load" : types[0];
    const line = doc.positionAt(references.from).line;
    if (role && keep(line, references.from)) reading(line).links.push(`${role}:${doc.read(references.from, references.to)}`);
    references.next();
  }
  const implicits = annotations.implicits.iter();
  while (implicits.value) {
    const line = doc.positionAt(implicits.from).line;
    if (implicits.value.type === "filteredimage" && keep(line, implicits.from)) reading(line).implicitNames.push(doc.read(implicits.from, implicits.to));
    implicits.next();
  }
  const { program } = compileUI(text);
  for (const diagnostic of (program.diagnostics?.[MAIN_URI] ?? []) as any[]) {
    const line = diagnostic.range.start.line;
    if (!keep(line, doc.offsetAt(diagnostic.range.start))) continue;
    const code = String(diagnostic.code);
    const values = diagnostic.data?.values ?? {};
    const message = messageText(diagnostic.message);
    const at = doc.read(doc.offsetAt(diagnostic.range.start), doc.offsetAt(diagnostic.range.end));
    if (code === "morph-clause-unknown" || code === "equals-in-morph-clause") reading(line).pick = at;
    else if (code === "unnamed-morph-clause") reading(line).pick = "(missing)";
    else if (STRAY_CLAUSE_CODES.has(code)) reading(line).strays.push(at);
    else if (Object.hasOwn(CLAUSE_WITHOUT_VALUE, code)) {
      const word = CLAUSE_WITHOUT_VALUE[code] ?? values.clause;
      reading(line).valueErrors.push(`${word}:${at === word ? "missing" : "invalid"}`);
    } else if (code === "value-after-flag") reading(line).flagArguments.push(at.split(/[ \t]+/).join(" "));
    else if (["late-layout-path", "to-on-close", "to-on-clear"].includes(code)) reading(line).valueErrors.push(`to:${at === "to" ? "missing" : "invalid"}`);
    else if (message.endsWith("has no stream to clear.") || code === "unnamed-clear") reading(line).clearWarning = true;
    else if (code === "not-one-video") reading(line).playArity = true;
    else if (code === "unknown-command" || code === "unknown-audio-control") reading(line).unrecognizedControl = at;
    else if (code === "second-with") reading(line).extraWiths.push(at);
    else if (code === "second-using") reading(line).extraUsings.push(at);
    else if (code === "using-line" || code === "using-line-form") {
      const end = doc.offsetAt(diagnostic.range.end);
      const named = /^[ \t]+([^ \t\]]+)/.exec(doc.read(end, end + 64))?.[1];
      reading(line).usingLineWiths.push(`${at} ${named ?? ""}`.trim());
    } else if (["transition-in-with-clause", "refused-transition", "transition-on-clear", "second-transition"].includes(code)) {
      reading(line).withTransitions.push(at);
    }
  }
  for (const directive of readSourceDirectives(parser.parse(text), (a, b) => text.slice(a, b))) {
    const line = doc.positionAt(directive.from).line;
    if (!keep(line, directive.from)) continue;
    const owners = directiveOwners(directive.kind, directive.clauses);
    reading(line).timing.push(
      ...writtenTiming("line", owners.line),
      ...owners.withs.filter((entry) => entry.name).flatMap((entry, i) => writtenTiming(`with ${i + 1}`, entry.clauses)),
    );
  }
  for (const [line, found] of readings) readings.set(line, normalize(found));
  return readings;
}

interface Seen {
  bracket: Bracket;
  assets: string[];
  chunk: Chunk;
}

interface Written extends Seen {
  content: string;
  parsed: Parsed[];
}

function spyOnChunks(harness: ReturnType<typeof createHarness>): Seen[] {
  const parser = (harness.game.module as any).interpreter._parser;
  const seen: Seen[] = [];
  const original = parser.directiveChunk.bind(parser);
  parser.directiveChunk = (state: unknown, directive: { kind: string; assets: string[] }) => {
    const chunk = original(state, directive);
    seen.push({ bracket: directive.kind === "audio" ? "audio" : "image", assets: directive.assets, chunk });
    return chunk;
  };
  return seen;
}

const DIRECTIVE_TEXT = /\[\[(.*?)\]\]|\(\((.*?)\)\)/g;

function writtenOn(text: string, line: number, seen: readonly Seen[]): Written[] {
  const written = [...(text.split("\n")[line] ?? "").matchAll(DIRECTIVE_TEXT)];
  return seen.map((found, index) => {
    const match = written[index];
    const content = match?.[1] ?? match?.[2] ?? "";
    return { ...found, content, parsed: readDirective(found.bracket, content).clauses };
  });
}

let sparkle: SparkProgram["sparkle"];
let context: { animation?: Record<string, unknown>; transition?: Record<string, unknown> } | undefined;

const readingOf = (found: Written) => expected(found.bracket, found.content, found.chunk, found.parsed);

const compilerReadings = new Map<number, Reading>();
const interpreterReadings = new Map<number, Reading>();
const choiceCompilerReadings = new Map<string, Reading>();
const choiceInterpreterReadings = new Map<string, Reading>();

beforeAll(async () => {
  for (const [line, found] of compilerReadingsOf(source, (line) => line % 2 === 1)) compilerReadings.set(line, found);
  for (let start = 0; start < ROWS.length; start += 100) {
    const harness = createHarness(source);
    await harness.ready;
    if (start === 0) {
      sparkle = harness.game.program?.sparkle;
      context = {
        animation: harness.game.context?.["animation"] as Record<string, unknown> | undefined,
        transition: harness.game.context?.["transition"] as Record<string, unknown> | undefined,
      };
    }
    const seen = spyOnChunks(harness);
    const end = Math.min(start + 100, ROWS.length);
    for (let i = start; i < end; i += 1) {
      seen.length = 0;
      harness.reset();
      await harness.preview(lineOf(i));
      const found = seen[0];
      if (found) interpreterReadings.set(lineOf(i), readingOf(writtenOn(source, lineOf(i), [found])[0]!));
    }
    harness.reset();
    seen.length = 0;
  }

  for (const [label, text] of CHOICE_ROWS) {
    const rowSource = choiceSource(text);
    const divertAt = rowSource.indexOf(" -> ");
    const found = compilerReadingsOf(rowSource, (line, from) => line === CHOICE_LINE && (divertAt < 0 || from < divertAt)).get(CHOICE_LINE);
    if (found) choiceCompilerReadings.set(label, found);
    const rowHarness = createHarness(rowSource);
    await rowHarness.ready;
    const rowSeen = spyOnChunks(rowHarness);
    await rowHarness.preview(0);
    if (choicesOf(rowHarness.game.vm).length !== 1) continue;
    rowHarness.game.vm.choose(0);
    rowHarness.nextBeat();
    if (rowSeen.length > 0) choiceInterpreterReadings.set(label, merged(writtenOn(rowSource, CHOICE_LINE, rowSeen).map(readingOf)));
    rowHarness.reset();
  }
});

function merged(readings: readonly Reading[]): Reading {
  const all = empty();
  for (const reading of readings) {
    all.links.push(...reading.links);
    all.strays.push(...reading.strays);
    all.valueErrors.push(...reading.valueErrors);
    all.flagArguments.push(...reading.flagArguments);
    all.implicitNames.push(...reading.implicitNames);
    all.extraWiths.push(...reading.extraWiths);
    all.extraUsings.push(...reading.extraUsings);
    all.usingLineWiths.push(...reading.usingLineWiths);
    all.withTransitions.push(...reading.withTransitions);
    all.timing.push(...reading.timing);
    all.clearWarning ||= reading.clearWarning;
    all.playArity ||= reading.playArity;
    if (all.pick === undefined && reading.pick !== undefined) all.pick = reading.pick;
    if (all.unrecognizedControl === undefined && reading.unrecognizedControl !== undefined) all.unrecognizedControl = reading.unrecognizedControl;
  }
  return normalize(all);
}

describe("every editor reader of a directive agrees with the interpreter's chunk (I-2112)", () => {
  test("the table holds every row", () => {
    expect(ROWS.length).toBe(
      CLAUSE_ROWS.length +
        KIND_ROWS.length +
        CONTROL_ROWS.length +
        CLAUSE_WORD_ROWS.length +
        DELIMITER_ROWS.length +
        OPENING_ROWS.length +
        PUNCTUATION.length * SEPARATOR_CONTEXTS.length,
    );
  });

  test.each(ROWS.map(([label, bracket, text], i) => [label, directive(bracket, text), i] as const))("%s: `%s`", (_label, _text, i) => {
    const line = lineOf(i);
    expect(compilerReadings.get(line) ?? empty()).toStrictEqual(interpreterReadings.get(line) ?? empty());
  });
});

describe("each owner on a row reads only the timing words written for it (I-2882)", () => {
  test.each([
    ["timing before a `with`", ["line after 2", "line ease linear", "line over 1"]],
    ["timing after a `with`", ["with 1 after 2", "with 1 ease linear", "with 1 over 1"]],
    ["timing on each side of a `with`", ["line over 1", "with 1 ease ease_out", "with 1 over 2"]],
    ["timing on each side of two `with` clauses", ["line over 2", "with 1 ease linear", "with 2 over 5"]],
    ["`after` before one `with` and none after it", ["line after 1"]],
    ["`over` after one `with` and none before it", ["with 1 over 1"]],
    ["every timing word before one `with`", ["line after 1", "line ease linear", "line over 4"]],
    ["timing words on each side of two `with` clauses, none on the second", ["line over 1", "with 1 after 2"]],
    ["timing words after the second of two `with` clauses only", ["with 2 ease linear", "with 2 over 0.5"]],
    ["`using` before a `with`", ["line over 2"]],
    ["`using` after a `with`", ["line after 2", "with 1 over 1"]],
    ["`using` between two `with` clauses", ["line over 1", "with 2 ease linear"]],
    ["timing words after `using`", ["line ease linear", "line over 1"]],
    ["`using` on `open`", ["line over 0.3", "with 1 over 0.5"]],
    ["`using` on `close`", ["line after 1"]],
    ["`using` on `open … to …`", ["line ease linear"]],
  ])("%s", (label, timing) => {
    const line = lineOf(ROWS.findIndex(([rowLabel]) => rowLabel === label));
    expect(interpreterReadings.get(line)?.timing).toEqual(timing);
    expect(compilerReadings.get(line)?.timing).toEqual(timing);
  });
});

describe("`using` is read as the line's on every row that writes it (I-2883)", () => {
  test.each([
    ["a second `using`", ["transition:fade", "transition:screenfade"], ["using"]],
    ["`using` on an `animate` that names no picture", ["transition:fade", "transition:screenfade"], []],
    ["`using` before a `with`", ["transition:fade"], []],
    ["`using` on `open`", ["transition:fade"], []],
    ["`using` on `close`", ["transition:fade"], []],
    ["`using` on `open … to …`", ["transition:fade"], []],
    ["a second `using` on `open`", ["transition:fade", "transition:screenfade"], ["using"]],
    ["a second `using` on `open … to …`", ["transition:fade", "transition:screenfade"], ["using"]],
    ["`using` on `clear`", ["transition:fade", "transition:screenfade"], []],
  ])("%s", (label, transitions, extraUsings) => {
    const line = lineOf(ROWS.findIndex(([rowLabel]) => rowLabel === label));
    for (const reading of [interpreterReadings.get(line), compilerReadings.get(line)]) {
      expect(reading?.links.filter((link) => link.startsWith("transition:") && link !== "transition:shake")).toEqual(transitions);
      expect(reading?.extraUsings).toEqual(extraUsings);
    }
  });
});

describe("`load` and `play` lines read `using` and report each `with` (I-2886)", () => {
  test.each([
    ["`using` on a `load` line", ["transition:fade"], [], []],
    ["`using` on a `play` line", ["transition:fade"], [], []],
    ["a second `using` on a `load` line", ["transition:fade", "transition:screenfade"], ["using"], []],
    ["a second `using` on a `play` line", ["transition:fade", "transition:screenfade"], ["using"], []],
    ["two `with` clauses on a `load` line", ["transition:fade"], [], ["with fade", "with shake"]],
    ["two `with` clauses on a `play` line", ["transition:fade"], [], ["with fade", "with shake"]],
  ])("%s", (label, transitions, extraUsings, usingLineWiths) => {
    const line = lineOf(ROWS.findIndex(([rowLabel]) => rowLabel === label));
    for (const reading of [interpreterReadings.get(line), compilerReadings.get(line)]) {
      expect(reading?.links.filter((link) => link.startsWith("transition:"))).toEqual(transitions);
      expect(reading?.extraUsings).toEqual(extraUsings);
      expect(reading?.usingLineWiths).toEqual(usingLineWiths);
      expect(reading?.playArity ?? false).toBe(false);
    }
  });
});

describe("a transition after `with` is reported on its name, and an animation is not (I-2887)", () => {
  test.each([
    ["a transition after `with`", ["fade"]],
    ["a transition after `with` on a screen line", ["screenfade"]],
    ["a transition after `with` on an `animate` that names no picture", ["fade"]],
    ["two `with` clauses on a bare picture line", []],
    ["`using` before a `with`", []],
  ])("%s", (label, withTransitions) => {
    const line = lineOf(ROWS.findIndex(([rowLabel]) => rowLabel === label));
    for (const reading of [interpreterReadings.get(line), compilerReadings.get(line)]) {
      expect(reading?.withTransitions).toEqual(withTransitions);
    }
  });
});

describe("every editor reader of a directive in a choice line agrees with the chunk the story hands the interpreter (I-2225)", () => {
  test("the interpreter reads a directive on every row but those whose opener has no closer in its part of the line (I-2337)", () => {
    const unread = CHOICE_ROWS.filter(([label]) => !choiceInterpreterReadings.has(label)).map(([label]) => label);
    expect(unread).toEqual(UNREAD_CHOICE_DIRECTIVES.flatMap((label) => [label, `${label}, with a divert`]));
  });

  test.each(CHOICE_ROWS.map(([label, text]) => [label, text] as const))("%s: `+ %s`", (label) => {
    expect(choiceCompilerReadings.get(label) ?? empty()).toStrictEqual(choiceInterpreterReadings.get(label) ?? empty());
  });
});

const COLOURED_ROLES: Readonly<Record<string, string>> = {
  AssetCommandControl: "control",
  AssetCommandTarget: "target",
  AssetCommandName: "name",
  AssetCommandNoneName: "name",
  AssetCommandClauseKeyword: "clause",
  AssetCommandClauseValue: "value",
};

type Coloured = readonly [from: number, word: string];

const inOrder = (words: Coloured[]) => words.sort((a, b) => a[0] - b[0]).map(([, word]) => word);

function gameColouring(directive: SourceDirective): string[] {
  const words: Coloured[] = [];
  const colour = (role: string, word: { from: number; text: string }) => words.push([word.from, `${role} ${word.text}`]);
  if (directive.control) colour("control", directive.control);
  if (directive.target) colour("target", directive.target);
  directive.path?.forEach((step, i) => {
    colour("clause", directive.words[2 + i * 2]!);
    colour("value", step);
  });
  for (const name of directive.names) colour("name", name);
  for (const clause of directive.clauses) {
    colour(DIRECTIVE_CLAUSE_WORDS.includes(clause.word.text) ? "clause" : "value", clause.word);
    if (clause.value) colour("value", clause.value);
  }
  return inOrder(words);
}

const parser = createSparkdownParser();
let cachedColouringParse:
  | { text: string; tree: ReturnType<typeof parser.parse>; directives: SourceDirective[] }
  | undefined;

function colouringOf(text: string, from: number, to: number) {
  if (!cachedColouringParse || cachedColouringParse.text !== text) {
    const tree = parser.parse(text);
    const directives = readSourceDirectives(tree, (a, b) => text.slice(a, b));
    cachedColouringParse = { text, tree, directives };
  }
  const { tree, directives } = cachedColouringParse;
  const words: Coloured[] = [];
  tree.iterate({
    from,
    to,
    enter: (node) => {
      if (node.to <= from || node.from >= to) return false;
      const role = Object.hasOwn(COLOURED_ROLES, node.name) ? COLOURED_ROLES[node.name] : undefined;
      if (!role) return undefined;
      const word = text.slice(node.from, node.to);
      words.push([node.from, `${role} ${node.name === "AssetCommandNoneName" ? word.replace(/[+ \t]+$/, "") : word}`]);
      return false;
    },
  });
  const games = directives
    .filter((directive) => directive.from >= from && directive.from < to)
    .map(gameColouring);
  const strings: string[] = [];
  tree.iterate({
    from,
    to,
    enter: (node) => {
      if (/^Luau\w*String$/.test(node.name) && node.from < to && node.to > from) strings.push(text.slice(node.from, node.to));
    },
  });
  return { grammar: inOrder(words), games, strings };
}

const lineStarts = lines.map((_, i) => lines.slice(0, i).reduce((at, line) => at + line.length + 1, 0));

describe("the grammar colours every directive word as the game reads it (I-2224)", () => {
  test.each(ROWS.map(([label, bracket, text], i) => [label, directive(bracket, text), i] as const))("%s: `%s`", (_label, _text, i) => {
    const line = lineOf(i);
    const { grammar, games, strings } = colouringOf(source, lineStarts[line]!, lineStarts[line]! + lines[line]!.length);
    expect({ grammar, strings }).toEqual({ grammar: games.flat(), strings: [] });
  });

  test("`none` is the keyword only where it is a whole name", () => {
    const noneLines = [
      "[[none]]",
      "[[none:mouth.open]]",
      "[[mia + none+bunny]]",
      "((play music none loop))",
      "[[#none]]",
      "[[#none:mouth.open]]",
      "((#none))",
      "[[nonexistent]]",
      "[[x.none]]",
      "[[mia+nonesuch]]",
    ];
    const noneSource = ["scene start", ...noneLines.map((line) => `  ${line}`), "end", ""].join("\n");
    const keywords: string[] = [];
    parser.parse(noneSource).iterate({
      enter: (node) => {
        if (node.name === "AssetCommandKeywordNone") keywords.push(noneLines[noneSource.slice(0, node.from).split("\n").length - 2]!);
      },
    });
    expect(keywords).toEqual(noneLines.slice(0, 4));
  });

  test("each quote in a directive's name is marked invalid, and an unquoted name is not", () => {
    const markLines = [`[[show backdrop "mia"]]`, `[["mia"]]`, `[["mia" morph talk]]`, `[['mia']]`, `((play music "theme"))`, `[[show mia]]`, `((play music theme))`];
    const markSource = ["scene start", ...markLines.flatMap((line, i) => [`  ${line}`, `  Line ${i + 1}.`]), "end", ""].join("\n");
    const documents = new SparkdownDocumentRegistry([]);
    documents.set({ textDocument: { uri: MAIN_URI, text: markSource, version: 1, languageId: "sparkdown" } });
    const doc = documents.get(MAIN_URI)!;
    const { program } = compileUI(markSource);
    const marked = markLines.map((): string[] => []);
    for (const diagnostic of (program.diagnostics?.[MAIN_URI] ?? []) as any[]) {
        if (diagnostic.code !== "invalid-syntax") continue;
      const from = doc.offsetAt(diagnostic.range.start);
      const line = diagnostic.range.start.line;
      marked[(line - 1) / 2]!.push(`${diagnostic.range.start.character - 2}:${doc.read(from, doc.offsetAt(diagnostic.range.end))}`);
    }
    const quotes = (line: string) => [...line].flatMap((c, i) => (c === `"` || c === `'` ? [`${i}:${c}`] : []));
    expect(marked).toEqual(markLines.map(quotes));
  });

  test("the VS Code grammar colours the table as the editor's tree does", async () => {
    expect(await compareEngines(source)).toEqual([]);
  });

  test.each(CHOICE_ROWS.map(([label, text]) => [label, text] as const))("%s: `+ %s`", async (label, text) => {
    const rowSource = choiceSource(text);
    const lineFrom = rowSource.indexOf("    + ");
    const divertAt = rowSource.indexOf(" -> ");
    const lineTo = divertAt >= 0 ? divertAt : rowSource.indexOf("\n", lineFrom);
    const { grammar, games } = colouringOf(rowSource, lineFrom, lineTo);
    const unread = UNREAD_CHOICE_DIRECTIVES.some((shape) => label === shape || label === `${shape}, with a divert`);
    expect({ grammar, games }).toEqual(unread ? { grammar: [], games: [] } : { grammar, games: [grammar] });
    expect(await compareEngines(rowSource)).toEqual([]);
  });

  const UNCLOSED_LINES = [
    "[[mia with shake",
    "((play music theme loop",
    "Hello [[mia with shake",
    "Hello ((play music theme",
    "Hello [[mia]] and [[bunny with shake",
    "*Hello [[mia with shake* now",
    "*Hello ((play music theme* now",
  ];

  test.each(UNCLOSED_LINES)("a directive left open at a display line's end is coloured and read as text (I-2337): `%s`", async (text) => {
    const rowSource = ["scene start", `  ${text}`, "  done", "end", ""].join("\n");
    const lineFrom = rowSource.indexOf(text);
    const { grammar, games } = colouringOf(rowSource, lineFrom, lineFrom + text.length);
    const closed = text.includes("]]") ? [["name mia"]] : [];
    expect({ grammar, games }).toEqual({ grammar: closed.flat(), games: closed });
    expect(await compareEngines(rowSource)).toEqual([]);
    const harness = createHarness(rowSource);
    await harness.ready;
    const seen = spyOnChunks(harness);
    await harness.preview(1);
    expect(seen.flatMap(({ assets }) => assets)).toEqual(closed.length > 0 ? ["mia"] : []);
  });

  test.each([
    ["))", "  Hello ((play music theme {closer}"],
    ["]]", "  Hello [[mia {closer}"],
    ["))", "  BOB: Hello ((play music theme {closer}"],
    ["))", "    + Go [x] ((play music theme {closer}"],
    ["]]", "    + Go [[mia {closer} [x] now"],
  ])("an opener left open is text even where a value supplies its closer (I-2337): `%s` `%s`", async (closer, text) => {
    const body = text.trimStart().startsWith("+") ? ["  choose", text, "      done", "  end"] : [text, "  done"];
    const rowSource = [`store closer = "${closer}"`, "scene start", ...body, "end", ""].join("\n");
    const lineFrom = rowSource.indexOf(text);
    const { grammar, games } = colouringOf(rowSource, lineFrom, lineFrom + text.length);
    expect({ grammar, games }).toEqual({ grammar: [], games: [] });
    const harness = createHarness(rowSource);
    await harness.ready;
    const seen = spyOnChunks(harness);
    await harness.preview(2);
    if (choicesOf(harness.game.vm).length === 1) {
      harness.game.vm.choose(0);
      harness.nextBeat();
    }
    expect(seen.flatMap(({ assets }) => assets)).toEqual([]);
  });
});
