import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOP_LEVEL_START, type ProgramAddress } from "../../src/compiler/types/ProgramAddress";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { BASE_PROGRAM, binaryFile, positionsFile, updateProgram } from "./buildFiles";
import { TOP_LEVEL_POSITION, type Position } from "./caseFormat";
import type { CaseSource } from "./CasePlayer";

export class BuiltProgram implements CaseSource {
  protected _loaded: ProgramRoot;
  protected _positions: Readonly<Record<string, Position>>;

  constructor(protected readonly _folder: string) {
    this._loaded = loadProgram(this.bytesOf(binaryFile(BASE_PROGRAM)));
    this._positions = this.positionsOf(BASE_PROGRAM);
  }

  get loaded(): ProgramRoot {
    return this._loaded;
  }

  update(step: number): void {
    const name = updateProgram(step);
    this._loaded = loadProgramUpdate(this._loaded, this.bytesOf(binaryFile(name)));
    this._positions = this.positionsOf(name);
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

  protected bytesOf(file: string): Uint8Array {
    return new Uint8Array(readFileSync(join(this._folder, file)));
  }

  protected positionsOf(name: string): Record<string, Position> {
    return JSON.parse(readFileSync(join(this._folder, positionsFile(name)), "utf8")) as Record<
      string,
      Position
    >;
  }
}
