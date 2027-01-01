export type ProgramAddress = number;

export const TOP_LEVEL_START: ProgramAddress = -1;

export const START_FLOW_NAME = "start";

export const ADDRESS_OFFSETS = 2 ** 21;

export const addressOf = (id: number, offset: number): number =>
  id * ADDRESS_OFFSETS + offset;

export const chunkOfAddress = (address: number): number =>
  Math.floor(address / ADDRESS_OFFSETS);

export const offsetOfAddress = (address: number): number =>
  address % ADDRESS_OFFSETS;

export interface SourceLocation {
  uri: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface AddressQuery {
  beat?: "first" | "last";
  functions?: boolean;
}

export interface ProgramLocator {
  addressAt(
    uri: string,
    line: number,
    query?: AddressQuery,
  ): ProgramAddress | undefined;
  locationOf(address: ProgramAddress | null | undefined): SourceLocation | undefined;
  sceneAt(address: ProgramAddress | null | undefined): string | undefined;
}

export interface LineBeat {
  address: ProgramAddress;
  location?: SourceLocation;
}

export interface AsyncProgramLocator {
  addressAt(
    uri: string,
    line: number,
    query?: AddressQuery,
  ): Promise<ProgramAddress | undefined>;
  locationOf(address: ProgramAddress): Promise<SourceLocation | undefined>;
  beatAt(
    uri: string,
    line: number,
    query?: AddressQuery,
  ): Promise<LineBeat | undefined>;
}

export type ScriptLoopKind = "conditional" | "forIn" | "repeat";

export interface ScriptLoop {
  header: number;
  end: number;
  kind: ScriptLoopKind;
}

export interface ScriptBody {
  start: number;
  end: number;
}

export interface ScriptAlternator {
  head: string;
  line: number;
  arms: readonly number[];
}

export interface ScriptStructure {
  loops: readonly ScriptLoop[];
  bodies: readonly ScriptBody[];
}
