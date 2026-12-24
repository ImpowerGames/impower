import type { MorphProgramChannel } from "../../morph/types";
import { CONTEXT_ENTRY_READER } from "../syntax/contextEntries";
import type { ProjectReadView } from "./contracts";
import type { Sparkle } from "../syntax/variantLayouts";
import {
  CONTEXT_TYPE,
  DEFINITION_ORDER,
  MORPH_CHANNEL_ENTRY,
  MORPH_CHANNEL_NAMES,
  MORPH_CHANNEL_PART,
  MORPH_PICKS_ENTRY,
  MORPH_PICKS_NAMES,
  MORPH_PICKS_PRESENT,
  SPARKLE_KINDS,
  SPARKLE_ORDER,
  SPARKLE_ROOT,
} from "./inputTables";

type Context = { [type: string]: { [name: string]: any } };

const readRecord = (
  names: () => readonly string[],
  entry: (name: string) => unknown,
  symbols: Readonly<Record<symbol, unknown>> = {},
): any =>
  new Proxy(
    {},
    {
      get: (_, name) => (typeof name === "string" ? entry(name) : symbols[name]),
      has: (_, name) => typeof name === "string" && entry(name) !== undefined,
      ownKeys: () => [...names()],
      getOwnPropertyDescriptor: (_, name) => {
        const value = typeof name === "string" ? entry(name) : undefined;
        return value === undefined ? undefined : { value, configurable: true, enumerable: true, writable: false };
      },
    },
  );

export const contextRecord = (read: ProjectReadView): Context => {
  const tables = new Map<string, unknown>();
  const tableOf = (type: string) => {
    if (!tables.has(type)) {
      tables.set(
        type,
        read.get(CONTEXT_TYPE, type)
          ? readRecord(() => read.get(DEFINITION_ORDER, type), (name) => read.entry(type, name))
          : undefined,
      );
    }
    return tables.get(type);
  };
  return readRecord(() => read.types(), tableOf, {
    [CONTEXT_ENTRY_READER]: (type: string, name: string) => read.entry(type, name),
  });
};

export const sparkleRecord = (read: ProjectReadView): NonNullable<Sparkle> =>
  Object.fromEntries(
    SPARKLE_KINDS.map((kind) => [
      kind,
      readRecord(() => read.get(SPARKLE_ORDER, kind), (name) => read.get(SPARKLE_ROOT, [kind, name])),
    ]),
  ) as NonNullable<Sparkle>;

const CHANNEL_PARTS: readonly (keyof MorphProgramChannel)[] = ["recipes", "variants", "conditions", "speech", "change", "picks"];

const picksRecord = (read: ProjectReadView, picture: string): unknown =>
  read.get(MORPH_PICKS_PRESENT, picture)
    ? readRecord(() => read.get(MORPH_PICKS_NAMES, picture), (pick) => read.get(MORPH_PICKS_ENTRY, [picture, pick]))
    : undefined;

export const morphChannelRecord = (read: ProjectReadView): MorphProgramChannel =>
  Object.fromEntries(
    CHANNEL_PARTS.map((part) => [
      part,
      read.get(MORPH_CHANNEL_PART, part)
        ? readRecord(
            () => read.get(MORPH_CHANNEL_NAMES, part),
            part === "picks" ? (picture) => picksRecord(read, picture) : (name) => read.get(MORPH_CHANNEL_ENTRY, [part, name]),
          )
        : undefined,
    ]),
  ) as unknown as MorphProgramChannel;
