import { LoadedTable, type TableGrowth } from "./LoadedTable";
import { PackedProgramError, type PackedProgramProblem } from "./PackedProgramError";
import {
  ADDRESS_OFFSETS,
  B_BREAK,
  B_RESUME,
  B_SEQUENCE,
  HEADER_WORDS,
  H_BLOCK_ROWS,
  H_CODE_WORDS,
  H_EXPORT_ROWS,
  H_LINE_ROWS,
  H_REFERENCE_ROWS,
  LINE_ROW_WORDS,
  REFERENCE_ROW_WORDS,
  blockCount,
  blockField,
  chunkId,
  chunkWords,
  codeWords,
  exportCount,
  exportOffset,
  exportSymbol,
  lineTableStart,
  referenceTableStart,
  type ProgramChunk,
} from "./ProgramChunk";
import {
  ChunkTable,
  ProgramRoot,
  chunkIn,
  chunkOf,
  emptyDefinitions,
  type DefinitionArrays,
  type ProgramRootParts,
  type ProgramStoryTables,
  type SequenceRow,
} from "./ProgramRoot";
import { SymbolKind, UNDEFINED_KIND, type SequenceKind } from "./ProgramSymbols";
import type {
  KeyedSection,
  ListSection,
  PackedHeader,
  PackedSections,
  PackedUpdate,
} from "./packedProgram";
import { decodePacked, isPackedProgram } from "./packedProgramCodec";

export const loadProgram = (bytes: Uint8Array): ProgramRoot => {
  const file = decodePacked(bytes);
  if (!isPackedProgram(file)) {
    throw new PackedProgramError(
      "wrong-base",
      `The bytes are an update to root ${file.header.base}, and a program is loaded from a packed program.`,
    );
  }
  return new ProgramLoad(undefined, file).root();
};

export const loadProgramUpdate = (
  previous: ProgramRoot,
  bytes: Uint8Array,
): ProgramRoot => {
  const file = decodePacked(bytes);
  if (isPackedProgram(file)) {
    return new ProgramLoad(undefined, file).root();
  }
  const { base, generation } = file.header;
  if (base !== previous.id || generation !== previous.generation) {
    throw new PackedProgramError(
      "wrong-base",
      `The update applies to root ${base} of generation ${generation}, and the program is root ${previous.id} of generation ${previous.generation}.`,
    );
  }
  return new ProgramLoad(previous, file).root();
};

const KINDS: ReadonlySet<number> = new Set([
  UNDEFINED_KIND,
  ...Object.values(SymbolKind),
]);

const emptyParts = (): ProgramRootParts => ({
  table: new LoadedTable(),
  id: -1,
  since: -1,
  generation: 0,
  sequences: new Map(),
  chunkIndex: new ChunkTable(),
  flows: new Map(),
  scriptFlows: new Map(),
  declarations: new Map(),
  initialization: [],
  definitions: emptyDefinitions(),
  labels: new Map(),
  runFiles: new Map(),
  symbolRemaps: [],
  tables: null,
});

class ProgramLoad {
  protected _was: ProgramRootParts;
  protected _header: PackedHeader;
  protected _sections: Partial<PackedSections>;
  protected _file: string;
  protected _carried: ReadonlyMap<number, ProgramChunk>;

  constructor(
    protected _previous: ProgramRoot | undefined,
    file: PackedUpdate,
  ) {
    this._was = _previous?.parts ?? emptyParts();
    this._header = file.header;
    this._sections = file.sections;
    this._file = _previous ? "The program update" : "The packed program";
    this._carried = new Map(
      (file.sections.chunks?.records ?? []).map((record) => [
        record.key,
        this.checkedChunk(record.key, record.value),
      ]),
    );
  }

  root(): ProgramRoot {
    const growth = this.tableGrowth();
    const symbols = this._was.table.extent.symbols + growth.symbols.length;
    const { sequences, chunkIndex } = this.sequences();
    const parts: Omit<ProgramRootParts, "table"> = {
      id: this._header.id,
      since: this._header.since,
      generation: this._header.generation,
      sequences,
      chunkIndex,
      flows: this.flows(),
      scriptFlows: this.scriptFlows(),
      declarations: this.declarations(),
      initialization: this.initialization(),
      definitions: this.definitions(symbols),
      labels: this.entries("labels", this._was.labels),
      runFiles: this.entries("runFiles", this._was.runFiles),
      symbolRemaps: this.symbolRemaps(symbols),
      tables: this.tables(),
    };
    this.checkReferences(parts, symbols);
    const { counted, generation } = this._header;
    const table = LoadedTable.grownFrom(this._was.table, growth, counted, generation);
    return new ProgramRoot({ ...parts, table });
  }

  protected refuse(problem: PackedProgramProblem, message: string): never {
    throw new PackedProgramError(problem, `${this._file} ${message}`);
  }

  protected checkedChunk(id: number, chunk: ProgramChunk): ProgramChunk {
    const counts = [
      H_CODE_WORDS,
      H_LINE_ROWS,
      H_EXPORT_ROWS,
      H_BLOCK_ROWS,
      H_REFERENCE_ROWS,
    ];
    if (
      chunk.length < HEADER_WORDS ||
      counts.some((word) => chunk[word]! < 0) ||
      chunkWords(chunk) !== chunk.length
    ) {
      this.refuse(
        "malformed",
        `holds chunk ${id} in ${chunk.length} words, and its header counts ${chunk.length < HEADER_WORDS ? "more" : chunkWords(chunk)}.`,
      );
    }
    if (chunkId(chunk) !== id) {
      this.refuse(
        "malformed",
        `holds under chunk ${id} a chunk whose header names chunk ${chunkId(chunk)}.`,
      );
    }
    this.checkChunkTables(id, chunk);
    return chunk;
  }

  protected checkChunkTables(id: number, chunk: ProgramChunk): void {
    const code = codeWords(chunk);
    const blocks = blockCount(chunk);
    if (code % 2 !== 0) {
      this.refuse(
        "malformed",
        `holds chunk ${id} with ${code} words of code, and an instruction is two words.`,
      );
    }
    if (code >= ADDRESS_OFFSETS) {
      this.refuse(
        "out-of-range",
        `holds chunk ${id} with ${code} words of code, and an address holds an offset below ${ADDRESS_OFFSETS}.`,
      );
    }
    const boundary = (offset: number, what: string) => {
      if (offset < 0 || offset > code || offset % 2 !== 0) {
        this.refuse(
          "out-of-range",
          `holds chunk ${id}, whose ${what} is at offset ${offset}, and its code is ${code / 2} instructions of two words.`,
        );
      }
    };
    let covered = 0;
    for (let row = 0; row < chunk[H_LINE_ROWS]!; row += 1) {
      const at = lineTableStart(chunk) + row * LINE_ROW_WORDS;
      const offset = chunk[at]!;
      const anchor = chunk[at + 1]!;
      boundary(offset, `line row ${row}`);
      if (offset < covered) {
        this.refuse(
          "malformed",
          `holds chunk ${id}, whose line row ${row} is at offset ${offset} after one at offset ${covered}, and line rows are sorted by offset.`,
        );
      }
      if (anchor < -1 || anchor >= blocks) {
        this.refuse(
          "out-of-range",
          `holds chunk ${id}, whose line row ${row} is anchored to block ${anchor}, and the chunk has ${blocks} blocks.`,
        );
      }
      covered = offset;
    }
    for (let row = 0; row < exportCount(chunk); row += 1) {
      boundary(exportOffset(chunk, row), `export ${row}`);
    }
    for (let block = 0; block < blocks; block += 1) {
      boundary(blockField(chunk, block, B_RESUME), `resumption after block ${block}`);
      if (blockField(chunk, block, B_BREAK) !== -1) {
        boundary(blockField(chunk, block, B_BREAK), `break out of block ${block}`);
      }
    }
  }

  protected appended<T>(
    name: "strings" | "numbers" | "symbols" | "countIds",
    list: ListSection<T> | undefined,
    held: number,
  ): readonly T[] {
    if (list && list.base !== held) {
      this.refuse(
        this._previous ? "wrong-base" : "malformed",
        this._previous
          ? `appends its ${name} to ${list.base} entries, and the program holds ${held}.`
          : `starts its ${name} at entry ${list.base}, and a program's lists start at entry 0.`,
      );
    }
    return list?.items ?? [];
  }

  protected tableGrowth(): TableGrowth {
    const was = this._was.table;
    const { extent } = was;
    const growth: TableGrowth = {
      strings: this.appended("strings", this._sections.strings, extent.strings),
      numbers: this.appended("numbers", this._sections.numbers, extent.numbers),
      symbols: this.appended("symbols", this._sections.symbols, extent.symbols),
      countIds: this.appended("countIds", this._sections.countIds, extent.symbols),
    };
    this.checkTexts("strings", growth.strings, was.stringIds, extent.strings);
    this.checkNumbers(growth.numbers);
    this.checkTexts("symbols", growth.symbols, was.symbolIds, extent.symbols);
    if (growth.symbols.length !== growth.countIds.length) {
      this.refuse(
        "malformed",
        `adds ${growth.symbols.length} symbols and ${growth.countIds.length} count ids, and every symbol has one count id.`,
      );
    }
    let counted = was.counted;
    for (const countId of growth.countIds) {
      if (countId !== -1 && countId !== counted) {
        this.refuse(
          "out-of-range",
          `gives a symbol the count id ${countId}, and the next count id is ${counted}.`,
        );
      }
      counted += countId === -1 ? 0 : 1;
    }
    if (this._header.counted !== counted) {
      this.refuse(
        "out-of-range",
        `counts ${this._header.counted} symbols, and its count ids end at ${counted}.`,
      );
    }
    return growth;
  }

  protected checkTexts(
    name: "strings" | "symbols",
    added: readonly string[],
    ids: ReadonlyMap<string, number>,
    held: number,
  ): void {
    const seen = new Set<string>();
    for (const text of added) {
      if (seen.has(text) || (ids.get(text) ?? held) < held) {
        this.refuse(
          "malformed",
          `holds ${JSON.stringify(text)} twice among its ${name}, and a table holds an entry once.`,
        );
      }
      seen.add(text);
    }
  }

  protected checkNumbers(added: readonly number[]): void {
    const { numbers, numberIds, extent } = this._was.table;
    const isNegativeZero = (number: number) => Object.is(number, -0);
    const seen = new Set<number>();
    let negativeZero =
      added.some(isNegativeZero) &&
      numbers.slice(0, extent.numbers).some(isNegativeZero);
    for (const number of added) {
      const repeated = isNegativeZero(number)
        ? negativeZero
        : seen.has(number) || (numberIds.get(number) ?? extent.numbers) < extent.numbers;
      if (repeated) {
        this.refuse(
          "malformed",
          `holds ${isNegativeZero(number) ? "-0" : number} twice among its numbers, and a table holds an entry once.`,
        );
      }
      if (isNegativeZero(number)) {
        negativeZero = true;
      } else {
        seen.add(number);
      }
    }
  }

  protected chunkBefore(id: number): ProgramChunk | undefined {
    return this._previous && chunkIn(this._previous, id);
  }

  protected sequences(): Pick<ProgramRootParts, "sequences" | "chunkIndex"> {
    if (!this._sections.sequences && this._carried.size === 0) {
      this.checkChunks(new Set(), new Set());
      return this._was;
    }
    const section = this._sections.sequences ?? { removed: [], records: [] };
    const rows = new Map(this._was.sequences);
    const writer = this._was.chunkIndex.fork();
    const left = new Set<number>();
    const leave = (id: number) => {
      for (const chunk of rows.get(id)?.arrays.chunks ?? []) {
        writer.set(chunkId(chunk), -1);
        left.add(chunkId(chunk));
      }
    };
    for (const id of section.removed) {
      if (!rows.has(id)) {
        this.refuse(
          "out-of-range",
          `removes sequence ${id}, which the program does not hold.`,
        );
      }
      leave(id);
      rows.delete(id);
    }
    for (const { key } of section.records) {
      leave(key);
    }
    const placed = new Set<number>();
    for (const { key, value } of section.records) {
      const chunks = value.chunks.map((id) => {
        const held = this._was.chunkIndex.get(id) >= 0 && !left.has(id);
        if (held || placed.has(id)) {
          this.refuse("malformed", `places chunk ${id} in two sequences.`);
        }
        const chunk = this._carried.get(id) ?? this.chunkBefore(id);
        if (!chunk) {
          this.refuse(
            "out-of-range",
            `lists chunk ${id} in sequence ${key}, and the program holds no such chunk.`,
          );
        }
        placed.add(id);
        writer.set(id, key);
        return chunk;
      });
      const row: SequenceRow = {
        id: key,
        arrays: { chunks, lineStarts: value.lineStarts },
        flow: value.flow,
        kind: value.kind as SequenceKind,
        owner: value.owner,
        block: value.block,
        uri: value.uri,
        firstLine: value.firstLine,
        span: value.span,
      };
      rows.set(key, row);
    }
    this.replaceWhereKept(rows, left, placed);
    this.checkChunks(left, placed);
    return { sequences: rows, chunkIndex: writer.finish() };
  }

  protected replaceWhereKept(
    rows: Map<number, SequenceRow>,
    left: ReadonlySet<number>,
    placed: Set<number>,
  ): void {
    const holders = new Set<number>();
    for (const id of this._carried.keys()) {
      if (placed.has(id)) {
        continue;
      }
      const holder = left.has(id) ? undefined : rows.get(this._was.chunkIndex.get(id));
      if (!holder) {
        this.refuse("malformed", `holds chunk ${id}, which no sequence lists.`);
      }
      holders.add(holder.id);
      placed.add(id);
    }
    for (const id of holders) {
      const row = rows.get(id)!;
      const chunks = row.arrays.chunks.map(
        (chunk) => this._carried.get(chunkId(chunk)) ?? chunk,
      );
      rows.set(id, { ...row, arrays: { chunks, lineStarts: row.arrays.lineStarts } });
    }
  }

  protected checkChunks(left: ReadonlySet<number>, placed: ReadonlySet<number>): void {
    const removed = new Set(this._sections.chunks?.removed ?? []);
    for (const id of removed) {
      if (this._was.chunkIndex.get(id) < 0) {
        this.refuse(
          "out-of-range",
          `removes chunk ${id}, which the program does not hold.`,
        );
      }
      if (!left.has(id) || placed.has(id)) {
        this.refuse("malformed", `removes chunk ${id}, which a sequence still lists.`);
      }
    }
    for (const id of left) {
      if (!placed.has(id) && !removed.has(id)) {
        this.refuse(
          "malformed",
          `drops chunk ${id} from its sequence and does not remove it.`,
        );
      }
    }
  }

  protected flows(): ProgramRootParts["flows"] {
    const records = this._sections.flows;
    return records
      ? this.unique("flows", records.map((flow) => [flow.symbol, flow.sequence]))
      : this._was.flows;
  }

  protected scriptFlows(): ProgramRootParts["scriptFlows"] {
    const records = this._sections.scriptFlows;
    return records
      ? this.unique("scriptFlows", records.map((script) => [script.uri, script.sequences]))
      : this._was.scriptFlows;
  }

  protected declarations(): ProgramRootParts["declarations"] {
    const records = this._sections.declarations;
    return records
      ? this.unique("declarations", records.map((script) => [script.uri, script.sequence]))
      : this._was.declarations;
  }

  protected unique<K, V>(
    name: keyof PackedSections,
    entries: readonly (readonly [K, V])[],
  ): Map<K, V> {
    const map = new Map(entries);
    if (map.size !== entries.length) {
      this.refuse("malformed", `names one key twice in its ${name} section.`);
    }
    return map;
  }

  protected initialization(): readonly ProgramChunk[] {
    const ids = this._sections.initialization;
    if (!ids) {
      const kept = this._was.initialization;
      return kept.some((chunk) => this._carried.has(chunkId(chunk)))
        ? kept.map((chunk) => this._carried.get(chunkId(chunk)) ?? chunk)
        : kept;
    }
    return ids.map((id) => {
      const chunk = this._carried.get(id) ?? this.chunkBefore(id);
      if (!chunk) {
        this.refuse(
          "out-of-range",
          `initializes with chunk ${id}, and the program holds no such chunk.`,
        );
      }
      return chunk;
    });
  }

  protected definitions(symbols: number): DefinitionArrays {
    const was = this._was.definitions;
    const section = this._sections.definitions;
    if (!section && was.kind.length === symbols) {
      return was;
    }
    const definitions = emptyDefinitions(symbols);
    const fields = Object.keys(definitions) as (keyof DefinitionArrays)[];
    for (const field of fields) {
      definitions[field].set(was[field].subarray(0, symbols));
    }
    const symbol = (key: number): number => {
      if (key >= symbols) {
        this.refuse(
          "out-of-range",
          `defines symbol ${key}, and the program holds ${symbols} symbols.`,
        );
      }
      return key;
    };
    const blank = emptyDefinitions(1);
    for (const key of section?.removed ?? []) {
      if (fields.every((field) => definitions[field][symbol(key)] === blank[field][0])) {
        this.refuse(
          "out-of-range",
          `removes the definition of symbol ${key}, which the program does not define.`,
        );
      }
      for (const field of fields) {
        definitions[field][key] = blank[field][0]!;
      }
    }
    for (const { key, value } of section?.records ?? []) {
      if (!KINDS.has(value.kind)) {
        this.refuse(
          "out-of-range",
          `defines symbol ${key} as kind ${value.kind}, which is no kind of symbol.`,
        );
      }
      if (fields.every((field) => value[field] === blank[field][0])) {
        this.refuse(
          "malformed",
          `gives symbol ${key} a definition that defines nothing, and a symbol that is not defined has no record.`,
        );
      }
      for (const field of fields) {
        definitions[field][symbol(key)] = value[field];
      }
    }
    return definitions;
  }

  protected entries<T>(
    name: "labels" | "runFiles",
    was: ReadonlyMap<number, T>,
  ): ReadonlyMap<number, T> {
    const section = this._sections[name] as KeyedSection<T> | undefined;
    if (!section) {
      return was;
    }
    const entries = new Map(was);
    for (const key of section.removed) {
      if (!entries.delete(key)) {
        this.refuse(
          "out-of-range",
          `removes symbol ${key} from its ${name}, which hold no such symbol.`,
        );
      }
    }
    for (const { key, value } of section.records) {
      entries.set(key, value);
    }
    return entries;
  }

  protected symbolRemaps(symbols: number): readonly Int32Array[] {
    const remaps = this._sections.symbolRemaps;
    if (!remaps) {
      return this._was.symbolRemaps;
    }
    remaps.forEach((remap, from) => {
      const held = remaps[from + 1]?.length ?? symbols;
      for (const symbol of remap) {
        if (symbol < -1 || symbol >= held) {
          this.refuse(
            "out-of-range",
            `maps a symbol of generation ${from} to symbol ${symbol}, and generation ${from + 1} holds ${held} symbols.`,
          );
        }
      }
    });
    const { generation } = this._header;
    if (remaps.length !== generation) {
      this.refuse(
        "malformed",
        `is of generation ${generation} and holds ${remaps.length} symbol remaps, and a program holds one for each generation before its own.`,
      );
    }
    return remaps;
  }

  protected tables(): ProgramStoryTables | null {
    const was = this._was.tables;
    const structDefinitions =
      this._sections.structDefinitions ?? was?.structDefinitions ?? Object.create(null);
    const names = this._sections.constantNames;
    const constantNames = names ? new Set(names) : (was?.constantNames ?? new Set<string>());
    if (names && constantNames.size !== names.length) {
      this.refuse("malformed", "names one constant twice.");
    }
    if (this._header.tables) {
      return { structDefinitions, constantNames, luauEntry: this._header.luauEntry };
    }
    if (constantNames.size > 0 || Object.keys(structDefinitions).length > 0) {
      this.refuse(
        "malformed",
        "holds constant names or struct definitions, and its header says the program has no story tables.",
      );
    }
    return null;
  }

  protected checkBodies(sequences: ReadonlyMap<number, SequenceRow>): void {
    const reached = new Set<number>();
    const pending: SequenceRow[] = [];
    for (const row of sequences.values()) {
      if (row.owner === -1) {
        reached.add(row.id);
        pending.push(row);
      }
    }
    while (pending.length > 0) {
      for (const owner of pending.pop()!.arrays.chunks) {
        for (let block = 0; block < blockCount(owner); block += 1) {
          const id = blockField(owner, block, B_SEQUENCE);
          const body = sequences.get(id);
          const named = `names sequence ${id} as the body of block ${block} of chunk ${chunkId(owner)}`;
          if (!body) {
            this.refuse("out-of-range", `${named}, and the program holds no such sequence.`);
          }
          if (body.owner !== chunkId(owner) || body.block !== block) {
            this.refuse(
              "malformed",
              `${named}, and that sequence is placed in block ${body.block} of chunk ${body.owner}.`,
            );
          }
          reached.add(id);
          pending.push(body);
        }
      }
    }
    for (const row of sequences.values()) {
      if (!reached.has(row.id)) {
        this.refuse(
          "malformed",
          `places sequence ${row.id} in block ${row.block} of chunk ${row.owner}, and no block that a top-level sequence reaches names it as its body.`,
        );
      }
    }
  }

  protected checkReferences(parts: Omit<ProgramRootParts, "table">, symbols: number): void {
    const symbol = (id: number, what: string) => {
      if (id < -1 || id >= symbols) {
        this.refuse(
          "out-of-range",
          `names symbol ${id} as ${what}, and the program holds ${symbols} symbols.`,
        );
      }
    };
    const sequence = (id: number, what: string) => {
      if (!parts.sequences.has(id)) {
        this.refuse(
          "out-of-range",
          `names sequence ${id} as ${what}, and the program holds no such sequence.`,
        );
      }
    };
    const chunk = (id: number, what: string): ProgramChunk | undefined => {
      if (id === -1) {
        return undefined;
      }
      const row = parts.sequences.get(parts.chunkIndex.get(id));
      const held = row && chunkOf(row.arrays, id);
      if (!held) {
        this.refuse(
          "out-of-range",
          `names chunk ${id} as ${what}, and the program holds no such chunk.`,
        );
      }
      return held;
    };
    for (const row of parts.sequences.values()) {
      symbol(row.flow, `the flow of sequence ${row.id}`);
      const owner = chunk(row.owner, `the owner of sequence ${row.id}`);
      const blocks = owner ? blockCount(owner) : 0;
      if (owner ? row.block < 0 || row.block >= blocks : row.block !== -1) {
        this.refuse(
          "out-of-range",
          `names block ${row.block} as the place of sequence ${row.id}, and its owner has ${blocks} blocks.`,
        );
      }
      if (!KINDS.has(row.kind)) {
        this.refuse(
          "out-of-range",
          `gives sequence ${row.id} the kind ${row.kind}, which is no kind of symbol.`,
        );
      }
    }
    this.checkBodies(parts.sequences);
    for (const run of parts.initialization) {
      if (chunk(chunkId(run), "an initialization chunk") !== run) {
        this.refuse(
          "out-of-range",
          `initializes with chunk ${chunkId(run)}, and the program holds another chunk of that id.`,
        );
      }
    }
    for (const [flow, id] of parts.flows) {
      symbol(flow, "a flow");
      sequence(id, `the sequence of flow ${flow}`);
    }
    for (const [uri, ids] of parts.scriptFlows) {
      ids.forEach((id) => sequence(id, `a flow of ${uri}`));
    }
    for (const [uri, id] of parts.declarations) {
      sequence(id, `the declarations of ${uri}`);
    }
    const definitions = parts.definitions;
    for (let id = 0; id < definitions.kind.length; id += 1) {
      const defining = chunk(definitions.chunk[id]!, `the definition of symbol ${id}`);
      const offset = definitions.offset[id]!;
      const words = defining ? codeWords(defining) : 0;
      if (defining ? offset < 0 || offset > words : offset !== -1) {
        this.refuse(
          "out-of-range",
          `defines symbol ${id} at offset ${offset}, and its chunk holds ${words} words of code.`,
        );
      }
      symbol(definitions.parent[id]!, `the parent of symbol ${id}`);
      if (definitions.sequence[id]! !== -1) {
        sequence(definitions.sequence[id]!, `the definition of symbol ${id}`);
      }
    }
    for (const id of parts.labels.keys()) {
      symbol(id, "a labelled symbol");
    }
    for (const id of parts.runFiles.keys()) {
      symbol(id, "a run file's symbol");
    }
    this.checkAgreement(parts, symbols);
  }

  protected checkAgreement(parts: Omit<ProgramRootParts, "table">, symbols: number): void {
    const { sequences, definitions } = parts;
    const disagrees = (message: string): never => this.refuse("malformed", message);
    const placeOf = (row: SequenceRow): string =>
      row.owner !== -1
        ? `the body of block ${row.block} of chunk ${row.owner}`
        : row.flow === -1
          ? `the declarations of ${row.uri}`
          : `the top-level sequence of flow ${row.flow} in ${row.uri}`;
    const place = new Map<number, number>();
    for (const id of parts.flows.values()) {
      place.set(id, place.size);
    }
    const listed = new Set<number>();
    for (const [uri, ids] of parts.scriptFlows) {
      let before: SequenceRow | undefined;
      for (const id of ids) {
        const row = sequences.get(id)!;
        if (row.owner !== -1 || row.flow === -1 || row.uri !== uri || listed.has(id)) {
          disagrees(
            listed.has(id)
              ? `lists sequence ${id} twice among its scripts' flows.`
              : `lists sequence ${id} among the flows of ${uri}, and that sequence is ${placeOf(row)}.`,
          );
        }
        if (before && row.firstLine < before.firstLine) {
          disagrees(
            `lists sequence ${id}, which starts on line ${row.firstLine}, among the flows of ${uri} after one that starts on line ${before.firstLine}, and a script's flows are in the order of their first lines.`,
          );
        }
        if (
          before &&
          row.firstLine === before.firstLine &&
          (place.get(id) ?? Infinity) < (place.get(before.id) ?? -Infinity)
        ) {
          disagrees(
            `lists sequence ${id} among the flows of ${uri} after sequence ${before.id}, which starts on the same line ${row.firstLine}, and flows that start on one line are in the order the flows section gives them.`,
          );
        }
        before = row;
        listed.add(id);
      }
    }
    const declared = new Set<number>();
    for (const row of sequences.values()) {
      if (row.owner === -1 && row.flow === -1) {
        for (const chunk of row.arrays.chunks) {
          declared.add(chunkId(chunk));
        }
      }
    }
    const initialized = new Set<number>();
    for (const chunk of parts.initialization) {
      const id = chunkId(chunk);
      if (!declared.has(id) || initialized.has(id)) {
        disagrees(
          initialized.has(id)
            ? `initializes with chunk ${id} twice.`
            : `initializes with chunk ${id}, which no script's declarations hold.`,
        );
      }
      initialized.add(id);
    }
    for (const id of declared) {
      if (!initialized.has(id)) {
        disagrees(
          `holds chunk ${id} in a script's declarations, and its initialization does not run it.`,
        );
      }
    }
    const exported = new Set<number>();
    for (const row of sequences.values()) {
      if (row.owner === -1 && row.flow === -1) {
        const declared = parts.declarations.get(row.uri);
        if (declared !== row.id) {
          disagrees(
            `holds sequence ${row.id} as the declarations of ${row.uri}, and gives that script ${declared === undefined ? "no declarations" : `the declarations sequence ${declared}`}.`,
          );
        }
      } else if (row.owner === -1) {
        const flowed = parts.flows.get(row.flow);
        if (flowed !== row.id) {
          disagrees(
            `holds sequence ${row.id} as the top-level sequence of flow ${row.flow}, and gives that flow ${flowed === undefined ? "no sequence" : `sequence ${flowed}`}.`,
          );
        }
        if (
          definitions.sequence[row.flow] !== row.id ||
          definitions.kind[row.flow] !== row.kind
        ) {
          disagrees(
            `defines symbol ${row.flow} as kind ${definitions.kind[row.flow]} in sequence ${definitions.sequence[row.flow]}, and the flow's top-level sequence is ${row.id}, of kind ${row.kind}.`,
          );
        }
        if (!listed.has(row.id)) {
          disagrees(
            `holds sequence ${row.id} as a flow of ${row.uri}, and that script's flows do not list it.`,
          );
        }
      }
      for (const chunk of row.arrays.chunks) {
        const exportRows = exportCount(chunk);
        for (let r = 0; r < exportRows; r += 1) {
          const exports = exportSymbol(chunk, r);
          const offset = exportOffset(chunk, r);
          if (exports < 0 || exports >= symbols) {
            this.refuse(
              "out-of-range",
              `holds chunk ${chunkId(chunk)}, which exports symbol ${exports}, and the program holds ${symbols} symbols.`,
            );
          }
          let last = true;
          for (let later = r + 1; later < exportRows; later += 1) {
            last &&= exportSymbol(chunk, later) !== exports;
          }
          if (
            definitions.chunk[exports] !== chunkId(chunk) ||
            (last && definitions.offset[exports] !== offset)
          ) {
            disagrees(
              `holds chunk ${chunkId(chunk)}, which exports symbol ${exports} at offset ${offset}, and ${
                definitions.chunk[exports] === -1
                  ? "the symbol is defined in no chunk"
                  : `the symbol is defined in chunk ${definitions.chunk[exports]} at offset ${definitions.offset[exports]}`
              }.`,
            );
          }
          exported.add(exports);
        }
        for (let r = 0; r < chunk[H_REFERENCE_ROWS]!; r += 1) {
          const refers = chunk[referenceTableStart(chunk) + r * REFERENCE_ROW_WORDS]!;
          if (refers < 0 || refers >= symbols) {
            this.refuse(
              "out-of-range",
              `holds chunk ${chunkId(chunk)}, which refers to symbol ${refers}, and the program holds ${symbols} symbols.`,
            );
          }
        }
      }
    }
    for (const [flow, id] of parts.flows) {
      const row = sequences.get(id)!;
      if (row.owner !== -1 || row.flow !== flow) {
        disagrees(`gives flow ${flow} the sequence ${id}, and that sequence is ${placeOf(row)}.`);
      }
    }
    for (const [uri, id] of parts.declarations) {
      const row = sequences.get(id)!;
      if (row.owner !== -1 || row.flow !== -1 || row.uri !== uri) {
        disagrees(
          `gives ${uri} the declarations sequence ${id}, and that sequence is ${placeOf(row)}.`,
        );
      }
    }
    for (let id = 0; id < definitions.kind.length; id += 1) {
      const defined = definitions.sequence[id]!;
      const row = defined === -1 ? undefined : sequences.get(defined)!;
      if (row && (row.owner !== -1 || row.flow !== id)) {
        disagrees(
          `defines symbol ${id} in sequence ${defined}, and that sequence is ${placeOf(row)}.`,
        );
      }
      if (definitions.chunk[id] !== -1 && !exported.has(id)) {
        disagrees(
          `defines symbol ${id} in chunk ${definitions.chunk[id]} at offset ${definitions.offset[id]}, and that chunk does not export it.`,
        );
      }
    }
  }
}
