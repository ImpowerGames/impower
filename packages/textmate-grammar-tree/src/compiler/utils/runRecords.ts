import { Tree, TreeBuffer } from "@lezer/common";
import { SpecialRecord } from "../enums/SpecialRecord";
import type { IReusedRecords } from "../types/IReusedRecords";

interface BuiltBuffer {
  start: number;
  count: number;
  from: number;
  buffer: TreeBuffer;
}

export interface RunRecords {
  records: number[];
  reused: TreeBuffer[];
}

function builtBuffers(
  tree: Tree,
  from: number,
  start: number,
  into: BuiltBuffer[],
): number {
  let at = start;
  for (let i = 0; i < tree.children.length; i++) {
    const child = tree.children[i]!;
    const childFrom = from + tree.positions[i]!;
    if (child instanceof TreeBuffer) {
      const count = child.buffer.length / 4;
      into.push({ start: at, count, from: childFrom, buffer: child });
      at += count;
    } else {
      at = builtBuffers(child, childFrom, at, into) + 1;
    }
  }
  return at;
}

function unchangedBuffers(run: IReusedRecords, maxBufferLength: number): BuiltBuffer[] {
  const previous = run.previous;
  if (!previous?.tree || previous.maxBufferLength !== maxBufferLength) {
    return [];
  }
  const count = run.members.length;
  const previousCount = previous.members.length;
  const shared = Math.min(count, previousCount);
  const same = (i: number, j: number, shift: number) =>
    run.members[i] === previous.members[j] &&
    run.contents[i] === previous.contents[j] &&
    run.offsets[i] === previous.offsets[j]! + shift;
  let head = 0;
  while (head < shared && same(head, head, 0)) {
    head++;
  }
  const shift = run.length - previous.length;
  let tail = 0;
  while (
    tail < shared - head &&
    same(count - 1 - tail, previousCount - 1 - tail, shift)
  ) {
    tail++;
  }
  const headEnd = previous.starts[head]!;
  const tailStart = previous.starts[previousCount - tail]!;
  const recordShift = run.starts[count]! - previous.starts[previousCount]!;
  const built: BuiltBuffer[] = [];
  builtBuffers(previous.tree, 0, 0, built);
  const before = built.filter((b) => b.start + b.count <= headEnd);
  const tailFrom = previous.offsets[previousCount - tail] ?? Infinity;
  const after = built.filter(
    (b) => b.start >= Math.max(tailStart, headEnd) && b.from >= tailFrom,
  );
  const small = (b: BuiltBuffer | undefined) => !!b && b.buffer.length * 2 < maxBufferLength;
  if (small(before[before.length - 1])) {
    before.pop();
  }
  if (small(after[0])) {
    after.shift();
  }
  for (const b of after) {
    b.start += recordShift;
    b.from += shift;
  }
  return before.concat(after);
}

function floorIndex(values: ArrayLike<number>, target: number, length: number): number {
  let low = 0;
  let high = length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (values[mid]! <= target) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

function assemble(run: IReusedRecords, kept: readonly BuiltBuffer[]): RunRecords | undefined {
  const { members, starts, offsets } = run;
  const records: number[] = [];
  const reused: TreeBuffer[] = [];
  const segmentStarts: number[] = [];
  const segmentRecords: number[] = [];
  const total = starts[members.length]!;
  let at = 0;
  for (let k = 0; k <= kept.length; k++) {
    const buffer = kept[k];
    const end = buffer ? buffer.start : total;
    if (at < end) {
      const segmentStart = at;
      const segmentRecord = records.length / 4;
      segmentStarts.push(segmentStart);
      segmentRecords.push(segmentRecord);
      let m = floorIndex(starts, at, members.length);
      while (at < end) {
        const compiled = members[m]!.compiled;
        const base = offsets[m]!;
        const memberStart = starts[m]!;
        const memberEnd = Math.min(end, starts[m + 1]!);
        for (; at < memberEnd; at++) {
          const j = (at - memberStart) * 4;
          const first = at + 1 - compiled[j + 3]! / 4;
          let firstRecord = segmentRecord + first - segmentStart;
          if (first < segmentStart) {
            const segment = floorIndex(segmentStarts, first, segmentStarts.length);
            const into = first - segmentStarts[segment]!;
            if (into > 0 && records[segmentRecords[segment]! * 4 + 3] === SpecialRecord.Reuse) {
              return undefined;
            }
            firstRecord = segmentRecords[segment]! + into;
          }
          records.push(
            compiled[j]!,
            compiled[j + 1]! + base,
            compiled[j + 2]! + base,
            (records.length / 4 - firstRecord) * 4 + 4,
          );
        }
        m++;
      }
    }
    if (buffer) {
      segmentStarts.push(buffer.start);
      segmentRecords.push(records.length / 4);
      records.push(
        reused.length,
        buffer.from,
        buffer.from + buffer.buffer.length,
        SpecialRecord.Reuse,
      );
      reused.push(buffer.buffer);
      at = buffer.start + buffer.count;
    }
  }
  return { records, reused };
}

export function runRecords(run: IReusedRecords, maxBufferLength: number): RunRecords {
  return assemble(run, unchangedBuffers(run, maxBufferLength)) ?? assemble(run, [])!;
}
