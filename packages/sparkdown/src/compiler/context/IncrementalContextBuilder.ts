import { diagnoseRareAttributeOptions, type AttributeVocabulary } from "../../attributes";
import { createBesideImageDefinitions } from "../../attributes/besideSource";
import { fontFileNameOf } from "../../attributes/fontFileName";
import { imageFileNameOf, imageMemberOf } from "../../attributes/imageFileName";
import { createRasterImageDefinitions, isRasterLayerFile, rasterLayerOfFile } from "../../attributes/rasterSource";
import type { File } from "../types/File";
import { DiagnosticSeverity, type SparkDiagnostic } from "../types/SparkDiagnostic";
import { sameContextEntry } from "../utils/contextReads";
import { getContextEntry } from "../utils/getContextEntry";
import { LANGUAGE_NAME } from "../utils/languageName";
import { evaluatedIn, type PassWork } from "../utils/passWork";
import { profile } from "../utils/profile";
import { setContextEntry } from "../utils/setContextEntry";
import { inheritDefaults, isStructMap } from "./inheritDefaults";

export type Context = { [type: string]: { [name: string]: any } };
type Diagnostics = { [uri: string]: SparkDiagnostic[] };

export interface ImplicitCursor {
  readonly value: { readonly type: string } | null | undefined;
  readonly from: number;
  readonly to: number;
  next(): void;
}

export interface ContextSources {
  uri: string;
  seed: Context;
  cloneSeed: boolean;
  files: readonly File[];
  definitions: Context | undefined;
  bindings: ReadonlyMap<string, { parent: string }> | undefined;
  stripImageData: boolean;
  scripts: readonly string[];
  implicits(uri: string): ImplicitCursor | undefined;
  read(uri: string, from: number, to: number): string;
}

export interface ContextBuildOptions {
  commit: boolean;
  work: PassWork;
  implicitWork: PassWork;
  profilerId?: string;
}

export interface ContextBuild {
  context: Context;
  diagnostics: Diagnostics;
  revision: string;
}

interface Held {
  inputs: readonly unknown[];
  value: unknown;
}

interface FileDerived<T> {
  files: readonly File[];
  reads: readonly (readonly [string, boolean])[];
  value: T;
}

type DefinedRead = readonly [type: string, name: string, keys: readonly string[], answer: string];

interface Layered {
  base: object | undefined;
  added: readonly [string, unknown][];
  map: { [name: string]: any };
}

interface Memory {
  uri: string;
  seed: Context;
  cloneSeed: boolean;
  contributions: readonly Context[];
  files: readonly File[];
  bindings: string;
  stripImageData: boolean;
  held: Map<string, Held>;
  definedReads: readonly DefinedRead[];
  beside?: FileDerived<ReturnType<typeof createBesideImageDefinitions>>;
  raster?: FileDerived<ReturnType<typeof createRasterImageDefinitions>>;
  base: Context;
  diagnostics: Diagnostics;
  revision: number;
  implicit: Map<string, Held>;
  layered: Map<string, Layered>;
  serials: Map<string, number>;
}

const REPLACE_TYPES = new Set(["layout", "screen", "component"]);
const STEM = "\u0000";

const CONTEXT_REVISION_ORDINAL = Symbol.for("@impower/sparkdown/contextRevisionOrdinal");
const nextBuilderOrdinal = (): number => {
  const registry = globalThis as unknown as Record<symbol, number | undefined>;
  const next = (registry[CONTEXT_REVISION_ORDINAL] ?? 0) + 1;
  registry[CONTEXT_REVISION_ORDINAL] = next;
  return next;
};

const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, i) => item === b[i]);

const sameTable = (a: { [name: string]: any } | undefined, b: { [name: string]: any }): boolean => {
  if (!a) return false;
  const keys = Object.keys(b);
  const before = Object.keys(a);
  return keys.length === before.length && keys.every((key, i) => before[i] === key && a[key] === b[key]);
};

const bindingsSignature = (bindings: ContextSources["bindings"]): string =>
  bindings ? [...bindings].map(([type, binding]) => `${type}\u0001${binding.parent}`).join("\u0002") : "";

const ownTable = (context: Context, type: string): { [name: string]: any } | undefined =>
  Object.hasOwn(context, type) ? context[type] : undefined;

const ensureTable = (context: Context, type: string): { [name: string]: any } => {
  if (!Object.hasOwn(context, type) || !context[type]) {
    Object.defineProperty(context, type, { value: {}, enumerable: true, configurable: true, writable: true });
  }
  return context[type]!;
};

export const assetCollisionDiagnostic = (otherUri: string, type: string, name: string): SparkDiagnostic => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return {
    range,
    severity: DiagnosticSeverity.Warning,
    message: {
      value: `Asset name collision: \`${name}\` (${type}) is provided by more than one file. Asset names are shared across the project, so a script that references \`${name}\` is ambiguous — rename or remove one of the files.`,
      kind: "markdown",
    },
    relatedInformation: [{ location: { uri: otherUri, range }, message: `also provides \`${name}\`` }],
    source: LANGUAGE_NAME,
  };
};

const fileWarning = (message: string): SparkDiagnostic => ({
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  severity: DiagnosticSeverity.Warning,
  message: { kind: "markdown", value: message },
  source: LANGUAGE_NAME,
});

const FONT_KEYS = ["font_family", "font_weight", "font_style", "font_stretch", "font_display"];
const NO_KEYS: readonly string[] = [];

const assetKeys = (file: File, type: string): readonly string[] => ["src", ...(type === "font" ? FONT_KEYS : []), ...Object.keys(file)];

const definedAnswer = (definitions: Context | undefined, type: string, name: string, keys: readonly string[]): string => {
  const entry = getContextEntry(definitions, type, name);
  if (entry === undefined) return "";
  return `1${keys.map((key) => (entry?.[key] === undefined ? "0" : "1")).join("")}`;
};

class Build {
  readonly held = new Map<string, Held>();
  readonly evaluated = new Set<string>();
  readonly diagnostics: Diagnostics = {};

  constructor(readonly before: Map<string, Held> | undefined) {}

  value<T>(id: string, key: string, inputs: readonly unknown[], build: () => T, same = (a: unknown, b: unknown) => a === b): T {
    const held = this.before?.get(id);
    if (held && held.inputs.length === inputs.length && held.inputs.every((input, i) => same(input, inputs[i]))) {
      this.held.set(id, { inputs, value: held.value });
      return held.value as T;
    }
    this.evaluated.add(key);
    const value = build();
    this.held.set(id, { inputs, value });
    return value;
  }

  warn(uri: string, diagnostic: SparkDiagnostic): void {
    (this.diagnostics[uri] ??= []).push(diagnostic);
  }
}

export class IncrementalContextBuilder {
  protected _memory?: Memory;
  protected _pending: Context[] = [];
  protected _baseBuilds = 0;
  protected _revisionCounter = 0;
  protected _serialCounter = 0;
  protected readonly _token = `c${nextBuilderOrdinal()}`;
  protected readonly _layers = new WeakMap<object, { base: Context; added: readonly string[] }>();
  protected readonly _implicitTexts = new WeakMap<object, string>();
  protected readonly _fileFacts = new WeakMap<File, { raster: ReturnType<typeof rasterLayerOfFile>; member: ReturnType<typeof imageFileNameOf> | undefined }>();

  get baseBuilds(): number {
    return this._baseBuilds;
  }

  begin(): void {
    this._pending = [];
  }

  contribute(contribution: Context): void {
    this._pending.push(contribution);
  }

  authored(context: object | undefined): Context | undefined {
    return context ? this._layers.get(context)?.base : undefined;
  }

  implicitAdded(context: object | undefined): readonly string[] {
    return (context && this._layers.get(context)?.added) || [];
  }

  protected reuses(): boolean {
    return true;
  }

  build(sources: ContextSources, options: ContextBuildOptions): ContextBuild {
    const { uri } = sources;
    profile("start", options.profilerId, "buildContext", uri);
    const memory = this.reuses() ? this._memory : undefined;
    const contributions = this._pending;
    const bindings = bindingsSignature(sources.bindings);
    const reusable =
      memory !== undefined &&
      memory.uri === uri &&
      memory.seed === sources.seed &&
      memory.cloneSeed === sources.cloneSeed &&
      memory.stripImageData === sources.stripImageData &&
      memory.bindings === bindings &&
      sameItems(memory.files, sources.files) &&
      memory.contributions.length === contributions.length &&
      memory.contributions.every((contribution, i) => sameContextEntry(contribution, contributions[i])) &&
      memory.definedReads.every(([type, name, keys, answer]) => definedAnswer(sources.definitions, type, name, keys) === answer);
    let base: Context;
    let diagnostics: Diagnostics;
    let revision: number;
    let next: Memory;
    let keys = 0;
    if (reusable) {
      base = memory.base;
      diagnostics = memory.diagnostics;
      revision = memory.revision;
      next = { ...memory, contributions };
      for (const table of Object.values(base)) keys += Object.keys(table ?? {}).length;
      options.work.reused += keys;
    } else {
      profile("start", options.profilerId, "buildContextBase", uri);
      this._baseBuilds += 1;
      const run = new Build(memory?.held);
      const draft = this.seed(run, sources);
      this.merge(run, draft, contributions);
      const beside = this.assets(run, draft, sources, memory);
      this.implicitImages(run, draft);
      this.defaults(run, draft);
      this.ancestors(run, draft, sources.bindings);
      base = this.keep(draft, memory?.base);
      diagnostics = run.diagnostics;
      revision = base === memory?.base ? memory.revision : ++this._revisionCounter;
      for (const table of Object.values(base)) keys += Object.keys(table ?? {}).length;
      const evaluated = Math.min(run.evaluated.size, keys);
      options.work.evaluated += evaluated;
      options.work.reused += keys - evaluated;
      next = {
        uri,
        seed: sources.seed,
        cloneSeed: sources.cloneSeed,
        contributions,
        files: sources.files,
        bindings,
        stripImageData: sources.stripImageData,
        held: run.held,
        ...beside,
        base,
        diagnostics,
        revision,
        implicit: memory?.implicit ?? new Map(),
        layered: memory?.layered ?? new Map(),
        serials: memory?.serials ?? new Map(),
      };
      profile("end", options.profilerId, "buildContextBase", uri);
    }
    const layer = this.layer(base, next, sources, options);
    if (options.commit) {
      this._memory = { ...next, implicit: layer.implicit, layered: layer.layered, serials: layer.serials };
    }
    profile("end", options.profilerId, "buildContext", uri);
    return {
      context: layer.context,
      diagnostics,
      revision: `${this._token}:${revision}:${layer.serial}`,
    };
  }

  protected seed(run: Build, sources: ContextSources): Context {
    const draft: Context = {};
    for (const [type, structs] of Object.entries(sources.seed)) {
      if (sources.cloneSeed) ensureTable(draft, type);
      for (const [name, struct] of Object.entries(structs ?? {})) {
        setContextEntry(
          draft,
          type,
          name,
          sources.cloneSeed ? run.value(`seed:${type}/${name}`, `${type}/${name}`, [struct], () => structuredClone(struct)) : struct,
        );
      }
    }
    return draft;
  }

  protected merge(run: Build, draft: Context, contributions: readonly Context[]): void {
    const sources = new Map<string, { type: string; name: string; structs: unknown[] }>();
    for (const contribution of contributions) {
      for (const [type, structs] of Object.entries(contribution)) {
        for (const [name, struct] of Object.entries(structs ?? {})) {
          const key = `${type}/${name}`;
          let found = sources.get(key);
          if (!found) sources.set(key, (found = { type, name, structs: [] }));
          found.structs.push(struct);
        }
      }
    }
    for (const [key, { type, name, structs }] of sources) {
      const seeded = getContextEntry(draft, type, name);
      const merged = run.value(
        `merge:${key}`,
        key,
        [seeded, ...structs],
        () => {
          let existing = seeded;
          for (const struct of structs) {
            existing = existing && !REPLACE_TYPES.has(type) ? inheritDefaults(existing, struct, type === "style") : struct;
          }
          return existing;
        },
        sameContextEntry,
      );
      setContextEntry(draft, type, name, merged);
    }
  }

  protected fileFacts(file: File) {
    let facts = this._fileFacts.get(file);
    if (!facts) {
      const raster = rasterLayerOfFile(file);
      facts = { raster, member: file.type === "image" && raster === undefined ? imageFileNameOf(file.uri) : undefined };
      this._fileFacts.set(file, facts);
    }
    return facts;
  }

  protected fromFiles<T>(
    held: FileDerived<T> | undefined,
    files: readonly File[],
    defined: (name: string) => boolean,
    compute: (defined: (name: string) => boolean) => T,
  ): { derived: FileDerived<T>; fresh: boolean } {
    if (held && sameItems(held.files, files) && held.reads.every(([name, answer]) => defined(name) === answer)) {
      return { derived: held, fresh: false };
    }
    const reads: [string, boolean][] = [];
    const value = compute((name) => {
      const answer = defined(name);
      reads.push([name, answer]);
      return answer;
    });
    return { derived: { files, reads, value }, fresh: true };
  }

  protected assets(run: Build, draft: Context, sources: ContextSources, memory: Memory | undefined): Pick<Memory, "beside" | "raster" | "definedReads"> {
    const { files, definitions, stripImageData } = sources;
    const definedReads: DefinedRead[] = [];
    const readDefined = (type: string, name: string, keys: readonly string[]): string => {
      const answer = definedAnswer(definitions, type, name, keys);
      definedReads.push([type, name, keys, answer]);
      return answer;
    };
    const isDefined = (type: string, name: string): boolean => readDefined(type, name, NO_KEYS) !== "";
    const rasterAliases = new Map<string, number>();
    for (const file of files) {
      if (isRasterLayerFile(file)) rasterAliases.set(file.name, (rasterAliases.get(file.name) ?? 0) + 1);
    }
    const claimedBy = new Map<string, string>();
    const flaggedCollision = new Set<string>();
    const claim = (uri: string, type: string, name: string) => {
      const key = `${type}/${name}`;
      const firstUri = claimedBy.get(key);
      if (firstUri === undefined) {
        claimedBy.set(key, uri);
      } else if (firstUri !== uri) {
        run.warn(uri, assetCollisionDiagnostic(firstUri, type, name));
        if (!flaggedCollision.has(key)) {
          run.warn(firstUri, assetCollisionDiagnostic(uri, type, name));
          flaggedCollision.add(key);
        }
      }
    };
    for (const file of files) {
      const { raster: rasterLayer, member } = this.fileFacts(file);
      const rasterFile = rasterLayer !== undefined;
      const explicitRaster = rasterFile && isDefined("layered_image", rasterLayer.folder);
      if (rasterFile && !explicitRaster && rasterAliases.get(file.name)! > 1) continue;
      const type = file.type;
      if (member?.layer !== undefined) {
        claim(file.uri, type, imageMemberOf(member).replaceAll("%40", "@"));
        continue;
      }
      const name = file.name;
      if (name && type !== "script") {
        claim(file.uri, type, name);
      }
      const table = ensureTable(draft, type);
      const present = Object.hasOwn(table, name);
      const before = present ? table[name] : undefined;
      const defined = getContextEntry(definitions, type, name);
      const entry = run.value(
        `asset:${file.uri}`,
        `${type}/${name}`,
        [file, present, before, readDefined(type, name, assetKeys(file, type)), stripImageData],
        () => {
          const contextFile: Record<string, any> = present ? { ...(before || {}) } : { $type: type, $name: name };
          if (contextFile["$type"] === undefined) contextFile["$type"] = type;
          if (contextFile["$name"] === undefined) contextFile["$name"] = name;
          if (defined?.["src"] === undefined) contextFile["src"] = file["src"];
          if (type === "font") {
            const fontFile = fontFileNameOf(name);
            if (defined?.["font_family"] === undefined) contextFile["font_family"] = fontFile.family;
            if (defined?.["font_weight"] === undefined) contextFile["font_weight"] = fontFile.weight;
            if (defined?.["font_style"] === undefined) contextFile["font_style"] = fontFile.style;
            if (defined?.["font_stretch"] === undefined) contextFile["font_stretch"] = "normal";
            if (defined?.["font_display"] === undefined) contextFile["font_display"] = "block";
          }
          for (const [k, v] of Object.entries(file)) {
            if (defined?.[k] === undefined) contextFile[k] = v;
          }
          const result: Record<string, any> = { ...file, ...contextFile };
          delete result["text"];
          if (stripImageData) delete result["data"];
          return result;
        },
      );
      setContextEntry(draft, type, name, entry);
      if (explicitRaster) {
        const filename = decodeURIComponent(new URL(file.uri).pathname).split("/").at(-1)!;
        const stem = filename.slice(0, -(file.ext.length + 1));
        if (stem !== name) {
          claim(file.uri, type, stem);
          setContextEntry(
            draft,
            type,
            stem,
            run.value(`asset:${file.uri}${STEM}`, `${type}/${stem}`, [entry, stem], () => ({ ...entry, $name: stem, name: stem })),
          );
        }
      }
    }
    const authoredPicture = (name: string) =>
      isDefined("layered_image", name) || isDefined("image", name);
    const beside = this.fromFiles(memory?.beside, files, authoredPicture, (defined) => createBesideImageDefinitions(files, defined));
    const raster = this.fromFiles(memory?.raster, files, () => false, () => createRasterImageDefinitions(files));
    const images = ensureTable(draft, "image");
    const addGenerated = (source: string, generated: Record<string, any>) => {
      for (const [name, image] of Object.entries(generated)) {
        images[name] = run.value(`${source}:${name}`, `image/${name}`, [image, stripImageData], () => {
          const entry = { ...image };
          delete entry.text;
          if (stripImageData) delete entry.data;
          return entry;
        });
      }
    };
    for (const name of beside.derived.value.layered) delete images[name];
    addGenerated("beside", beside.derived.value.images);
    for (const [name, image] of Object.entries(beside.derived.value.layeredImages)) {
      if (!getContextEntry(draft, "layered_image", name)) {
        setContextEntry(draft, "layered_image", name, image);
        if (beside.fresh) run.evaluated.add(`layered_image/${name}`);
      }
    }
    for (const { uri, message } of beside.derived.value.diagnostics) run.warn(uri, fileWarning(message));
    const rasterImages = raster.derived.value;
    addGenerated("raster", rasterImages.images);
    for (const diagnostic of rasterImages.diagnostics) {
      if (isDefined("layered_image", diagnostic.folder)) continue;
      run.warn(diagnostic.uri, fileWarning(diagnostic.message));
    }
    for (const { name, firstUri, otherUri } of rasterImages.collisions) {
      if (isDefined("layered_image", name)) continue;
      run.warn(firstUri, assetCollisionDiagnostic(otherUri, "layered_image", name));
      run.warn(otherUri, assetCollisionDiagnostic(firstUri, "layered_image", name));
    }
    for (const [name, image] of Object.entries(rasterImages.layeredImages)) {
      const ordinary = getContextEntry(draft, "image", name) ?? beside.derived.value.layeredImages[name];
      if (ordinary && !isDefined("layered_image", name)) {
        const firstUri = rasterImages.origins[name]!;
        const otherUri = ordinary.uri ?? sources.uri;
        run.warn(firstUri, assetCollisionDiagnostic(otherUri, "image", name));
        run.warn(otherUri, assetCollisionDiagnostic(firstUri, "image", name));
      }
      if (!ordinary && !getContextEntry(draft, "layered_image", name)) {
        setContextEntry(draft, "layered_image", name, image);
        if (raster.fresh) run.evaluated.add(`layered_image/${name}`);
      }
    }
    this.rareOptions(run, draft);
    return { beside: beside.derived, raster: raster.derived, definedReads };
  }

  protected rareOptions(run: Build, draft: Context): void {
    const images = ownTable(draft, "image") ?? {};
    const layered = ownTable(draft, "layered_image") ?? {};
    const pictures: { name: string; entry: any }[] = Object.entries({ ...images, ...layered }).map(([name, entry]) => ({ name, entry }));
    const characters = new Map<string, { name: string; entry: any }[]>();
    for (const picture of pictures) {
      if (!picture.entry.attribute_vocabulary) continue;
      const character = picture.entry.$name.split("_")[0];
      const group = characters.get(character) ?? [];
      group.push(picture);
      characters.set(character, group);
    }
    for (const [character, group] of characters) {
      const vocabularies = group.map(({ entry }) => entry.attribute_vocabulary as AttributeVocabulary);
      const rare = run.value(`rare:${character}`, `rare/${character}`, vocabularies, () => diagnoseRareAttributeOptions(vocabularies));
      for (const { name, entry } of group) {
        const adjusted = run.value(`vocabulary:${name}`, `${entry.$type}/${name}`, [entry, rare], () => {
          const vocabulary = entry.attribute_vocabulary as AttributeVocabulary;
          return {
            ...entry,
            attribute_vocabulary: {
              ...vocabulary,
              diagnostics: [
                ...vocabulary.diagnostics.filter((diagnostic) => diagnostic.code !== "rare-attribute-option"),
                ...rare.filter((diagnostic) => vocabulary.layers.some((layer) => layer.name === diagnostic.layer && layer.key === diagnostic.path)),
              ],
            },
          };
        });
        if (Object.hasOwn(layered, name) && layered[name] === entry) layered[name] = adjusted;
        if (Object.hasOwn(images, name) && images[name] === entry) images[name] = adjusted;
      }
    }
  }

  protected implicitImages(run: Build, draft: Context): void {
    const images = { ...ownTable(draft, "image"), ...ownTable(draft, "layered_image") };
    for (const image of Object.values(images)) {
      if (
        image["ext"]?.toLowerCase() === "svg" ||
        image["data"] ||
        image.attribute_vocabulary ||
        (image["$type"] === "layered_image" && getContextEntry(draft, "image", image["$name"]))
      ) {
        const type = image["$type"];
        const name = image["$name"];
        if (!getContextEntry(draft, "filtered_image", name)) {
          setContextEntry(
            draft,
            "filtered_image",
            name,
            run.value(`implicit:${name}`, `filtered_image/${name}`, [type, name], () => ({
              $type: "filtered_image",
              $name: name,
              image: { $type: type, $name: name },
              attributes: [],
            })),
          );
        }
      }
    }
  }

  protected defaults(run: Build, draft: Context): void {
    for (const [type, structs] of Object.entries(draft)) {
      const defaultStruct = structs?.["$default"];
      if (!defaultStruct || typeof defaultStruct !== "object") continue;
      for (const [name, struct] of Object.entries(structs)) {
        if (name.startsWith("$") || !isStructMap(struct)) continue;
        structs[name] = run.value(`default:${type}/${name}`, `${type}/${name}`, [defaultStruct, struct], () =>
          inheritDefaults(defaultStruct, struct),
        );
      }
    }
  }

  protected ancestors(run: Build, draft: Context, bindings: ContextSources["bindings"]): void {
    const parentOf = new Map<string, string>();
    for (const [type, binding] of bindings ?? []) {
      const parent = binding.parent;
      if (parent !== type && Object.hasOwn(draft, type) && Object.hasOwn(draft, parent) && !Object.hasOwn(draft[type] ?? {}, "$default")) {
        parentOf.set(type, parent);
      }
    }
    if (parentOf.size === 0) return;
    const effective = new Map<string, any>();
    const resolving = new Set<string>();
    const effectiveEntry = (type: string, name: string): any => {
      const key = `${type}/${name}`;
      if (effective.has(key)) return effective.get(key);
      const own = draft[type]?.[name];
      const parent = parentOf.get(type);
      if (!isStructMap(own) || parent === undefined || resolving.has(key)) {
        return own;
      }
      resolving.add(key);
      const base = effectiveEntry(parent, type);
      resolving.delete(key);
      const result = isStructMap(base) ? run.value(`ancestor:${key}`, key, [base, own], () => inheritDefaults(base, own)) : own;
      effective.set(key, result);
      return result;
    };
    const registrations: [string, string, any][] = [];
    for (const type of parentOf.keys()) {
      for (const name of Object.keys(draft[type] ?? {})) {
        if (name.startsWith("$")) continue;
        const struct = effectiveEntry(type, name);
        registrations.push([type, name, struct]);
        const seen = new Set([type]);
        for (let ancestor = parentOf.get(type); ancestor !== undefined && !seen.has(ancestor); ancestor = parentOf.get(ancestor)) {
          seen.add(ancestor);
          registrations.push([ancestor, name, struct]);
        }
      }
    }
    for (const [type, name, struct] of registrations) {
      const existing = getContextEntry(draft, type, name);
      if (existing?.$type !== undefined && existing.$type !== struct?.$type) continue;
      setContextEntry(draft, type, name, struct);
    }
  }

  protected keep(draft: Context, previous: Context | undefined): Context {
    const kept: Context = {};
    let same = !!previous && Object.keys(previous).length === Object.keys(draft).length;
    const types = previous ? Object.keys(previous) : [];
    Object.keys(draft).forEach((type, i) => {
      const before = previous && Object.hasOwn(previous, type) ? previous[type] : undefined;
      const table = draft[type]!;
      const reused = sameTable(before, table) ? before! : table;
      if (reused !== before || types[i] !== type) same = false;
      Object.defineProperty(kept, type, { value: reused, enumerable: true, configurable: true, writable: true });
    });
    return same ? previous! : kept;
  }

  protected layer(
    base: Context,
    memory: Memory,
    sources: ContextSources,
    options: ContextBuildOptions,
  ): { context: Context; serial: number; implicit: Map<string, Held>; layered: Map<string, Layered>; serials: Map<string, number> } {
    profile("start", options.profilerId, "contextLayerCopy", sources.uri);
    const layer: Context = {};
    for (const [type, structs] of Object.entries(base)) {
      layer[type] = structs;
    }
    profile("end", options.profilerId, "contextLayerCopy", sources.uri);
    const layerTypes = new Set<string>();
    const added: string[] = [];
    const implicit = new Map<string, Held>();
    profile("start", options.profilerId, "populateImplicitDefs", sources.uri);
    const resolved = new Set<string>();
    const work = options.implicitWork;
    for (const scriptUri of sources.scripts) {
      const cursor = sources.implicits(scriptUri);
      if (!cursor) continue;
      while (cursor.value) {
        const mark: { readonly type: string } = cursor.value;
        let text = this._implicitTexts.get(mark);
        if (text === undefined) {
          evaluatedIn(work, scriptUri);
          text = sources.read(scriptUri, cursor.from, cursor.to).trim();
          this._implicitTexts.set(mark, text);
        } else {
          work.reused += 1;
        }
        if (!resolved.has(text)) {
          resolved.add(text);
          const type = mark.type;
          const parts = text.split(":").map((part) => part.trim());
          const [fileName, ...attributes] = parts;
          const name = parts.join(":");
          if (!getContextEntry(layer, type, name)) {
            const key = `${type}/${name}`;
            const defaultStruct = layer[type]?.["$default"];
            const held = memory.implicit.get(key);
            const struct =
              held && held.inputs[0] === defaultStruct
                ? held.value
                : (() => {
                    const own = { $type: type, $name: name, image: { $name: fileName }, attributes };
                    return isStructMap(defaultStruct) ? inheritDefaults(defaultStruct, own) : own;
                  })();
            implicit.set(key, { inputs: [defaultStruct], value: struct });
            if (!layerTypes.has(type)) {
              layer[type] = { ...layer[type] };
              layerTypes.add(type);
            }
            setContextEntry(layer, type, name, struct);
            added.push(key);
          }
        }
        cursor.next();
      }
    }
    profile("end", options.profilerId, "populateImplicitDefs", sources.uri);
    const layered = new Map(memory.layered);
    const entries = new Map<string, [string, unknown][]>();
    for (const key of added) {
      const at = key.indexOf("/");
      const type = key.slice(0, at);
      const name = key.slice(at + 1);
      let list = entries.get(type);
      if (!list) entries.set(type, (list = []));
      list.push([name, getContextEntry(layer, type, name)]);
    }
    for (const type of layerTypes) {
      const list = entries.get(type) ?? [];
      const kept = layered.get(type);
      if (
        kept &&
        kept.base === base[type] &&
        kept.added.length === list.length &&
        kept.added.every(([name, struct], i) => name === list[i]![0] && struct === list[i]![1])
      ) {
        layer[type] = kept.map;
      } else if (layer[type]) {
        layered.set(type, { base: base[type], added: list, map: layer[type]! });
      }
    }
    const signature = added.join(",");
    const serials = new Map(memory.serials);
    let serial = serials.get(signature);
    if (serial === undefined) {
      serial = ++this._serialCounter;
      if (serials.size >= 64) serials.clear();
      serials.set(signature, serial);
    }
    this._layers.set(layer, { base, added });
    return { context: layer, serial, implicit, layered, serials };
  }
}
