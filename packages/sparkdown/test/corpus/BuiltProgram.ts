import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOP_LEVEL_START, type ProgramAddress } from "../../src/compiler/types/programAddress";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { BASE_PROGRAM, binaryFile, positionsFile, updateProgram } from "./buildFiles";
import { SOURCE_POSITION, TOP_LEVEL_POSITION, type Position } from "./caseFormat";
import type { PackedProgram, ProgramUpdate } from "../../src/vm";
import type { CaseSource } from "./CasePlayer";
import { parseCorpusJson, readCorpusText } from "./corpusText";
import { addressesOf, firstAddresses } from "./programAddresses";

export class BuiltProgram implements CaseSource {
  readonly packed: PackedProgram;
  protected _loaded: ProgramRoot;
  protected _positions: Readonly<Record<string, Position>>;
  protected _first: Map<Position, ProgramAddress> | null = null;

  constructor(
    protected readonly _folder: string,
    protected readonly _projectFiles: ReadonlySet<string>,
  ) {
    this.packed = this.bytesOf(binaryFile(BASE_PROGRAM));
    this._loaded = loadProgram(this.packed);
    this._positions = this.positionsOf(BASE_PROGRAM);
  }

  get loaded(): ProgramRoot {
    return this._loaded;
  }

  update(step: number): ProgramUpdate {
    const name = updateProgram(step);
    const update = this.bytesOf(binaryFile(name));
    this._loaded = loadProgramUpdate(this._loaded, update);
    this._positions = this.positionsOf(name);
    this._first = null;
    return update;
  }

  positionOf(address: ProgramAddress): Position {
    if (address === TOP_LEVEL_START) {
      return TOP_LEVEL_POSITION;
    }
    const key = String(address);
    if (!Object.hasOwn(this._positions, key)) {
      throw new Error(`Address ${address} has no position in the build folder ${this._folder}.`);
    }
    return this._positions[key]!;
  }

  firstAddressAt(position: Position): ProgramAddress | undefined {
    this._first ??= firstAddresses(
      Object.keys(this._positions).map(Number),
      (address) => this._positions[String(address)]!,
    );
    return this._first.get(position);
  }

  protected bytesOf(file: string): Uint8Array {
    return new Uint8Array(readFileSync(join(this._folder, file)));
  }

  protected positionsOf(name: string): Record<string, Position> {
    const file = positionsFile(name);
    const where = `${this._folder}/${file}`;
    const positions: unknown = parseCorpusJson(readCorpusText(join(this._folder, file), where), where);
    if (positions === null || typeof positions !== "object" || Array.isArray(positions)) {
      throw new Error(`${file} in ${this._folder} is not one object.`);
    }
    const expected = new Set(addressesOf(this._loaded).map(String));
    const missing = [...expected].filter((key) => !Object.hasOwn(positions, key));
    const extra = Object.keys(positions).filter((key) => !expected.has(key));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(
        `${file} in ${this._folder} does not hold exactly the program's addresses: missing ${missing.join(", ") || "none"}, extra ${extra.join(", ") || "none"}.`,
      );
    }
    for (const [key, position] of Object.entries(positions)) {
      if (
        typeof position !== "string" ||
        !SOURCE_POSITION.test(position) ||
        !this._projectFiles.has(position.slice(0, position.indexOf(":")))
      ) {
        throw new Error(`${file} in ${this._folder} gives address ${key} the position ${JSON.stringify(position)}.`);
      }
    }
    return positions as Record<string, Position>;
  }
}
