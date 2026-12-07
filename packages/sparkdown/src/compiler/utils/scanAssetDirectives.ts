import type { ProgramAddress } from "../types/ProgramAddress";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import {
  LAYOUT_VERBS,
  LayoutVerb,
} from "../../../language/sparkdown.layout-verbs";
import {
  type SceneAssetCapture,
  type SceneBeat,
  type SceneImageWrite,
} from "../types/SceneAssets";
import { carryBuiltDirective } from "./carryDirective";
import { type CarriedDirective, readDirectiveCode } from "../../display/displayStyle";

const VARIABLES = GRAMMAR_DEFINITION.variables as unknown as Record<
  string,
  string[] | undefined
>;

const IMAGE_CONTROL_KEYWORDS: string[] = VARIABLES["IMAGE_CONTROL_KEYWORDS"] ?? [
  "show",
  "hide",
  "animate",
];
const AUDIO_CONTROL_KEYWORDS: string[] = VARIABLES["AUDIO_CONTROL_KEYWORDS"] ?? [
  "play",
  "stop",
  "fade",
  "queue",
  "await",
];
const LOAD_CONTROL_KEYWORDS: string[] = VARIABLES["LOAD_CONTROL_KEYWORDS"] ?? [
  "load",
];
const MOVIE_CONTROL_KEYWORDS: string[] = VARIABLES["MOVIE_CONTROL_KEYWORDS"] ?? [
  "play",
];
const OTHER_CONTROL_KEYWORDS: string[] = ["write"];

const CONTROL_KEYWORDS = new Set<string>([
  ...IMAGE_CONTROL_KEYWORDS,
  ...AUDIO_CONTROL_KEYWORDS,
  ...LAYOUT_VERBS,
  ...LOAD_CONTROL_KEYWORDS,
  ...MOVIE_CONTROL_KEYWORDS,
  ...OTHER_CONTROL_KEYWORDS,
]);
const CLAUSE_KEYWORDS = new Set<string>([
  ...(VARIABLES["IMAGE_CLAUSE_KEYWORDS"] ?? []),
  ...(VARIABLES["AUDIO_CLAUSE_KEYWORDS"] ?? []),
]);
const IMAGE_CONTROLS = new Set<string>(IMAGE_CONTROL_KEYWORDS);
const MOVIE_CONTROLS = new Set<string>(MOVIE_CONTROL_KEYWORDS);

const isCutsceneVerb = (verb: string | undefined, kind: "image" | "audio") =>
  kind === "image" && verb !== undefined && MOVIE_CONTROLS.has(verb);
const NON_LOADING_CONTROLS = new Set<string>([
  "hide",
  "stop",
  "fade",
  "await",
  LayoutVerb.close,
  "write",
]);

interface ScannedNames {
  image: string[];
  audio: string[];
  layouts: string[];
  loads: string[];
  writes: SceneImageWrite[];
}

const tokenize = (body: string): string[] =>
  body
    .replaceAll("\t", " ")
    .split(" ")
    .filter((t) => t !== "");

const readCarriedNames = (list: readonly string[], into: string[]) => {
  for (const name of list) {
    if (name && name !== "none") {
      into.push(name);
    }
  }
};

const carriedWrite = (directive: CarriedDirective): SceneImageWrite => {
  const write: SceneImageWrite = {};
  if (directive.target) {
    write.target = directive.target;
  }
  const effects = directive.with?.map((entry) => entry.name) ?? [];
  if (effects.length > 0) {
    write.with = effects;
  }
  const { using, at, to } = directive.clauses;
  if (typeof using === "string" && using) {
    write.using = using;
  }
  if (directive.control === "hide") {
    write.hide = true;
    return write;
  }
  if (directive.control === "animate") {
    write.animate = true;
  }
  const image = directive.names.filter((name) => name !== "none");
  if (image.length > 0) {
    write.image = image;
  }
  if (typeof at === "string" && at) {
    write.at = at;
  }
  if (typeof to === "string" && to) {
    write.to = to;
  }
  return write;
};

const scanCarried = (directive: CarriedDirective, names: ScannedNames) => {
  const { kind, control, target } = directive;
  const leading = target && !CLAUSE_KEYWORDS.has(target) ? target : undefined;
  if (kind === "cutscene") {
    if (leading) {
      names.image.push(leading);
    }
    return;
  }
  if (kind === "load") {
    if (leading) {
      readCarriedNames([...leading.split("+"), ...directive.names], names.loads);
    }
    return;
  }
  if (kind === "layout") {
    if (control === LayoutVerb.navigate) {
      const destination = directive.destination;
      if (destination && !CLAUSE_KEYWORDS.has(destination)) {
        names.layouts.push(destination);
      }
    } else if (control === LayoutVerb.open && leading) {
      names.layouts.push(leading);
    }
    return;
  }
  const into = kind === "audio" ? names.audio : names.image;
  if (kind === "image" && (!control || IMAGE_CONTROLS.has(control))) {
    names.writes.push(carriedWrite(directive));
  }
  if (control && NON_LOADING_CONTROLS.has(control)) {
    return;
  }
  readCarriedNames(directive.names, into);
};

const dynamicBaseOf = (
  fragment: string,
  hasVerb: boolean,
  cutscene: boolean,
): string | null => {
  if (fragment.endsWith(" ") || fragment.endsWith("\t")) {
    return null;
  }
  const tokens = tokenize(fragment);
  const minimum = cutscene ? 1 : hasVerb ? 2 : 0;
  if (tokens.length <= minimum) {
    return null;
  }
  const last = tokens[tokens.length - 1]!;
  if (CLAUSE_KEYWORDS.has(last)) {
    return null;
  }
  const base = last.split(":")[0] ?? "";
  return base && base !== "none" ? base : null;
};

export function scanAssetDirectives(
  text: string,
  address: ProgramAddress,
  capture: SceneAssetCapture,
): SceneBeat | undefined {
  const names: ScannedNames = {
    image: [],
    audio: [],
    layouts: [],
    loads: [],
    writes: [],
  };
  let raw = false;
  let escaped = false;
  for (let i = 0; i < text.length; ) {
    const char = text[i]!;
    const next = text[i + 1] ?? "";
    const carried = readDirectiveCode(text, i);
    if (carried) {
      scanCarried(carried.directive, names);
      i = carried.next;
      continue;
    }
    if (escaped) {
      escaped = false;
      i += 1;
      continue;
    }
    if (char === "`") {
      raw = !raw;
      i += 1;
      continue;
    }
    if (raw) {
      i += 1;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      i += 1;
      continue;
    }
    const opener =
      char === "[" && next === "["
        ? ("image" as const)
        : char === "(" && next === "("
          ? ("audio" as const)
          : null;
    if (!opener) {
      i += 1;
      continue;
    }
    const closer = opener === "image" ? "]]" : "))";
    const bodyStart = i + 2;
    const closeIndex = text.indexOf(closer, bodyStart);
    if (closeIndex < 0) {
      capture.dynamic = true;
      const fragment = text.slice(bodyStart);
      const verb = tokenize(fragment)[0];
      const hasVerb = verb !== undefined && CONTROL_KEYWORDS.has(verb);
      if (
        opener === "image" &&
        (!hasVerb || (verb && !NON_LOADING_CONTROLS.has(verb)))
      ) {
        const base = dynamicBaseOf(
          fragment,
          hasVerb,
          isCutsceneVerb(verb, opener),
        );
        if (base && !capture.dynamicBases.includes(base)) {
          capture.dynamicBases.push(base);
        }
      }
      break;
    }
    scanCarried(carryBuiltDirective(opener, text.slice(bodyStart, closeIndex)), names);
    i = closeIndex + 2;
  }
  if (
    names.image.length === 0 &&
    names.audio.length === 0 &&
    names.layouts.length === 0 &&
    names.loads.length === 0 &&
    names.writes.length === 0
  ) {
    return undefined;
  }
  const beat: SceneBeat = { address };
  if (names.image.length > 0) {
    beat.image = names.image;
  }
  if (names.writes.length > 0) {
    beat.writes = names.writes;
  }
  if (names.audio.length > 0) {
    beat.audio = names.audio;
  }
  if (names.layouts.length > 0) {
    beat.layouts = names.layouts;
  }
  if (names.loads.length > 0) {
    beat.loads = names.loads;
  }
  capture.beats.push(beat);
  return beat;
}
