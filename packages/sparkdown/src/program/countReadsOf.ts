import {
  BLOCK_LOOP,
  B_BREAK,
  B_RESUME,
  HEADER_WORDS,
  blockCount,
  blockField,
  blockFlags,
  codeWords,
  type ProgramChunk,
} from "./ProgramChunk";
import {
  CALL_TUNNEL,
  CHOICE_ONCE,
  Op,
  flagsOf,
  opOf,
} from "./ProgramInstructions";

export interface CountRead {
  readonly offset: number;
  readonly symbol: number;
}

export interface FlowJump {
  readonly offset: number;
  readonly symbol: number;
  readonly returns: boolean;
}

export interface CountReads {
  readonly reads: readonly CountRead[];
  readonly jumps: readonly FlowJump[];
  readonly unknown: readonly number[];
  readonly enters: ReadonlyMap<number, number>;
  readonly backward: readonly { readonly from: number; readonly to: number }[];
}

const wordAt = (chunk: ProgramChunk, offset: number): number =>
  chunk[HEADER_WORDS + offset] ?? 0;

const argAt = (chunk: ProgramChunk, offset: number): number =>
  wordAt(chunk, offset + 1) | 0;

const targetOf = (chunk: ProgramChunk, offset: number): number =>
  offset + 2 + argAt(chunk, offset);

const targetsOf = (
  chunk: ProgramChunk,
  offset: number,
  op: number,
): readonly number[] => {
  switch (op) {
    case Op.Jump:
    case Op.JumpIfFalse:
    case Op.JumpIfKeep:
    case Op.Thread:
    case Op.Choice:
      return [targetOf(chunk, offset)];
    case Op.EnterBlock: {
      const block = argAt(chunk, offset);
      const resume = blockField(chunk, block, B_RESUME);
      return blockFlags(chunk, block) & BLOCK_LOOP
        ? [resume, blockField(chunk, block, B_BREAK)]
        : [resume];
    }
    default:
      return [];
  }
};

const jumpsToValue = (op: number, flags: number, before: number): boolean => {
  switch (op) {
    case Op.JumpVar:
      return true;
    case Op.CallVar:
      return (flags & CALL_TUNNEL) !== 0;
    case Op.TunnelReturn:
      return before !== Op.Sym && before !== Op.Const;
    default:
      return false;
  }
};

const known = new WeakMap<ProgramChunk, CountReads>();

const countReadsIn = (chunk: ProgramChunk): CountReads => {
  const reads: CountRead[] = [];
  const jumps: FlowJump[] = [];
  const unknown: number[] = [];
  const enters = new Map<number, number>();
  const backward: { from: number; to: number }[] = [];
  const words = codeWords(chunk);
  const landings = new Set<number>();
  let before = -1;
  for (let offset = 0; offset < words; offset += 2) {
    const word = wordAt(chunk, offset);
    const op = opOf(word);
    const flags = flagsOf(word);
    const symbol = argAt(chunk, offset);
    switch (op) {
      case Op.Choice:
        if (flags & CHOICE_ONCE) {
          reads.push({ offset, symbol: argAt(chunk, targetOf(chunk, offset)) });
        }
        break;
      case Op.GetCount:
      case Op.VisitIndex:
        reads.push({ offset, symbol });
        break;
      case Op.CountOf:
        if (before === Op.Sym && !landings.has(offset)) {
          reads.push({ offset, symbol: argAt(chunk, offset - 2) });
        } else {
          unknown.push(offset);
        }
        break;
      case Op.Sym:
        if (opOf(wordAt(chunk, offset + 2)) !== Op.CountOf) {
          jumps.push({ offset, symbol, returns: false });
        }
        break;
      case Op.JumpSym:
        jumps.push({ offset, symbol, returns: before === Op.Thread });
        break;
      case Op.Call:
        if (flags & CALL_TUNNEL) {
          jumps.push({ offset, symbol, returns: true });
        }
        break;
      case Op.EnterBlock:
        if (symbol < blockCount(chunk) && !enters.has(symbol)) {
          enters.set(symbol, offset);
        }
        break;
    }
    if (jumpsToValue(op, flags, landings.has(offset) ? -1 : before)) {
      unknown.push(offset);
    }
    for (const to of targetsOf(chunk, offset, op)) {
      landings.add(to);
      if (to >= 0 && to <= offset) {
        backward.push({ from: offset, to });
      }
    }
    before = op;
  }
  return { reads, jumps, unknown, enters, backward };
};

export const countReadsOf = (chunk: ProgramChunk): CountReads => {
  let found = known.get(chunk);
  if (!found) {
    found = countReadsIn(chunk);
    known.set(chunk, found);
  }
  return found;
};

export const earliestReachedFrom = (
  { backward }: CountReads,
  offset: number,
): number => {
  let earliest = offset;
  for (let changed = true; changed; ) {
    changed = false;
    for (const { from, to } of backward) {
      if (from >= earliest && to < earliest) {
        earliest = to;
        changed = true;
      }
    }
  }
  return earliest;
};
