import { CHUNK_PART_KINDS, chunkPartsOf, hasChunkParts, recordChunkParts, type ChunkParts } from "./chunkParts";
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
  flowsByScript,
  type DefinitionArrays,
  type ProgramRootParts,
  type ProgramStoryTables,
  type SequenceRow,
} from "./ProgramRoot";
import {
  SymbolKind,
  UNDEFINED_KIND,
  parentScene,
  type SequenceKind,
} from "./ProgramSymbols";
import { holdsLabel } from "./packedProgram";
import type {
  KeyedSection,
  ListSection,
  PackedHeader,
  PackedSections,
  PackedString,
  PackedUpdate,
} from "./packedProgram";
import { byteStringText } from "./luauBytes";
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

const FLOW_KINDS: ReadonlySet<number> = new Set([
  SymbolKind.Scene,
  SymbolKind.Branch,
  SymbolKind.Function,
]);

const STORED_KINDS: ReadonlySet<number> = new Set([
  SymbolKind.Function,
  SymbolKind.Label,
  SymbolKind.Alternator,
  SymbolKind.Choice,
]);

const NO_KIND: ReadonlySet<number> = new Set([UNDEFINED_KIND]);

const BODY_KINDS: ReadonlySet<number> = new Set([
  UNDEFINED_KIND,
  ...Object.values(SymbolKind),
]);

const kindsOf = (row: SequenceRow): { kinds: ReadonlySet<number>; rule: string } =>
  row.owner !== -1
    ? { kinds: BODY_KINDS, rule: "which is no kind of symbol" }
    : row.flow === -1
      ? { kinds: NO_KIND, rule: "and a script's declarations have no kind" }
      : { kinds: FLOW_KINDS, rule: "and a flow is a scene, a branch or a function" };

const placeOf = (row: SequenceRow): string =>
  row.owner !== -1
    ? `the body of block ${row.block} of chunk ${row.owner}`
    : row.flow === -1
      ? `the declarations of ${row.uri}`
      : `the top-level sequence of flow ${row.flow} in ${row.uri}`;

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
    const stored = {
      sequences,
      chunkIndex,
      initialization: this.initialization(),
      labels: this.labels(),
      runFiles: this.entries("runFiles", this._was.runFiles),
    };
    this.checkReferences(stored, symbols);
    this.recordParts(symbols);
    this.checkLabels(growth.symbols);
    this.checkInitialization(sequences, stored.initialization);
    const flows = this.flows(sequences);
    const parts: Omit<ProgramRootParts, "table"> = {
      ...stored,
      id: this._header.id,
      since: this._header.since,
      generation: this._header.generation,
      flows,
      scriptFlows: flowsByScript(flows.values(), sequences),
      declarations: this.declarations(sequences),
      definitions: this.definitions(flows, sequences, symbols, growth.symbols),
      symbolRemaps: this.symbolRemaps(symbols),
      tables: this.tables(),
    };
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
    name: "strings" | "numbers" | "symbols" | "countIds" | "tags" | "directives",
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
      tags: this.appended("tags", this._sections.tags, extent.tags),
      directives: this.appended("directives", this._sections.directives, extent.directives),
    };
    this.checkStrings(growth.strings);
    this.checkTexts("tags", growth.tags.map((tag) => JSON.stringify(tag)), was.tagIds, extent.tags);
    this.checkTexts(
      "directives",
      growth.directives.map((directive) => JSON.stringify(directive)),
      was.directiveIds,
      extent.directives,
    );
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

  protected checkStrings(added: readonly PackedString[]): void {
    const { stringIds, byteStringIds, extent } = this._was.table;
    this.checkTexts(
      "strings",
      added.filter((item): item is string => typeof item === "string"),
      stringIds,
      extent.strings,
    );
    const seen = new Set<string>();
    for (const item of added) {
      if (typeof item === "string") {
        continue;
      }
      const key = byteStringText(item);
      if (seen.has(key) || (byteStringIds.get(key) ?? extent.strings) < extent.strings) {
        this.refuse(
          "malformed",
          `holds the byte string ${JSON.stringify(key)} twice among its strings, and a table holds an entry once.`,
        );
      }
      seen.add(key);
    }
  }

  protected checkTexts(
    name: "strings" | "symbols" | "tags" | "directives",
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

  protected partsBefore(id: number): ChunkParts | undefined {
    const chunk = this.chunkBefore(id);
    const parts = chunk && chunkPartsOf(chunk);
    return parts && hasChunkParts(parts) ? parts : undefined;
  }

  protected recordParts(symbols: number): void {
    const section = this._sections.chunkParts ?? { removed: [], records: [] };
    const removed = new Set(section.removed);
    const dropped = new Set(this._sections.chunks?.removed ?? []);
    for (const id of removed) {
      if (!this.partsBefore(id)) {
        this.refuse("out-of-range", `removes the parts of chunk ${id}, and the program holds no parts for it.`);
      }
      if (!dropped.has(id) && !this._carried.has(id)) {
        this.refuse("malformed", `removes the parts of chunk ${id} and leaves the chunk as it was.`);
      }
    }
    for (const id of dropped) {
      if (this.partsBefore(id) && !removed.has(id)) {
        this.refuse("malformed", `removes chunk ${id} and leaves its parts in the program.`);
      }
    }
    const records = new Map(section.records.map(({ key, value }) => [key, value]));
    for (const [id, parts] of records) {
      if (!this._carried.has(id)) {
        this.refuse("malformed", `holds the parts of chunk ${id} without the chunk, and a chunk's parts travel with it.`);
      }
      if (!hasChunkParts(parts)) {
        this.refuse("malformed", `holds a record of parts for chunk ${id} that names no part, and a chunk with no part has no record.`);
      }
    }
    for (const [id, chunk] of this._carried) {
      const given = records.get(id);
      const parts = given ?? (removed.has(id) ? undefined : this.partsBefore(id));
      if (parts) {
        this.checkParts(id, chunk, parts, symbols, given ? "gives" : "keeps");
        recordChunkParts(chunk, parts);
      }
    }
  }

  protected checkParts(
    id: number,
    chunk: ProgramChunk,
    parts: ChunkParts,
    symbols: number,
    how: "gives" | "keeps",
  ): void {
    const blocks = blockCount(chunk);
    for (const kind of CHUNK_PART_KINDS) {
      parts[kind].forEach((part, index) => {
        if (part.symbol < -1 || part.symbol >= symbols) {
          this.refuse(
            "out-of-range",
            `${how} part ${index} of the ${kind} of chunk ${id} symbol ${part.symbol}, and the program holds ${symbols} symbols.`,
          );
        }
        if (part.block < -1 || part.block >= blocks) {
          this.refuse(
            "out-of-range",
            `${how} part ${index} of the ${kind} of chunk ${id} block ${part.block}, and the chunk has ${blocks} blocks.`,
          );
        }
      });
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

  protected flows(sequences: ReadonlyMap<number, SequenceRow>): Map<number, number> {
    const order = this._sections.flowOrder ?? this._was.flows.values();
    const flows = new Map<number, number>();
    for (const id of order) {
      const row = sequences.get(id);
      if (!row) {
        this.refuse(
          "out-of-range",
          `names sequence ${id} as a flow, and the program holds no such sequence.`,
        );
      }
      if (row.owner !== -1 || row.flow === -1) {
        this.refuse(
          "malformed",
          `lists sequence ${id} among its flows, and that sequence is ${placeOf(row)}.`,
        );
      }
      const held = flows.get(row.flow);
      if (held !== undefined) {
        this.refuse(
          "malformed",
          held === id
            ? `lists sequence ${id} twice among its flows.`
            : `holds sequences ${held} and ${id} as the top-level sequence of flow ${row.flow}, and a flow has one.`,
        );
      }
      flows.set(row.flow, id);
    }
    for (const row of sequences.values()) {
      if (row.owner !== -1 || row.flow === -1 || flows.get(row.flow) === row.id) {
        continue;
      }
      const held = flows.get(row.flow);
      this.refuse(
        "malformed",
        held === undefined
          ? `holds sequence ${row.id} as the top-level sequence of flow ${row.flow}, and its flows do not list it.`
          : `holds sequences ${held} and ${row.id} as the top-level sequence of flow ${row.flow}, and a flow has one.`,
      );
    }
    return flows;
  }

  protected declarations(sequences: ReadonlyMap<number, SequenceRow>): Map<string, number> {
    const rows: SequenceRow[] = [];
    for (const row of sequences.values()) {
      if (row.owner === -1 && row.flow === -1) {
        rows.push(row);
      }
    }
    const declarations = new Map<string, number>();
    for (const row of rows.sort((a, b) => a.id - b.id)) {
      const held = declarations.get(row.uri);
      if (held !== undefined) {
        this.refuse(
          "malformed",
          `holds sequences ${held} and ${row.id} as the declarations of ${row.uri}, and a script has one.`,
        );
      }
      declarations.set(row.uri, row.id);
    }
    return declarations;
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

  protected definitions(
    flows: ReadonlyMap<number, number>,
    sequences: ReadonlyMap<number, SequenceRow>,
    symbols: number,
    added: readonly string[],
  ): DefinitionArrays {
    const definitions = emptyDefinitions(symbols);
    for (const [flow, id] of flows) {
      definitions.sequence[flow] = id;
      definitions.kind[flow] = sequences.get(id)!.kind;
    }
    this.defineParents(definitions, flows, sequences, added);
    this.defineExports(definitions, sequences, symbols);
    this.defineKinds(definitions, flows, symbols);
    return definitions;
  }

  protected defineParents(
    definitions: DefinitionArrays,
    flows: ReadonlyMap<number, number>,
    sequences: ReadonlyMap<number, SequenceRow>,
    added: readonly string[],
  ): void {
    const { extent, symbolIds } = this._was.table;
    let addedIds: Map<string, number> | undefined;
    const symbolNamed = (name: string): number | undefined => {
      const held = symbolIds.get(name);
      if (held !== undefined && held < extent.symbols) {
        return held;
      }
      addedIds ??= new Map(added.map((text, i) => [text, extent.symbols + i]));
      return addedIds.get(name);
    };
    for (const [flow, id] of flows) {
      definitions.parent[flow] = parentScene(
        { name: this.nameOf(flow, added)!, kind: sequences.get(id)!.kind },
        symbolNamed,
        (scene) => sequences.get(flows.get(scene) ?? -1)?.kind,
      );
    }
  }

  protected nameOf(symbol: number, added: readonly string[]): string | undefined {
    const { extent, symbols } = this._was.table;
    return symbol < extent.symbols ? symbols[symbol] : added[symbol - extent.symbols];
  }

  protected checkLabels(added: readonly string[]): void {
    for (const { key, value } of this._sections.labels?.records ?? []) {
      if (!holdsLabel(value, this.nameOf(key, added))) {
        this.refuse(
          "malformed",
          `gives symbol ${key} its own name as its label, and a label is held where it differs from the name.`,
        );
      }
    }
  }

  protected defineExports(
    definitions: DefinitionArrays,
    sequences: ReadonlyMap<number, SequenceRow>,
    symbols: number,
  ): void {
    const held = (symbol: number, chunk: ProgramChunk, verb: string) => {
      if (symbol < 0 || symbol >= symbols) {
        this.refuse(
          "out-of-range",
          `holds chunk ${chunkId(chunk)}, which ${verb} symbol ${symbol}, and the program holds ${symbols} symbols.`,
        );
      }
    };
    for (const row of sequences.values()) {
      for (const chunk of row.arrays.chunks) {
        const id = chunkId(chunk);
        for (let r = 0; r < exportCount(chunk); r += 1) {
          const symbol = exportSymbol(chunk, r);
          held(symbol, chunk, "exports");
          const defining = definitions.chunk[symbol]!;
          if (defining !== -1 && defining !== id) {
            this.refuse(
              "malformed",
              `holds chunks ${defining} and ${id}, which both export symbol ${symbol}, and one chunk defines a symbol.`,
            );
          }
          definitions.chunk[symbol] = id;
          definitions.offset[symbol] = exportOffset(chunk, r);
        }
        for (let r = 0; r < chunk[H_REFERENCE_ROWS]!; r += 1) {
          held(chunk[referenceTableStart(chunk) + r * REFERENCE_ROW_WORDS]!, chunk, "refers to");
        }
      }
    }
  }

  protected defineKinds(
    definitions: DefinitionArrays,
    flows: ReadonlyMap<number, number>,
    symbols: number,
  ): void {
    const was = this._was;
    const section = this._sections.kinds;
    const stored = new Int8Array(symbols).fill(UNDEFINED_KIND);
    const kept = Math.min(was.definitions.kind.length, symbols);
    for (let symbol = 0; symbol < kept; symbol += 1) {
      const kind = was.definitions.kind[symbol]!;
      if (kind !== UNDEFINED_KIND && !was.flows.has(symbol)) {
        stored[symbol] = kind;
      }
    }
    const symbol = (key: number): number => {
      if (key >= symbols) {
        this.refuse(
          "out-of-range",
          `gives a kind to symbol ${key}, and the program holds ${symbols} symbols.`,
        );
      }
      return key;
    };
    for (const key of section?.removed ?? []) {
      if (stored[symbol(key)] === UNDEFINED_KIND) {
        this.refuse(
          "out-of-range",
          `removes the kind of symbol ${key}, which the program gives none.`,
        );
      }
      stored[key] = UNDEFINED_KIND;
    }
    for (const { key, value } of section?.records ?? []) {
      if (!STORED_KINDS.has(value)) {
        this.refuse(
          "out-of-range",
          `gives symbol ${key} the kind ${value}, and the kind a program holds for a symbol is a function's, a label's, an alternator's or a choice's.`,
        );
      }
      stored[symbol(key)] = value;
    }
    for (let id = 0; id < symbols; id += 1) {
      const kind = stored[id]!;
      const chunk = definitions.chunk[id]!;
      const exports = `holds chunk ${chunk}, which exports symbol ${id}`;
      if (flows.has(id)) {
        if (kind !== UNDEFINED_KIND) {
          this.refuse(
            "malformed",
            `gives symbol ${id} the kind ${kind}, and the symbol is a flow, whose kind its sequence gives.`,
          );
        }
        const callable = definitions.kind[id] === SymbolKind.Function;
        if (chunk !== -1 && !callable) {
          this.refuse("malformed", `${exports}, and the symbol is a flow that is no function.`);
        }
        if (chunk === -1 && callable) {
          this.refuse(
            "malformed",
            `gives flow ${id} a function's kind, and no chunk exports the symbol, so a call has nowhere to enter.`,
          );
        }
        continue;
      }
      const exported = kind === SymbolKind.Function || kind === SymbolKind.Label;
      if (chunk !== -1 && !exported) {
        this.refuse(
          "malformed",
          `${exports}, and holds ${kind === UNDEFINED_KIND ? "no kind" : `the kind ${kind}`} for it; what a chunk exports is a function or a label.`,
        );
      }
      if (chunk === -1 && exported) {
        this.refuse(
          "malformed",
          `gives symbol ${id} the kind ${kind}, a function's or a label's, and no chunk exports the symbol.`,
        );
      }
      definitions.kind[id] = kind;
    }
  }

  protected labels(): ReadonlyMap<number, string> {
    const { table, labels } = this._was;
    const shown =
      table instanceof LoadedTable
        ? labels
        : new Map([...labels].filter(([symbol, label]) => holdsLabel(label, table.symbols[symbol])));
    return this.entries("labels", shown);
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
      const kept = this._was.symbolRemaps;
      return this._was.table instanceof LoadedTable
        ? kept
        : kept.slice(0, this._header.generation);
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

  protected checkReferences(
    parts: Pick<
      ProgramRootParts,
      "sequences" | "chunkIndex" | "initialization" | "labels" | "runFiles"
    >,
    symbols: number,
  ): void {
    const symbol = (id: number, what: string) => {
      if (id < -1 || id >= symbols) {
        this.refuse(
          "out-of-range",
          `names symbol ${id} as ${what}, and the program holds ${symbols} symbols.`,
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
      if (row.owner !== -1 && row.firstLine !== -1) {
        this.refuse(
          "malformed",
          `gives sequence ${row.id}, ${placeOf(row)}, the first line ${row.firstLine}, and a body's first line is -1, since its owner says where it starts.`,
        );
      }
      const { kinds, rule } = kindsOf(row);
      if (!kinds.has(row.kind)) {
        this.refuse(
          "out-of-range",
          `gives sequence ${row.id} the kind ${row.kind}, ${rule}.`,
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
    for (const id of parts.labels.keys()) {
      symbol(id, "a labelled symbol");
    }
    for (const id of parts.runFiles.keys()) {
      symbol(id, "a run file's symbol");
    }
  }

  protected checkInitialization(
    sequences: ReadonlyMap<number, SequenceRow>,
    initialization: readonly ProgramChunk[],
  ): void {
    const declared = new Set<number>();
    for (const row of sequences.values()) {
      if (row.owner === -1 && row.flow === -1) {
        for (const chunk of row.arrays.chunks) {
          declared.add(chunkId(chunk));
        }
      }
    }
    const initialized = new Set<number>();
    for (const chunk of initialization) {
      const id = chunkId(chunk);
      if (!declared.has(id) || initialized.has(id)) {
        this.refuse(
          "malformed",
          initialized.has(id)
            ? `initializes with chunk ${id} twice.`
            : `initializes with chunk ${id}, which no script's declarations hold.`,
        );
      }
      initialized.add(id);
    }
    for (const id of declared) {
      if (!initialized.has(id)) {
        this.refuse(
          "malformed",
          `holds chunk ${id} in a script's declarations, and its initialization does not run it.`,
        );
      }
    }
  }
}
