import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { TOP_LEVEL_START, type ProgramAddress } from "../../src/compiler/types/programAddress";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import { RUN_QUERY, runDeclarationHead } from "../../src/program/runDocument";
import { runWrapperName } from "../../src/compiler/syntax/parser";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { positionAt } from "../textPositions";
import { MAIN_FILE, TOP_LEVEL_POSITION, type Files, type Position } from "./caseFormat";
import type { PackedProgram, ProgramUpdate } from "../../src/vm";
import type { CaseSource } from "./CasePlayer";
import { addressesOf, firstAddresses } from "./programAddresses";
import { vmBackendUnderTest } from "../vmUnderTest";

const PROJECT_URI = "inmemory:///";

const uriOf = (path: string): string => `${PROJECT_URI}${path}`;

const runPrefixLines = (wrapper: string): number =>
  runDeclarationHead(wrapper).split("\n").length - 1;

const fileOf = (uri: string): string => {
  if (!uri.startsWith(PROJECT_URI)) {
    throw new Error(`An instruction of the case's program is in ${uri}, which is no file of its project.`);
  }
  return uri.slice(PROJECT_URI.length);
};

const byPath = (files: Files): [string, string][] =>
  [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

interface Replacement {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

const replacementOf = (before: string, after: string): Replacement => {
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before[prefix] === after[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    from: prefix,
    to: before.length - suffix,
    insert: after.slice(prefix, after.length - suffix),
  };
};

export class CaseProgram implements CaseSource {
  protected readonly _compiler = new SparkdownCompiler(vmBackendUnderTest);
  protected readonly _texts: Map<string, string>;
  protected readonly _versions = new Map<string, number>();
  protected _program: SparkProgram;
  protected _compiled: ProgramRoot;
  protected _loaded: ProgramRoot;
  protected _packed: PackedProgram | ProgramUpdate;
  protected _firstAddresses: { readonly root: ProgramRoot; readonly first: Map<Position, ProgramAddress> } | null = null;

  constructor(
    project: Files,
    protected readonly _edits: ReadonlyMap<string, Files> = new Map(),
  ) {
    if (!project.has(MAIN_FILE)) {
      throw new Error(`A case's project holds ${MAIN_FILE}, and this one does not.`);
    }
    this._texts = new Map(project);
    this._compiler.configure({
      files: byPath(project).map(([path, text]) => ({
        uri: uriOf(path),
        type: "script",
        name: path.replace(/\.[^./]*$/, ""),
        ext: path.split(".").at(-1)!,
        text,
        version: 1,
        languageId: "sparkdown",
      })),
    });
    this._program = this.compile();
    this._compiled = rootOf(this._program);
    this._packed = packProgram(this._compiled);
    this._loaded = loadProgram(this._packed);
  }

  get program(): SparkProgram {
    return this._program;
  }

  get compiled(): ProgramRoot {
    return this._compiled;
  }

  get loaded(): ProgramRoot {
    return this._loaded;
  }

  get packed(): PackedProgram | ProgramUpdate {
    return this._packed;
  }

  get whole(): PackedProgram {
    return packProgram(this._compiled);
  }

  update(_step: number, edit: string): ProgramUpdate {
    const files = this._edits.get(edit);
    if (!files) {
      throw new Error(`The case holds no edit named ${edit}.`);
    }
    return this.edit(files);
  }

  protected edit(files: Files): ProgramUpdate {
    for (const [path, text] of byPath(files)) {
      const before = this._texts.get(path);
      if (before === undefined) {
        throw new Error(`An edit replaces a file of the project, and the project holds no ${path}.`);
      }
      const { from, to, insert } = replacementOf(before, text);
      const version = (this._versions.get(path) ?? 1) + 1;
      this._versions.set(path, version);
      this._compiler.updateDocument({
        textDocument: { uri: uriOf(path), version },
        contentChanges: [
          { range: { start: positionAt(before, from), end: positionAt(before, to) }, text: insert },
        ],
      });
      this._texts.set(path, text);
    }
    const previous = this._compiled;
    this._program = this.compile();
    this._compiled = rootOf(this._program);
    this._packed = packProgramUpdate(this._compiled, previous);
    this._loaded = loadProgramUpdate(this._loaded, this._packed);
    return this._packed;
  }

  positionOf(address: ProgramAddress): Position {
    if (address === TOP_LEVEL_START) {
      return TOP_LEVEL_POSITION;
    }
    const location = this._loaded.locationOf(address);
    if (!location) {
      throw new Error(`Address ${address} names no instruction of the case's program.`);
    }
    const wrapper = runWrapperName(location.uri);
    if (wrapper === undefined) {
      return `${fileOf(location.uri)}:${location.startLine + 1}:${location.startColumn + 1}`;
    }
    const file = fileOf(location.uri.slice(0, location.uri.indexOf(RUN_QUERY)));
    const text = this._texts.get(file);
    if (text === undefined) {
      throw new Error(`An instruction of the case's program is in a run of ${file}, which is no file of its project.`);
    }
    const lines = text.split("\n").length;
    const line = location.startLine + 1 - runPrefixLines(wrapper);
    if (line < 1 || line > lines) {
      return `${file}:${Math.min(Math.max(line, 1), lines)}:1`;
    }
    return `${file}:${line}:${location.startColumn + 1}`;
  }

  firstAddressAt(position: Position): ProgramAddress | undefined {
    const kept = this._firstAddresses;
    const first =
      kept?.root === this._loaded
        ? kept.first
        : firstAddresses(addressesOf(this._loaded), (address) => this.positionOf(address));
    this._firstAddresses = { root: this._loaded, first };
    return first.get(position);
  }

  positions(): Record<string, Position> {
    return Object.fromEntries(addressesOf(this._loaded).map((address) => [address, this.positionOf(address)]));
  }

  protected compile(): SparkProgram {
    return this._compiler.compile({ textDocument: { uri: uriOf(MAIN_FILE) } }).program;
  }
}

const rootOf = (program: SparkProgram): ProgramRoot => {
  if (!program.chunks) {
    throw new Error("The case's project compiled to no program.");
  }
  return program.chunks;
};
