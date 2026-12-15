import {
  canonicalDirective,
  canonicalTag,
  deepFreeze,
  type CompiledDirective,
  type CompiledTag,
} from "../display/storyParts";
import { setStructField, type StructDefinitionTable } from "../runtime/StructDefinition";
import { ByteReader } from "./ByteReader";
import { ByteWriter } from "./ByteWriter";
import { PackedProgramError } from "./PackedProgramError";
import { CHUNK_PART_KINDS, type ChunkPart, type ChunkParts } from "./chunkParts";
import type { ProgramChunk } from "./ProgramChunk";
import type { RunFile } from "./ProgramRoot";
import {
  NO_BASE,
  PACKED_PROGRAM_VERSION,
  type EncodedSections,
  type KeyedRecord,
  type KeyedSection,
  type KeyedSectionName,
  type ListSection,
  type PackedHeader,
  type PackedProgram,
  type PackedRecord,
  type PackedSections,
  type PackedString,
  type PackedUpdate,
  type SequenceRecord,
} from "./packedProgram";

const MAGIC = [0x53, 0x50, 0x41, 0x52, 0x4b, 0x50, 0x47, 0x4d];

const FLAG_TABLES = 1;
const FLAG_LUAU_ENTRY = 2;
const KNOWN_FLAGS = FLAG_TABLES | FLAG_LUAU_ENTRY;

const SECTION_ALIGNMENT = 8;
const BODY_ALIGNMENT = 4;

const ValueTag = {
  Nil: 0,
  False: 1,
  True: 2,
  Number: 3,
  Text: 4,
  List: 5,
  Map: 6,
} as const;

interface Codec<T> {
  write(out: ByteWriter, value: T): void;
  read(input: ByteReader): T;
}

interface ItemCodec<T> extends Codec<T> {
  readonly size: number;
}

const textItem: ItemCodec<string> = {
  size: 4,
  write: (out, value) => out.text(value),
  read: (input) => input.text(),
};

const jsonItem = <T>(what: string, canonical: (value: unknown) => T | undefined): ItemCodec<T> => ({
  size: 4,
  write: (out, value) => out.text(JSON.stringify(value)),
  read: (input) => {
    const text = input.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PackedProgramError("malformed", `${input.what} holds a ${what} that is not JSON.`);
    }
    const value = canonical(parsed);
    if (value === undefined || JSON.stringify(value) !== text) {
      throw new PackedProgramError(
        "malformed",
        `${input.what} holds ${JSON.stringify(text)}, which is not a ${what} as the compiler writes one.`,
      );
    }
    return deepFreeze(value);
  },
});

const stringItem: ItemCodec<PackedString> = {
  size: 4,
  write: (out, value) =>
    typeof value === "string" ? out.text(value) : out.byteString(value),
  read: (input) => input.packedString(),
};

const f64Item: ItemCodec<number> = {
  size: 8,
  write: (out, value) => out.f64(value),
  read: (input) => input.f64(),
};

const i32Item: ItemCodec<number> = {
  size: 4,
  write: (out, value) => out.i32(value),
  read: (input) => input.i32(),
};

const idItem: ItemCodec<number> = {
  size: 4,
  write: (out, value) => out.id(value),
  read: (input) => input.id(),
};

const arrayOf = <T>(item: ItemCodec<T>): Codec<readonly T[]> => ({
  write(out, items) {
    out.u32(items.length);
    for (const value of items) {
      item.write(out, value);
    }
  },
  read(input) {
    const items = new Array<T>(input.count(item.size));
    for (let i = 0; i < items.length; i += 1) {
      items[i] = item.read(input);
    }
    return items;
  },
});

const listOf = <T>(item: ItemCodec<T>): Codec<ListSection<T>> => {
  const items = arrayOf(item);
  return {
    write(out, list) {
      out.u32(list.base);
      items.write(out, list.items);
    },
    read(input) {
      const base = input.u32();
      return { base, items: items.read(input) };
    },
  };
};

const ascending = (input: ByteReader, keys: readonly number[], what: string) => {
  for (let i = 1; i < keys.length; i += 1) {
    if (keys[i]! <= keys[i - 1]!) {
      throw new PackedProgramError(
        "malformed",
        `${input.what} lists ${what} ${keys[i]} after ${keys[i - 1]}, and its keys ascend.`,
      );
    }
  }
};

const keyedOf = <T>(body: Codec<T>): Codec<KeyedSection<T>> => ({
  write(out, section) {
    out.u32(section.removed.length);
    out.u32(section.records.length);
    for (const key of section.removed) {
      out.id(key);
    }
    const directory = out.skip(section.records.length * 8);
    section.records.forEach((record, i) => {
      const start = out.length;
      body.write(out, record.value);
      out.setId(directory + i * 8, record.key);
      out.setU32(directory + i * 8 + 4, out.length - start);
      out.align(BODY_ALIGNMENT);
    });
  },
  read(input) {
    const removed = new Array<number>(input.count(4));
    const sizes = new Array<number>(input.count(8));
    for (let i = 0; i < removed.length; i += 1) {
      removed[i] = input.id();
    }
    const keys = new Array<number>(sizes.length);
    for (let i = 0; i < sizes.length; i += 1) {
      keys[i] = input.id();
      sizes[i] = input.u32();
    }
    ascending(input, removed, "the removed key");
    ascending(input, keys, "the key");
    const set = new Set(keys);
    for (const key of removed) {
      if (set.has(key)) {
        throw new PackedProgramError(
          "malformed",
          `${input.what} removes the key ${key} and holds a record for it.`,
        );
      }
    }
    const records = new Array<KeyedRecord<T>>(sizes.length);
    for (let i = 0; i < sizes.length; i += 1) {
      const part = input.part(`${input.what}, entry ${keys[i]}`, sizes[i]!);
      records[i] = { key: keys[i]!, value: body.read(part) };
      part.finish();
      input.align(BODY_ALIGNMENT);
    }
    return { removed, records };
  },
});

const runFileBody: Codec<RunFile> = {
  write(out, file) {
    out.text(file.uri);
    out.text(file.label);
  },
  read: (input) => ({ uri: input.text(), label: input.text() }),
};

const sequenceBody: Codec<SequenceRecord> = {
  write(out, row) {
    out.i32(row.flow);
    out.i32(row.kind);
    out.i32(row.owner);
    out.i32(row.block);
    out.i32(row.firstLine);
    out.i32(row.span);
    out.text(row.uri);
    out.u32(row.chunks.length);
    row.chunks.forEach((chunk, entry) => {
      out.id(chunk);
      out.i32(row.lineStarts[entry]!);
    });
  },
  read(input) {
    const flow = input.i32();
    const kind = input.i32();
    const owner = input.i32();
    const block = input.i32();
    const firstLine = input.i32();
    const span = input.i32();
    const uri = input.text();
    const chunks = new Array<number>(input.count(8));
    const lineStarts = new Array<number>(chunks.length);
    for (let entry = 0; entry < chunks.length; entry += 1) {
      chunks[entry] = input.id();
      lineStarts[entry] = input.i32();
    }
    return { flow, kind, owner, block, firstLine, span, uri, chunks, lineStarts };
  },
};

const chunkBody: Codec<ProgramChunk> = {
  write: (out, chunk) => out.words(chunk),
  read(input) {
    if (input.remaining % 4 !== 0) {
      throw new PackedProgramError(
        "malformed",
        `${input.what} is ${input.remaining} bytes long, and a chunk is whole 32-bit words.`,
      );
    }
    return input.words(input.remaining / 4);
  },
};

const symbolRemaps: Codec<readonly Int32Array[]> = {
  write(out, remaps) {
    out.u32(remaps.length);
    for (const remap of remaps) {
      out.u32(remap.length);
      out.words(remap);
    }
  },
  read(input) {
    const remaps = new Array<Int32Array>(input.count(4));
    for (let g = 0; g < remaps.length; g += 1) {
      remaps[g] = input.words(input.count(4));
    }
    return remaps;
  },
};

const ids = arrayOf(idItem);


const WHOLE_NUMBER_KEY = /^(?:0|[1-9][0-9]{0,9})$/;
const WHOLE_NUMBER_KEY_END = 0xffffffff;

const wholeNumberKey = (key: string): number | undefined => {
  const number = WHOLE_NUMBER_KEY.test(key) ? Number(key) : WHOLE_NUMBER_KEY_END;
  return number < WHOLE_NUMBER_KEY_END ? number : undefined;
};

class MapKeys {
  protected _last = -1;
  protected _named = false;

  constructor(
    protected _input: ByteReader,
    protected _target: Record<string, unknown>,
  ) {}

  next(): string {
    const key = this._input.text();
    const number = wholeNumberKey(key);
    if (Object.hasOwn(this._target, key)) {
      throw new PackedProgramError(
        "malformed",
        `${this._input.what} names ${JSON.stringify(key)} twice in one map.`,
      );
    }
    if (number !== undefined && (this._named || number < this._last)) {
      throw new PackedProgramError(
        "malformed",
        `${this._input.what} writes the key ${JSON.stringify(key)} out of order, and a map's whole-number keys come first, ascending.`,
      );
    }
    this._named ||= number === undefined;
    this._last = number ?? this._last;
    return key;
  }
}

const readMap = (
  input: ByteReader,
  target: Record<string, unknown>,
  value: (input: ByteReader) => unknown,
): void => {
  const keys = new MapKeys(input, target);
  for (let entries = input.count(8); entries > 0; entries -= 1) {
    setStructField(target, keys.next(), value(input));
  }
};

const kindOf = (value: unknown): string =>
  value === undefined
    ? "undefined"
    : typeof value === "object"
      ? `a ${Object.getPrototypeOf(value)?.constructor?.name ?? "object"}`
      : `a ${typeof value}`;

type ValueHolder = unknown[] | Record<string, unknown>;

const isValueHolder = (value: unknown): value is ValueHolder => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
};

const dataField = (holder: object, key: string, path: readonly string[]): unknown => {
  const field = Object.getOwnPropertyDescriptor(holder, key);
  if (field && !("value" in field)) {
    throw new PackedProgramError(
      "unpackable",
      `The struct definition ${path.join(".")} is computed each time it is read, which a packed program has no form for.`,
    );
  }
  return field?.value;
};

const writeScalar = (out: ByteWriter, value: unknown): boolean => {
  if (value === null) {
    out.u32(ValueTag.Nil);
  } else if (typeof value === "boolean") {
    out.u32(value ? ValueTag.True : ValueTag.False);
  } else if (typeof value === "number") {
    out.u32(ValueTag.Number);
    out.f64(value);
  } else if (typeof value === "string") {
    out.u32(ValueTag.Text);
    out.text(value);
  } else {
    return false;
  }
  return true;
};

interface HolderBeingWritten {
  readonly holder: ValueHolder;
  readonly keys: readonly string[] | null;
  readonly size: number;
  written: number;
}

const writeValue = (out: ByteWriter, whole: unknown, path: string[]): void => {
  const open: HolderBeingWritten[] = [];
  const holders = new Set<object>();
  let value = whole;
  for (;;) {
    if (!writeScalar(out, value)) {
      if (!isValueHolder(value) || holders.has(value)) {
        throw new PackedProgramError(
          "unpackable",
          `The struct definition ${path.join(".")} holds ${isValueHolder(value) ? "itself" : kindOf(value)}, which a packed program has no form for.`,
        );
      }
      const keys = Array.isArray(value) ? null : Object.keys(value);
      const size = keys ? keys.length : (value as unknown[]).length;
      out.u32(keys ? ValueTag.Map : ValueTag.List);
      out.u32(size);
      open.push({ holder: value, keys, size, written: 0 });
      holders.add(value);
    }
    for (;;) {
      const top = open.at(-1);
      if (!top) {
        return;
      }
      if (top.written > 0) {
        path.pop();
      }
      if (top.written < top.size) {
        const key = top.keys ? top.keys[top.written]! : String(top.written);
        if (top.keys) {
          out.text(key);
        }
        path.push(key);
        value = dataField(top.holder, key, path);
        top.written += 1;
        break;
      }
      open.pop();
      holders.delete(top.holder);
    }
  }
};

class HolderBeingRead {
  protected _keys: MapKeys | null;
  protected _key = "";
  protected _read = 0;

  constructor(
    input: ByteReader,
    readonly holder: ValueHolder,
    protected _size: number,
  ) {
    this._keys = Array.isArray(holder) ? null : new MapKeys(input, holder);
  }

  get complete(): boolean {
    return this._read === this._size;
  }

  expect(): void {
    if (this._keys) {
      this._key = this._keys.next();
    }
  }

  take(value: unknown): void {
    if (Array.isArray(this.holder)) {
      this.holder[this._read] = value;
    } else {
      setStructField(this.holder, this._key, value);
    }
    this._read += 1;
  }
}

const readValue = (input: ByteReader): unknown => {
  const open: HolderBeingRead[] = [];
  for (;;) {
    const at = input.offset;
    const tag = input.u32();
    let value: unknown;
    if (tag === ValueTag.Nil) {
      value = null;
    } else if (tag === ValueTag.False || tag === ValueTag.True) {
      value = tag === ValueTag.True;
    } else if (tag === ValueTag.Number) {
      value = input.f64();
    } else if (tag === ValueTag.Text) {
      value = input.text();
    } else if (tag === ValueTag.List || tag === ValueTag.Map) {
      const size = input.count(tag === ValueTag.List ? 4 : 8);
      const opened = new HolderBeingRead(
        input,
        tag === ValueTag.List ? new Array<unknown>(size) : {},
        size,
      );
      if (!opened.complete) {
        open.push(opened);
        opened.expect();
        continue;
      }
      value = opened.holder;
    } else {
      throw new PackedProgramError(
        "malformed",
        `${input.what} holds a value of kind ${tag} at byte ${at}, and the kinds are 0 to 6.`,
      );
    }
    for (;;) {
      const top = open.at(-1);
      if (!top) {
        return value;
      }
      top.take(value);
      if (!top.complete) {
        top.expect();
        break;
      }
      open.pop();
      value = top.holder;
    }
  }
};

const writeDefinitions = (
  out: ByteWriter,
  table: StructDefinitionTable,
  definition: (value: unknown, path: string[]) => void,
): void => {
  const types = Object.keys(table);
  out.u32(types.length);
  for (const type of types) {
    const definitions = dataField(table, type, [type]) as StructDefinitionTable[string];
    const names = Object.keys(definitions);
    out.text(type);
    out.u32(names.length);
    for (const name of names) {
      const path = [type, name];
      out.text(name);
      definition(dataField(definitions, name, path), path);
    }
  }
};

const structDefinitions: Codec<StructDefinitionTable> = {
  write(out, table) {
    writeDefinitions(out, table, (value, path) => writeValue(out, value, path));
  },
  read(input) {
    const table: StructDefinitionTable = Object.create(null);
    readMap(input, table, (definitions) => {
      const named: Record<string, unknown> = Object.create(null);
      readMap(definitions, named, readValue);
      return named;
    });
    return table;
  },
};

const chunkPartsBody: Codec<ChunkParts> = {
  write(out, parts) {
    for (const kind of CHUNK_PART_KINDS) {
      out.u32(parts[kind].length);
      for (const part of parts[kind]) {
        out.text(part.fingerprint);
        out.i32(part.symbol);
        out.i32(part.block);
      }
    }
  },
  read(input) {
    const read = (): ChunkPart[] => {
      const list = new Array<ChunkPart>(input.count(12));
      for (let i = 0; i < list.length; i += 1) {
        list[i] = { fingerprint: input.text(), symbol: input.i32(), block: input.i32() };
      }
      return list;
    };
    return { functions: read(), alternators: read(), choices: read(), heads: read() };
  },
};

const RECORDS: { readonly [K in KeyedSectionName]: Codec<PackedRecord<K>> } = {
  kinds: i32Item,
  labels: textItem,
  runFiles: runFileBody,
  sequences: sequenceBody,
  chunks: chunkBody,
  chunkParts: chunkPartsBody,
};

const SECTIONS: { readonly [K in keyof PackedSections]: Codec<PackedSections[K]> } = {
  strings: listOf(stringItem),
  numbers: listOf(f64Item),
  symbols: listOf(textItem),
  countIds: listOf(i32Item),
  symbolRemaps,
  kinds: keyedOf(RECORDS.kinds),
  labels: keyedOf(RECORDS.labels),
  runFiles: keyedOf(RECORDS.runFiles),
  sequences: keyedOf(RECORDS.sequences),
  chunks: keyedOf(RECORDS.chunks),
  flowOrder: ids,
  initialization: ids,
  constantNames: arrayOf(textItem),
  structDefinitions,
  chunkParts: keyedOf(RECORDS.chunkParts),
  tags: listOf(jsonItem<CompiledTag>("tag", canonicalTag)),
  directives: listOf(jsonItem<CompiledDirective>("directive", canonicalDirective)),
};

export const PACKED_SECTION_NAMES = Object.keys(SECTIONS) as readonly (keyof PackedSections)[];

export const isPackedProgram = (file: PackedUpdate): file is PackedProgram =>
  file.header.base === NO_BASE;

const encoded = <T>(codec: Codec<T>, value: T): Uint8Array => {
  const out = new ByteWriter();
  codec.write(out, value);
  return out.finish();
};

export const encodeSection = <K extends keyof PackedSections>(
  name: K,
  value: PackedSections[K],
): Uint8Array => encoded(SECTIONS[name], value);

export const encodeRecord = <K extends KeyedSectionName>(
  name: K,
  value: PackedRecord<K>,
): Uint8Array => encoded(RECORDS[name], value);

interface EncodedDefinition {
  readonly value: unknown;
  encoded(): Uint8Array;
}

interface StructDefinitionParts {
  readonly names: Uint8Array;
  readonly definitions: readonly EncodedDefinition[];
}

export const structDefinitionParts = (table: StructDefinitionTable): StructDefinitionParts => {
  const names = new ByteWriter();
  const definitions: EncodedDefinition[] = [];
  writeDefinitions(names, table, (value, path) => {
    definitions.push({
      value,
      encoded() {
        const out = new ByteWriter();
        writeValue(out, value, path);
        return out.finish();
      },
    });
  });
  return { names: names.finish(), definitions };
};

export const encodeFile = (header: PackedHeader, sections: EncodedSections): Uint8Array => {
  const out = new ByteWriter();
  out.bytes(MAGIC);
  out.u32(PACKED_PROGRAM_VERSION);
  out.u32(header.generation);
  out.id(header.id);
  out.idOrNone(header.since);
  out.idOrNone(header.base);
  out.u32(header.counted);
  out.u32(
    (header.tables ? FLAG_TABLES : 0) | (header.luauEntry ? FLAG_LUAU_ENTRY : 0),
  );
  const directory = out.skip(PACKED_SECTION_NAMES.length * 8);
  PACKED_SECTION_NAMES.forEach((name, index) => {
    const bytes = sections[name];
    if (bytes === undefined) {
      return;
    }
    out.align(SECTION_ALIGNMENT);
    out.setU32(directory + index * 8, out.length);
    out.setU32(directory + index * 8 + 4, bytes.length);
    out.bytes(bytes);
  });
  return out.finish();
};

export const encodePacked = (file: PackedUpdate): Uint8Array =>
  encodeFile(
    file.header,
    Object.fromEntries(
      PACKED_SECTION_NAMES.map((name) => {
        const value = file.sections[name];
        return [
          name,
          value === undefined ? undefined : encoded(SECTIONS[name] as Codec<unknown>, value),
        ];
      }),
    ) as EncodedSections,
  );

const readHeader = (input: ByteReader): PackedHeader => {
  const magic = input.remaining < MAGIC.length ? [] : input.bytes(MAGIC.length);
  if (MAGIC.some((byte, i) => magic[i] !== byte)) {
    throw new PackedProgramError(
      "not-a-packed-program",
      `The bytes do not begin with the packed program's signature, ${String.fromCharCode(...MAGIC)}.`,
    );
  }
  const version = input.u32();
  if (version !== PACKED_PROGRAM_VERSION) {
    throw new PackedProgramError(
      "unknown-version",
      `The packed program is written in version ${version} of the format, and this reader reads version ${PACKED_PROGRAM_VERSION}.`,
    );
  }
  const generation = input.u32();
  const id = input.id();
  const since = input.idOrNone();
  const base = input.idOrNone();
  const counted = input.u32();
  const flags = input.u32();
  if ((flags & ~KNOWN_FLAGS) !== 0 || flags === FLAG_LUAU_ENTRY) {
    throw new PackedProgramError(
      "malformed",
      `${input.what} holds the flags ${flags}, which this version does not define.`,
    );
  }
  return {
    generation,
    id,
    since,
    base,
    counted,
    tables: (flags & FLAG_TABLES) !== 0,
    luauEntry: (flags & FLAG_LUAU_ENTRY) !== 0,
  };
};

export const decodePacked = (bytes: Uint8Array): PackedUpdate => {
  const input = new ByteReader(bytes, "The packed program's header");
  const header = readHeader(input);
  const file = header.base === NO_BASE ? "The packed program" : "The program update";
  const places = PACKED_SECTION_NAMES.map(() => ({
    offset: input.u32(),
    size: input.u32(),
  }));
  const body = new ByteReader(bytes, file, input.offset);
  const sections: { -readonly [K in keyof PackedSections]?: unknown } = {};
  PACKED_SECTION_NAMES.forEach((name, index) => {
    const { offset, size } = places[index]!;
    const what = `${file}'s ${name} section`;
    if (size === 0) {
      if (offset !== 0 || header.base === NO_BASE) {
        throw new PackedProgramError(
          "malformed",
          header.base === NO_BASE
            ? `${file} holds no ${name} section, and a program holds every section.`
            : `${what} is empty and placed at byte ${offset}, and an absent section is placed at 0.`,
        );
      }
      return;
    }
    body.align(SECTION_ALIGNMENT);
    if (offset !== body.offset) {
      throw new PackedProgramError(
        "malformed",
        `${what} is placed at byte ${offset}, and the sections before it end at byte ${body.offset}.`,
      );
    }
    if (size > body.remaining) {
      throw new PackedProgramError(
        "truncated",
        `${what} runs from byte ${offset} to byte ${offset + size}, and the file ends at byte ${bytes.length}.`,
      );
    }
    const part = body.part(what, size);
    sections[name] = SECTIONS[name].read(part);
    part.finish();
  });
  body.finish();
  return { header, sections: sections as Partial<PackedSections> };
};

