import {
  B_SEQUENCE,
  blockCount,
  blockField,
  chunkId,
  type ProgramChunk,
} from "./ProgramChunk";
import type { ProgramRoot } from "./ProgramRoot";

export interface NamedPart {
  readonly fingerprint: string;
  readonly symbol: number;
}

export type AlternatorsOf = (chunk: ProgramChunk) => readonly NamedPart[];

interface NamedAlternator {
  readonly flow: string;
  readonly fingerprint: string;
  readonly chunk: ProgramChunk;
}

const sharedName = ({ flow, fingerprint }: NamedAlternator): string =>
  `${flow}:${fingerprint}`;

const nameAt = (place: number, { flow, fingerprint }: NamedAlternator): string =>
  place === 0 ? `${flow}:${fingerprint}` : `${flow}#${place + 1}:${fingerprint}`;

const compareNumbers = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    if (a[i] !== b[i]) {
      return a[i]! - b[i]!;
    }
  }
  return a.length - b.length;
};

export class AlternatorNames {
  protected _touched = new Set<string>();

  constructor(
    protected readonly _partsOf: AlternatorsOf,
    protected readonly _alternators = new Map<number, NamedAlternator>(),
  ) {}

  fork(): AlternatorNames {
    return new AlternatorNames(this._partsOf, new Map(this._alternators));
  }

  drop(chunk: ProgramChunk): void {
    for (const { symbol } of this._partsOf(chunk)) {
      const held = this._alternators.get(symbol);
      if (held?.chunk === chunk) {
        this._touched.add(sharedName(held));
        this._alternators.delete(symbol);
      }
    }
  }

  place(chunk: ProgramChunk, flow: string): void {
    for (const { symbol, fingerprint } of this._partsOf(chunk)) {
      const held = this._alternators.get(symbol);
      if (held) {
        this._touched.add(sharedName(held));
      }
      const named = { flow, fingerprint, chunk };
      this._alternators.set(symbol, named);
      this._touched.add(sharedName(named));
    }
  }

  reorder(root: ProgramRoot, moved: Iterable<ProgramChunk>): void {
    const seen = new Set<ProgramChunk>();
    const visit = (chunk: ProgramChunk) => {
      if (seen.has(chunk)) {
        return;
      }
      seen.add(chunk);
      for (const { symbol } of this._partsOf(chunk)) {
        const held = this._alternators.get(symbol);
        if (held) {
          this._touched.add(sharedName(held));
        }
      }
      for (let k = 0; k < blockCount(chunk); k += 1) {
        root.sequence(blockField(chunk, k, B_SEQUENCE))?.arrays.chunks.forEach(visit);
      }
    };
    for (const chunk of moved) {
      visit(chunk);
    }
  }

  reorderFlow(flow: string): void {
    for (const held of this._alternators.values()) {
      if (held.flow === flow) {
        this._touched.add(sharedName(held));
      }
    }
  }

  settle(root: ProgramRoot, labels: Map<number, string>): void {
    if (this._touched.size === 0) {
      return;
    }
    const equals = new Map<string, number[]>();
    for (const [symbol, held] of this._alternators) {
      const shared = sharedName(held);
      if (this._touched.has(shared)) {
        const symbols = equals.get(shared);
        if (symbols) {
          symbols.push(symbol);
        } else {
          equals.set(shared, [symbol]);
        }
      }
    }
    this._touched.clear();
    const scripts = root.declarationSequences().map((row) => row.id);
    for (const symbols of equals.values()) {
      const ordered =
        symbols.length === 1
          ? symbols
          : symbols
              .map((symbol) => ({ symbol, path: this.pathOf(root, scripts, symbol) }))
              .sort((a, b) => compareNumbers(a.path, b.path))
              .map(({ symbol }) => symbol);
      ordered.forEach((symbol, place) =>
        labels.set(symbol, nameAt(place, this._alternators.get(symbol)!)),
      );
    }
  }

  protected pathOf(
    root: ProgramRoot,
    scripts: readonly number[],
    symbol: number,
  ): number[] {
    const { chunk } = this._alternators.get(symbol)!;
    const part = this._partsOf(chunk).findIndex((own) => own.symbol === symbol);
    const inward = [part, -1];
    let at = root.position(chunkId(chunk));
    while (at) {
      const { sequence, entry } = at;
      inward.push(entry, sequence.owner < 0 ? scripts.indexOf(sequence.id) : sequence.block);
      at = root.ownerOf(sequence);
    }
    return inward.reverse();
  }
}
