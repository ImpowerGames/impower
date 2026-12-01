import type { StructDefinitionTable } from "../runtime/StructDefinition";
import { MAX_VALUE_DEPTH } from "./byteLayout";
import { ByteReader } from "./ByteReader";
import { ByteWriter } from "./ByteWriter";
import { PackedProgramError } from "./PackedProgramError";
import type { ProgramChunk } from "./ProgramChunk";
import type { RunFile } from "./ProgramRoot";
import {
  NO_BASE,
  PACKED_PROGRAM_VERSION,
  type DeclarationsRecord,
  type DefinitionRecord,
  type FlowRecord,
  type KeyedRecord,
  type KeyedSection,
  type ListSection,
  type PackedHeader,
  type PackedProgram,
  type PackedSections,
  type PackedUpdate,
  type ScriptFlowsRecord,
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

const definitionBody: Codec<DefinitionRecord> = {
  write(out, row) {
    out.i32(row.chunk);
    out.i32(row.offset);
    out.i32(row.sequence);
    out.i32(row.kind);
    out.i32(row.parent);
  },
  read: (input) => ({
    chunk: input.i32(),
    offset: input.i32(),
    sequence: input.i32(),
    kind: input.i32(),
    parent: input.i32(),
  }),
};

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

const flowItem: ItemCodec<FlowRecord> = {
  size: 8,
  write(out, flow) {
    out.id(flow.symbol);
    out.id(flow.sequence);
  },
  read: (input) => ({ symbol: input.id(), sequence: input.id() }),
};

const ids = arrayOf(idItem);

const scriptFlowsItem: ItemCodec<ScriptFlowsRecord> = {
  size: 8,
  write(out, script) {
    out.text(script.uri);
    ids.write(out, script.sequences);
  },
  read: (input) => ({ uri: input.text(), sequences: ids.read(input) }),
};

const declarationsItem: ItemCodec<DeclarationsRecord> = {
  size: 8,
  write(out, script) {
    out.text(script.uri);
    out.id(script.sequence);
  },
  read: (input) => ({ uri: input.text(), sequence: input.id() }),
};

const setOwn = (target: Record<string, unknown>, key: string, value: unknown) => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

const WHOLE_NUMBER_KEY = /^(?:0|[1-9][0-9]{0,9})$/;
const WHOLE_NUMBER_KEY_END = 0xffffffff;

const wholeNumberKey = (key: string): number | undefined => {
  const number = WHOLE_NUMBER_KEY.test(key) ? Number(key) : WHOLE_NUMBER_KEY_END;
  return number < WHOLE_NUMBER_KEY_END ? number : undefined;
};

const readMap = (
  input: ByteReader,
  target: Record<string, unknown>,
  value: (input: ByteReader) => unknown,
): void => {
  let last = -1;
  let named = false;
  for (let entries = input.count(8); entries > 0; entries -= 1) {
    const key = input.text();
    const number = wholeNumberKey(key);
    if (Object.hasOwn(target, key)) {
      throw new PackedProgramError(
        "malformed",
        `${input.what} names ${JSON.stringify(key)} twice in one map.`,
      );
    }
    if (number !== undefined && (named || number < last)) {
      throw new PackedProgramError(
        "malformed",
        `${input.what} writes the key ${JSON.stringify(key)} out of order, and a map's whole-number keys come first, ascending.`,
      );
    }
    named ||= number === undefined;
    last = number ?? last;
    setOwn(target, key, value(input));
  }
};

const kindOf = (value: unknown): string =>
  value === undefined
    ? "undefined"
    : typeof value === "object"
      ? `a ${Object.getPrototypeOf(value)?.constructor?.name ?? "object"}`
      : `a ${typeof value}`;

const entered = (value: object, path: readonly string[], holders: object[]): void => {
  if (holders.includes(value)) {
    throw new PackedProgramError(
      "unpackable",
      `The struct definition ${path.join(".")} holds itself, which a packed program has no form for.`,
    );
  }
  if (holders.length === MAX_VALUE_DEPTH) {
    throw new PackedProgramError(
      "unpackable",
      `The struct definition ${path.join(".")} is a list or a map inside ${MAX_VALUE_DEPTH} others, and a packed program nests them ${MAX_VALUE_DEPTH} deep.`,
    );
  }
  holders.push(value);
};

const writeValue = (
  out: ByteWriter,
  value: unknown,
  path: string[],
  holders: object[],
): void => {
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
  } else if (Array.isArray(value)) {
    entered(value, path, holders);
    out.u32(ValueTag.List);
    out.u32(value.length);
    for (let i = 0; i < value.length; i += 1) {
      path.push(String(i));
      writeValue(out, value[i], path, holders);
      path.pop();
    }
    holders.pop();
  } else if (
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  ) {
    entered(value, path, holders);
    const keys = Object.keys(value);
    out.u32(ValueTag.Map);
    out.u32(keys.length);
    for (const key of keys) {
      out.text(key);
      path.push(key);
      writeValue(out, (value as Record<string, unknown>)[key], path, holders);
      path.pop();
    }
    holders.pop();
  } else {
    throw new PackedProgramError(
      "unpackable",
      `The struct definition ${path.join(".")} holds ${kindOf(value)}, which a packed program has no form for.`,
    );
  }
};

const readValue = (input: ByteReader, depth: number): unknown => {
  const at = input.offset;
  const tag = input.u32();
  if ((tag === ValueTag.List || tag === ValueTag.Map) && depth === MAX_VALUE_DEPTH) {
    throw new PackedProgramError(
      "malformed",
      `${input.what} holds a list or a map inside ${MAX_VALUE_DEPTH} others at byte ${at}, and a value nests them ${MAX_VALUE_DEPTH} deep.`,
    );
  }
  switch (tag) {
    case ValueTag.Nil:
      return null;
    case ValueTag.False:
      return false;
    case ValueTag.True:
      return true;
    case ValueTag.Number:
      return input.f64();
    case ValueTag.Text:
      return input.text();
    case ValueTag.List: {
      const list = new Array<unknown>(input.count(4));
      for (let i = 0; i < list.length; i += 1) {
        list[i] = readValue(input, depth + 1);
      }
      return list;
    }
    case ValueTag.Map: {
      const map: Record<string, unknown> = {};
      readMap(input, map, (entry) => readValue(entry, depth + 1));
      return map;
    }
    default:
      throw new PackedProgramError(
        "malformed",
        `${input.what} holds a value of kind ${tag} at byte ${at}, and the kinds are 0 to 6.`,
      );
  }
};

const structDefinitions: Codec<StructDefinitionTable> = {
  write(out, table) {
    const types = Object.keys(table);
    out.u32(types.length);
    for (const type of types) {
      const definitions = table[type]!;
      const names = Object.keys(definitions);
      out.text(type);
      out.u32(names.length);
      for (const name of names) {
        out.text(name);
        writeValue(out, definitions[name], [type, name], []);
      }
    }
  },
  read(input) {
    const table: StructDefinitionTable = Object.create(null);
    readMap(input, table, (definitions) => {
      const named: Record<string, unknown> = Object.create(null);
      readMap(definitions, named, (value) => readValue(value, 0));
      return named;
    });
    return table;
  },
};

const SECTIONS: { readonly [K in keyof PackedSections]: Codec<PackedSections[K]> } = {
  strings: listOf(textItem),
  numbers: listOf(f64Item),
  symbols: listOf(textItem),
  countIds: listOf(i32Item),
  symbolRemaps,
  definitions: keyedOf(definitionBody),
  labels: keyedOf(textItem),
  runFiles: keyedOf(runFileBody),
  sequences: keyedOf(sequenceBody),
  chunks: keyedOf(chunkBody),
  flows: arrayOf(flowItem),
  scriptFlows: arrayOf(scriptFlowsItem),
  declarations: arrayOf(declarationsItem),
  initialization: ids,
  constantNames: arrayOf(textItem),
  structDefinitions,
};

export const PACKED_SECTION_NAMES = Object.keys(SECTIONS) as readonly (keyof PackedSections)[];

export const isPackedProgram = (file: PackedUpdate): file is PackedProgram =>
  file.header.base === NO_BASE;

export const encodePacked = (file: PackedUpdate): Uint8Array => {
  const { header, sections } = file;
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
    const value = sections[name];
    if (value === undefined) {
      return;
    }
    out.align(SECTION_ALIGNMENT);
    const start = out.length;
    (SECTIONS[name] as Codec<unknown>).write(out, value);
    out.setU32(directory + index * 8, start);
    out.setU32(directory + index * 8 + 4, out.length - start);
  });
  return out.finish();
};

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

