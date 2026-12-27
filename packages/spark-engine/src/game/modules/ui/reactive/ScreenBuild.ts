import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { PictureResolver } from "../media/PictureResolver";
import type { ShownValues } from "../types/StandingScreen";
import { sameValue } from "../utils/changedRecords";
import type { VmBindingRuntime } from "./VmBindingRuntime";

interface Build {
  number: number;
  program: SparkProgram;
  declarations: number;
  calls: boolean;
  writes: boolean;
  pictures: Map<string, string>;
  globals: Set<string>;
  computed: boolean;
  shownValues?: ShownValues;
}

export interface ScreenBuildPort {
  program(): SparkProgram;
  declarations(): number;
}

export type BuildRefusal = "bindings" | "calls" | "context" | "declarations" | "layouts" | "unshown";

const sameEntries = (a: ShownValues, b: ShownValues): boolean =>
  a.size === b.size && [...a].every(([name, value]) => b.has(name) && Object.is(value, b.get(name)));

const contextBase = (program: SparkProgram): string | undefined => {
  const revision = program?.contextRevision;
  return revision ? revision.slice(0, revision.lastIndexOf(":")) : undefined;
};

const sameContext = (before: SparkProgram, after: SparkProgram): boolean =>
  before === after || (contextBase(before) !== undefined && contextBase(before) === contextBase(after));

const sameTrees = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): boolean => {
  if (a === b) {
    return true;
  }
  const keys = Object.keys(a ?? {});
  return keys.length === Object.keys(b ?? {}).length && keys.every((k) => sameValue(a?.[k], b?.[k]));
};

const sameInterface = (before: SparkProgram, after: SparkProgram): boolean =>
  sameTrees(before.sparkle?.layouts, after.sparkle?.layouts) &&
  sameTrees(before.sparkle?.screens, after.sparkle?.screens) &&
  sameTrees(before.sparkle?.components, after.sparkle?.components) &&
  before.styles === after.styles &&
  before.layouts === after.layouts &&
  before.components === after.components &&
  before.screens === after.screens;

export class ScreenBuild {
  protected _builds = 0;

  protected _building?: Build;

  protected _built?: Build;

  constructor(
    protected readonly _bindings: Pick<VmBindingRuntime, "endWatch" | "global" | "watch">,
    protected readonly _pictures: Pick<PictureResolver, "getImageSrcsByName">,
    protected readonly _port: ScreenBuildPort,
  ) {}

  get building(): { writes: boolean } | undefined {
    return this._building;
  }

  get reads(): { globals: Set<string>; computed: boolean } | undefined {
    return this._building ?? this._built;
  }

  get number(): number | undefined {
    return this._built?.number;
  }

  begin(): void {
    this._built = undefined;
    this._building = {
      number: ++this._builds,
      program: this._port.program(),
      declarations: this._port.declarations(),
      calls: false,
      writes: false,
      pictures: new Map(),
      globals: new Set(),
      computed: false,
    };
  }

  drop(): void {
    this._building = undefined;
  }

  finish(): void {
    const built = this._building;
    if (built) {
      this._building = undefined;
      this._built = built;
      built.shownValues = this.shownValues(built);
    }
  }

  noteSources(name: string, srcs: readonly string[] | null): void {
    this._building?.pictures.set(name, JSON.stringify(srcs));
  }

  watched(work: () => void): boolean {
    const building = this._building;
    if (!building) {
      work();
      return false;
    }
    this._bindings.watch();
    work();
    const { calls, writes } = this._bindings.endWatch();
    building.calls ||= calls;
    building.writes ||= writes;
    return true;
  }

  keptValues(): ShownValues | undefined {
    const built = this._built;
    const values = built && this.shownValues(built);
    return values && built.shownValues && sameEntries(values, built.shownValues) ? values : undefined;
  }

  shows(expected: ShownValues): boolean {
    const values = this._built && this.shownValues(this._built);
    return values !== undefined && sameEntries(values, expected);
  }

  refusal(): BuildRefusal | null {
    const built = this._built;
    if (!built) {
      return "unshown";
    }
    if (built.calls) {
      return "calls";
    }
    if (built.writes) {
      return "bindings";
    }
    if (built.declarations !== this._port.declarations()) {
      return "declarations";
    }
    const program = this._port.program();
    if (!sameContext(built.program, program)) {
      return "context";
    }
    return sameInterface(built.program, program) && this.samePictures(built) ? null : "layouts";
  }

  protected samePictures({ pictures }: Build): boolean {
    return [...pictures].every(
      ([name, resolved]) => JSON.stringify(this._pictures.getImageSrcsByName(name)) === resolved,
    );
  }

  protected shownValues(build: Build): ShownValues | undefined {
    if (build.computed) {
      return undefined;
    }
    const values = new Map<string, string | number | boolean | null>();
    for (const name of build.globals) {
      const read = this._bindings.global(name);
      if (!read.ok || (typeof read.value === "object" && read.value !== null)) {
        return undefined;
      }
      values.set(name, read.value);
    }
    return values;
  }
}
