import {
  definedNameOf,
  fieldId,
  fieldKeyOf,
  formatLiteral,
  isLiteralTable,
  listingItems,
  literalTableFields,
  ownEntry,
  parseLiteral,
  splitFieldPath,
  storeKey,
  visitsKey,
  type FieldKey,
  type Literal,
  type LiteralEntry,
  type StartingValueListing,
  type StartingValueSet,
} from "./startingValueLiterals";

export const localKey = (frame: number, name: string) => `local:${frame}:${name}`;

export const readLocalKey = (
  key: string,
): { frame: number; name: string } | undefined => {
  const match = /^local:(\d+):(.*)$/s.exec(key);
  return match ? { frame: Number(match[1]), name: match[2]! } : undefined;
};

export type SavedScope = Record<string, string | null>;

export interface SavedFrame {
  flow?: string;
  scene?: string;
  uri?: string;
  line?: number;
  scopes: SavedScope[];
  scopeFlows: string[];
  links?: Record<string, [frame: number, scope: number]>;
}

const innermostScopeOf = (frame: SavedFrame | undefined, name: string): number => {
  for (let s = (frame?.scopes.length ?? 0) - 1; s >= 0; s -= 1) {
    if (Object.hasOwn(frame!.scopes[s]!, name)) {
      return s;
    }
  }
  return -1;
};

export const sharedLocalFrames = (
  frames: readonly SavedFrame[],
  frame: number,
  name: string,
): number[] => {
  const [owner, scope] = ownEntry(frames[frame]?.links, name) ?? [frame, innermostScopeOf(frames[frame], name)];
  return frames.flatMap((other, i) => {
    const link = ownEntry(other.links, name);
    const shares = link
      ? link[0] === owner && link[1] === scope
      : i === owner && innermostScopeOf(other, name) === scope;
    return shares ? [i] : [];
  });
};

export interface SaveValues {
  values: StartingValueSet;
  frames: SavedFrame[];
}

export const sameLiteral = (a: string, b: string): boolean => {
  if (a === b) {
    return true;
  }
  const left = parseLiteral(a);
  const right = parseLiteral(b);
  return (
    left.ok && right.ok && formatLiteral(left.value) === formatLiteral(right.value)
  );
};

export const savedLocals = (frames: readonly SavedFrame[]): StartingValueSet => {
  const values: StartingValueSet = {};
  frames.forEach((frame, i) => {
    const seen = new Set<string>();
    for (let s = frame.scopes.length - 1; s >= 0; s -= 1) {
      for (const [name, text] of Object.entries(frame.scopes[s]!)) {
        if (seen.has(name)) {
          continue;
        }
        seen.add(name);
        if (text !== null) {
          values[localKey(i, name)] = text;
        }
      }
    }
  });
  return values;
};

export const withSavedLocal = (frame: SavedFrame, name: string, text: string): SavedFrame => {
  for (let s = frame.scopes.length - 1; s >= 0; s -= 1) {
    const scope = frame.scopes[s]!;
    if (Object.hasOwn(scope, name)) {
      if (scope[name] === null) {
        return frame;
      }
      const scopes = frame.scopes.slice();
      scopes[s] = { ...scope, [name]: text };
      return { ...frame, scopes };
    }
  }
  return frame;
};

export const savedParameterOf = (
  frames: readonly SavedFrame[],
  flow: string,
  name: string,
): string | undefined => {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i]!;
    const owner = frame.scopeFlows.indexOf(flow);
    const scope = owner < 0 ? undefined : frame.scopes[owner + 1];
    if (scope && Object.hasOwn(scope, name)) {
      return scope[name] ?? undefined;
    }
  }
  return undefined;
};

export const savedValueOf = (
  save: SaveValues,
  start: string,
  key: string,
): string | undefined => {
  if (key.startsWith("param:")) {
    return savedParameterOf(save.frames, start, key.slice("param:".length));
  }
  const value = Object.hasOwn(save.values, key) ? save.values[key] : undefined;
  if (
    key === visitsKey(start) &&
    value !== undefined &&
    save.frames.some((frame) => frame.flow === start || frame.scene === start)
  ) {
    const parsed = parseLiteral(value);
    if (parsed.ok && typeof parsed.value === "number") {
      return String(Math.max(0, parsed.value - 1));
    }
  }
  return value;
};

const isDefineName = (value: Literal): boolean => definedNameOf(value)?.changes.length === 0;

export const withSavedValue = (
  values: Readonly<StartingValueSet>,
  key: string,
  text: string,
): StartingValueSet => {
  const out: StartingValueSet = { ...values, [key]: text };
  if (!key.startsWith("store:")) {
    return out;
  }
  const parsed = parseLiteral(text);
  const isDefine = parsed.ok && isDefineName(parsed.value);
  for (const child of Object.keys(out)) {
    const fieldKey = child.startsWith(key) ? fieldKeyOf(child.slice(key.length)) : undefined;
    if (fieldKey === undefined) {
      continue;
    }
    if (isDefine) {
      delete out[child];
      continue;
    }
    const field =
      parsed.ok && isLiteralTable(parsed.value)
        ? literalTableFields(parsed.value).get(fieldId(fieldKey))
        : undefined;
    out[child] = field ? formatLiteral(field.value) : "nil";
  }
  const split = splitFieldPath(key.slice("store:".length));
  const parentKey = split ? storeKey(split.store) : undefined;
  const parent =
    parentKey && Object.hasOwn(out, parentKey) ? parseLiteral(out[parentKey]!) : undefined;
  if (split && parsed.ok && parent?.ok && isLiteralTable(parent.value) && !isDefineName(parent.value)) {
    out[parentKey!] = formatLiteral({
      ...parent.value,
      entries: withField(parent.value.entries, split.key, parsed.value),
    });
  }
  return out;
};

const withField = (
  entries: readonly LiteralEntry[],
  key: FieldKey,
  value: Literal,
): LiteralEntry[] => {
  const out: LiteralEntry[] = [];
  let position = 1;
  let placed = false;
  let removed = false;
  for (const entry of entries) {
    if ("key" in entry) {
      if (entry.key !== key) {
        out.push(entry);
      }
      continue;
    }
    const at = position++;
    if (at !== key) {
      out.push(removed ? { key: at, value: entry.value } : entry);
    } else if (value === null) {
      removed = true;
    } else {
      out.push({ value });
      placed = true;
    }
  }
  if (!placed && value !== null) {
    out.push({ key, value });
  }
  return out;
};

export const saveStartingValues = (
  save: SaveValues,
  listing: StartingValueListing,
): StartingValueSet => {
  const set: StartingValueSet = {};
  for (const item of listingItems(listing)) {
    const value = savedValueOf(save, listing.start, item.key);
    if (value !== undefined && !sameLiteral(value, item.first)) {
      set[item.key] = value;
    }
  }
  return set;
};
