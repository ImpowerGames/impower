import { ownEntry, setOwnEntry } from "../utils/ownEntry";
import { buildDefinesContext, builtinBeneath, overlayStructs } from "@impower/sparkdown/src/compiler/context";
import type {
  ProgramAddress,
  ProgramLocator,
  SparkProgram,
  StyleOrigins,
} from "@impower/sparkdown/src/compiler/types";
import { rangesMeet } from "@impower/sparkdown/src/compiler/diagnostics";
import { DiagnosticSeverity } from "@impower/sparkdown/src/compiler/types";
import { rootLocator } from "@impower/sparkdown/src/compiler/workspace";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { START_FLOW_NAME } from "@impower/sparkdown/src/program/ProgramSymbols";
import { authoredLocation } from "@impower/sparkdown/src/program/runDocument";
import { globalsDeclaredBy } from "@impower/sparkdown/src/program/rootStartingValues";
import type { Vm } from "@impower/sparkdown/src/vm";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameContext } from "../types/GameContext";
import type { ScriptLocation } from "../types/ScriptLocation";
import { sceneAssetsDiffer } from "./sceneAssetsDiffer";

export const documentLocationIn = (
  program: SparkProgram,
  scripts: readonly string[],
  location: ScriptLocation | null | undefined,
): DocumentLocation => {
  const [scriptIndex, startLine, startColumn, endLine, endColumn] =
    location || [];
  const uri =
    scriptIndex != null ? (scripts[scriptIndex] ?? program.uri) : program.uri;
  return {
    uri,
    range: {
      start: {
        line: startLine ?? 0,
        character: startColumn ?? 0,
      },
      end: {
        line: endLine ?? 0,
        character: endColumn ?? 0,
      },
    },
  };
};

export class ProgramView {
  protected _program!: SparkProgram;
  get program(): SparkProgram {
    return this._program;
  }

  get root(): ProgramRoot {
    return this._program.chunks!;
  }

  protected _scripts: string[] = [];
  get scripts(): string[] {
    return this._scripts;
  }

  protected _locator!: ProgramLocator;
  get locator(): ProgramLocator {
    return this._locator;
  }

  protected _sceneProgram?: SparkProgram;
  get sceneProgram(): SparkProgram | undefined {
    return this._sceneProgram;
  }

  protected _definesContextBuilds = 0;
  get definesContextBuilds(): number {
    return this._definesContextBuilds;
  }

  protected _definesContextBuilt = false;

  protected _declaredStyles?: Record<string, unknown>;

  protected _overlaidStyles?: {
    compiled: Record<string, unknown> | undefined;
    declared: Record<string, unknown>;
    styles: Record<string, unknown>;
  };

  protected _storyGlobals?: { root: ProgramRoot; names: Set<string> };

  update(program: SparkProgram): SparkProgram | undefined {
    const before: SparkProgram | undefined = this._program;
    this._program = program;
    const chunks = program.chunks;
    if (!chunks) {
      throw new Error(
        "Program must be successfully compiled before it can be run",
      );
    }
    this._scripts = Object.keys(program.scripts);
    this._locator = rootLocator(chunks);
    return before;
  }

  locationOf(address: ProgramAddress): ReturnType<ProgramLocator["locationOf"]> {
    return this._locator.locationOf(address);
  }

  scriptLocationOf(
    address: ProgramAddress | null | undefined,
  ): ScriptLocation | undefined {
    if (address == null) {
      return undefined;
    }
    const location = this._locator.locationOf(address);
    if (location) {
      const { uri, startLine, endLine } = authoredLocation(location);
      const script = this._scripts.indexOf(uri);
      return [
        script < 0 ? 0 : script,
        startLine,
        location.startColumn,
        endLine,
        location.endColumn,
      ];
    }
    return undefined;
  }

  documentLocation(
    location: ScriptLocation | null | undefined,
  ): DocumentLocation {
    return documentLocationIn(this._program, this._scripts, location);
  }

  reportsErrorAt({ uri, range }: DocumentLocation): boolean {
    return (this._program.diagnostics?.[uri] ?? []).some(
      (diagnostic) =>
        diagnostic.severity === DiagnosticSeverity.Error &&
        rangesMeet(diagnostic.range, range),
    );
  }

  documentLocationOf(
    address: ProgramAddress | null | undefined,
  ): DocumentLocation | null {
    const location = this.scriptLocationOf(address);
    return location ? this.documentLocation(location) : null;
  }

  flowDocumentLocationOf(flow: string): DocumentLocation | null {
    const program = this._program;
    const location =
      ownEntry(program.knotLocations, flow) ||
      ownEntry(program.functionLocations, flow) ||
      ownEntry(program.sceneLocations, flow) ||
      ownEntry(program.branchLocations, flow);
    return location ? this.documentLocation(location) : null;
  }

  scriptUri(scriptIndex: number | undefined): string {
    return scriptIndex != null
      ? (this._scripts[scriptIndex] ?? this._program.uri)
      : this._program.uri;
  }

  isFunctionFlow(flow: string): boolean {
    const kind = ownEntry(this._program?.sceneAssets, flow)?.kind;
    if (kind) {
      return kind === "function";
    }
    return (
      Boolean(ownEntry(this._program?.functionLocations, flow)) ||
      flow.startsWith("__")
    );
  }

  sceneOf(address: ProgramAddress | null | undefined): string | null {
    return address == null
      ? null
      : (this._locator.sceneAt(address) ?? null);
  }

  routeStartOf(address: ProgramAddress): string {
    return this.sceneOf(address) ?? START_FLOW_NAME;
  }

  routeStartsOf(address: ProgramAddress): string[] {
    const scene = this.routeStartOf(address);
    const branch = this.root.branchAt(address);
    return branch === undefined || branch === scene ? [scene] : [scene, branch];
  }

  jumpStartOf(address: ProgramAddress): string {
    return this.routeStartsOf(address).at(-1)!;
  }

  jumpEndsTunnelAtBase(address: ProgramAddress): boolean {
    const flow = this.root.branchAt(address) ?? this.root.sceneAt(address);
    return flow !== undefined && this.root.startsAwayFromStart(flow);
  }

  storyGlobalNames(): Set<string> {
    const root = this.root;
    if (this._storyGlobals?.root !== root) {
      const names = new Set<string>();
      for (const uri of Object.keys(this._program.scripts ?? {})) {
        for (const chunk of root?.declarations(uri)?.arrays.chunks ?? []) {
          for (const name of globalsDeclaredBy(root!, chunk)) {
            names.add(name);
          }
        }
      }
      this._storyGlobals = { root, names };
    }
    return this._storyGlobals.names;
  }

  didSceneMapChange(
    before: SparkProgram,
    cursor: ProgramAddress | null | undefined,
  ): boolean {
    return sceneAssetsDiffer(before.sceneAssets, this._program.sceneAssets, {
      cursor,
      locator: this._locator,
    });
  }

  get sceneMapSettled(): boolean {
    return this._sceneProgram === this._program;
  }

  settleSceneMap(cursor: ProgramAddress | null | undefined): boolean {
    const before = this._sceneProgram;
    if (before === this._program) {
      return false;
    }
    this._sceneProgram = this._program;
    return before !== undefined && this.didSceneMapChange(before, cursor);
  }

  syncContextChannels(
    context: GameContext,
    vm: Pick<Vm, "defines">,
    declarationsCarried: boolean,
  ): void {
    this.assignRuntimeDefines(context, vm, declarationsCarried);
    for (const [type, structs] of Object.entries(this._program.assets ?? {})) {
      setOwnEntry(context, type, structs);
    }
    if (this._program.layouts) {
      context["layout"] = this._program.layouts;
    }
    if (this._program.screens) {
      context["screen"] = this._program.screens;
    }
    if (this._program.components) {
      context["component"] = this._program.components;
    }
    context["style"] = this.styles();
  }

  protected styles(): Record<string, unknown> | undefined {
    const compiled = this._program.styles;
    const declared = this._declaredStyles;
    if (!declared) {
      this._overlaidStyles = undefined;
      return compiled;
    }
    const cached = this._overlaidStyles;
    if (cached && cached.compiled === compiled && cached.declared === declared) {
      return cached.styles;
    }
    const styles = overlayStructs(compiled, declared);
    this._overlaidStyles = { compiled, declared, styles };
    return styles;
  }

  styleOrigins(): StyleOrigins {
    const compiled = this._program.styleOrigins ?? { builtin: {}, authored: this._program.styles ?? {} };
    const declared = this._declaredStyles;
    if (!declared) {
      return compiled;
    }
    const authored = overlayStructs(compiled.authored, declared);
    return {
      builtin: builtinBeneath(compiled.builtin, authored),
      authored: Object.fromEntries(
        Object.keys(this.styles() ?? {})
          .filter((name) => Object.hasOwn(authored, name))
          .map((name) => [name, authored[name]]),
      ),
    };
  }

  protected assignRuntimeDefines(
    context: GameContext,
    vm: Pick<Vm, "defines">,
    declarationsCarried: boolean,
  ): void {
    if (declarationsCarried && this._definesContextBuilt) {
      return;
    }
    const defines = vm.defines();
    if (defines.length === 0) {
      this._declaredStyles = undefined;
      return;
    }
    const runtime = buildDefinesContext(defines);
    if (!runtime["synth"] && !runtime["character"] && !runtime["color"]) {
      console.warn(
        "spark-engine: the runtime story carries no builtin defines — was the program compiled without `seedBuiltinsIntoStory`? Builtin types (colors, synths, typewriters, …) will be missing from the game context.",
      );
    }
    const { style, ...others } = runtime;
    this._declaredStyles = style;
    for (const [type, structs] of Object.entries(others)) {
      setOwnEntry(context, type, structs);
    }
    this._definesContextBuilds++;
    this._definesContextBuilt = true;
  }
}
