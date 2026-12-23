/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { type GrammarToken, type ParserAction } from "../../core";
import { type TokenizerResume } from "../../grammar/classes/ResumableTokenizer";

import { search } from "../utils/search";
import { Chunk, type Shift, UNSHIFTED } from "./Chunk";

export interface RebasedChunk {
  chunk: Chunk;
  start: number;
  shift: Readonly<Shift>;
}

export class Packet {
  chunks: Chunk[] = [];

  scopes?: ParserAction;

  protected pendingSplits: { at: number; resume: TokenizerResume }[] = [];

  protected heldPureSplitAt = -1;

  constructor(chunks?: Chunk[]) {
    if (chunks) {
      this.chunks = chunks;
    }
  }

  scheduleSplit(at: number, resume: TokenizerResume) {
    this.pendingSplits.push({ at, resume });
  }

  clearScheduledSplit() {
    this.pendingSplits.length = 0;
  }

  scheduledSplits(): { at: number; resume: TokenizerResume }[] {
    return this.pendingSplits.slice();
  }

  restoreScheduledSplits(splits: { at: number; resume: TokenizerResume }[]) {
    this.pendingSplits = splits.slice();
  }

  get first() {
    if (!this.chunks.length) {
      return null;
    }
    return this.chunks[0] ?? null;
  }

  get last() {
    if (!this.chunks.length) {
      return null;
    }
    return this.chunks[this.chunks.length - 1] ?? null;
  }

  get compilerNodeCount() {
    return this.last?.compilerNodeCount;
  }

  get compilerReusedCount() {
    return this.last?.compilerReusedCount;
  }

  get compilerMaxTreeBufferLength() {
    return this.last?.compilerMaxTreeBufferLength;
  }

  get(index: number): Chunk | null {
    return this.chunks[index] ?? null;
  }

  add(token: GrammarToken) {
    const [, from] = token;

    let current = this.chunks[this.chunks.length - 1];

    let newChunk = false;

    while (
      this.pendingSplits.length > 1 &&
      from >= this.pendingSplits[1]!.at
    ) {
      this.pendingSplits.shift();
    }
    if (this.pendingSplits.length > 0 && from >= this.pendingSplits[0]!.at) {
      const { at, resume } = this.pendingSplits.shift()!;
      if (current && !current.endsPure && current.from < at && current.to <= at) {
        const previous = this.chunks[this.chunks.length - 1]!;
        current = new Chunk(at, true);
        this.open(current);
        current.inheritFrom(previous);
        current.attachResume(resume);
        current.spliceSafe = spliceStateAccountsForSeeds(resume, current);
        newChunk = true;
      }
    }

    if (!current || current.endsPure) {
      current = new Chunk(from);
      this.open(current);
      newChunk = true;
    }

    current.add(token);

    if (current.endsPure && current.to !== this.heldPureSplitAt) {
      const splitAt = current.to;
      current = new Chunk(splitAt, true);
      this.open(current);
    }

    return newChunk;
  }

  holdPureSplitAt(at: number) {
    this.heldPureSplitAt = at;
  }

  private searchCmp = ({ from: pos }: Chunk, target: number) =>
    pos === target || pos - target;

  findBehindSplitPoint(editedFrom: number) {
    const result = search(this.chunks, editedFrom, this.searchCmp, {
      precise: false,
    });

    if (!result || !this.chunks[result.index]) {
      return { chunk: null, index: 0 };
    }

    let index = result.index;
    let chunk = this.chunks[index];

    while (chunk) {
      index = index - 1;
      chunk = this.chunks[index];
      if (chunk && chunk.isSplitPoint && chunk.from < editedFrom) {
        return { chunk, index };
      }
    }

    return { chunk: null, index: 0 };
  }

  findAheadSplitPoint(editedTo: number) {
    const result = search(this.chunks, editedTo, this.searchCmp, {
      precise: false,
    });

    if (!result || !this.chunks[result.index]) {
      return { chunk: null, index: null };
    }

    let index = result.index;
    let chunk = this.chunks[index];

    while (chunk) {
      if (
        chunk &&
        chunk.isSplitPoint &&
        (chunk.startsPure || (chunk.spliceSafe && chunk.resume)) &&
        chunk.from > editedTo
      ) {
        return { chunk, index };
      }
      index = index + 1;
      chunk = this.chunks[index];
    }

    return { chunk: null, index: null };
  }

  split(index: number) {
    if (!this.get(index)) {
      throw new Error(`Tried to split packet on invalid index: ${index}`);
    }

    let left: Packet;
    let right: Packet;

    if (this.chunks.length <= 1) {
      left = new Packet(this.chunks.slice(0));
      right = new Packet([]);
    } else {
      left = new Packet(this.chunks.slice(0, index));
      right = new Packet(this.chunks.slice(index));
    }

    return { left, right };
  }

  slide(
    offset: number,
    shift: Shift,
    behind: readonly Chunk[],
    rebased?: RebasedChunk[],
  ) {
    if (!offset) {
      return;
    }
    for (let i = behind.length - 1; i >= 0 && behind[i]!.shift === shift; i--) {
      Packet.rebase(behind[i]!, UNSHIFTED, rebased);
    }
    const chunks = this.chunks;
    for (let i = 0; i < chunks.length && chunks[i]!.shift !== shift; i++) {
      Packet.rebase(chunks[i]!, shift, rebased);
    }
    shift.delta += offset;
  }

  private static rebase(
    chunk: Chunk,
    shift: Readonly<Shift>,
    rebased: RebasedChunk[] | undefined,
  ) {
    rebased?.push({ chunk, start: chunk.start, shift: chunk.shift });
    chunk.rebase(shift);
  }

  private open(chunk: Chunk) {
    const previous = this.chunks[this.chunks.length - 1];
    if (previous) {
      chunk.rebase(previous.shift);
    }
    this.chunks.push(chunk);
  }

  append(right: Packet) {
    for (const c of right.chunks) {
      this.chunks.push(c);
    }
    return this;
  }
}

function spliceStateAccountsForSeeds(
  resume: TokenizerResume,
  chunk: Chunk,
): boolean {
  const seeds = chunk.entrySeeds;
  if (!seeds) {
    return false;
  }
  const derived: number[] = [];
  for (let i = 0; i < resume.frames.length; i++) {
    const f = resume.frames[i]!;
    if (f.wrapperNodes) {
      for (const w of f.wrapperNodes) {
        derived.push(w);
      }
    }
    derived.push(
      f.rule.nameTemplate === undefined
        ? f.rule.node.typeIndex
        : f.rule.nodeFor(resume.stack[i]!.beginCaptures).typeIndex,
    );
    if (f.contentOpened) {
      derived.push(f.contentNodeIndex);
    }
  }
  if (derived.length !== seeds.ids.length) {
    return false;
  }
  for (let i = 0; i < derived.length; i++) {
    if (derived[i] !== seeds.ids[i]) {
      return false;
    }
  }
  return true;
}
