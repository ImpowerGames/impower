/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export const MAX_CALL_LEVELS = 20;

const LEVEL_STEPS = [4, 8, MAX_CALL_LEVELS];

const CALL = /\\(?:g<([A-Za-z_][A-Za-z0-9_]*)>|[^])|\[(?:\\[^]|[^\]\\])*\]/g;

const DEFINITION = /\(\?<([A-Za-z_][A-Za-z0-9_]*)>/y;

const NEVER = "(?:(?!))";

const endOfClass = (source: string, from: number): number => {
  for (let i = from + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === "]") return i + 1;
  }
  return source.length;
};

const endOfGroup = (source: string, from: number): number => {
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") i++;
    else if (c === "[") i = endOfClass(source, i) - 1;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return source.length;
};

export const splitDefinitions = (pattern: string) => {
  const bodies = new Map<string, string>();
  let rest = "";
  let from = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i++;
    else if (c === "[") i = endOfClass(pattern, i) - 1;
    if (c !== "(") continue;
    DEFINITION.lastIndex = i;
    const name = DEFINITION.exec(pattern)?.[1];
    if (name === undefined) continue;
    const end = endOfGroup(pattern, i);
    if (!pattern.startsWith("{0}", end)) continue;
    bodies.set(name, pattern.slice(DEFINITION.lastIndex, end - 1));
    rest += pattern.slice(from, i);
    from = end + 3;
    i = from - 1;
  }
  return { bodies, rest: rest + pattern.slice(from) };
};

const callsItself = (pattern: string): boolean => {
  if (!pattern.includes("\\g<")) return false;
  const { bodies } = splitDefinitions(pattern);
  return Array.from(pattern.matchAll(CALL)).some(([, name]) => name !== undefined && bodies.has(name));
};

export const writeOutCalls = (pattern: string, levels = MAX_CALL_LEVELS): string => {
  if (!callsItself(pattern)) return pattern;
  const { bodies, rest } = splitDefinitions(pattern);
  const written = new Map<string, string>();
  const write = (text: string, left: number): string =>
    text.replace(CALL, (whole, name: string | undefined) => {
      const body = name === undefined ? undefined : bodies.get(name);
      if (body === undefined) return whole;
      if (left === 0) return NEVER;
      const key = `${name}/${left}`;
      let group = written.get(key);
      if (group === undefined) {
        group = `(?:${write(body, left - 1)})`;
        written.set(key, group);
      }
      return group;
    });
  return write(rest, levels);
};

export const writeOutEveryGroup = (pattern: string, levels = 1): string => {
  if (!callsItself(pattern)) return pattern;
  const groups = Math.min(splitDefinitions(pattern).bodies.size, MAX_CALL_LEVELS);
  return writeOutCalls(pattern, Math.max(levels, groups));
};

const firstAtoms = (source: string): string[] | undefined => {
  const atoms: string[] = [];
  let i = 0;
  let isOpen = true;
  while (i < source.length) {
    const c = source[i]!;
    if (c === "|") {
      if (isOpen) return undefined;
      isOpen = true;
      i++;
      continue;
    }
    if (c === "(") {
      const end = endOfGroup(source, i);
      const isLook = /^\(\?(?:[=!]|<[=!])/.test(source.slice(i, i + 4));
      if (isOpen && !isLook) {
        const inner = source.startsWith("(?:", i) ? firstAtoms(source.slice(i + 3, end - 1)) : undefined;
        if (!inner || /[?*{]/.test(source[end] ?? "")) return undefined;
        atoms.push(...inner);
        isOpen = false;
      }
      i = end;
      continue;
    }
    const end = c === "[" ? endOfClass(source, i) : c === "\\" ? i + 2 : i + String.fromCodePoint(source.codePointAt(i)!).length;
    if (isOpen) {
      const atom = source.slice(i, end);
      if (/[\^$.]/.test(c) || /\\[A-Za-z0-9]/.test(atom) || /[?*{]/.test(source[end] ?? "")) return undefined;
      atoms.push(atom);
      isOpen = false;
    }
    i = end;
  }
  return isOpen ? undefined : atoms;
};

interface Openers {
  regexp: RegExp;
  text: string | undefined;
  levels: number;
}

const openersBySource = new Map<string, Openers>();

const regexpOf = (source: string, flags: string): RegExp | undefined => {
  try {
    return new RegExp(source, flags);
  } catch {
    return undefined;
  }
};

const readOpeners = (bodies: Iterable<string>, matcherFlags: string): Openers | undefined => {
  const atoms: string[] = [];
  for (const body of bodies) {
    const first = firstAtoms(body);
    if (!first) return undefined;
    atoms.push(...first);
  }
  const source = [...new Set(atoms)].sort().join("|");
  const flags = `${matcherFlags.replace(/[gy]/g, "")}g`;
  const key = `${flags}/${source}`;
  let openers = openersBySource.get(key);
  if (!openers) {
    const regexp = regexpOf(source, flags);
    if (!regexp) return undefined;
    openers = { regexp, text: undefined, levels: 0 };
    openersBySource.set(key, openers);
  }
  return openers;
};

const levelsFor = (openers: Openers | undefined, text: string): number => {
  if (!openers) return MAX_CALL_LEVELS;
  if (openers.text !== text) {
    const { regexp } = openers;
    let count = 0;
    regexp.lastIndex = 0;
    while (count < MAX_CALL_LEVELS && regexp.test(text)) count++;
    openers.text = text;
    openers.levels = LEVEL_STEPS.find((step) => step >= count)!;
  }
  return openers.levels;
};

export class SelfCalls<Reader> {
  private readonly openers: Openers | undefined;

  private readonly readers = new Map<number, Reader>();

  private text: string | undefined;

  private reader: Reader | undefined;

  private readonly pattern: string;

  private readonly create: (pattern: string) => Reader;

  readonly withEveryGroup: string;

  constructor(pattern: string, flags: string, create: (pattern: string) => Reader) {
    this.pattern = pattern;
    this.create = create;
    this.openers = readOpeners(splitDefinitions(pattern).bodies.values(), flags);
    this.withEveryGroup = writeOutEveryGroup(pattern);
  }

  readerOf(text: string): Reader {
    if (this.text !== text) {
      this.text = text;
      this.reader = this.atLevels(levelsFor(this.openers, text));
    }
    return this.reader!;
  }

  private atLevels(levels: number): Reader {
    let reader = this.readers.get(levels);
    if (reader === undefined) {
      reader = this.create(writeOutCalls(this.pattern, levels));
      this.readers.set(levels, reader);
    }
    return reader;
  }
}

export const readSelfCalls = <Reader>(
  pattern: string,
  flags: string,
  create: (pattern: string) => Reader,
): SelfCalls<Reader> | undefined => (callsItself(pattern) ? new SelfCalls(pattern, flags, create) : undefined);
