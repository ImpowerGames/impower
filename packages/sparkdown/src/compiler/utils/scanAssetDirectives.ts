import type { ProgramAddress } from "../types/ProgramAddress";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import {
  LAYOUT_VERBS,
  LayoutVerb,
  isLayoutVerb,
} from "../../../language/sparkdown.layout-verbs";
import {
  type SceneAssetCapture,
  type SceneBeat,
  type SceneImageWrite,
} from "../types/SceneAssets";
import type { CompiledDirective } from "../../display/storyParts";
import { directiveOwners, readDirective } from "./readDirective";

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
const LOAD_CONTROLS = new Set<string>(LOAD_CONTROL_KEYWORDS);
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

const readNames = (tokens: string[], into: string[]) => {
  for (const token of tokens) {
    if (CLAUSE_KEYWORDS.has(token)) {
      break;
    }
    for (const name of token.split("+")) {
      if (name && name !== "none") {
        into.push(name);
      }
    }
  }
};

const scanBody = (
  body: string,
  kind: "image" | "audio",
  names: ScannedNames,
) => {
  const tokens = tokenize(body);
  const verb = tokens[0];
  if (verb === undefined) {
    return;
  }
  if (!CONTROL_KEYWORDS.has(verb)) {
    readNames(tokens, kind === "image" ? names.image : names.audio);
    if (kind === "image") {
      names.writes.push(imageWrite(body));
    }
    return;
  }
  if (isCutsceneVerb(verb, kind)) {
    const video = tokens[1];
    if (video && !CLAUSE_KEYWORDS.has(video)) {
      names.image.push(video);
    }
    return;
  }
  if (LOAD_CONTROLS.has(verb)) {
    if (kind === "image") {
      readNames(tokens.slice(1), names.loads);
    }
    return;
  }
  if (isLayoutVerb(verb)) {
    if (verb === LayoutVerb.navigate) {
      const toIndex = tokens.indexOf("to");
      const destination = toIndex >= 0 ? tokens[toIndex + 1] : undefined;
      if (destination && !CLAUSE_KEYWORDS.has(destination)) {
        names.layouts.push(destination);
      }
    } else if (verb === LayoutVerb.open) {
      const layout = tokens[1];
      if (layout && !CLAUSE_KEYWORDS.has(layout)) {
        names.layouts.push(layout);
      }
    }
    return;
  }
  if (kind === "image" && IMAGE_CONTROLS.has(verb)) {
    names.writes.push(imageWrite(body));
  }
  if (NON_LOADING_CONTROLS.has(verb)) {
    return;
  }
  readNames(tokens.slice(2), kind === "image" ? names.image : names.audio);
};

const imageWrite = (body: string): SceneImageWrite => {
  const reading = readDirective("image", body, "image");
  const write: SceneImageWrite = {};
  const target = reading.target?.text;
  if (target) {
    write.target = target;
  }
  const owners = directiveOwners(reading.kind, reading.clauses);
  const effects = owners.withs.flatMap((entry) => (entry.name?.text ? [entry.name.text] : []));
  if (effects.length > 0) {
    write.with = effects;
  }
  const using = owners.using?.value?.text;
  if (using) {
    write.using = using;
  }
  if (reading.control?.text === "hide") {
    write.hide = true;
    return write;
  }
  if (reading.control?.text === "animate") {
    write.animate = true;
  }
  const image = reading.names
    .map((name) => name.text)
    .filter((name) => name !== "none");
  if (image.length > 0) {
    write.image = image;
  }
  const at = reading.values["at"];
  if (typeof at === "string" && at) {
    write.at = at;
  }
  const to = reading.clauses.findLast((clause) => clause.word.text === "to")
    ?.value?.text;
  if (to) {
    write.to = to;
  }
  return write;
};

const shownNames = (names: readonly string[]): string[] =>
  names.flatMap((name) => name.split("+")).filter((name) => name && name !== "none");

const carriedImageWrite = (directive: CompiledDirective): SceneImageWrite => {
  const write: SceneImageWrite = {};
  if (directive.target) {
    write.target = directive.target;
  }
  const effects = (directive.with ?? []).map((entry) => entry.name);
  if (effects.length > 0) {
    write.with = effects;
  }
  const using = directive.clauses["using"];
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
  const image = shownNames(directive.assets);
  if (image.length > 0) {
    write.image = image;
  }
  const at = directive.clauses["at"];
  if (typeof at === "string" && at) {
    write.at = at;
  }
  const to = directive.clauses["to"];
  if (typeof to === "string" && to) {
    write.to = to;
  }
  return write;
};

const scanCompiled = (directive: CompiledDirective, names: ScannedNames): void => {
  const control = directive.control;
  if (directive.kind === "audio") {
    if (!control || !NON_LOADING_CONTROLS.has(control)) names.audio.push(...shownNames(directive.assets));
    return;
  }
  if (directive.kind === "cutscene") {
    if (directive.target) names.image.push(directive.target);
    return;
  }
  if (directive.kind === "load") {
    names.loads.push(...shownNames([...(directive.target ? [directive.target] : []), ...directive.assets]));
    return;
  }
  if (directive.kind === "layout") {
    if (control === LayoutVerb.navigate) {
      names.layouts.push(...directive.assets);
    } else if (control === LayoutVerb.open && directive.target) {
      names.layouts.push(directive.target);
    }
    return;
  }
  if (!control) {
    names.image.push(...shownNames(directive.assets));
    names.writes.push(carriedImageWrite(directive));
    return;
  }
  if (IMAGE_CONTROLS.has(control)) {
    names.writes.push(carriedImageWrite(directive));
  }
  if (NON_LOADING_CONTROLS.has(control)) {
    return;
  }
  names.image.push(...shownNames(directive.assets));
};

const emptyNames = (): ScannedNames => ({
  image: [],
  audio: [],
  layouts: [],
  loads: [],
  writes: [],
});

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

export interface ScannedText {
  names: ScannedNames | undefined;
  dynamic: boolean;
  dynamicBase: string | null;
}

export type ScannedTexts = Map<string, ScannedText>;

const SCANNED_TEXT_LIMIT = 16384;

const copyWrite = (write: SceneImageWrite): SceneImageWrite => {
  const copy: SceneImageWrite = { ...write };
  if (write.image) copy.image = [...write.image];
  if (write.with) copy.with = [...write.with];
  return copy;
};

type ScanWork = { evaluated: number; reused: number };

const TEXT_KEY = "t";

const DIRECTIVE_KEY = "d";

const cachedScan = (
  key: string,
  scan: () => ScannedText,
  work?: ScanWork,
  scannedTexts?: ScannedTexts,
): ScannedText => {
  const cached = scannedTexts?.get(key);
  if (cached) {
    if (work) work.reused += 1;
    return cached;
  }
  const scanned = scan();
  if (scannedTexts) {
    if (scannedTexts.size >= SCANNED_TEXT_LIMIT) {
      scannedTexts.clear();
    }
    scannedTexts.set(key, scanned);
  }
  if (work) work.evaluated += 1;
  return scanned;
};

const placeScanned = (
  scanned: ScannedText,
  address: ProgramAddress,
  capture: SceneAssetCapture,
): SceneBeat | undefined => {
  if (scanned.dynamic) {
    capture.dynamic = true;
    const base = scanned.dynamicBase;
    if (base && !capture.dynamicBases.includes(base)) {
      capture.dynamicBases.push(base);
    }
  }
  const names = scanned.names;
  if (!names) {
    return undefined;
  }
  const beat: SceneBeat = { address };
  if (names.image.length > 0) {
    beat.image = [...names.image];
  }
  if (names.writes.length > 0) {
    beat.writes = names.writes.map(copyWrite);
  }
  if (names.audio.length > 0) {
    beat.audio = [...names.audio];
  }
  if (names.layouts.length > 0) {
    beat.layouts = [...names.layouts];
  }
  if (names.loads.length > 0) {
    beat.loads = [...names.loads];
  }
  capture.beats.push(beat);
  return beat;
};

const hasNames = (names: ScannedNames): boolean =>
  names.image.length > 0 ||
  names.audio.length > 0 ||
  names.layouts.length > 0 ||
  names.loads.length > 0 ||
  names.writes.length > 0;

export function scanAssetDirectives(
  text: string,
  address: ProgramAddress,
  capture: SceneAssetCapture,
  work?: ScanWork,
  scannedTexts?: ScannedTexts,
): SceneBeat | undefined {
  return placeScanned(
    cachedScan(`${TEXT_KEY}${text}`, () => scanText(text), work, scannedTexts),
    address,
    capture,
  );
}

export function scanCompiledDirective(
  directive: CompiledDirective,
  address: ProgramAddress,
  capture: SceneAssetCapture,
  work?: ScanWork,
  scannedTexts?: ScannedTexts,
): SceneBeat | undefined {
  const scan = (): ScannedText => {
    const names = emptyNames();
    scanCompiled(directive, names);
    return { names: hasNames(names) ? names : undefined, dynamic: false, dynamicBase: null };
  };
  return placeScanned(
    cachedScan(`${DIRECTIVE_KEY}${JSON.stringify(directive)}`, scan, work, scannedTexts),
    address,
    capture,
  );
}

function scanText(text: string): ScannedText {
  let dynamic = false;
  let dynamicBase: string | null = null;
  const names = emptyNames();
  let raw = false;
  let escaped = false;
  for (let i = 0; i < text.length; ) {
    const char = text[i]!;
    const next = text[i + 1] ?? "";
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
      dynamic = true;
      const fragment = text.slice(bodyStart);
      const verb = tokenize(fragment)[0];
      const hasVerb = verb !== undefined && CONTROL_KEYWORDS.has(verb);
      if (
        opener === "image" &&
        (!hasVerb || (verb && !NON_LOADING_CONTROLS.has(verb)))
      ) {
        dynamicBase = dynamicBaseOf(
          fragment,
          hasVerb,
          isCutsceneVerb(verb, opener),
        );
      }
      break;
    }
    scanBody(text.slice(bodyStart, closeIndex), opener, names);
    i = closeIndex + 2;
  }
  const empty =
    names.image.length === 0 &&
    names.audio.length === 0 &&
    names.layouts.length === 0 &&
    names.loads.length === 0 &&
    names.writes.length === 0;
  return { names: empty ? undefined : names, dynamic, dynamicBase };
}

export function showsText(text: string): boolean {
  for (let i = 0; i < text.length; ) {
    const char = text[i]!;
    const next = text[i + 1] ?? "";
    const closer =
      char === "[" && next === "["
        ? "]]"
        : char === "(" && next === "("
          ? "))"
          : null;
    if (closer) {
      const closeIndex = text.indexOf(closer, i + 2);
      if (closeIndex < 0) {
        return false;
      }
      i = closeIndex + 2;
      continue;
    }
    if (char.trim() !== "") {
      return true;
    }
    i += 1;
  }
  return false;
}
