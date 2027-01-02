import { setStructField } from "../../program/StructDefinition";
import { ensureTable } from "../syntax/contextEntries";
import { diagnoseRareAttributeOptions, type AttributeVocabulary } from "../../attributes";
import { createBesideImageDefinitions } from "../../attributes/besideSource";
import vocabularyEntries from "../../attributes/vocabulary.diagnostics.ts";
import { fontFileNameOf } from "../../attributes/fontFileName";
import { fileNameOfUri } from "../../attributes/filePath";
import { imageFileNameOf, imageMemberOf } from "../../attributes/imageFileName";
import { createRasterImageDefinitions, isRasterLayerFile, rasterLayerOfFile } from "../../attributes/rasterSource";
import type { File } from "../types/programTypes";
import type { DefineBinding, StyleOrigins, StyleTable } from "../types/programTypes";
import type { AssetCollision, Reported, SparkDiagnostic } from "../types/diagnosticTypes";
import { sameContextEntry } from "../syntax/contextEntries";
import { getContextEntry } from "../syntax/contextEntries";
import { LANGUAGE_NAME } from "../types/documentTypes";
import { evaluatedIn } from "../diagnostics/passWork";
import type { PassWork } from "../types/diagnosticTypes";
import { profile } from "../diagnostics/profile";
import { setContextEntry } from "../syntax/contextEntries";
import type { DefinitionAmendment } from "../types/definitionTypes";
import type { VariableFields } from "../syntax/contextEntries";
import { amendedByAll, amendedDefinitions, amendedFile, amendmentsByTarget, inheritParent, unreadFields, withoutGivenLists } from "./contextAmendments";
import { inheritDefaults, isStructMap } from "../syntax/inheritDefaults";
import { replacedComponents, withoutLooksOf } from "./replacedComponents";
import { inPlacesOf, inSlots } from "./styleFields";
import { kindValuesFor, originsInPlacesOf, parentNameOf, styleOriginsOf } from "./styleOrigins";
import { WrittenPlaces, type WrittenKeys } from "./writtenPlaces";
import { namesRootStyle } from "../syntax/uniqueNames";
import { declaresRootStyle, withoutRootStyle } from "./rootStyle";
import { publishedReport } from "../diagnostics/wordedDiagnostics";

export type Context = { [type: string]: { [name: string]: any } };
type Diagnostics = { [uri: string]: SparkDiagnostic[] };
export type AssetCollisions = ReadonlyMap<string, readonly AssetCollision[]>;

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
  written?: () => Context;
  files: readonly File[];
  definitions: Context | undefined;
  bindings: ReadonlyMap<string, DefineBinding> | undefined;
  stripImageData: boolean;
  scripts: readonly string[];
  displayPath(uri: string): string;
  implicits(uri: string): ImplicitCursor | undefined;
  read(uri: string, from: number, to: number): string;
}

export interface ContextBuildOptions {
  commit: boolean;
  work: PassWork;
  implicitWork: PassWork;
  implicitTableWork: PassWork;
  profilerId?: string;
}

export interface ContextBuild {
  context: Context;
  diagnostics: Diagnostics;
  collisions: AssetCollisions;
  revision: string;
  definedEntries: DefinedEntries;
  styleOrigins?: StyleOrigins;
}

export type DefinedEntries = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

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

interface ImplicitName {
  text: string;
  type: string;
  name: string;
  key: string;
  fileName: string | undefined;
  attributes: string[];
}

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
  amendments: readonly DefinitionAmendment[];
  definedEntries: DefinedEntries;
  styleOrigins?: StyleOrigins;
  files: readonly File[];
  bindings: string;
  unread: string;
  writtenKeys: string;
  stripImageData: boolean;
  held: Map<string, Held>;
  definedReads: readonly DefinedRead[];
  beside?: FileDerived<ReturnType<typeof createBesideImageDefinitions>>;
  raster?: FileDerived<ReturnType<typeof createRasterImageDefinitions>>;
  base: Context;
  diagnostics: Diagnostics;
  collisions: AssetCollisions;
  revision: number;
  implicit: Map<string, Held>;
  layered: Map<string, Layered>;
  serials: Map<string, number>;
}

const REPLACE_TYPES = new Set(["layout", "component"]);
const UNBOUND_KINDS = ["texteffect", "style"] as const;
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

const sameEntries = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((entry, i) => sameContextEntry(entry, b[i]));

const sameTable = (a: { [name: string]: any } | undefined, b: { [name: string]: any }): boolean => {
  if (!a) return false;
  const keys = Object.keys(b);
  const before = Object.keys(a);
  return keys.length === before.length && keys.every((key, i) => before[i] === key && a[key] === b[key]);
};

const bindingsSignature = (bindings: ContextSources["bindings"]): string => {
  const parts: string[] = [];
  for (const { kind, name, parent } of bindings?.values() ?? []) {
    if (parent) parts.push(`${kind}\u0001${name}\u0001${parent}`);
  }
  return parts.join("\u0002");
};

const ownTable = (context: Context, type: string): { [name: string]: any } | undefined =>
  Object.hasOwn(context, type) ? context[type] : undefined;

const fileWarning = ({ uri, report }: { uri: string; report: Reported }): SparkDiagnostic => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return { range, ...publishedReport(report, { uri, range }), source: LANGUAGE_NAME };
};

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
  readonly collisions = new Map<string, AssetCollision[]>();
  protected readonly claims = new Map<string, { type: string; name: string; uris: Set<string> }>();

  constructor(readonly before: Map<string, Held> | undefined) {}

  value<T>(id: string, key: string | undefined, inputs: readonly unknown[], build: () => T, same = (a: unknown, b: unknown) => a === b): T {
    const held = this.before?.get(id);
    if (held && held.inputs.length === inputs.length && held.inputs.every((input, i) => same(input, inputs[i]))) {
      this.held.set(id, { inputs, value: held.value });
      return held.value as T;
    }
    if (key !== undefined) this.evaluated.add(key);
    const value = build();
    this.held.set(id, { inputs, value });
    return value;
  }

  warn(uri: string, diagnostic: SparkDiagnostic): void {
    (this.diagnostics[uri] ??= []).push(diagnostic);
  }

  claim(type: string, name: string, uri: string): void {
    const key = `${type}/${name}`;
    let claimed = this.claims.get(key);
    if (!claimed) this.claims.set(key, (claimed = { type, name, uris: new Set() }));
    claimed.uris.add(uri);
  }

  collectCollisions(displayPath: (uri: string) => string, layered: ReadonlySet<string>): void {
    for (const { type, name, uris } of this.claims.values()) {
      if (uris.size < 2) continue;
      const table = type === "image" && layered.has(name) ? "layeredimage" : type;
      const files = [...uris].map((uri) => ({ uri, path: displayPath(uri) }));
      this.collisions.set(name, [...(this.collisions.get(name) ?? []), { type, table, name, files }]);
    }
  }
}

export class IncrementalContextBuilder {
  protected _memory?: Memory;
  protected _pending: Context[] = [];
  protected _amendments: readonly DefinitionAmendment[] = [];
  protected _baseBuilds = 0;
  protected _revisionCounter = 0;
  protected _serialCounter = 0;
  protected readonly _token = `c${nextBuilderOrdinal()}`;
  protected readonly _layers = new WeakMap<object, { base: Context; added: readonly string[] }>();
  protected readonly _implicitNames = new WeakMap<object, ImplicitName>();
  protected readonly _fileFacts = new WeakMap<File, { raster: ReturnType<typeof rasterLayerOfFile>; member: ReturnType<typeof imageFileNameOf> | undefined }>();

  get baseBuilds(): number {
    return this._baseBuilds;
  }

  protected _unread: Context[] = [];

  protected _styleVariables: Context[string] = {};

  protected _writtenKeys: readonly WrittenKeys[] = [];

  begin(
    amendments: readonly DefinitionAmendment[] = [],
    styleVariables: ReadonlyMap<string, VariableFields> = new Map(),
    writtenKeys: readonly WrittenKeys[] = [],
  ): void {
    this._pending = [];
    this._unread = [];
    this._amendments = amendments;
    this._styleVariables = Object.fromEntries(styleVariables);
    this._writtenKeys = writtenKeys;
  }

  contribute(contribution: Context, unread?: Context): void {
    this._pending.push(contribution);
    if (unread) this._unread.push(unread);
  }

  written(): Context {
    const draft: Context = {};
    this.merge(new Build(undefined), draft, this._memory?.contributions ?? []);
    return draft;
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

  protected canReuseMemory(
    memory: Memory | undefined,
    sources: ContextSources,
    contributions: readonly Context[],
    amendments: readonly DefinitionAmendment[],
    bindings: string,
    unread: string,
    writtenKeys: readonly WrittenKeys[],
  ): memory is Memory {
    return (
      memory !== undefined &&
      memory.uri === sources.uri &&
      memory.seed === sources.seed &&
      memory.cloneSeed === sources.cloneSeed &&
      memory.stripImageData === sources.stripImageData &&
      memory.bindings === bindings &&
      memory.unread === unread &&
      memory.writtenKeys === JSON.stringify(writtenKeys) &&
      sameItems(memory.files, sources.files) &&
      sameEntries(memory.contributions, contributions) &&
      sameEntries(memory.amendments, amendments) &&
      memory.definedReads.every(([type, name, keys, answer]) => definedAnswer(sources.definitions, type, name, keys) === answer)
    );
  }

  protected buildBase(
    sources: ContextSources,
    contributions: readonly Context[],
    amendments: readonly DefinitionAmendment[],
    bindings: string,
    unread: Context,
    writtenKeys: readonly WrittenKeys[],
    memory: Memory | undefined,
    options: ContextBuildOptions,
  ): Memory {
    profile("start", options.profilerId, "buildContextBase", sources.uri);
    this._baseBuilds += 1;
    const run = new Build(memory?.held);
    const replaced = replacedComponents(sources.seed, contributions, amendments);
    const draft = this.seed(run, sources, new Set(amendments.map(({ type }) => type)), replaced);
    const places = new WrittenPlaces(writtenKeys, draft);
    this.merge(run, draft, contributions);
    const definedEntries: Context = {};
    const targets = amendmentsByTarget(draft, amendments);
    const fromFiles = this.amend(run, draft, targets, amendedByAll, definedEntries);
    const merged = ownTable(draft, "style");
    const styleOrigins =
      merged &&
      styleOriginsOf({
        builtin: withoutLooksOf(replaced, ownTable(sources.seed, "style") ?? {}),
        contributed: contributions.map((contribution) => ownTable(contribution, "style")),
        merged,
        amendmentsOf: (name) => targets.get(`style/${name}`),
        unread: ownTable(unread, "style") ?? {},
      });
    const beside = this.assets(run, draft, sources, memory);
    this.implicitImages(run, draft);
    this.amend(run, draft, fromFiles, amendedFile);
    this.ancestors(run, draft, sources.bindings, unread);
    this.defaults(run, draft, styleOrigins?.kinds);
    const stylePlaces = this.place(run, draft, sources.bindings, places);
    const base = this.keep(draft, memory?.base);
    const { diagnostics, collisions } = run;
    const keepsPlaces = JSON.stringify(stylePlaces) === JSON.stringify(memory?.styleOrigins?.places);
    const revision = base === memory?.base && keepsPlaces ? memory.revision : ++this._revisionCounter;
    let keys = 0;
    for (const table of Object.values(base)) keys += Object.keys(table ?? {}).length;
    const evaluated = Math.min(run.evaluated.size, keys);
    options.work.evaluated += evaluated;
    options.work.reused += keys - evaluated;
    profile("end", options.profilerId, "buildContextBase", sources.uri);
    return {
      uri: sources.uri,
      seed: sources.seed,
      cloneSeed: sources.cloneSeed,
      contributions,
      amendments,
      definedEntries,
      ...(styleOrigins ? { styleOrigins: { ...originsInPlacesOf(ownTable(base, "style") ?? {}, styleOrigins), ...(stylePlaces ? { places: stylePlaces } : {}) } } : {}),
      files: sources.files,
      bindings,
      unread: JSON.stringify(unread),
      writtenKeys: JSON.stringify(writtenKeys),
      stripImageData: sources.stripImageData,
      held: run.held,
      ...beside,
      base,
      diagnostics,
      collisions,
      revision,
      implicit: memory?.implicit ?? new Map(),
      layered: memory?.layered ?? new Map(),
      serials: memory?.serials ?? new Map(),
    };
  }

  build(given: ContextSources, options: ContextBuildOptions): ContextBuild {
    const ownsRoot = !declaresRootStyle(given.seed);
    const readable = (contributed: Context[]) => (ownsRoot ? contributed : contributed.map(withoutRootStyle));
    const readableEntries = <Entry extends { type: string; name: string }>(entries: readonly Entry[]) =>
      ownsRoot ? entries : entries.filter(({ type, name }) => !namesRootStyle(type, name));
    const amendments = readableEntries(this._amendments);
    const writtenKeys = readableEntries(this._writtenKeys);
    const sources = { ...given, definitions: amendedDefinitions(given.definitions, amendments) };
    const { uri } = sources;
    profile("start", options.profilerId, "buildContext", uri);
    const memory = this.reuses() ? this._memory : undefined;
    const contributions = readable(this._pending);
    const bindings = bindingsSignature(sources.bindings);
    const unread = { ...unreadFields(readable(this._unread), amendments), ...readable([{ style: this._styleVariables }])[0] };
    let next: Memory;
    if (this.canReuseMemory(memory, sources, contributions, amendments, bindings, JSON.stringify(unread), writtenKeys)) {
      next = { ...memory, contributions, amendments };
      let keys = 0;
      for (const table of Object.values(memory.base)) keys += Object.keys(table ?? {}).length;
      options.work.reused += keys;
    } else {
      next = this.buildBase(sources, contributions, amendments, bindings, unread, writtenKeys, memory, options);
    }
    const layer = this.layer(next.base, next, sources, options);
    if (options.commit) {
      this._memory = { ...next, implicit: layer.implicit, layered: layer.layered, serials: layer.serials };
    }
    profile("end", options.profilerId, "buildContext", uri);
    return {
      context: layer.context,
      diagnostics: next.diagnostics,
      collisions: next.collisions,
      revision: `${this._token}:${next.revision}:${layer.serial}`,
      definedEntries: next.definedEntries,
      ...(next.styleOrigins ? { styleOrigins: next.styleOrigins } : {}),
    };
  }

  protected seed(run: Build, sources: ContextSources, amendedTypes: ReadonlySet<string>, replaced: ReadonlySet<string>): Context {
    const draft: Context = {};
    const written = amendedTypes.size > 0 ? sources.written?.() : undefined;
    for (const [type, inherited] of Object.entries(sources.seed)) {
      const seeded = (amendedTypes.has(type) && written && ownTable(written, type)) || inherited;
      const structs = type === "style" ? withoutLooksOf(replaced, seeded ?? {}) : seeded;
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

  protected amend(
    run: Build,
    draft: Context,
    targets: ReturnType<typeof amendmentsByTarget>,
    apply: typeof amendedByAll,
    definedEntries: Context = {},
  ): ReturnType<typeof amendmentsByTarget> {
    const missing: ReturnType<typeof amendmentsByTarget> = new Map();
    for (const [key, amendments] of targets) {
      const { type, name } = amendments[0];
      const existing = getContextEntry(draft, type, name);
      if (!isStructMap(existing)) {
        missing.set(key, amendments);
        continue;
      }
      setContextEntry(definedEntries, type, name, existing);
      setContextEntry(
        draft,
        type,
        name,
        run.value(
          `amend:${key}`,
          key,
          [existing, ...amendments],
          () => apply(existing, amendments),
          sameContextEntry,
        ),
      );
    }
    return missing;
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

  protected buildAssetEntry(
    file: File,
    present: boolean,
    before: any,
    defined: any,
    stripImageData: boolean,
  ): Record<string, any> {
    const type = file.type;
    const name = file.name;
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
  }

  protected populateFileAssets(
    run: Build,
    draft: Context,
    sources: ContextSources,
    readDefined: (type: string, name: string, keys: readonly string[]) => string,
    isDefined: (type: string, name: string) => boolean,
  ): void {
    const { files, definitions, stripImageData } = sources;
    const rasterAliases = new Map<string, number>();
    for (const file of files) {
      if (isRasterLayerFile(file)) rasterAliases.set(file.name, (rasterAliases.get(file.name) ?? 0) + 1);
    }
    for (const file of files) {
      const { raster: rasterLayer, member } = this.fileFacts(file);
      const rasterFile = rasterLayer !== undefined;
      const explicitRaster = rasterFile && isDefined("layeredimage", rasterLayer.folder);
      if (rasterFile && !explicitRaster && rasterAliases.get(file.name)! > 1) continue;
      const type = file.type;
      if (member?.layer !== undefined) {
        run.claim(type, imageMemberOf(member).replaceAll("%40", "@"), file.uri);
        continue;
      }
      const name = file.name;
      if (name && type !== "script") run.claim(type, name, file.uri);
      const table = ensureTable(draft, type);
      const present = Object.hasOwn(table, name);
      const before = present ? table[name] : undefined;
      const defined = getContextEntry(definitions, type, name);
      const entry = run.value(
        `asset:${file.uri}`,
        `${type}/${name}`,
        [file, present, before, readDefined(type, name, assetKeys(file, type)), stripImageData],
        () => this.buildAssetEntry(file, present, before, defined, stripImageData),
      );
      setContextEntry(draft, type, name, entry);
      if (explicitRaster) {
        const filename = fileNameOfUri(file.uri);
        const stem = filename.slice(0, -(file.ext.length + 1));
        if (stem !== name) {
          run.claim(type, stem, file.uri);
          setContextEntry(
            draft,
            type,
            stem,
            run.value(`asset:${file.uri}${STEM}`, `${type}/${stem}`, [entry, stem], () => ({ ...entry, $name: stem, name: stem })),
          );
        }
      }
    }
  }

  protected applyDerivedImages(
    run: Build,
    draft: Context,
    sources: ContextSources,
    beside: { derived: FileDerived<ReturnType<typeof createBesideImageDefinitions>>; fresh: boolean },
    raster: { derived: FileDerived<ReturnType<typeof createRasterImageDefinitions>>; fresh: boolean },
    isDefined: (type: string, name: string) => boolean,
  ): void {
    const images = ensureTable(draft, "image");
    const addGenerated = (source: string, generated: Record<string, any>) => {
      for (const [name, image] of Object.entries(generated)) {
        const kept = run.value(`${source}:${name}`, `image/${name}`, [image, sources.stripImageData], () => {
          const entry = { ...image };
          delete entry.text;
          if (sources.stripImageData) delete entry.data;
          return entry;
        });
        setContextEntry(draft, "image", name, kept);
      }
    };
    for (const name of beside.derived.value.layered) delete images[name];
    addGenerated("beside", beside.derived.value.images);
    for (const [name, image] of Object.entries(beside.derived.value.layeredImages)) {
      if (!getContextEntry(draft, "layeredimage", name)) {
        setContextEntry(draft, "layeredimage", name, image);
        if (beside.fresh) run.evaluated.add(`layeredimage/${name}`);
      }
    }
    for (const diagnostic of beside.derived.value.diagnostics) run.warn(diagnostic.uri, fileWarning(diagnostic));
    const rasterImages = raster.derived.value;
    addGenerated("raster", rasterImages.images);
    for (const diagnostic of rasterImages.diagnostics) {
      if (!isDefined("layeredimage", diagnostic.folder)) run.warn(diagnostic.uri, fileWarning(diagnostic));
    }
    const overridden = (name: string) => isDefined("layeredimage", name) || isDefined("image", name);
    for (const { name, firstUri, otherUri } of rasterImages.collisions) {
      if (overridden(name)) continue;
      run.claim("layeredimage", name, firstUri);
      run.claim("layeredimage", name, otherUri);
    }
    for (const [name, image] of Object.entries(rasterImages.layeredImages)) {
      const ordinary = getContextEntry(draft, "image", name) ?? beside.derived.value.layeredImages[name];
      if (ordinary?.uri && !overridden(name)) {
        run.claim("image", name, rasterImages.origins[name]!);
        run.claim("image", name, ordinary.uri);
      }
      if (!ordinary && !getContextEntry(draft, "layeredimage", name)) {
        setContextEntry(draft, "layeredimage", name, image);
        if (raster.fresh) run.evaluated.add(`layeredimage/${name}`);
      }
    }
  }

  protected assets(run: Build, draft: Context, sources: ContextSources, memory: Memory | undefined): Pick<Memory, "beside" | "raster" | "definedReads"> {
    const { files, definitions } = sources;
    const definedReads: DefinedRead[] = [];
    const readDefined = (type: string, name: string, keys: readonly string[]): string => {
      const answer = definedAnswer(definitions, type, name, keys);
      definedReads.push([type, name, keys, answer]);
      return answer;
    };
    const isDefined = (type: string, name: string): boolean => readDefined(type, name, NO_KEYS) !== "";
    this.populateFileAssets(run, draft, sources, readDefined, isDefined);
    const authoredPicture = (name: string) => isDefined("layeredimage", name) || isDefined("image", name);
    const beside = this.fromFiles(memory?.beside, files, authoredPicture, (defined) => createBesideImageDefinitions(files, defined));
    const raster = this.fromFiles(memory?.raster, files, () => false, () => createRasterImageDefinitions(files));
    this.applyDerivedImages(run, draft, sources, beside, raster, isDefined);
    run.collectCollisions(sources.displayPath, new Set(beside.derived.value.layered));
    this.rareOptions(run, draft);
    return { beside: beside.derived, raster: raster.derived, definedReads };
  }

  protected rareOptions(run: Build, draft: Context): void {
    const images = ownTable(draft, "image") ?? {};
    const layered = ownTable(draft, "layeredimage") ?? {};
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
      const rare = run.value(`rare:${character}`, undefined, vocabularies, () => diagnoseRareAttributeOptions(vocabularies));
      for (const { name, entry } of group) {
        const vocabulary = entry.attribute_vocabulary as AttributeVocabulary;
        const own = rare.filter((diagnostic) => vocabulary.layers.some((layer) => layer.name === diagnostic.layer && layer.key === diagnostic.path));
        const adjusted = run.value(`vocabulary:${name}`, `${entry.$type}/${name}`, [entry, JSON.stringify(own)], () => ({
          ...entry,
          attribute_vocabulary: {
            ...vocabulary,
            diagnostics: [...vocabulary.diagnostics.filter((diagnostic) => diagnostic.report.code !== vocabularyEntries["rare-attribute-option"].code), ...own],
          },
        }));
        if (Object.hasOwn(layered, name) && layered[name] === entry) layered[name] = adjusted;
        if (Object.hasOwn(images, name) && images[name] === entry) images[name] = adjusted;
      }
    }
  }

  protected implicitImages(run: Build, draft: Context): void {
    const images = { ...ownTable(draft, "image"), ...ownTable(draft, "layeredimage") };
    for (const image of Object.values(images)) {
      if (
        image["ext"]?.toLowerCase() === "svg" ||
        image["data"] ||
        image.attribute_vocabulary ||
        (image["$type"] === "layeredimage" && getContextEntry(draft, "image", image["$name"]))
      ) {
        const type = image["$type"];
        const name = image["$name"];
        if (!getContextEntry(draft, "filteredimage", name)) {
          setContextEntry(
            draft,
            "filteredimage",
            name,
            run.value(`implicit:${name}`, `filteredimage/${name}`, [type, name], () => ({
              $type: "filteredimage",
              $name: name,
              image: { $type: type, $name: name },
              attributes: [],
            })),
          );
        }
      }
    }
  }

  protected defaults(run: Build, draft: Context, styleKinds: StyleTable | undefined): void {
    for (const [type, structs] of Object.entries(draft)) {
      const defaultStruct = structs?.["$default"];
      if (!defaultStruct || typeof defaultStruct !== "object") continue;
      for (const [name, struct] of Object.entries(structs)) {
        if (name.startsWith("$") || !isStructMap(struct)) continue;
        const styled = type === "style";
        const values = styled ? kindValuesFor(styleKinds, name) : defaultStruct;
        structs[name] = run.value(`default:${type}/${name}`, `${type}/${name}`, [defaultStruct, struct, JSON.stringify(styled ? values : null)], () =>
          styled ? inPlacesOf(inheritDefaults(defaultStruct, struct, true), inheritDefaults(values, struct, true)) : inheritDefaults(values, struct),
        );
      }
    }
  }

  protected place(run: Build, draft: Context, bindings: ContextSources["bindings"], places: WrittenPlaces): Context[string] | undefined {
    if (places.kinds.size === 0) return undefined;
    const parents = this.parents(draft, bindings);
    const ofStyles: Context[string] = {};
    for (const type of places.kinds) {
      const structs = ownTable(draft, type) ?? {};
      for (const [name, struct] of Object.entries(structs)) {
        const found = isStructMap(struct) ? places.of(type, name, parents) : undefined;
        if (!found) continue;
        const { places: written, isInStory } = found;
        structs[name] = run.value(`place:${type}/${name}`, `${type}/${name}`, [struct, JSON.stringify(written), isInStory], () =>
          isInStory ? inPlacesOf(written, struct) : inPlacesOf(written, struct, inSlots),
        );
        if (type === "style") setStructField(ofStyles, name, written);
      }
    }
    return Object.keys(ofStyles).length > 0 ? ofStyles : undefined;
  }

  protected parents(draft: Context, bindings: ContextSources["bindings"]): Map<string, string> {
    const parentOf = new Map<string, string>();
    for (const { kind, name, parent } of bindings?.values() ?? []) {
      if (parent && Object.hasOwn(draft[kind] ?? {}, name)) parentOf.set(`${kind}/${name}`, parent);
    }
    for (const kind of UNBOUND_KINDS) {
      for (const [name, struct] of Object.entries(ownTable(draft, kind) ?? {})) {
        const parent = name.startsWith("$") ? undefined : parentNameOf(struct);
        if (parent && !parentOf.has(`${kind}/${name}`)) parentOf.set(`${kind}/${name}`, parent);
      }
    }
    return parentOf;
  }

  protected ancestors(run: Build, draft: Context, bindings: ContextSources["bindings"], unread: Context): void {
    const parentOf = this.parents(draft, bindings);
    if (parentOf.size === 0) return;
    const effective = new Map<string, any>();
    const resolving = new Set<string>();
    const effectiveEntry = (kind: string, name: string): any => {
      const key = `${kind}/${name}`;
      if (effective.has(key)) return effective.get(key);
      const own = getContextEntry(draft, kind, name);
      const parent = parentOf.get(key);
      if (!isStructMap(own) || parent === undefined || resolving.has(key)) {
        return own;
      }
      resolving.add(key);
      const base = effectiveEntry(kind, parent);
      resolving.delete(key);
      const [unreadHere, unreadAbove] = [name, parent].map((each) => getContextEntry(unread, kind, each));
      const result = isStructMap(base)
        ? run.value(`ancestor:${key}`, key, [base, own, JSON.stringify([unreadHere, unreadAbove])], () =>
            inheritParent(withoutGivenLists(base, unreadAbove, kind === "style"), own, unreadHere, kind === "style"),
          )
        : own;
      effective.set(key, result);
      return result;
    };
    for (const key of parentOf.keys()) {
      const at = key.indexOf("/");
      const kind = key.slice(0, at);
      const name = key.slice(at + 1);
      setContextEntry(draft, kind, name, effectiveEntry(kind, name));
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
      setStructField(layer, type, structs);
    }
    profile("end", options.profilerId, "contextLayerCopy", sources.uri);
    const added: string[] = [];
    const addedKeys = new Set<string>();
    const entries = new Map<string, [string, unknown][]>();
    const implicit = new Map<string, Held>();
    profile("start", options.profilerId, "populateImplicitDefs", sources.uri);
    const resolved = new Set<string>();
    const work = options.implicitWork;
    for (const scriptUri of sources.scripts) {
      const cursor = sources.implicits(scriptUri);
      if (!cursor) continue;
      while (cursor.value) {
        const mark: { readonly type: string } = cursor.value;
        let named = this._implicitNames.get(mark);
        if (named === undefined) {
          evaluatedIn(work, scriptUri);
          const text = sources.read(scriptUri, cursor.from, cursor.to).trim();
          const parts = text.split(":").map((part) => part.trim());
          const [fileName, ...attributes] = parts;
          const name = parts.join(":");
          named = { text, type: mark.type, name, key: `${mark.type}/${name}`, fileName, attributes };
          this._implicitNames.set(mark, named);
        } else {
          work.reused += 1;
        }
        if (!resolved.has(named.text)) {
          resolved.add(named.text);
          const { type, name, key, fileName, attributes } = named;
          if (!addedKeys.has(key) && !getContextEntry(base, type, name)) {
            const defaultStruct = base[type]?.["$default"];
            const held = memory.implicit.get(key);
            const struct =
              held && held.inputs[0] === defaultStruct
                ? held.value
                : (() => {
                    const own = { $type: type, $name: name, image: { $name: fileName }, attributes };
                    return isStructMap(defaultStruct) ? inheritDefaults(defaultStruct, own) : own;
                  })();
            implicit.set(key, { inputs: [defaultStruct], value: struct });
            addedKeys.add(key);
            added.push(key);
            let list = entries.get(type);
            if (!list) entries.set(type, (list = []));
            list.push([name, struct]);
          }
        }
        cursor.next();
      }
    }
    profile("end", options.profilerId, "populateImplicitDefs", sources.uri);
    const layered = new Map(memory.layered);
    for (const [type, list] of entries) {
      const kept = layered.get(type);
      if (
        kept &&
        kept.base === base[type] &&
        kept.added.length === list.length &&
        kept.added.every(([name, struct], i) => name === list[i]![0] && struct === list[i]![1])
      ) {
        layer[type] = kept.map;
        options.implicitTableWork.reused += 1;
      } else {
        options.implicitTableWork.evaluated += 1;
        layer[type] = { ...layer[type] };
        for (const [name, struct] of list) setContextEntry(layer, type, name, struct);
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
