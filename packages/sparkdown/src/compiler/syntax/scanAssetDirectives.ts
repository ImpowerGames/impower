import type { ProgramAddress } from "../types/programAddress";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import { LayoutVerb } from "../../../language/sparkdown.layout-verbs";
import type { SceneAssetCapture, SceneBeat, SceneImageWrite } from "../types/programTypes";
import type { CompiledDirective } from "../../display/storyParts";

let _imageControls: Set<string> | undefined;

const imageControls = (): Set<string> => {
  if (!_imageControls) {
    const variables = GRAMMAR_DEFINITION.variables as unknown as Record<
      string,
      string[] | undefined
    >;
    _imageControls = new Set<string>(
      variables["IMAGE_CONTROL_KEYWORDS"] ?? ["show", "hide", "animate"],
    );
  }
  return _imageControls;
};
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
  const morph = directive.clauses["morph"];
  if (typeof morph === "string" && morph) {
    write.morph = morph;
  }
  return write;
};

const scanCompiled = (directive: CompiledDirective, names: ScannedNames): void => {
  const control = directive.control;
  if (directive.kind === "audio") {
    if (!control || !NON_LOADING_CONTROLS.has(control)) names.audio.push(...shownNames(directive.assets));
    return;
  }
  if (directive.kind === "text") {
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
  if (imageControls().has(control)) {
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

export interface ScannedText {
  names: ScannedNames | undefined;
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
    return { names: hasNames(names) ? names : undefined };
  };
  return placeScanned(
    cachedScan(JSON.stringify(directive), scan, work, scannedTexts),
    address,
    capture,
  );
}
