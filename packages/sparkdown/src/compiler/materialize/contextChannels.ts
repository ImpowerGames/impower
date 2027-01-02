import { setStructField } from "../../program/StructDefinition";
import type { PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import {
  resolveVariableFields,
  withResolvedFields,
  type VariableFields,
  type VariableLiterals,
} from "../syntax/contextEntries";
import { getImageThing } from "../syntax/imageResolution";
import { withoutGivenLists, withoutGivenTables } from "../context/contextAmendments";
import { withoutRootEntry } from "../context/rootStyle";
import { shownStyles } from "../context/shownStyles";
import { parentNameOf } from "../context/styleOrigins";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { without } from "../context/styleFields";
import { ASSET_TYPES } from "../syntax/styleConstants";
import {
  collectInlineImages,
  mergeStyleImages,
  styleImageSightings,
  type StyleImageSighting,
} from "../syntax/styleSyntax";
import type { SparkProgram } from "../types/programTypes";

const cloneSharingVocabularies = <T>(value: T): T => {
  const copies = new Map<object, unknown>();
  const copy = (v: unknown, key?: string): unknown => {
    if (v === null || typeof v !== "object" || key === "attribute_vocabulary") {
      return v;
    }
    const existing = copies.get(v);
    if (existing !== undefined) {
      return existing;
    }
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      copies.set(v, out);
      for (const item of v) {
        out.push(copy(item));
      }
      return out;
    }
    const prototype = Object.getPrototypeOf(v);
    if (prototype !== Object.prototype && prototype !== null) {
      const out = structuredClone(v);
      copies.set(v, out);
      return out;
    }
    const out: Record<string, unknown> = {};
    copies.set(v, out);
    for (const k of Object.keys(v)) {
      Object.defineProperty(out, k, {
        value: copy((v as Record<string, unknown>)[k], k),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return out;
  };
  return copy(value) as T;
};

function resolveStyleVariables(
  styles: { [name: string]: any } | undefined,
  variableLiterals: VariableLiterals,
  styleVariables: ReadonlyMap<string, VariableFields>,
): [name: string, fields: Record<string, unknown>][] {
  if (!styles || styleVariables.size === 0) return [];
  const valueOrRuntimePicture = (variable: string) => {
    const value = variableLiterals.get(variable);
    return value === null ? true : value;
  };
  const found = new Map<string, Record<string, unknown> | null>();
  const resolvedFor = (name: string): Record<string, unknown> | null => {
    if (found.has(name)) return found.get(name)!;
    found.set(name, null);
    const fields = styleVariables.get(name);
    const own = fields ? resolveVariableFields(fields, valueOrRuntimePicture) : null;
    const named = Object.hasOwn(styles, name) ? parentNameOf(styles[name]) : undefined;
    const parent = named ?? (name === KIND_DEFAULTS ? undefined : KIND_DEFAULTS);
    const above = parent !== undefined && Object.hasOwn(styles, parent) ? styles[parent] : {};
    const lists = without(above, withoutGivenLists(above, parent === undefined ? undefined : styleVariables.get(parent)));
    const inherited = withResolvedFields(lists, (parent === undefined ? null : resolvedFor(parent)) ?? {});
    const kept = without(withoutGivenTables(inherited, fields), styles[name]);
    const resolved = Object.keys(kept).length > 0 ? withResolvedFields(kept, own ?? {}) : own;
    found.set(name, resolved);
    return resolved;
  };
  return Object.keys(styles).flatMap((name): [string, Record<string, unknown>][] => {
    const resolved = resolvedFor(name);
    return resolved ? [[name, resolved]] : [];
  });
}

function sparkleKeyCount(program: SparkProgram): number {
  let keys = 0;
  for (const kind of ["layouts", "components"] as const) {
    keys += Object.keys(program.sparkle?.[kind] ?? {}).length;
  }
  return keys;
}

type KeptStyleImages = {
  styles: object | undefined;
  variables: string;
  roots: readonly unknown[];
  sightings: ReadonlyMap<
    string,
    { style: unknown; fields: string; sightings: StyleImageSighting[] }
  >;
  inline: ReadonlySet<string>;
  found: ReturnType<typeof mergeStyleImages>;
};

function computeStyleImages(
  styles: { [name: string]: any } | undefined,
  resolved: readonly [string, Record<string, unknown>][],
  kinds: readonly (Record<string, any> | undefined)[],
  kept: KeptStyleImages | undefined,
  sameRoots: boolean,
  sparkleKeys: number,
  work: ReturnType<PassWorkCounter["pass"]>,
) {
  const fieldsOf = new Map(resolved);
  const sightings = new Map<
    string,
    { style: unknown; fields: string; sightings: StyleImageSighting[] }
  >();
  for (const [name, style] of Object.entries(styles ?? {})) {
    const fields = fieldsOf.get(name);
    const fieldsKey = fields ? JSON.stringify(fields) : "";
    const held = kept?.sightings.get(name);
    if (held && held.style === style && held.fields === fieldsKey) {
      work.reused += 1;
      sightings.set(name, held);
      continue;
    }
    work.evaluated += 1;
    sightings.set(name, {
      style,
      fields: fieldsKey,
      sightings: styleImageSightings(
        name,
        fields ? withResolvedFields(style, fields) : style,
      ),
    });
  }
  const inline = sameRoots ? kept!.inline : collectInlineImages(kinds);
  work[sameRoots ? "reused" : "evaluated"] += sparkleKeys;
  const found = mergeStyleImages(
    [...sightings.values()].map((entry) => entry.sightings),
  );
  for (const name of inline) {
    if (!Object.hasOwn(found, name)) setStructField(found, name, {});
  }
  return { sightings, inline, found };
}

export class ContextChannelCache {
  protected _engineChannelCache?: Map<
    string,
    { source: object; value: { [name: string]: any } }
  >;
  protected _imageThings?: {
    names: readonly string[];
    things: { [name: string]: string };
  };
  protected _styleImages?: KeptStyleImages;

  populateEngineChannels(
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter,
    profilerId: string | undefined,
  ): void {
    const uri = program.uri;
    profile("start", profilerId, "populateEngineChannels", uri);
    const channels = (this._engineChannelCache ??= new Map());
    const work = passWork.pass("populateEngineChannels", "keys");
    const deriveChannel = (
      type: string,
      derive: (structs: { [name: string]: any }) => { [name: string]: any },
      source: { [name: string]: any } | undefined = program.context?.[type],
    ) => this.updateEngineChannel(source, channels, type, derive, commit, work);
    const layouts = deriveChannel("layout", structuredClone);
    if (layouts) program.layouts = layouts;
    const components = deriveChannel("component", structuredClone);
    if (components) program.components = components;
    const shown = program.context?.["style"] && shownStyles(program.context["style"], program);
    const styles = deriveChannel("style", structuredClone, shown);
    if (styles) program.styles = styles;
    for (const type of ASSET_TYPES) {
      const assets = deriveChannel(type, cloneSharingVocabularies);
      if (assets) {
        program.assets ??= {};
        program.assets[type] = assets;
      }
    }
    profile("end", profilerId, "populateEngineChannels", uri);
  }

  protected updateEngineChannel(
    source: { [name: string]: any } | undefined,
    channels: Map<string, { source: object; value: { [name: string]: any } }>,
    type: string,
    derive: (structs: { [name: string]: any }) => { [name: string]: any },
    commit: boolean,
    work: ReturnType<PassWorkCounter["pass"]>,
  ): { [name: string]: any } | undefined {
    if (!source) {
      return undefined;
    }
    const hit = channels.get(type);
    const names = Object.keys(source);
    if (hit && hit.source === source) {
      work.reused += names.length;
      return hit.value;
    }
    if (!hit) {
      work.evaluated += names.length;
      const value = derive(source);
      if (commit) channels.set(type, { source, value });
      return value;
    }
    const changed: { [name: string]: any } = {};
    for (const name of names) {
      if (
        !Object.hasOwn(hit.source, name) ||
        (hit.source as Record<string, unknown>)[name] !== source[name]
      ) {
        Object.defineProperty(changed, name, {
          value: source[name],
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    const fresh = derive(changed);
    const value: { [name: string]: any } = {};
    for (const name of names) {
      const evaluated = Object.hasOwn(fresh, name);
      work[evaluated ? "evaluated" : "reused"] += 1;
      Object.defineProperty(value, name, {
        value: evaluated ? fresh[name] : hit.value[name],
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    if (commit) channels.set(type, { source, value });
    return value;
  }

  populateImageThings(
    program: SparkProgram,
    commit: boolean,
    passWork: PassWorkCounter,
  ): void {
    const work = passWork.pass("populateImageThings", "keys");
    const names: string[] = [];
    for (const type of ["image", "layeredimage", "filteredimage"]) {
      for (const name of Object.keys(program.context?.[type] ?? {})) {
        names.push(name);
      }
    }
    const kept = this._imageThings;
    if (
      kept &&
      kept.names.length === names.length &&
      kept.names.every((name, i) => name === names[i])
    ) {
      work.reused += names.length;
      program.imageThings = kept.things;
      return;
    }
    const things: { [name: string]: string } = {};
    for (const name of names) {
      const known = kept && Object.hasOwn(kept.things, name);
      work[known ? "reused" : "evaluated"] += 1;
      Object.defineProperty(things, name, {
        value: known ? kept.things[name] : getImageThing(name),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (commit) {
      this._imageThings = { names, things };
    }
    program.imageThings = things;
  }

  populateStyleImages(
    program: SparkProgram,
    commit: boolean,
    variableLiterals: VariableLiterals,
    styleVariables: ReadonlyMap<string, VariableFields>,
    passWork: PassWorkCounter,
  ): void {
    const work = passWork.pass("populateStyleImages", "keys");
    const sparkleKeys = sparkleKeyCount(program);
    const written = program.context?.["style"];
    const styles = written && shownStyles(written, program);
    const keys = Object.keys(styles ?? {}).length + sparkleKeys;
    const resolved = resolveStyleVariables(
      written,
      variableLiterals,
      withoutRootEntry(styleVariables),
    );
    const variables = JSON.stringify(resolved);
    const sparkle = program.sparkle;
    const kinds = [sparkle?.layouts, sparkle?.components];
    const roots = kinds.flatMap((trees) => Object.entries(trees ?? {})).flat();
    const kept = this._styleImages;
    const sameRoots =
      !!kept &&
      kept.roots.length === roots.length &&
      kept.roots.every((root, i) => root === roots[i]);
    let found: ReturnType<typeof mergeStyleImages>;
    if (
      kept &&
      kept.styles === styles &&
      kept.variables === variables &&
      sameRoots
    ) {
      work.reused += keys;
      found = kept.found;
    } else {
      const computed = computeStyleImages(
        styles,
        resolved,
        kinds,
        kept,
        sameRoots,
        sparkleKeys,
        work,
      );
      found = computed.found;
      if (commit) {
        this._styleImages = {
          styles,
          variables,
          roots,
          sightings: computed.sightings,
          inline: computed.inline,
          found,
        };
      }
    }
    if (Object.keys(found).length > 0) {
      program.styleImages = found;
    } else {
      delete program.styleImages;
    }
  }
}
