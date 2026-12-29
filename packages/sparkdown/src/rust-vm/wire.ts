import type { ProgramAddress } from "../compiler/types/programAddress";
import type {
  Beat,
  ConditionTaken,
  DeclarationDiagnostic,
  Declared,
  Diagnostic,
  Ending,
  Failed,
  ProgramFailure,
  RunResult,
  Standing,
  Stop,
  StoryPart,
  Value,
} from "../vm";

const STATUSES: readonly (Standing["status"] | undefined)[] = ["stopped", "ready", "paused"];

const ENDINGS: readonly (Ending | null | undefined)[] = [null, undefined, "out", "error"];

const STOP_BEAT = 0;
const STOP_ENDED = 3;
const STOP_STEP_LIMIT = 4;
const STOP_DEPTH_LIMIT = 5;

const PART_TEXT = 0;

const VALUE_NIL = 0;
const VALUE_FALSE = 1;
const VALUE_TRUE = 2;
const VALUE_NUMBER = 3;
const VALUE_STRING = 4;
const VALUE_LIST = 5;
const VALUE_MAP = 6;

const FAILURE_MALFORMED = 0;
const FAILURE_UNKNOWN_FUNCTION = 1;

const SEVERITY_ERROR = 0;

export type RunFields = Pick<
  RunResult,
  "stop" | "standing" | "steps" | "diagnostics" | "conditions" | "draws" | "ambientReads"
>;

class WireReader {
  protected readonly _view: DataView;
  protected readonly _decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  protected _at = 0;

  constructor(protected readonly _bytes: Uint8Array) {
    this._view = new DataView(_bytes.buffer, _bytes.byteOffset, _bytes.byteLength);
  }

  u8(): number {
    return this._view.getUint8(this.take(1));
  }

  flag(): boolean {
    const at = this._at;
    const flag = this.u8();
    if (flag > 1) {
      throw new Error(`The Rust VM answered with a flag of ${flag} at byte ${at}, and a flag is 0 or 1.`);
    }
    return flag === 1;
  }

  u32(): number {
    return this._view.getUint32(this.take(4), true);
  }

  u64(): number {
    return Number(this._view.getBigUint64(this.take(8), true));
  }

  f64(): number {
    return this._view.getFloat64(this.take(8), true);
  }

  address(): ProgramAddress {
    return Number(this._view.getBigInt64(this.take(8), true));
  }

  text(): string {
    const length = this.u32();
    const at = this.take(length);
    return this._decoder.decode(this._bytes.subarray(at, at + length));
  }

  list<T>(entry: () => T): T[] {
    const count = this.u32();
    const left = this._bytes.length - this._at;
    if (count > left) {
      throw new Error(
        `The Rust VM answered with a list of ${count} entries at byte ${this._at - 4}, and ${left} bytes are left.`,
      );
    }
    const entries = new Array<T>(count);
    for (let index = 0; index < count; index += 1) {
      entries[index] = entry();
    }
    return entries;
  }

  option<T>(value: () => T): T | null {
    return this.flag() ? value() : null;
  }

  kind<T>(kinds: readonly (T | undefined)[], what: string): T {
    const kind = this.u8();
    const named = kinds[kind];
    if (named === undefined) {
      throw new Error(`The Rust VM answered with ${what} of kind ${kind}, which this reader does not know.`);
    }
    return named;
  }

  finish(): void {
    if (this._at !== this._bytes.length) {
      throw new Error(
        `The Rust VM answered with ${this._bytes.length} bytes, and its answer ends at byte ${this._at}.`,
      );
    }
  }

  protected take(size: number): number {
    const at = this._at;
    const left = this._bytes.length - at;
    if (size > left) {
      throw new Error(`The Rust VM's answer needs ${size} bytes at byte ${at}, and ${left} are left.`);
    }
    this._at = at + size;
    return at;
  }
}

const readValue = (wire: WireReader): Value => {
  const kind = wire.u8();
  if (kind === VALUE_NIL) {
    return null;
  }
  if (kind === VALUE_FALSE || kind === VALUE_TRUE) {
    return kind === VALUE_TRUE;
  }
  if (kind === VALUE_NUMBER) {
    return wire.f64();
  }
  if (kind === VALUE_STRING) {
    return wire.text();
  }
  if (kind === VALUE_LIST) {
    return wire.list(() => readValue(wire));
  }
  if (kind === VALUE_MAP) {
    return Object.fromEntries(wire.list((): [string, Value] => [wire.text(), readValue(wire)]));
  }
  throw new Error(`The Rust VM answered with a value of kind ${kind}, which this reader does not know.`);
};

const readPart = (wire: WireReader): StoryPart => {
  const kind = wire.u8();
  if (kind !== PART_TEXT) {
    throw new Error(`The Rust VM answered with a part of kind ${kind}, which this reader does not know.`);
  }
  return { kind: "text", text: wire.text() };
};

const readBeat = (wire: WireReader): Beat => ({
  parts: wire.list(() => readPart(wire)),
  tags: wire.list(() => wire.text()),
  display: wire.list(() => readValue(wire)),
});

const readDiagnostic = (wire: WireReader): Diagnostic => {
  const severity = wire.u8();
  if (severity !== SEVERITY_ERROR) {
    throw new Error(`The Rust VM answered with a diagnostic of severity ${severity}, which this reader does not know.`);
  }
  return { severity: "error", message: wire.text(), address: wire.option(() => wire.address()) };
};

const readDeclarationDiagnostic = (wire: WireReader): DeclarationDiagnostic => ({
  ...readDiagnostic(wire),
  declaration: wire.address(),
  global: wire.u32(),
});

const readCondition = (wire: WireReader): ConditionTaken => ({ site: wire.address(), value: wire.flag() });

const readDeclared = (wire: WireReader): Declared => ({
  diagnostics: wire.list(() => readDeclarationDiagnostic(wire)),
  conditions: wire.list(() => readCondition(wire)),
});

const readStanding = (wire: WireReader): Standing => ({
  status: wire.kind(STATUSES, "a status"),
  untouched: wire.flag(),
  at: wire.option(() => wire.address()),
  previous: wire.option(() => wire.address()),
  restsAfter: wire.option(() => wire.address()),
  callDepth: wire.u32(),
});

const readStop = (wire: WireReader): Stop => {
  const kind = wire.u8();
  if (kind === STOP_BEAT) {
    return { kind: "beat", beat: readBeat(wire) };
  }
  if (kind === STOP_ENDED) {
    return {
      kind: "ended",
      ending: wire.kind(ENDINGS, "an ending"),
      last: wire.option(() => readBeat(wire)),
      address: wire.option(() => wire.address()),
      tunnelReturn: wire.flag(),
    };
  }
  if (kind === STOP_STEP_LIMIT) {
    return { kind: "stepLimit" };
  }
  if (kind === STOP_DEPTH_LIMIT) {
    return { kind: "depthLimit" };
  }
  throw new Error(`The Rust VM answered with a stop of kind ${kind}, which this reader does not know.`);
};

const readFailure = (wire: WireReader): ProgramFailure => {
  const kind = wire.u8();
  if (kind === FAILURE_MALFORMED) {
    return { kind: "malformed", message: wire.text() };
  }
  if (kind === FAILURE_UNKNOWN_FUNCTION) {
    const message = wire.text();
    return { kind: "unknownFunction", name: wire.text(), message };
  }
  throw new Error(`The Rust VM answered with a failure of kind ${kind}, which this reader does not know.`);
};

const whole = <T>(bytes: Uint8Array, read: (wire: WireReader) => T): T => {
  const wire = new WireReader(bytes);
  const answer = read(wire);
  wire.finish();
  return answer;
};

export const decodeMade = (bytes: Uint8Array): ({ readonly ok: true } & Declared) | Failed<ProgramFailure> =>
  whole(bytes, (wire) =>
    wire.flag() ? { ok: true, ...readDeclared(wire) } : { ok: false, failure: readFailure(wire) },
  );

export const decodeStanding = (bytes: Uint8Array): Standing => whole(bytes, readStanding);

export const decodeRun = (bytes: Uint8Array): RunFields =>
  whole(bytes, (wire) => ({
    stop: readStop(wire),
    standing: readStanding(wire),
    steps: wire.u64(),
    diagnostics: wire.list(() => readDiagnostic(wire)),
    conditions: wire.list(() => readCondition(wire)),
    draws: wire.u32(),
    ambientReads: wire.u32(),
  }));
