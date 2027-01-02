import { authoredPath } from "./localPlaces";
import {
  createSceneAssetCapture,
  type SceneAssetCapture,
  type SceneBeat,
} from "../compiler/types/programTypes";
import { evaluatedIn } from "../compiler/diagnostics/passWork";
import type { PassWork } from "../compiler/types/diagnosticTypes";
import { scanCompiledDirective, type ScannedTexts } from "../compiler/syntax/scanAssetDirectives";
import { CALL_TUNNEL, Op, RunKind, auxOf, flagsOf, opOf } from "./ProgramInstructions";
import type { ProgramRoot, SequenceRow } from "./ProgramRoot";
import type { CompiledDirective } from "../display/storyParts";
import { SymbolKind } from "./ProgramSymbols";
import {
  HEADER_WORDS,
  BLOCK_LOOP,
  B_SEQUENCE,
  addressOf,
  blockCount,
  blockField,
  blockFlags,
  chunkId,
  codeWords,
  type ProgramChunk,
} from "./ProgramChunk";

const mergeBeat = (into: SceneBeat, from: SceneBeat, repeats: boolean): void => {
  for (const key of ["image", "audio", "layouts", "loads"] as const) {
    const names = from[key];
    if (!names) {
      continue;
    }
    const merged = [...(into[key] ?? [])];
    for (const name of names) {
      if (repeats || !merged.includes(name)) {
        merged.push(name);
      }
    }
    into[key] = merged;
  }
  if (from.writes) {
    into.writes = [...(into.writes ?? []), ...from.writes];
  }
};

interface DisplayValue {
  text?: string;
  shows: boolean;
  table?: [string | undefined, DisplayValue][];
}

const textShows = (text: string | undefined): boolean => text !== undefined && /\S/.test(text);

interface DeclaredStore {
  readonly name: number;
  readonly directives: readonly number[];
  readonly reads: readonly number[];
}

const DECLARED_DIRECTIVES = new WeakMap<ProgramChunk, readonly DeclaredStore[]>();

const declaredDirectivesOf = (chunk: ProgramChunk): readonly DeclaredStore[] => {
  let declared = DECLARED_DIRECTIVES.get(chunk);
  if (!declared) {
    const found: DeclaredStore[] = [];
    let directives: number[] = [];
    let reads: number[] = [];
    let assigning = false;
    const words = codeWords(chunk);
    for (let offset = 0; offset < words; offset += 2) {
      const word0 = chunk[HEADER_WORDS + offset]!;
      const arg = chunk[HEADER_WORDS + offset + 1]!;
      const op = opOf(word0);
      if (op === Op.SetVar) {
        if (directives.length > 0 || reads.length > 0) found.push({ name: arg, directives, reads });
        assigning = true;
        continue;
      }
      if (assigning || op === Op.LineStart) {
        directives = [];
        reads = [];
        assigning = false;
      }
      if (op === Op.Run && auxOf(word0) === RunKind.Directive) directives.push(arg);
      else if (op === Op.GetVar) reads.push(arg);
    }
    declared = found;
    DECLARED_DIRECTIVES.set(chunk, declared);
  }
  return declared;
};

const declaredDirectives = (root: ProgramRoot, uris: Iterable<string>): Map<string, CompiledDirective[]> => {
  const strings = root.table.strings;
  const own = new Map<string, { directives: number[]; reads: string[] }>();
  for (const uri of uris) {
    for (const chunk of root.declarations(uri)?.arrays.chunks ?? []) {
      for (const store of declaredDirectivesOf(chunk)) {
        const name = strings[store.name];
        if (!name) continue;
        const entry = own.get(name) ?? { directives: [], reads: [] };
        entry.directives.push(...store.directives);
        entry.reads.push(...store.reads.flatMap((read) => (strings[read] ? [authoredPath(strings[read]!)] : [])));
        own.set(name, entry);
      }
    }
  }
  const directives = root.table.directives;
  const declared = new Map<string, CompiledDirective[]>();
  for (const name of own.keys()) {
    const indices = new Set<number>();
    const seen = new Set<string>();
    const visit = (store: string) => {
      const entry = own.get(store);
      if (!entry || seen.has(store)) return;
      seen.add(store);
      for (const index of entry.directives) indices.add(index);
      for (const read of entry.reads) visit(read);
    };
    visit(name);
    const found = [...indices].flatMap((index) => (directives[index] ? [directives[index]!] : []));
    if (found.length > 0) declared.set(name, found);
  }
  return declared;
};

class DisplayCallReader {
  private readonly stack: DisplayValue[] = [];
  private depth = 0;
  private directiveDepth = 0;
  private built = "";
  private builtShows = false;
  private unknown = false;
  private canResume = false;
  private result: boolean | undefined;

  read(op: number, aux: number, arg: number, text: string | undefined): boolean {
    if (this.depth > 0) {
      this.readInString(op, aux, text);
      return true;
    }
    switch (op) {
      case Op.BeginString:
        this.depth = 1;
        return true;
      case Op.Str:
        this.stack.push({ text, shows: textShows(text) });
        return true;
      case Op.Int:
      case Op.Const:
        this.stack.push({ shows: false });
        return true;
      case Op.MakeTable:
        return this.makeTable(arg);
      case Op.SetVar:
        this.canResume ||= this.stack.length === 1 && !this.stack[0]!.table;
        if (!this.canResume) break;
        this.stack.pop();
        return true;
      case Op.GetVar:
      case Op.JumpIfFalse:
        if (!this.canResume) break;
        return true;
      case Op.Jump:
        if (!this.canResume) break;
        this.stack.pop();
        return true;
      case Op.CallStd:
        if (text === "display") {
          this.result = this.displays(this.stack.at(-1));
          return !this.result;
        }
        break;
    }
    if (this.result !== undefined) return true;
    this.unknown = true;
    return false;
  }

  shows(): boolean {
    return this.unknown || (this.result ?? true);
  }

  private readInString(op: number, aux: number, text: string | undefined): void {
    if (op === Op.BeginString) {
      this.depth += 1;
    } else if (op === Op.EndString) {
      this.depth -= 1;
      if (this.depth === 0) {
        this.directiveDepth = 0;
        this.stack.push({ text: this.built, shows: this.builtShows });
        this.built = "";
        this.builtShows = false;
      }
    } else if (op === Op.Run && aux === RunKind.DirectiveOpen) {
      this.directiveDepth += 1;
    } else if (op === Op.Run && aux === RunKind.DirectiveClose) {
      if (this.directiveDepth > 0) this.directiveDepth -= 1;
    } else if (this.directiveDepth > 0) {
      return;
    } else if (op === Op.Str || op === Op.Text) {
      this.built += text ?? "";
      this.builtShows ||= textShows(text);
    } else if (op === Op.Out) {
      this.builtShows = true;
    } else if (op === Op.Run && aux === RunKind.Raw) {
      this.builtShows ||= textShows(text);
    }
  }

  private makeTable(pairs: number): boolean {
    if (this.stack.length < pairs * 2) {
      if (this.result !== undefined) {
        this.stack.splice(0, this.stack.length, { shows: false });
        return true;
      }
      this.unknown = true;
      return false;
    }
    const items = this.stack.splice(this.stack.length - pairs * 2);
    const table: [string | undefined, DisplayValue][] = [];
    for (let i = 0; i < items.length; i += 2) {
      table.push([items[i]!.text, items[i + 1]!]);
    }
    this.stack.push({ shows: false, table });
    return true;
  }

  private displays(value: DisplayValue | undefined): boolean {
    const table = value?.table;
    if (!table) {
      return true;
    }
    return table.some(
      ([key, entry]) =>
        (key === "text" && entry.shows) ||
        (key === "parts" &&
          (entry.table ?? []).some(([, part]) => !part.table && part.shows)),
    );
  }
}

const loopArm = (block: number): number => -1 - block;

interface CaptureWork {
  evaluated: number;
  reused: number;
}

interface CapturedFlow {
  readonly rows: readonly SequenceRow[];
  readonly bodies: ReadonlyMap<number, SequenceRow | undefined>;
  readonly stores: ReadonlyMap<string, readonly CompiledDirective[] | undefined>;
}

const sameStoreDirectives = (
  stores: ReadonlyMap<string, readonly CompiledDirective[] | undefined>,
  declared: ReadonlyMap<string, readonly CompiledDirective[]>,
): boolean => {
  for (const [name, directives] of stores) {
    const now = declared.get(name);
    if (now?.length !== directives?.length || now?.some((directive, index) => directive !== directives![index])) return false;
  }
  return true;
};

export interface CapturedProgramAssets {
  readonly root: ProgramRoot;
  readonly captures: Map<string, SceneAssetCapture>;
  readonly flows: ReadonlyMap<string, CapturedFlow>;
}

const sameArrays = (a: SequenceRow, b: SequenceRow): boolean =>
  a.arrays === b.arrays ||
  (a.arrays.chunks === b.arrays.chunks &&
    a.arrays.lineStarts === b.arrays.lineStarts);

const sameFlow = (
  root: ProgramRoot,
  rows: readonly SequenceRow[],
  captured: CapturedFlow,
): boolean => {
  const before = captured.rows;
  if (rows.length !== before.length) {
    return false;
  }
  const { uri } = rows[0]!;
  const shift = rows[0]!.firstLine - before[0]!.firstLine;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const was = before[i]!;
    if (
      row.uri !== uri ||
      was.uri !== uri ||
      row.firstLine - was.firstLine !== shift ||
      !sameArrays(row, was)
    ) {
      return false;
    }
  }
  for (const [id, was] of captured.bodies) {
    const row = root.sequence(id);
    if (
      row !== was &&
      (!row ||
        !was ||
        row.uri !== was.uri ||
        row.span !== was.span ||
        !sameArrays(row, was))
    ) {
      return false;
    }
  }
  return true;
};

export const captureProgramAssets = (
  root: ProgramRoot,
  texts?: CaptureWork,
  scannedTexts?: ScannedTexts,
  previous?: CapturedProgramAssets,
  scenes?: PassWork,
): CapturedProgramAssets => {
  const captures = new Map<string, SceneAssetCapture>();
  const flows = new Map<string, CapturedFlow>();
  const strings = root.table.strings;
  const symbols = root.table.symbols;
  const directives = root.table.directives;
  const known =
    previous &&
    previous.root.table.strings === strings &&
    previous.root.table.symbols === symbols &&
    previous.root.table.directives === directives
      ? previous
      : undefined;
  const flowOfName = (name: string | undefined): string | undefined => {
    if (name === undefined) {
      return undefined;
    }
    return name.split(".")[0] || undefined;
  };
  const scopes: [number, number][] = [];
  const scopeHere = (): { scope?: [number, number][] } =>
    scopes.length > 0 ? { scope: scopes.map(([decision, arm]) => [decision, arm]) } : {};
  const placeBeat = (
    capture: SceneAssetCapture,
    address: number,
    scanned: SceneBeat | undefined,
    repeats: boolean,
  ): SceneBeat | undefined => {
    if (!scanned) return undefined;
    Object.assign(scanned, scopeHere());
    const index = capture.beats.indexOf(scanned);
    const before = capture.beats[index - 1];
    if (before?.address === address) {
      capture.beats.splice(index, 1);
      mergeBeat(before, scanned, repeats);
      return before;
    }
    return scanned;
  };
  let bodies = new Map<number, SequenceRow | undefined>();
  let stores = new Map<string, readonly CompiledDirective[] | undefined>();
  const declaredByName = new Map<string, CompiledDirective[]>();
  const visitChunk = (chunk: ProgramChunk, capture: SceneAssetCapture) => {
    const id = chunkId(chunk);
    const words = codeWords(chunk);
    const visited = new Set<number>();
    const visitBody = (k: number) => {
      if (visited.has(k) || k < 0 || k >= blockCount(chunk)) {
        return;
      }
      visited.add(k);
      const body = root.body(chunk, k);
      bodies.set(blockField(chunk, k, B_SEQUENCE), body);
      if (body) {
        scopes.push([id, blockFlags(chunk, k) & BLOCK_LOOP ? loopArm(k) : k]);
        visitSequence(body, capture);
        scopes.pop();
      }
    };
    let beat = -1;
    let directed = false;
    let firstSegment = true;
    let lineBeat: SceneBeat | undefined;
    let shown = false;
    let call: DisplayCallReader | undefined;
    const finishLine = () => {
      if (call) {
        shown = call.shows();
        call = undefined;
      }
      if (beat >= 0 && shown) {
        const address = addressOf(id, beat);
        if (lineBeat?.address === address) {
          lineBeat.text = true;
        } else {
          capture.beats.push({ address, text: true, ...scopeHere() });
        }
      }
      lineBeat = undefined;
      shown = false;
    };
    for (let offset = 0; offset < words; offset += 2) {
      const word0 = chunk[HEADER_WORDS + offset]!;
      const arg = chunk[HEADER_WORDS + offset + 1]!;
      const op = opOf(word0);
      if (op === Op.LineStart) {
        finishLine();
        beat = offset;
        directed = false;
        firstSegment = true;
        call = new DisplayCallReader();
        continue;
      }
      if (call && !call.read(op, auxOf(word0), arg, strings[arg])) {
        shown = call.shows();
        call = undefined;
      }
      switch (op) {
        case Op.EnterBlock:
          visitBody(arg);
          break;
        case Op.EndString:
          if (directed) firstSegment = false;
          break;
        case Op.Run: {
          const kind = auxOf(word0);
          const directive = kind === RunKind.Directive ? directives[arg] : undefined;
          if (directive) {
            const address = addressOf(id, beat >= 0 ? beat : offset);
            const scanned = scanCompiledDirective(directive, address, capture, texts, scannedTexts);
            lineBeat = placeBeat(capture, address, scanned, firstSegment) ?? lineBeat;
            directed = true;
          } else if (kind === RunKind.ValueOpen && directed) {
            firstSegment = false;
          }
          break;
        }
        case Op.GetVar: {
          const read = authoredPath(strings[arg] ?? "");
          const declared = declaredByName.get(read);
          stores.set(read, declared);
          if (declared) {
            const address = addressOf(id, beat >= 0 ? beat : offset);
            for (const directive of declared) {
              const scanned = scanCompiledDirective(directive, address, capture, texts, scannedTexts);
              lineBeat = placeBeat(capture, address, scanned, false) ?? lineBeat;
            }
          }
          break;
        }
        case Op.JumpSym: {
          const target = flowOfName(symbols[arg]);
          if (target) {
            capture.edges.push({ target, call: false, ...scopeHere() });
          }
          break;
        }
        case Op.Call: {
          const target = flowOfName(symbols[arg]);
          if (target) {
            capture.edges.push({
              target,
              call: !(flagsOf(word0) & CALL_TUNNEL),
              ...scopeHere(),
            });
          }
          break;
        }
        case Op.CallVar: {
          const variable = authoredPath(strings[arg] ?? "");
          if (flagsOf(word0) & CALL_TUNNEL) {
            capture.dynamic = true;
          } else if (variable && !variable.startsWith("$")) {
            capture.edges.push({ target: variable, call: true });
          }
          break;
        }
        case Op.JumpVar:
          capture.dynamic = true;
          break;
      }
    }
    finishLine();
    for (let k = 0; k < blockCount(chunk); k += 1) {
      visitBody(k);
    }
  };
  const visitSequence = (row: SequenceRow, capture: SceneAssetCapture) => {
    for (const chunk of row.arrays.chunks) {
      visitChunk(chunk, capture);
    }
  };
  const rowsByFlow = new Map<string, SequenceRow[]>();
  const uris = new Set<string>();
  for (const row of root.flowSequences()) {
    uris.add(row.uri);
  }
  for (const [name, list] of declaredDirectives(root, root.parts.declarations.keys())) declaredByName.set(name, list);
  for (const uri of uris) {
    for (const row of root.flows(uri)) {
      let symbol = row.flow;
      if (row.kind === SymbolKind.Branch) {
        const scene = root.parentOf(symbol);
        if (scene >= 0) {
          symbol = scene;
        }
      }
      const name = flowOfName(symbols[symbol]);
      if (name === undefined) {
        continue;
      }
      const rows = rowsByFlow.get(name);
      if (rows) {
        rows.push(row);
      } else {
        rowsByFlow.set(name, [row]);
      }
    }
  }
  const scripts = new Map<string, number>();
  for (const [name, rows] of rowsByFlow) {
    const captured = known?.flows.get(name);
    if (captured && sameFlow(root, rows, captured) && sameStoreDirectives(captured.stores, declaredByName)) {
      const capture = known!.captures.get(name)!;
      captures.set(name, capture);
      flows.set(name, { rows, bodies: captured.bodies, stores: captured.stores });
      if (capture.beats.length > 0 && !scripts.has(rows[0]!.uri)) {
        scripts.set(rows[0]!.uri, scripts.size);
      }
      if (scenes) {
        scenes.reused += 1;
      }
      continue;
    }
    const capture = createSceneAssetCapture();
    bodies = new Map();
    stores = new Map();
    for (const row of rows) {
      visitSequence(row, capture);
    }
    captures.set(name, capture);
    flows.set(name, { rows, bodies, stores });
    if (scenes) {
      evaluatedIn(scenes, rows[0]!.uri);
    }
    const keys = new Map<SceneBeat, [number, number, number]>();
    for (const beat of capture.beats) {
      const at = root.locationOf(beat.address);
      if (at && !scripts.has(at.uri)) {
        scripts.set(at.uri, scripts.size);
      }
      keys.set(
        beat,
        at
          ? [scripts.get(at.uri)!, at.startLine, at.startColumn]
          : [Number.MAX_SAFE_INTEGER, 0, 0],
      );
    }
    capture.beats.sort((a, b) => {
      const ka = keys.get(a)!;
      const kb = keys.get(b)!;
      return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
    });
  }
  return { root, captures, flows };
};
