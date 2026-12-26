import {
  HEADER_WORDS,
  addressOf,
  chunkOfAddress,
  codeWords,
  offsetOfAddress,
  type ProgramChunk,
} from "./ProgramChunk";
import {
  CHOICE_DECISION,
  CHOICE_ONCE,
  DONE_HOLD,
  JUMP_DECISION,
  JUMP_LUAU,
  Op,
  flagsOf,
  opOf,
} from "./ProgramInstructions";
import type { ProgramRoot } from "./ProgramRoot";

export interface OptionGates {
  readonly once: boolean;
  readonly verdicts: ReadonlyMap<number, boolean>;
}

const LEAVES: ReadonlySet<number> = new Set([
  Op.Done,
  Op.End,
  Op.Leave,
  Op.Return,
  Op.JumpSym,
  Op.JumpVar,
  Op.TunnelReturn,
]);

const wordAt = (chunk: ProgramChunk, offset: number): number =>
  chunk[HEADER_WORDS + offset]!;

const targetOf = (chunk: ProgramChunk, offset: number): number =>
  offset + 2 + (chunk[HEADER_WORDS + offset + 1]! | 0);

const nextOffsets = (chunk: ProgramChunk, offset: number): readonly number[] => {
  const op = opOf(wordAt(chunk, offset));
  if (LEAVES.has(op)) {
    return [];
  }
  if (op === Op.Jump) {
    return [targetOf(chunk, offset)];
  }
  return op === Op.JumpIfFalse || op === Op.JumpIfKeep
    ? [offset + 2, targetOf(chunk, offset)]
    : [offset + 2];
};

const isStoryTest = (word: number): boolean =>
  opOf(word) === Op.JumpIfFalse &&
  (flagsOf(word) & (JUMP_DECISION | JUMP_LUAU)) === JUMP_DECISION;

const isMenu = (word: number): boolean =>
  opOf(word) === Op.Done && (flagsOf(word) & DONE_HOLD) !== 0;

const leadingTo = (chunk: ProgramChunk, option: number): Uint8Array => {
  const leads = new Uint8Array(option + 2);
  leads[option] = 1;
  for (let offset = option - 2; offset >= 0; offset -= 2) {
    if (
      nextOffsets(chunk, offset).some(
        (next) => next > offset && next <= option && leads[next] === 1,
      )
    ) {
      leads[offset] = 1;
    }
  }
  return leads;
};

const reachedFrom = (
  chunk: ProgramChunk,
  from: number,
  avoiding: number,
): Set<number> => {
  const words = codeWords(chunk);
  const reached = new Set<number>();
  const open = [from];
  while (open.length > 0) {
    const offset = open.pop()!;
    if (offset === avoiding || offset < 0 || offset >= words || reached.has(offset)) {
      continue;
    }
    reached.add(offset);
    open.push(...nextOffsets(chunk, offset));
  }
  return reached;
};

const menusIn = (chunk: ProgramChunk, reached: ReadonlySet<number>): number[] =>
  [...reached].filter((offset) => isMenu(wordAt(chunk, offset)));

export const optionGatesOf = (root: ProgramRoot, option: number): OptionGates => {
  const id = chunkOfAddress(option);
  const at = root.position(id);
  const chunk = at?.sequence.arrays.chunks[at.entry];
  const verdicts = new Map<number, boolean>();
  if (!chunk) {
    return { once: false, verdicts };
  }
  const own = offsetOfAddress(option);
  const flags = flagsOf(wordAt(chunk, own));
  const leads = leadingTo(chunk, own);
  let menus: ReadonlySet<number> | undefined;
  for (let offset = 0; offset < own; offset += 2) {
    if (!leads[offset] || !isStoryTest(wordAt(chunk, offset))) {
      continue;
    }
    const target = targetOf(chunk, offset);
    const holds = leads[offset + 2] === 1;
    const skips = target > offset && target <= own && leads[target] === 1;
    if (holds === skips) {
      continue;
    }
    const without = reachedFrom(chunk, holds ? target : offset + 2, offset);
    if (without.has(own)) {
      continue;
    }
    menus ??= new Set(menusIn(chunk, reachedFrom(chunk, own, -1)));
    if (menusIn(chunk, without).some((menu) => menus!.has(menu))) {
      verdicts.set(addressOf(id, offset), holds);
    }
  }
  if (flags & CHOICE_DECISION) {
    verdicts.set(option, true);
  }
  return { once: (flags & CHOICE_ONCE) !== 0, verdicts };
};
