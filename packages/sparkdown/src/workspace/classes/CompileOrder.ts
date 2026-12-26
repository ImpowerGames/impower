import type { CompileProgramResult } from "../../compiler/messages/compilationMessages";
import type { SparkProgram } from "../../compiler/types/programTypes";

export class Overtaken {
  constructor(readonly order: number) {}
}

export type CompileAnswer = SparkProgram | undefined | Overtaken;

export interface StartedCompile {
  readonly uri: string;
  readonly root: string;
  readonly since: number;
  readonly versions: ReadonlyMap<string, number>;
  readonly filesRevision: number;
  readonly removed: Set<string>;
  document: string;
  order: number;
}

export class CompileOrder {
  readonly sentFilesRevisions = new WeakMap<
    CompileProgramResult,
    number | undefined
  >();

  private readonly started = new Set<StartedCompile>();
  private readonly accepted = new Map<string, number>();
  private readonly waiting = new Map<
    string,
    ((answer: CompileAnswer) => void)[]
  >();
  private settling: (() => void)[] = [];
  private _latest = 0;

  get latest(): number {
    return this._latest;
  }

  get running(): number {
    return this.started.size;
  }

  start(
    uri: string,
    root: string,
    versions: ReadonlyMap<string, number>,
    filesRevision: number,
  ): StartedCompile {
    const order = ++this._latest;
    const compile: StartedCompile = {
      uri,
      root,
      since: order,
      versions: new Map(versions),
      filesRevision,
      removed: new Set(),
      document: root,
      order,
    };
    this.started.add(compile);
    return compile;
  }

  startStandalone(compile: StartedCompile): void {
    this.release(compile, [compile.document], new Overtaken(compile.since));
    compile.document = compile.uri;
    compile.order = ++this._latest;
  }

  removeScript(uri: string): void {
    for (const { removed } of this.started) {
      removed.add(uri);
    }
  }

  acceptedAfter(document: string, order: number): boolean {
    return (this.accepted.get(document) ?? 0) > order;
  }

  overtaken({ document, order }: StartedCompile): boolean {
    return (
      this.acceptedAfter(document, order) ||
      this.some((other) => other.document === document && other.order > order)
    );
  }

  accept(compile: StartedCompile, result: CompileProgramResult): boolean {
    const { document, removed, order } = compile;
    const scripts = Object.keys(result.program?.scripts ?? {});
    if (
      this.overtaken(compile) ||
      [document, ...scripts].some((uri) => removed.has(uri))
    ) {
      return false;
    }
    this.accepted.set(document, order);
    return true;
  }

  compilingVersion(uri: string): number | undefined {
    let newest: StartedCompile | undefined;
    for (const compile of this.usable) {
      if (
        compile.uri === uri &&
        !this.outdated(compile) &&
        compile.order > (newest?.order ?? 0)
      ) {
        newest = compile;
      }
    }
    return newest?.versions.get(uri);
  }

  compilingCurrent(
    compiled: { uri: string } | { root: string },
    versions: ReadonlyMap<string, number>,
    filesRevision: number,
  ): boolean {
    return this.some(
      (compile) =>
        ("uri" in compiled
          ? compile.uri === compiled.uri
          : compile.root === compiled.root) &&
        compile.filesRevision === filesRevision &&
        Array.from(versions).every(
          ([uri, version]) => compile.versions.get(uri) === version,
        ),
    );
  }

  newerRunning(root: string, order: number): boolean {
    return this.some((other) => other.root === root && other.order > order);
  }

  wait(uri: string): Promise<CompileAnswer> {
    return new Promise((resolve) => {
      this.waiting.set(uri, [...(this.waiting.get(uri) ?? []), resolve]);
    });
  }

  answer(uri: string, answer: CompileAnswer): undefined {
    const callbacks = this.waiting.get(uri);
    this.waiting.delete(uri);
    callbacks?.forEach((callback) => callback(answer));
  }

  endUnaccepted(compile: StartedCompile, answer: undefined | Overtaken): void {
    this.release(compile, new Set([compile.uri, compile.document]), answer);
  }

  end(compile: StartedCompile): void {
    this.started.delete(compile);
  }

  nextSettled(): Promise<void> {
    return new Promise((resolve) => this.settling.push(resolve));
  }

  settle(): void {
    for (const resolve of this.settling.splice(0)) {
      resolve();
    }
  }

  private get usable(): StartedCompile[] {
    return Array.from(this.started).filter(
      ({ uri, removed }) => !removed.has(uri),
    );
  }

  private outdated({ document, order, removed }: StartedCompile): boolean {
    return this.acceptedAfter(document, order - 1) || removed.has(document);
  }

  private willAnswer(compile: StartedCompile, uri: string): boolean {
    return this.outdated(compile)
      ? compile.uri === uri && compile.document !== uri
      : compile.uri === uri || compile.document === uri;
  }

  private some(matches: (compile: StartedCompile) => boolean): boolean {
    return this.usable.some(matches);
  }

  private release(
    compile: StartedCompile,
    uris: Iterable<string>,
    answer: undefined | Overtaken,
  ): void {
    for (const uri of uris) {
      if (
        !this.some(
          (other) => other !== compile && this.willAnswer(other, uri),
        )
      ) {
        this.answer(uri, answer);
      }
    }
  }
}
