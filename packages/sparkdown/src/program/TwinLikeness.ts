import type { StatementSource } from "./ChunkStore";
import { chunkId, type ProgramChunk } from "./ProgramChunk";

export interface AlignmentNesting {
  owner(statement: StatementSource): StatementSource | undefined;
  oldOwner(chunk: ProgramChunk): ProgramChunk | undefined;
  oldLine?(chunk: ProgramChunk): number;
  oldBodies?(chunk: ProgramChunk): (readonly ProgramChunk[])[];
  oldSyntax?(chunk: ProgramChunk): string | undefined;
  placed?(block: object): ProgramChunk | undefined;
}

export interface TwinLook {
  shape: number[];
  inside: number[];
  around: number[];
}

interface KeptChunks {
  listed: Set<StatementSource>;
  listedOld: Set<ProgramChunk>;
  of: Map<StatementSource, ProgramChunk>;
  all: Set<ProgramChunk>;
}

export class TwinLikeness {
  private _keptChunks: KeptChunks | undefined;
  private readonly _contents = new Map<string, number>();
  private readonly _newContents = new Map<StatementSource, number>();
  private readonly _oldContents = new Map<ProgramChunk, number>();

  constructor(
    private readonly _statements: readonly StatementSource[],
    private readonly _old: readonly ProgramChunk[],
    private readonly _kept: readonly (ProgramChunk | undefined)[],
    private readonly _nesting: AlignmentNesting,
  ) {}

  ofNew(statement: StatementSource): TwinLook {
    return {
      shape: (statement.bodies ?? []).map((body) => body.statements.length),
      inside: this.newBodies(statement).flat(),
      around: this.newAround(statement),
    };
  }

  ofOld(chunk: ProgramChunk): TwinLook {
    return {
      shape: this.oldBodies(chunk).map((body) => body.length),
      inside: this.oldBodies(chunk).flat(),
      around: this.oldAround(chunk),
    };
  }

  private keptChunks(): KeptChunks {
    if (!this._keptChunks) {
      const of = new Map<StatementSource, ProgramChunk>();
      this._kept.forEach((chunk, i) => {
        if (chunk) {
          of.set(this._statements[i]!, chunk);
        }
      });
      this._keptChunks = {
        listed: new Set(this._statements),
        listedOld: new Set(this._old),
        of,
        all: new Set(of.values()),
      };
    }
    return this._keptChunks;
  }

  private contentOf(key: string): number {
    let content = this._contents.get(key);
    if (content === undefined) {
      content = this._contents.size;
      this._contents.set(key, content);
    }
    return content;
  }

  private chunkContent(chunk: ProgramChunk): number {
    return this.contentOf(`${chunkId(chunk)}`);
  }

  private newContent(statement: StatementSource): number {
    let content = this._newContents.get(statement);
    if (content === undefined) {
      const chunk = this.keptChunks().of.get(statement);
      content = chunk
        ? this.chunkContent(chunk)
        : this.contentOf(
            JSON.stringify([statement.syntax(), this.newBodies(statement)]),
          );
      this._newContents.set(statement, content);
    }
    return content;
  }

  private newBodies(statement: StatementSource): number[][] {
    return (statement.bodies ?? []).map((body) =>
      body.statements.map((inner) => this.newContent(inner)),
    );
  }

  private oldContent(chunk: ProgramChunk): number {
    let content = this._oldContents.get(chunk);
    if (content === undefined) {
      content = this.keptChunks().all.has(chunk)
        ? this.chunkContent(chunk)
        : this.contentOf(
            JSON.stringify([
              this._nesting.oldSyntax?.(chunk) ?? null,
              this.oldBodies(chunk),
            ]),
          );
      this._oldContents.set(chunk, content);
    }
    return content;
  }

  private oldBodies(chunk: ProgramChunk): number[][] {
    return (this._nesting.oldBodies?.(chunk) ?? []).map((body) =>
      body.map((inner) => this.oldContent(inner)),
    );
  }

  private newAround(statement: StatementSource): number[] {
    const { listed, of } = this.keptChunks();
    const around: number[] = [];
    let at = this._nesting.owner(statement);
    while (at && listed.has(at) && !of.has(at)) {
      around.push(this.newContent(at));
      at = this._nesting.owner(at);
    }
    if (at) {
      const chunk = of.get(at) ?? this._nesting.placed?.(at.block);
      around.push(chunk ? this.chunkContent(chunk) : -1);
    }
    return around;
  }

  private oldAround(chunk: ProgramChunk): number[] {
    const { listedOld, all } = this.keptChunks();
    const around: number[] = [];
    let at = this._nesting.oldOwner(chunk);
    while (at && listedOld.has(at) && !all.has(at)) {
      around.push(this.oldContent(at));
      at = this._nesting.oldOwner(at);
    }
    if (at) {
      around.push(this.chunkContent(at));
    }
    return around;
  }
}

export const unlikeness = (twin: TwinLook, chunk: TwinLook): number => {
  if (!sameNumbers(twin.shape, chunk.shape)) {
    return 1;
  }
  return sameNumbers(twin.inside, chunk.inside)
    ? 1 / (4 + 4 * sharedStart(twin.around, chunk.around))
    : 1 / 2;
};

export const sameNumbers = (
  a: readonly number[],
  b: readonly number[],
): boolean => a.length === b.length && a.every((n, i) => n === b[i]);

const sharedStart = (a: readonly number[], b: readonly number[]): number => {
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) {
    shared += 1;
  }
  return shared;
};
