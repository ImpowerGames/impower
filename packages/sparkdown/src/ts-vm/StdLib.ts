import { setStructField } from "../program/StructDefinition";
import { oneValue } from "./CallArgs";
import { ControlCommand } from "./ControlCommand";
import { getPluralCategory } from "./PluralRules";
import { StepLimitExceeded } from "../program/StepLimitExceeded";
import { StoryException } from "./StoryException";
import { drawStoryRandom } from "./StoryRandom";
import type { VmContext } from "./VmContext";
import { Void } from "./Void";
import { withValueText } from "./displayTables";
import { PartsValue } from "./PartsValue";
import { joinedStoryTextList } from "./storyTextValues";
import type { InkObject } from "./Object";
import { appendPart, valuePart, type StoryPart } from "../display/storyParts";
import { NamedDefinitions, type FieldPlace, type HeldChange } from "./NamedDefinitions";
import {
  type BlockPlace,
  blockFields,
  blockIn,
  blockPlace,
  definitionNamedBy,
  endBlock,
  fieldChanges,
  fieldOf,
  inheritedFrom,
  isBlock,
  isDefineTable,
  isInStyle,
  isJoinedTable,
  isMergeable,
  isMergeableIn,
  isPlacedAt,
  isPlainTable,
  isRecordTable,
  isStyleBlock,
  isWrittenInPlace,
  keepBlocksLinked,
  markWritten,
  nameFieldOf,
  namesDefinition,
  settleWritten,
  storeCopies,
  writtenOrders,
} from "./definitionBlocks";
import { INDEX_DEPTH_LIMIT, storedFieldNames } from "./storedFields";
import { isStdLibMarker, stdLibMarkerMapName } from "./StdLibMarker";
import { asTableFields, entriesOf, holdsValue, isList, keysOf, type TableFields, valueIn, withClearedEntries } from "./tableEntries";
import {
  changedDefinitionMeta,
  changedDefinitionOf,
  changesWithin,
  definitionOf,
  displacedField,
  holdsDefinition,
  inheritedEntries,
  givesField,
  inheritedEntry,
  isDeclaredUnder,
  isDefinition,
  isMemberNamed,
  isUndeclared,
  markDeclared,
  markUndeclared,
  placeMember,
  setDisplacedField,
  setOwnField,
  setRestatedField,
  shadowedField,
} from "./typeFields";
import {
  ObjectValue,
  IntValue,
  FloatValue,
  BoolValue,
  CLEARED,
  AbstractValue,
  MultiValue,
  NullValue,
  StringValue,
  SymbolValue,
  Value,
  VariablePointerValue,
  functionText,
} from "./Value";
import { joinInPlace, styleSpelling } from "../compiler/syntax/inheritDefaults";
import { luaPatternToJs, LuaPatternError } from "../program/stdlib/LuaPatterns";
import { executeLuaPattern, type PatternMatchResult } from "./executeLuaPattern";
import {
  STDLIB_SIGNATURES,
  missingStdLibArgMessage,
  pureStdLibTypes,
  stdLibRequiredArgs,
  type PureStdLibType,
  type StdLibSignature,
} from "../program/stdlib/StdLibSignatures";

export type NumericUnary = (v: number) => number;
export type NumericBinary = (a: number, b: number) => number;
export type StdLibFn = NumericUnary | NumericBinary;

export type StateAwareStdLibFn = (story: any, args: any[]) => any | undefined;

export interface StdLibEntry extends StdLibSignature {
  fn: StateAwareStdLibFn;
}

export type StateAwareStdLibEntry = StdLibEntry;

export function readTable(story: any, v: unknown): void {
  if (v instanceof ObjectValue) {
    story.state.variablesState.recordReactiveTableRead(v.value!);
  }
}

export function readFields(story: any, table: ObjectValue): TableFields {
  readTable(story, table);
  return asTableFields(blockFields(table, (level) => readMetatable(story, level)));
}

const readInheritedFields = (story: any, table: ObjectValue): TableFields =>
  asTableFields(
    blockFields(table, (level) => {
      if (level !== table) readMetatable(story, level);
    }),
  );

export function readMetatable(story: any, v: unknown): void {
  if (
    v instanceof ObjectValue &&
    story.state.variablesState.readsRecorded &&
    luauTypeOf(v) !== "function"
  ) {
    readTable(story, v);
    readTable(story, v.metatable);
  }
}

export function readInheritedEntry(
  story: any,
  level: ObjectValue,
  key: string,
): AbstractValue | undefined {
  readTable(story, level);
  return inheritedEntry(level, key);
}

const FOR_BOUNDS = ["initial value", "limit", "step"];

export function coerceNumber(v: any): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string") return parseLuauNumber(v);
  if (v != null && typeof v === "object" && "value" in v) {
    const raw = (v as any).value;
    if (typeof raw === "number") return raw;
    if (typeof raw === "string") return parseLuauNumber(raw);
  }
  return null;
}

export function luauNumberToString(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (Object.is(n, -0)) return "-0";
  return String(n);
}

function checkBitField(field: number, width: number, name: string): void {
  if (field < 0) {
    throw new StoryException(
      `invalid argument #2 to '${name}' (field cannot be negative)`,
    );
  }
  if (width <= 0) {
    throw new StoryException(
      `invalid argument #3 to '${name}' (width must be positive)`,
    );
  }
  if (field + width > 32) {
    throw new StoryException("trying to access non-existent bits");
  }
}

function luaLshift(v: number, n: number): number {
  const c = Math.trunc(n);
  if (c < 0) return luaRshift(v, -c);
  if (c >= 32) return 0;
  return (v << c) >>> 0;
}

function luaRshift(v: number, n: number): number {
  const c = Math.trunc(n);
  if (c < 0) return luaLshift(v, -c);
  if (c >= 32) return 0;
  return (v >>> 0) >>> c;
}

export function parseLuauNumber(s: string): number | null {
  const t = s.trim();
  if (t === "") return null;
  if (t === "nan" || t === "-nan") return NaN;
  if (t === "inf") return Infinity;
  if (t === "-inf") return -Infinity;
  const n = Number(t);
  return Number.isNaN(n) ? null : n;
}

function toUint64(n: number): bigint {
  if (!Number.isFinite(n)) return 0n;
  return BigInt.asUintN(64, BigInt(Math.trunc(n)));
}

function luauPointerId(context: VmContext, o: object, counted: boolean): string {
  return "0x" + context.printedId(o, counted).toString(16).padStart(8, "0");
}

export function luauToString(story: any, v: any, counted = true): string {
  if (v == null) return "nil";
  if (v instanceof PartsValue) return v.toString();
  readMetatable(story, v);
  if (v instanceof ObjectValue && v.metatable instanceof ObjectValue) {
    const handler = (v.metatable.value as Map<string, AbstractValue>)?.get(
      "__tostring",
    );
    if (handler != null && !(handler instanceof NullValue)) {
      const results = story.CallMetamethod(handler, [v], counted);
      const first = oneValue(results[0] ?? null);
      if (first instanceof StringValue) return first.value ?? "";
      if (first != null && "value" in (first as any)) {
        const raw = (first as any).value;
        if (typeof raw === "string") return raw;
        if (typeof raw === "number") return luauNumberToString(raw);
      }
      return story.Error("'__tostring' must return a string");
    }
  }
  const fnText = functionText(v, (ref) => story.FunctionLabel(ref));
  if (fnText !== null) return fnText;
  if (typeof v === "object" && "value" in v) {
    const raw = (v as any).value;
    if (raw instanceof Map) {
      return `table: ${luauPointerId(story.context, raw, counted)}`;
    }
    if (raw == null) return "nil";
    if (typeof raw === "boolean") return raw ? "true" : "false";
    if (typeof raw === "number") return luauNumberToString(raw);
    return String(raw);
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return luauNumberToString(v);
  return String(v);
}

export function coerceString(v: any): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number") return luauNumberToString(v);
  if (v != null && typeof v === "object" && "value" in v) {
    const raw = (v as any).value;
    if (typeof raw === "string") return raw;
    if (typeof raw === "number") return luauNumberToString(raw);
  }
  return null;
}

function requireStdLibArg(
  story: any,
  v: any,
  index: number,
  name: string,
): void {
  const missing =
    v === undefined ||
    v instanceof Void ||
    (v instanceof MultiValue && v.values.length === 0);
  if (missing) {
    story.Error(missingStdLibArgMessage(name, index));
  }
}

function requireTableArg(
  story: any,
  v: any,
  index: number,
  name: string,
): ObjectValue {
  const missing =
    v === undefined ||
    v instanceof Void ||
    (v instanceof MultiValue && v.values.length === 0);
  if (missing) {
    story.Error(`missing argument #${index} to '${name}' (table expected)`);
  }
  const raw = v instanceof MultiValue ? v.values[0] : v;
  if (!(raw instanceof ObjectValue) || isStdLibMarker(raw)) {
    story.Error(
      `invalid argument #${index} to '${name}' (table expected, got ${luauTypeOf(raw)})`,
    );
  }
  return raw as ObjectValue;
}

function findTableBorder(x: ReadonlyMap<string, any> | TableFields): number {
  const cap: number = (x as any).__luauCapacity ?? 0;
  const least = cap > 0 && holdsValue(x, String(cap)) ? cap : 0;
  let b: number = Math.max((x as any).__luauBoundary ?? 0, least);
  while (b > least && !holdsValue(x, String(b))) b--;
  while (holdsValue(x, String(b + 1))) b++;
  return b;
}

export function luauTableBorder(x: Map<string, any>): number {
  const b = findTableBorder(x);
  (x as any).__luauBoundary = b;
  return b;
}

export function tableLength(story: any, table: ObjectValue): number {
  const map = table.value!;
  if (isBlock(table)) return findTableBorder(blockFields(table));
  const hint = (map as any).__luauBoundary;
  story.state.variablesState.PrepareTableWrite?.(table);
  const border = luauTableBorder(map);
  if ((map as any).__luauBoundary !== hint) {
    story.state.variablesState.BookkeepingBarrier(table);
  }
  return border;
}

export function luauTypeOf(v: any): string {
  if (v == null) return "nil";
  if (typeof v === "object" && "value" in v) {
    if (v instanceof SymbolValue || v instanceof VariablePointerValue) {
      return "function";
    }
    const raw = (v as any).value;
    if (raw == null) return "nil";
    if (typeof raw === "number") return "number";
    if (typeof raw === "string") return "string";
    if (typeof raw === "boolean") return "boolean";
    if (raw instanceof Map) {
      if (raw.has("__closure_fn")) return "function";
      if (stdLibMarkerMapName(raw) !== null) return "function";
      if (raw.has("__userdata")) return "userdata";
      return "table";
    }
    if (typeof raw === "object") return "table";
  }
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "boolean";
  return "userdata";
}

export function isTruthy(v: any): boolean {
  if (v == null) return false;
  if (v === false) return false;
  if (typeof v === "object" && "value" in v) {
    const raw = (v as any).value;
    if (raw == null || raw === false) return false;
  }
  if (v instanceof Void) {
    return false;
  }
  return true;
}

function protectedSuccess(values: readonly AbstractValue[]): MultiValue {
  const flat: AbstractValue[] = [new BoolValue(true)];
  for (const v of values) {
    if (v instanceof MultiValue) flat.push(...v.values);
    else flat.push(v);
  }
  return new MultiValue(flat);
}

export function resolveInit(arg: any, strLen: number): number {
  const n = coerceNumber(arg);
  if (n == null) return 1;
  let i = Math.floor(n);
  if (i < 0) i = Math.max(strLen + i + 1, 1);
  else if (i === 0) i = 1;
  if (i > strLen + 1) i = strLen + 1;
  return i;
}

const PACK_MAXINTSIZE = 16;
const PACK_SZINT = 8;
const PACK_MAXALIGN = 8;
const PACK_MAXSSIZE = 1 << 30;
const PACK_INT_MAX = 2147483647;

type PackItem =
  | {
      kind: "int";
      size: number;
      signed: boolean;
      littleEndian: boolean;
      align: number;
    }
  | { kind: "float"; size: 4 | 8; littleEndian: boolean; align: number }
  | { kind: "char"; size: number }
  | { kind: "string"; lenSize: number; littleEndian: boolean; align: number }
  | { kind: "zstr" }
  | { kind: "padding" }
  | { kind: "alignpad"; align: number };

function packDataSize(item: PackItem): number {
  switch (item.kind) {
    case "int":
    case "float":
    case "char":
      return item.size;
    case "string":
      return item.lenSize;
    case "padding":
      return 1;
    default:
      return 0;
  }
}

function packItemAlign(item: PackItem): number {
  return "align" in item ? item.align : 0;
}

function packPadCount(align: number, pos: number): number {
  if (align <= 1) return 0;
  return (align - (pos & (align - 1))) & (align - 1);
}

function parsePackFormat(fmt: string, story: any): PackItem[] | null {
  const items: PackItem[] = [];
  let i = 0;
  let littleEndian = true;
  let maxAlign = 1;

  const isDigit = () => {
    const c = fmt.charCodeAt(i);
    return c >= 48 && c <= 57;
  };

  const getNum = (df: number): number => {
    if (i >= fmt.length || !isDigit()) return df;
    let a = 0;
    do {
      a = a * 10 + (fmt.charCodeAt(i++) - 48);
    } while (i < fmt.length && isDigit() && a <= (PACK_INT_MAX - 9) / 10);
    if (a > PACK_MAXSSIZE || (i < fmt.length && isDigit())) {
      story.Error("string.pack: size specifier is too large");
    }
    return a;
  };

  const getNumLimit = (df: number): number => {
    const sz = getNum(df);
    if (sz > PACK_MAXINTSIZE || sz <= 0) {
      story.Error(
        `string.pack: integral size (${sz}) out of limits [1,${PACK_MAXINTSIZE}]`,
      );
    }
    return sz;
  };

  type PackOpt =
    | { k: "int"; size: number; signed: boolean }
    | { k: "float"; size: 4 | 8 }
    | { k: "char"; size: number }
    | { k: "string"; lenSize: number }
    | { k: "zstr" }
    | { k: "padding" }
    | { k: "alignpad" }
    | { k: "nop" };

  const optSize = (o: PackOpt): number => {
    switch (o.k) {
      case "int":
      case "float":
      case "char":
        return o.size;
      case "string":
        return o.lenSize;
      case "padding":
        return 1;
      default:
        return 0;
    }
  };

  const getOption = (): PackOpt | null => {
    const c = fmt.charAt(i++);
    switch (c) {
      case "b":
        return { k: "int", size: 1, signed: true };
      case "B":
        return { k: "int", size: 1, signed: false };
      case "h":
        return { k: "int", size: 2, signed: true };
      case "H":
        return { k: "int", size: 2, signed: false };
      case "l":
        return { k: "int", size: 8, signed: true };
      case "L":
        return { k: "int", size: 8, signed: false };
      case "j":
        return { k: "int", size: 4, signed: true };
      case "J":
      case "T":
        return { k: "int", size: 4, signed: false };
      case "f":
        return { k: "float", size: 4 };
      case "d":
      case "n":
        return { k: "float", size: 8 };
      case "i":
        return { k: "int", size: getNumLimit(4), signed: true };
      case "I":
        return { k: "int", size: getNumLimit(4), signed: false };
      case "s":
        return { k: "string", lenSize: getNumLimit(4) };
      case "c": {
        const size = getNum(-1);
        if (size === -1) {
          story.Error("string.pack: missing size for format option 'c'");
          return null;
        }
        return { k: "char", size };
      }
      case "z":
        return { k: "zstr" };
      case "x":
        return { k: "padding" };
      case "X":
        return { k: "alignpad" };
      case " ":
        return { k: "nop" };
      case "<":
        littleEndian = true;
        return { k: "nop" };
      case ">":
        littleEndian = false;
        return { k: "nop" };
      case "=":
        littleEndian = true;
        return { k: "nop" };
      case "!":
        maxAlign = getNumLimit(PACK_MAXALIGN);
        return { k: "nop" };
      default:
        story.Error(`string.pack: invalid format option '${c}'`);
        return null;
    }
  };

  while (i < fmt.length) {
    const opt = getOption();
    if (opt == null) return null;
    let align = optSize(opt);
    if (opt.k === "alignpad") {
      if (i >= fmt.length) {
        story.Error("string.pack: invalid next option for option 'X'");
        return null;
      }
      const next = getOption();
      if (next == null) return null;
      align = optSize(next);
      if (next.k === "char" || align === 0) {
        story.Error("string.pack: invalid next option for option 'X'");
        return null;
      }
    }
    let resolvedAlign = 0;
    if (align > 1 && opt.k !== "char") {
      if (align > maxAlign) align = maxAlign;
      if ((align & (align - 1)) !== 0) {
        story.Error("string.pack: format asks for alignment not power of 2");
        return null;
      }
      resolvedAlign = align;
    }
    switch (opt.k) {
      case "int":
        items.push({
          kind: "int",
          size: opt.size,
          signed: opt.signed,
          littleEndian,
          align: resolvedAlign,
        });
        break;
      case "float":
        items.push({
          kind: "float",
          size: opt.size,
          littleEndian,
          align: resolvedAlign,
        });
        break;
      case "char":
        items.push({ kind: "char", size: opt.size });
        break;
      case "string":
        items.push({
          kind: "string",
          lenSize: opt.lenSize,
          littleEndian,
          align: resolvedAlign,
        });
        break;
      case "zstr":
        items.push({ kind: "zstr" });
        break;
      case "padding":
        items.push({ kind: "padding" });
        break;
      case "alignpad":
        items.push({ kind: "alignpad", align: resolvedAlign });
        break;
      case "nop":
        break;
    }
  }
  return items;
}

function writePackedInt(
  bytes: number[],
  n: bigint,
  size: number,
  littleEndian: boolean,
  negFill: boolean,
) {
  const low = BigInt.asUintN(64, n);
  const buff = new Array<number>(size);
  for (let k = 0; k < size; k++) {
    const b =
      k < PACK_SZINT
        ? Number((low >> BigInt(8 * k)) & 0xffn)
        : negFill
          ? 0xff
          : 0x00;
    buff[littleEndian ? k : size - 1 - k] = b;
  }
  for (const b of buff) bytes.push(b);
}

function readPackedInt(
  data: string,
  offset: number,
  size: number,
  signed: boolean,
  littleEndian: boolean,
  story: any,
): number {
  const byteAt = (k: number) =>
    data.charCodeAt(offset + (littleEndian ? k : size - 1 - k)) & 0xff;
  const limit = Math.min(size, PACK_SZINT);
  let res = 0n;
  for (let k = limit - 1; k >= 0; k--) {
    res = (res << 8n) | BigInt(byteAt(k));
  }
  if (size < PACK_SZINT) {
    if (signed) {
      const mask = 1n << BigInt(8 * size - 1);
      res = (res ^ mask) - mask;
    }
  } else if (size > PACK_SZINT) {
    const fill = !signed || BigInt.asIntN(64, res) >= 0n ? 0 : 0xff;
    for (let k = limit; k < size; k++) {
      if (byteAt(k) !== fill) {
        story.Error(
          `string.unpack: ${size}-byte integer does not fit into Lua Integer`,
        );
      }
    }
  }
  return signed
    ? Number(BigInt.asIntN(64, res))
    : Number(BigInt.asUintN(64, res));
}

function bytesToString(bytes: number[]): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

function packString(fmt: string, args: any[], story: any): string | null {
  const items = parsePackFormat(fmt, story);
  if (items == null) return null;
  const bytes: number[] = [];
  let argIdx = 0;
  const nextNumber = (): number | null => {
    if (argIdx >= args.length) {
      story.Error("string.pack: not enough arguments for format");
      return null;
    }
    const n = coerceNumber(args[argIdx++]);
    if (n == null) {
      story.Error("string.pack: number expected");
      return null;
    }
    return n;
  };
  const nextString = (): string | null => {
    if (argIdx >= args.length) {
      story.Error("string.pack: not enough arguments for format");
      return null;
    }
    const s = coerceString(args[argIdx++]);
    if (s == null) {
      story.Error("string.pack: string expected");
      return null;
    }
    return s;
  };
  for (const item of items) {
    const pad = packPadCount(packItemAlign(item), bytes.length);
    for (let k = 0; k < pad; k++) bytes.push(0);
    if (item.kind === "alignpad") continue;
    if (item.kind === "padding") {
      bytes.push(0);
      continue;
    }
    if (item.kind === "int") {
      const raw = nextNumber();
      if (raw == null) return null;
      if (!Number.isFinite(raw)) {
        story.Error("string.pack: number has no integer representation");
        return null;
      }
      const n = BigInt(Math.trunc(raw));
      if (item.size < PACK_SZINT) {
        if (item.signed) {
          const lim = 1n << BigInt(item.size * 8 - 1);
          if (!(-lim <= n && n < lim)) {
            story.Error("string.pack: integer overflow");
            return null;
          }
        } else if (BigInt.asUintN(64, n) >= 1n << BigInt(item.size * 8)) {
          story.Error("string.pack: unsigned overflow");
          return null;
        }
      }
      writePackedInt(
        bytes,
        n,
        item.size,
        item.littleEndian,
        item.signed && n < 0n,
      );
    } else if (item.kind === "float") {
      const n = nextNumber();
      if (n == null) return null;
      const view = new DataView(new ArrayBuffer(item.size));
      if (item.size === 4) view.setFloat32(0, n, item.littleEndian);
      else view.setFloat64(0, n, item.littleEndian);
      for (let k = 0; k < item.size; k++) bytes.push(view.getUint8(k));
    } else if (item.kind === "char") {
      const s = nextString();
      if (s == null) return null;
      if (s.length > item.size) {
        story.Error("string.pack: string longer than given size");
        return null;
      }
      for (let k = 0; k < s.length; k++) bytes.push(s.charCodeAt(k) & 0xff);
      for (let k = s.length; k < item.size; k++) bytes.push(0);
    } else if (item.kind === "string") {
      const s = nextString();
      if (s == null) return null;
      if (
        item.lenSize < PACK_SZINT &&
        s.length >= 2 ** (8 * item.lenSize)
      ) {
        story.Error("string.pack: string length does not fit in given size");
        return null;
      }
      writePackedInt(
        bytes,
        BigInt(s.length),
        item.lenSize,
        item.littleEndian,
        false,
      );
      for (let k = 0; k < s.length; k++) bytes.push(s.charCodeAt(k) & 0xff);
    } else if (item.kind === "zstr") {
      const s = nextString();
      if (s == null) return null;
      for (let k = 0; k < s.length; k++) {
        const c = s.charCodeAt(k) & 0xff;
        if (c === 0) {
          story.Error("string.pack: string contains zeros");
          return null;
        }
        bytes.push(c);
      }
      bytes.push(0);
    }
  }
  return bytesToString(bytes);
}

function unpackString(
  fmt: string,
  data: string,
  posArg: number,
  story: any,
): { values: AbstractValue[]; nextPos: number } | null {
  const ld = data.length;
  let rel = Math.trunc(posArg);
  if (rel < 0) rel += ld + 1;
  if (rel < 0) rel = 0;
  let pos = rel - 1;
  if (pos < 0) pos = 0;
  if (pos > ld) {
    story.Error("string.unpack: initial position out of string");
    return null;
  }
  const items = parsePackFormat(fmt, story);
  if (items == null) return null;
  const values: AbstractValue[] = [];
  for (const item of items) {
    const pad = packPadCount(packItemAlign(item), pos);
    const size = packDataSize(item);
    if (pad + size > ld - pos) {
      story.Error("string.unpack: data string too short");
      return null;
    }
    pos += pad;
    if (item.kind === "int") {
      values.push(
        new IntValue(
          readPackedInt(
            data,
            pos,
            item.size,
            item.signed,
            item.littleEndian,
            story,
          ),
        ),
      );
    } else if (item.kind === "float") {
      const view = new DataView(new ArrayBuffer(item.size));
      for (let k = 0; k < item.size; k++) {
        view.setUint8(k, data.charCodeAt(pos + k) & 0xff);
      }
      values.push(
        new FloatValue(
          item.size === 4
            ? view.getFloat32(0, item.littleEndian)
            : view.getFloat64(0, item.littleEndian),
        ),
      );
    } else if (item.kind === "char") {
      values.push(new StringValue(data.slice(pos, pos + item.size)));
    } else if (item.kind === "string") {
      const len = readPackedInt(
        data,
        pos,
        item.lenSize,
        false,
        item.littleEndian,
        story,
      );
      if (len > ld - pos - size) {
        story.Error("string.unpack: data string too short");
        return null;
      }
      values.push(new StringValue(data.slice(pos + size, pos + size + len)));
      pos += len;
    } else if (item.kind === "zstr") {
      let end = pos;
      while (end < ld && data.charCodeAt(end) !== 0) end++;
      if (end >= ld) {
        story.Error("string.unpack: unfinished string for format 'z'");
        return null;
      }
      values.push(new StringValue(data.slice(pos, end)));
      pos = end + 1;
    }
    pos += size;
  }
  return { values, nextPos: pos + 1 };
}

function packSize(fmt: string, story: any): number | null {
  const items = parsePackFormat(fmt, story);
  if (items == null) return null;
  let total = 0;
  for (const item of items) {
    if (item.kind === "string" || item.kind === "zstr") {
      story.Error("string.packsize: variable-length format");
      return null;
    }
    const size = packPadCount(packItemAlign(item), total) + packDataSize(item);
    if (total > PACK_MAXSSIZE - size) {
      story.Error("string.packsize: format result too large");
      return null;
    }
    total += size;
  }
  return total;
}

interface DateFields {
  year: number;
  month: number;
  day: number;
  hour: number;
  min: number;
  sec: number;
  wday: number;
  yday: number;
  isdst: boolean;
  weekdayName: string;
  monthName: string;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function dayOfYear(year: number, month: number, day: number): number {
  const daysPerMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const isLeap =
    (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  let d = day;
  for (let m = 1; m < month; m++) {
    d += daysPerMonth[m - 1]!;
    if (m === 2 && isLeap) d += 1;
  }
  return d;
}

const SECONDS_PER_DAY = 86_400;

function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYearFromMarch =
    Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYearFromMarch;
  return era * 146_097 + dayOfEra - 719_468;
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const dayOfEra = z - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYearFromMarch =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthFromMarch = Math.floor((5 * dayOfYearFromMarch + 2) / 153);
  const day = dayOfYearFromMarch - Math.floor((153 * monthFromMarch + 2) / 5) + 1;
  const month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
  return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

function dateFieldsAt(unixTime: number, isdst: boolean): DateFields {
  const days = Math.floor(unixTime / SECONDS_PER_DAY);
  const ofDay = unixTime - days * SECONDS_PER_DAY;
  const { year, month, day } = civilFromDays(days);
  const weekday = (((days + 4) % 7) + 7) % 7;
  return {
    year,
    month,
    day,
    hour: Math.floor(ofDay / 3600),
    min: Math.floor((ofDay % 3600) / 60),
    sec: Math.floor(ofDay % 60),
    wday: weekday + 1,
    yday: dayOfYear(year, month, day),
    isdst,
    weekdayName: WEEKDAY_NAMES[weekday]!,
    monthName: MONTH_NAMES[month - 1]!,
  };
}

function getDateFieldsLocal(context: VmContext, unixTime: number): DateFields {
  const offset = context.localOffset(unixTime);
  const local = dateFieldsAt(unixTime + offset, false);
  const standardOffset = Math.min(
    context.host.localOffset(daysFromCivil(local.year, 1, 1) * SECONDS_PER_DAY - offset),
    context.host.localOffset(daysFromCivil(local.year, 7, 1) * SECONDS_PER_DAY - offset),
  );
  return { ...local, isdst: offset > standardOffset };
}

function getDateFieldsUTC(unixTime: number): DateFields {
  return dateFieldsAt(unixTime, false);
}

const MAX_DATE_SECONDS = 8.64e12;

function utcSeconds(
  year: number,
  month: number,
  day: number,
  hour: number,
  min: number,
  sec: number,
): number {
  const fullYear = year >= 0 && year <= 99 ? 1900 + year : year;
  const monthIndex = month - 1;
  const carriedYears = Math.floor(monthIndex / 12);
  const days = daysFromCivil(
    fullYear + carriedYears,
    monthIndex - carriedYears * 12 + 1,
    1,
  ) + day - 1;
  return days * SECONDS_PER_DAY + hour * 3600 + min * 60 + sec;
}

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

function pad3(n: number): string {
  if (n < 10) return "00" + n;
  if (n < 100) return "0" + n;
  return String(n);
}

function formatDateString(
  fmt: string,
  f: DateFields,
  story: any,
): string {
  let out = "";
  let i = 0;
  while (i < fmt.length) {
    const c = fmt.charAt(i);
    if (c !== "%") {
      out += c;
      i++;
      continue;
    }
    const next = fmt.charAt(i + 1);
    switch (next) {
      case "a":
        out += f.weekdayName.slice(0, 3);
        break;
      case "A":
        out += f.weekdayName;
        break;
      case "b":
      case "h":
        out += f.monthName.slice(0, 3);
        break;
      case "B":
        out += f.monthName;
        break;
      case "c":
        out += `${f.weekdayName.slice(0, 3)} ${f.monthName.slice(0, 3)} ${pad2(f.day)} ${pad2(f.hour)}:${pad2(f.min)}:${pad2(f.sec)} ${f.year}`;
        break;
      case "d":
        out += pad2(f.day);
        break;
      case "H":
        out += pad2(f.hour);
        break;
      case "I": {
        const h12 = f.hour % 12 === 0 ? 12 : f.hour % 12;
        out += pad2(h12);
        break;
      }
      case "j":
        out += pad3(f.yday);
        break;
      case "M":
        out += pad2(f.min);
        break;
      case "m":
        out += pad2(f.month);
        break;
      case "p":
        out += f.hour < 12 ? "AM" : "PM";
        break;
      case "S":
        out += pad2(f.sec);
        break;
      case "w":
        out += String(f.wday - 1);
        break;
      case "x":
        out += `${pad2(f.month)}/${pad2(f.day)}/${String(f.year).slice(-2)}`;
        break;
      case "X":
        out += `${pad2(f.hour)}:${pad2(f.min)}:${pad2(f.sec)}`;
        break;
      case "y":
        out += String(f.year % 100).padStart(2, "0");
        break;
      case "Y":
        out += String(f.year);
        break;
      case "Z":
        out += "UTC";
        break;
      case "%":
        out += "%";
        break;
      case "":
        story.Error("os.date: invalid conversion specifier '%'");
        return "";
      default:
        story.Error(`os.date: invalid conversion specifier '%${next}'`);
        return "";
    }
    i += 2;
  }
  return out;
}

const PERLIN_PERMUTATION = [
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225,
  140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247,
  120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177,
  33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165,
  71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211,
  133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25,
  63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196,
  135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217,
  226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206,
  59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248,
  152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22,
  39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246,
  97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51,
  145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84,
  204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114,
  67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
];
const PERLIN_P = new Uint8Array(512);
for (let i = 0; i < 256; i++) {
  PERLIN_P[i] = PERLIN_PERMUTATION[i]!;
  PERLIN_P[i + 256] = PERLIN_PERMUTATION[i]!;
}

const fr = Math.fround;

function perlinFade(t: number): number {
  const t6m15 = fr(fr(t * 6) - 15);
  const inner = fr(fr(t * t6m15) + 10);
  const ttt = fr(fr(t * t) * t);
  return fr(ttt * inner);
}

function perlinLerp(t: number, a: number, b: number): number {
  return fr(a + fr(t * fr(b - a)));
}

function perlinGrad(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return fr(((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v));
}

function perlinNoise(xIn: number, yIn: number, zIn: number): number {
  let x = fr(xIn);
  let y = fr(yIn);
  let z = fr(zIn);
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const fz = Math.floor(z);
  const X = fx & 255;
  const Y = fy & 255;
  const Z = fz & 255;
  x = fr(x - fx);
  y = fr(y - fy);
  z = fr(z - fz);
  const u = perlinFade(x);
  const v = perlinFade(y);
  const w = perlinFade(z);
  const A = PERLIN_P[X]! + Y;
  const AA = PERLIN_P[A]! + Z;
  const AB = PERLIN_P[A + 1]! + Z;
  const B = PERLIN_P[X + 1]! + Y;
  const BA = PERLIN_P[B]! + Z;
  const BB = PERLIN_P[B + 1]! + Z;
  return perlinLerp(
    w,
    perlinLerp(
      v,
      perlinLerp(
        u,
        perlinGrad(PERLIN_P[AA]!, x, y, z),
        perlinGrad(PERLIN_P[BA]!, fr(x - 1), y, z),
      ),
      perlinLerp(
        u,
        perlinGrad(PERLIN_P[AB]!, x, fr(y - 1), z),
        perlinGrad(PERLIN_P[BB]!, fr(x - 1), fr(y - 1), z),
      ),
    ),
    perlinLerp(
      v,
      perlinLerp(
        u,
        perlinGrad(PERLIN_P[AA + 1]!, x, y, fr(z - 1)),
        perlinGrad(PERLIN_P[BA + 1]!, fr(x - 1), y, fr(z - 1)),
      ),
      perlinLerp(
        u,
        perlinGrad(PERLIN_P[AB + 1]!, x, fr(y - 1), fr(z - 1)),
        perlinGrad(PERLIN_P[BB + 1]!, fr(x - 1), fr(y - 1), fr(z - 1)),
      ),
    ),
  );
}

function classifyGsubRepl(
  repl: any,
  story: any,
): "string" | "table" | "function" | "error" {
  if (repl == null) {
    story.Error("string.gsub: replacement argument is required");
    return "error";
  }
  if (coerceString(repl) != null || coerceNumber(repl) != null) {
    return "string";
  }
  if (repl instanceof ObjectValue) {
    const map = repl.value;
    if (
      map instanceof Map &&
      (map.has("__closure_fn") || stdLibMarkerMapName(map) !== null)
    ) {
      return "function";
    }
    return "table";
  }
  if (repl instanceof SymbolValue || repl instanceof VariablePointerValue) {
    return "function";
  }
  story.Error(
    "string.gsub: replacement must be a string, number, table, or function",
  );
  return "error";
}

function gsubTableLookup(
  story: any,
  tbl: ObjectValue,
  key: string,
): AbstractValue | null {
  let base: any = tbl;
  for (let depth = 0; depth < 32; depth++) {
    const read = (level: ObjectValue) => readMetatable(story, level);
    readTable(story, base);
    const direct =
      depth > 0
        ? readInheritedEntry(story, base, key)
        : ((base.value as Map<string, AbstractValue>)?.get(key) ?? nameFieldOf(base, key, read));
    if (direct != null) return direct;
    if (isBlock(base)) {
      read(base);
      base = inheritedFrom(base, read);
      if (!base) return null;
      continue;
    }
    const mt = base?.metatable;
    if (!(mt instanceof ObjectValue)) return null;
    readTable(story, mt);
    const idx = (mt.value as Map<string, AbstractValue>)?.get("__index");
    if (idx == null || idx instanceof NullValue) return null;
    if (
      idx instanceof ObjectValue &&
      !(idx.value as Map<string, AbstractValue>)?.has("__closure_fn")
    ) {
      base = idx;
      continue;
    }
    const results = story.CallMetamethod(idx, [base, new StringValue(key)]);
    return oneValue((results?.[0] as AbstractValue) ?? null);
  }
  return null;
}

function expandGsubStringRepl(
  template: string,
  matched: PatternMatchResult,
  wholeMatch: string,
  story: any,
): string | null {
  let out = "";
  let i = 0;
  while (i < template.length) {
    const c = template.charAt(i);
    if (c !== "%") {
      out += c;
      i++;
      continue;
    }
    const next = template.charAt(i + 1);
    if (next === "%") {
      out += "%";
      i += 2;
      continue;
    }
    if (next >= "0" && next <= "9") {
      const n = parseInt(next, 10);
      if (n === 0) {
        out += wholeMatch;
      } else if (n === 1 && matched.captures.length === 0) {
        out += wholeMatch;
      } else if (n <= matched.captures.length) {
        const cap = matched.captures[n - 1];
        out += cap == null ? "" : String(cap);
      } else {
        story.Error(
          `string.gsub: invalid capture index %${n} (pattern has ${matched.captures.length} capture${matched.captures.length === 1 ? "" : "s"})`,
        );
        return null;
      }
      i += 2;
      continue;
    }
    story.Error(
      `string.gsub: invalid escape "%${next || "<eof>"}" in replacement string`,
    );
    return null;
  }
  return out;
}

export function patternCapturesToValues(
  result: PatternMatchResult,
): AbstractValue[] {
  return result.captures.map((c) => {
    if (c == null) return new NullValue();
    if (typeof c === "number") return new IntValue(c);
    return new StringValue(c);
  });
}

function formatLuaString(story: any, fmt: string, args: any[]): string {
  let out = "";
  let i = 0;
  let argIdx = 0;
  const isDigit = (ch: string) => ch >= "0" && ch <= "9";
  while (i < fmt.length) {
    const ch = fmt.charAt(i);
    if (ch !== "%") {
      out += ch;
      i++;
      continue;
    }
    i++;
    if (fmt.charAt(i) === "%") {
      out += "%";
      i++;
      continue;
    }
    if (fmt.charAt(i) === "*") {
      i++;
      if (argIdx >= args.length) {
        story.Error(`missing argument #${argIdx + 2}`);
        return out;
      }
      out += luauAnyToDisplayString(story, args[argIdx++]);
      continue;
    }
    if (argIdx >= args.length) {
      story.Error(`missing argument #${argIdx + 2}`);
      return out;
    }
    const flagsStart = i;
    while (i < fmt.length && "-+ #0".indexOf(fmt.charAt(i)) >= 0) i++;
    if (i - flagsStart > 5) {
      story.Error("string.format: invalid format (repeated flags)");
      return out;
    }
    const flags = new Set(fmt.slice(flagsStart, i).split(""));
    let widthStr = "";
    while (widthStr.length < 2 && i < fmt.length && isDigit(fmt.charAt(i))) {
      widthStr += fmt.charAt(i++);
    }
    let precisionStr: string | null = null;
    if (fmt.charAt(i) === ".") {
      i++;
      precisionStr = "";
      while (
        precisionStr.length < 2 &&
        i < fmt.length &&
        isDigit(fmt.charAt(i))
      ) {
        precisionStr += fmt.charAt(i++);
      }
    }
    if (i < fmt.length && isDigit(fmt.charAt(i))) {
      story.Error(
        "string.format: invalid format (width or precision too long)",
      );
      return out;
    }
    const type = fmt.charAt(i);
    i++;
    if (type === "*") {
      story.Error("string.format: '%*' does not take a form");
      return out;
    }
    if (type === "" || !"diouxXeEfgGcsq".includes(type)) {
      story.Error(`string.format: invalid option '%${type}' to 'format'`);
      return out;
    }
    if (type === "s") {
      const argType = luauTypeOf(args[argIdx]);
      if (argType !== "string" && argType !== "number" && !(args[argIdx] instanceof PartsValue)) {
        story.Error(
          `invalid argument #${argIdx + 2} to 'format' (string expected, got ${argType})`,
        );
        return out;
      }
    }
    const arg =
      type === "s"
        ? luauAnyToDisplayString(story, args[argIdx++])
        : args[argIdx++];
    const width = widthStr ? parseInt(widthStr, 10) : 0;
    const precision =
      precisionStr == null
        ? null
        : precisionStr === ""
          ? 0
          : parseInt(precisionStr, 10);
    let formatted: string;
    try {
      formatted = formatOneSpec(arg, type, flags, precision);
    } catch (e) {
      story.Error(
        `string.format: ${(e as Error).message ?? String(e)} (for "%${type}")`,
      );
      formatted = "";
    }
    if (width > formatted.length) {
      if (flags.has("-")) {
        formatted = formatted.padEnd(width, " ");
      } else if (flags.has("0") && /[diouxXeEfgG]/.test(type)) {
        const signMatch = /^[-+ ]/.exec(formatted);
        if (signMatch) {
          formatted =
            signMatch[0] +
            formatted
              .slice(signMatch[0].length)
              .padStart(width - signMatch[0].length, "0");
        } else {
          formatted = formatted.padStart(width, "0");
        }
      } else {
        formatted = formatted.padStart(width, " ");
      }
    }
    out += formatted;
  }
  return out;
}

function luauAnyToDisplayString(story: any, v: any): string {
  const r = STDLIB_IMPLEMENTATIONS["tostring"]!(story, [v]);
  if (typeof r === "string") return r;
  return coerceString(r) ?? String(r);
}

function formatOneSpec(
  arg: any,
  type: string,
  flags: Set<string>,
  precision: number | null,
): string {
  const signPrefix = (n: number): string => {
    if (n < 0) return "";
    if (flags.has("+")) return "+";
    if (flags.has(" ")) return " ";
    return "";
  };
  const numericArg = (): number => {
    const n = coerceNumber(arg);
    if (n === null) {
      throw new Error("expected a number");
    }
    return n;
  };
  switch (type) {
    case "d":
    case "i": {
      const n = Math.trunc(numericArg());
      const abs = Math.abs(n);
      let body = String(abs);
      if (precision !== null) body = body.padStart(precision, "0");
      return (n < 0 ? "-" : signPrefix(n)) + body;
    }
    case "u": {
      const u = toUint64(numericArg()).toString();
      return precision !== null ? u.padStart(precision, "0") : u;
    }
    case "o": {
      let body = toUint64(numericArg()).toString(8);
      if (precision !== null) body = body.padStart(precision, "0");
      if (flags.has("#") && !body.startsWith("0")) body = "0" + body;
      return body;
    }
    case "x":
    case "X": {
      let body = toUint64(numericArg()).toString(16);
      if (type === "X") body = body.toUpperCase();
      if (precision !== null) body = body.padStart(precision, "0");
      if (flags.has("#")) body = (type === "X" ? "0X" : "0x") + body;
      return body;
    }
    case "e":
    case "E": {
      const n = numericArg();
      const p = precision ?? 6;
      let body = Math.abs(n).toExponential(p);
      body = body.replace(/e([+-])(\d)$/, "e$10$2");
      if (type === "E") body = body.toUpperCase();
      return (n < 0 ? "-" : signPrefix(n)) + body;
    }
    case "f": {
      const n = numericArg();
      const p = precision ?? 6;
      const abs = Math.abs(n);
      let body: string;
      if (!Number.isFinite(abs)) {
        body = Number.isNaN(abs) ? "nan" : "inf";
      } else if (abs >= 1e21) {
        body = BigInt(abs).toString() + (p > 0 ? "." + "0".repeat(p) : "");
      } else {
        body = abs.toFixed(p);
      }
      return (n < 0 ? "-" : signPrefix(n)) + body;
    }
    case "g":
    case "G": {
      const n = numericArg();
      const p = Math.max(1, precision ?? 6);
      const abs = Math.abs(n);
      let body: string;
      if (!isFinite(abs)) {
        body = Number.isNaN(abs) ? "nan" : "inf";
      } else if (abs === 0) {
        body = "0";
      } else {
        const exp = parseInt(abs.toExponential(p - 1).split("e")[1]!, 10);
        if (exp < -4 || exp >= p) {
          body = abs
            .toExponential(p - 1)
            .replace(/\.?0+e/, "e")
            .replace(/e([+-])(\d)$/, "e$10$2");
        } else {
          body = abs.toFixed(Math.max(0, p - 1 - exp));
          if (body.indexOf(".") >= 0) {
            body = body.replace(/\.?0+$/, "");
          }
        }
      }
      if (type === "G") body = body.toUpperCase();
      return (n < 0 ? "-" : signPrefix(n)) + body;
    }
    case "c": {
      const n = numericArg();
      return String.fromCodePoint(Math.trunc(n));
    }
    case "s": {
      const s = coerceString(arg) ?? (arg == null ? "nil" : String(arg));
      return precision !== null ? s.slice(0, precision) : s;
    }
    case "q": {
      const s = coerceString(arg) ?? "";
      return (
        '"' +
        s.replace(/[\\"\n\r\0]/g, (c) => {
          if (c === "\n") return "\\\n";
          if (c === "\r") return "\\r";
          if (c === "\0") return "\\000";
          return "\\" + c;
        }) +
        '"'
      );
    }
    default:
      throw new Error(`unsupported conversion "%${type}"`);
  }
}

function unpackImpl(story: any, args: any[], fnName: string): any[] {
  if (!(args[0] instanceof ObjectValue)) {
    story.Error(`${fnName}: first argument must be a table`);
    return [];
  }
  const map = readFields(story, args[0]);
  const i = args.length > 1 ? (coerceNumber(args[1]) ?? 1) : 1;
  const j = (args.length > 2 ? coerceNumber(args[2]) : null) ?? findTableBorder(map);
  if (j - i + 1 > 7999) {
    throw new StoryException("too many results to unpack");
  }
  const out: any[] = [];
  for (let k = i; k <= j; k++) {
    out.push(valueIn(map, String(k)) ?? null);
  }
  return out;
}

export function luauStringToBytes(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp <= 0xff) out.push(cp);
    else if (cp <= 0x7ff) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp <= 0xffff)
      out.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    else
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
  }
  return out;
}

const UTF8_DECODE_LIMITS = [0xff, 0x7f, 0x7ff, 0xffff];
function utf8DecodeBytes(
  bytes: number[],
  i: number,
): { code: number; next: number } | null {
  const c = bytes[i];
  if (c === undefined) return null;
  if (c < 0x80) return { code: c, next: i + 1 };
  let count = 0;
  let res = 0;
  let cshift = c;
  while (cshift & 0x40) {
    count++;
    const cc = bytes[i + count];
    if (cc === undefined || (cc & 0xc0) !== 0x80) return null;
    res = (res << 6) | (cc & 0x3f);
    cshift = (cshift << 1) & 0xff_ff;
  }
  res |= (cshift & 0x7f) << (count * 5);
  if (count > 3 || res > 0x10ffff || res <= UTF8_DECODE_LIMITS[count]!) {
    return null;
  }
  if (res >= 0xd800 && res < 0xe000) return null;
  return { code: res, next: i + count + 1 };
}

const utf8IsCont = (bytes: number[], i: number) =>
  ((bytes[i] ?? 0) & 0xc0) === 0x80;

function utf8PosRelat(pos: number, len: number): number {
  if (pos >= 0) return pos;
  if (-pos > len) return 0;
  return len + pos + 1;
}


import { checkNumberArg } from "./MethodDispatch";
export {
  callBuiltinMethod,
  METHOD_DISPATCH,
} from "./MethodDispatch";


export const BUILTIN_ITER_TAG = "__builtin_iter";

export const GLOBALS_PROXY_TAG = "__globals_proxy";
const BUILTIN_ITER_STATE = "__builtin_iter_state";
const BUILTIN_ITER_CURSOR = "__builtin_iter_cursor";

type IterStep = (
  state: AbstractValue,
  cursor: AbstractValue | null,
  scratch: Map<string, AbstractValue> | null,
  read: (table: ObjectValue) => TableFields,
) => { values: AbstractValue[]; nextCursor: AbstractValue } | null;

const ITER_KEY_SNAPSHOT = "__iter_key_snapshot";

const BUILTIN_ITERATORS: Record<string, IterStep> = {
  pairs: (state, cursor, scratch, read) => {
    if (!(state instanceof ObjectValue) || !state.value) return null;
    const map = read(state);
    const atStart =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value === null;
    let keys: string[];
    if (scratch) {
      if (atStart || !scratch.has(ITER_KEY_SNAPSHOT)) {
        keys = Array.from(withClearedEntries(map).keys());
        scratch.set(ITER_KEY_SNAPSHOT, keys as any);
      } else {
        keys = scratch.get(ITER_KEY_SNAPSHOT) as any as string[];
      }
    } else {
      keys = Array.from(withClearedEntries(map).keys());
    }
    let idx: number;
    if (atStart) {
      idx = 0;
    } else {
      const cstr =
        typeof (cursor as any).value === "string"
          ? (cursor as any).value
          : String((cursor as any).value);
      const i = keys.indexOf(cstr);
      idx = i < 0 ? keys.length : i + 1;
    }
    while (idx < keys.length && !holdsValue(map, keys[idx]!)) idx++;
    if (idx >= keys.length) return null;
    const key = keys[idx]!;
    const value = valueIn(map, key)!;
    const keyValue: AbstractValue = /^-?\d+$/.test(key)
      ? new IntValue(parseInt(key, 10))
      : new StringValue(key);
    return {
      values: [keyValue, value],
      nextCursor: new StringValue(key),
    };
  },
  ipairs: (state, cursor, _scratch, read) => {
    if (!(state instanceof ObjectValue) || !state.value) return null;
    const map = read(state);
    const prev =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value === null
        ? 0
        : Number((cursor as any).value);
    const i = prev + 1;
    const v = valueIn(map, String(i));
    if (v === undefined) return null;
    return { values: [new IntValue(i), v], nextCursor: new IntValue(i) };
  },
  instances: (state, cursor, scratch, read) => {
    if (!(state instanceof ObjectValue) || !state.value) return null;
    const home = instanceHome(state);
    const map = home.value as Map<string, AbstractValue> | null;
    if (!map) return null;
    read(home);
    const atStart =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value === null;
    let keys: string[];
    const memberKeys = () => {
      for (const level of defineChain(state)) {
        read(level);
        if (level.metatable) read(level.metatable);
      }
      return instanceKeys(state, home);
    };
    if (scratch) {
      if (atStart || !scratch.has(ITER_KEY_SNAPSHOT)) {
        keys = memberKeys();
        scratch.set(ITER_KEY_SNAPSHOT, keys as any);
      } else {
        keys = scratch.get(ITER_KEY_SNAPSHOT) as any as string[];
      }
    } else {
      keys = memberKeys();
    }
    let idx: number;
    if (atStart) {
      idx = 0;
    } else {
      const cstr = String((cursor as any).value);
      const i = keys.indexOf(cstr);
      idx = i < 0 ? keys.length : i + 1;
    }
    while (idx < keys.length && !isDefineTable(map.get(keys[idx]!))) idx++;
    if (idx >= keys.length) return null;
    const key = keys[idx]!;
    return {
      values: [new StringValue(key), map.get(key)! as AbstractValue],
      nextCursor: new StringValue(key),
    };
  },
  iinstances: (state, cursor, scratch, read) => {
    if (!(state instanceof ObjectValue) || !state.value) return null;
    const home = instanceHome(state);
    const map = home.value as Map<string, AbstractValue> | null;
    if (!map) return null;
    read(home);
    const atStart =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value === null;
    let keys: string[];
    const memberKeys = () => {
      for (const level of defineChain(state)) {
        read(level);
        if (level.metatable) read(level.metatable);
      }
      return instanceKeys(state, home);
    };
    if (scratch) {
      if (atStart || !scratch.has(ITER_KEY_SNAPSHOT)) {
        keys = memberKeys();
        scratch.set(ITER_KEY_SNAPSHOT, keys as any);
      } else {
        keys = scratch.get(ITER_KEY_SNAPSHOT) as any as string[];
      }
    } else {
      keys = memberKeys();
    }
    const prev = atStart ? 0 : Number((cursor as any).value);
    let idx = prev;
    while (idx < keys.length && !isDefineTable(map.get(keys[idx]!))) idx++;
    if (idx >= keys.length) return null;
    return {
      values: [new IntValue(idx + 1), map.get(keys[idx]!)! as AbstractValue],
      nextCursor: new IntValue(idx + 1),
    };
  },
  utf8codes: (state, cursor) => {
    let input: string | null = null;
    if (state instanceof StringValue) {
      input = state.value;
    } else if (state instanceof ObjectValue) {
      const stateMap = state.value as Map<string, AbstractValue> | null;
      const inputVal = stateMap?.get(UTF8CODES_INPUT);
      input = inputVal instanceof Value ? (inputVal.value as string) : null;
    }
    if (input == null) return null;
    const bytes = luauStringToBytes(input);
    const len = bytes.length;
    const prev =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value == null
        ? 0
        : Math.trunc(Number((cursor as any).value));
    let n = prev - 1;
    if (n < 0) {
      n = 0;
    } else if (n < len) {
      n++;
      while (utf8IsCont(bytes, n)) n++;
    }
    if (n >= len) return null;
    const d = utf8DecodeBytes(bytes, n);
    if (d === null || utf8IsCont(bytes, d.next)) {
      throw new StoryException("invalid UTF-8 code");
    }
    return {
      values: [new IntValue(n + 1), new IntValue(d.code)],
      nextCursor: new IntValue(n + 1),
    };
  },
  gmatch: (state, cursor) => {
    if (!(state instanceof ObjectValue)) return null;
    const stateMap = state.value as Map<string, AbstractValue> | null;
    if (!stateMap) return null;
    const inputVal = stateMap.get(GMATCH_INPUT);
    const patternVal = stateMap.get(GMATCH_PATTERN);
    const input =
      inputVal instanceof Value ? (inputVal.value as string) : null;
    const pattern =
      patternVal instanceof Value ? (patternVal.value as string) : null;
    if (input == null || pattern == null) return null;
    let offset =
      cursor == null ||
      cursor instanceof NullValue ||
      (cursor as any).value == null
        ? 0
        : Number((cursor as any).value);
    let compiled;
    try {
      compiled = luaPatternToJs(pattern);
    } catch {
      return null;
    }
    if (offset > input.length) return null;
    const matched = executeLuaPattern(compiled, input, offset);
    if (!matched) return null;
    const matchEnd = matched.index + matched.length;
    const values: AbstractValue[] =
      compiled.captureCount === 0
        ? [new StringValue(input.slice(matched.index, matchEnd))]
        : patternCapturesToValues(matched);
    const nextOffset = matched.length === 0 ? matchEnd + 1 : matchEnd;
    return { values, nextCursor: new IntValue(nextOffset) };
  },
};

const GMATCH_INPUT = "__gmatch_input";
const GMATCH_PATTERN = "__gmatch_pattern";
const UTF8CODES_INPUT = "__utf8codes_input";

function makeBuiltinIterator(name: string, table: ObjectValue): ObjectValue {
  const map = new Map<string, AbstractValue>();
  map.set(BUILTIN_ITER_TAG, new StringValue(name));
  map.set(BUILTIN_ITER_STATE, table);
  map.set(BUILTIN_ITER_CURSOR, new NullValue());
  return new ObjectValue(map);
}

export function stepBuiltinIterator(
  iter: ObjectValue,
  stateArg: AbstractValue | null | undefined,
  ctrlArg: AbstractValue | null | undefined,
  read: (table: ObjectValue) => TableFields,
): AbstractValue {
  const map = iter.value as Map<string, AbstractValue> | null;
  if (!map) return new NullValue();
  const tagVal = map.get(BUILTIN_ITER_TAG);
  const name = (tagVal as Value<string> | undefined)?.value;
  if (!name) return new NullValue();
  const step = BUILTIN_ITERATORS[name];
  if (!step) return new NullValue();

  const explicitState =
    stateArg != null && !(stateArg instanceof NullValue) ? stateArg : null;
  if (explicitState !== null) {
    const result = step(explicitState, ctrlArg ?? null, map, read);
    if (!result) return new NullValue();
    if (result.values.length === 0) return new NullValue();
    if (result.values.length === 1) return result.values[0]!;
    return new MultiValue(result.values);
  }

  const state = map.get(BUILTIN_ITER_STATE) as AbstractValue | undefined;
  if (state == null) return new NullValue();
  const cursor = (map.get(BUILTIN_ITER_CURSOR) ?? null) as AbstractValue | null;
  const result = step(state, cursor, map, read);
  if (!result) {
    return new NullValue();
  }
  map.set(BUILTIN_ITER_CURSOR, result.nextCursor);
  if (result.values.length === 0) return new NullValue();
  if (result.values.length === 1) return result.values[0]!;
  return new MultiValue(result.values);
}

const DEFINE_MARKER = "__define";
const DEFINE_PARENT_MARKER = "__defineParent";

function metatableMap(v: AbstractValue | null): Map<
  string,
  AbstractValue
> | null {
  if (v instanceof ObjectValue && v.metatable instanceof ObjectValue) {
    return v.metatable.value as Map<string, AbstractValue>;
  }
  return null;
}

type Written = (table: ObjectValue | null | undefined) => void;
const writtenIn =
  (story: any): Written =>
  (table) => {
    if (!table) return;
    story.state.variablesState.WriteBarrier(table);
    story.namedDefinitions.wrote(table);
  };

function defineChain(start: ObjectValue): ObjectValue[] {
  const chain: ObjectValue[] = [];
  let cur: ObjectValue | null = start;
  let guard = 0;
  while (cur instanceof ObjectValue && guard++ < 64) {
    chain.push(cur);
    const idx: AbstractValue | null =
      metatableMap(cur)?.get("__index") ?? null;
    cur = idx instanceof ObjectValue ? idx : null;
  }
  return chain;
}

function copyStoreDefaults(
  chain: ObjectValue[],
  target: ObjectValue,
  written: Written = () => {},
): void {
  const storeKeys = new Set<string>();
  for (const level of chain) {
    const storeList = (level.value as Map<string, AbstractValue>)?.get(
      "__storeProps",
    );
    if (!(storeList instanceof ObjectValue)) continue;
    for (const nameVal of (
      storeList.value as Map<string, AbstractValue>
    ).values()) {
      const propName = coerceString(nameVal);
      if (propName) storeKeys.add(propName);
    }
  }
  for (const propName of storeKeys) {
    if (target.value!.has(propName)) continue;
    for (const level of chain) {
      const def = inheritedEntry(level, propName);
      if (def != null) {
        written(target);
        target.value!.set(propName, def);
        break;
      }
    }
  }
}

const pendingStructuralParents = new WeakMap<
  ObjectValue,
  Map<string, ObjectValue[]>
>();

const structuralChildren = new WeakMap<ObjectValue, ObjectValue[]>();

export function copyStructuralLinks(
  from: ObjectValue,
  to: ObjectValue,
  copyOf: (table: ObjectValue) => ObjectValue,
): void {
  const children = structuralChildren.get(from);
  if (children) structuralChildren.set(to, children.map(copyOf));
  const copied = storeCopies.get(from);
  if (copied) storeCopies.set(to, [...copied]);
  const order = writtenOrders.get(from);
  if (order) writtenOrders.set(to, order);
}

function chainReaches(start: ObjectValue, target: ObjectValue): boolean {
  const seen = new Set<ObjectValue>();
  let cur: ObjectValue | null = start;
  while (cur instanceof ObjectValue && !seen.has(cur)) {
    if (cur === target) return true;
    seen.add(cur);
    const idx: AbstractValue | null =
      metatableMap(cur)?.get("__index") ?? null;
    cur = idx instanceof ObjectValue ? idx : null;
  }
  return false;
}

function instanceHome(type: ObjectValue): ObjectValue {
  const chain = defineChain(type);
  return chain[chain.length - 1]!;
}

function instanceKeys(
  type: ObjectValue,
  home: ObjectValue,
): string[] {
  const keys: string[] = [];
  const isHome = home === type;
  for (const [key, member] of home.value!) {
    if (
      isDeclaredUnder(home, member, key) &&
      member !== type &&
      (isHome || chainReaches(member, type))
    ) {
      keys.push(key);
    }
  }
  return keys;
}

function linkStructuralParent(
  child: ObjectValue,
  parent: ObjectValue,
  written: Written = () => {},
): boolean {
  if (chainReaches(parent, child)) return false;
  written(child.metatable);
  written(child);
  metatableMap(child)?.set("__index", parent);
  const children = structuralChildren.get(parent) ?? [];
  children.push(child);
  structuralChildren.set(parent, children);
  return true;
}

interface Inheritance {
  readonly written: Written;
  readonly definitions: NamedDefinitions;
  readonly made: Map<ObjectValue, Map<ObjectValue, ObjectValue>>;
  readonly earlier: Map<ObjectValue, ReadonlyMap<string, AbstractValue>>;
  readonly mergesGiven: boolean;
}

const inheritance = (
  definitions: NamedDefinitions,
  written: Written = () => {},
  mergesGiven = false,
): Inheritance => ({ written, definitions, made: new Map(), earlier: new Map(), mergesGiven });

function noteEarlier(table: ObjectValue, { earlier }: Inheritance): void {
  if (!earlier.has(table)) earlier.set(table, new Map(table.value!));
}

function emptied(table: ObjectValue, from: Inheritance): ObjectValue {
  from.written(table);
  from.definitions.release(table);
  noteEarlier(table, from);
  storeCopies.delete(table);
  writtenOrders.delete(table);
  table.value!.clear();
  table.metatable = null;
  return table;
}

function isMadeAt(table: ObjectValue, holder: ObjectValue, key: string, definitions: NamedDefinitions): boolean {
  const made = definitions.placeMade(table);
  if (!made || made.path.at(-1) !== key) return false;
  let level: ObjectValue | undefined = holder;
  for (const field of made.path.slice(0, -1).reverse()) {
    const place: BlockPlace | null | undefined = level && blockPlace(level);
    level = place?.field === field ? place.holder : undefined;
  }
  return level === made.root;
}

const earlierField = (holder: ObjectValue, key: string, { earlier }: Inheritance): AbstractValue | undefined =>
  (earlier.get(holder) ?? holder.value!).get(key);

function earlierTableAt(holder: ObjectValue, key: string, from: Inheritance): ObjectValue | null {
  const { definitions } = from;
  if (!definitions.declaring) return null;
  const table = earlierField(holder, key, from);
  if (!(table instanceof ObjectValue)) return null;
  const isOfPlace = isPlacedAt(table, holder, key) || definitions.changeAt(holder, key, table) || isMadeAt(table, holder, key, definitions);
  return isOfPlace ? table : null;
}

function earlierTableIn({ root, path }: FieldPlace, from: Inheritance): ObjectValue | null {
  let holder = root;
  for (const key of path.slice(0, -1)) {
    const table = earlierField(holder, key, from);
    if (!(table instanceof ObjectValue)) return null;
    holder = table;
  }
  return earlierTableAt(holder, path.at(-1)!, from);
}

const tableFor = (earlier: ObjectValue | null, from: Inheritance): ObjectValue => (earlier ? emptied(earlier, from) : new ObjectValue(new Map()));

function madeOver(stated: ObjectValue, held: ObjectValue, record: ObjectValue, { made }: Inheritance): ObjectValue {
  const records = made.get(stated) ?? new Map<ObjectValue, ObjectValue>();
  made.set(stated, records.set(held, record));
  return record;
}

const writtenFields = (block: ObjectValue): Map<string, AbstractValue> => {
  const fields = new Map(block.value!);
  for (const key of storeCopies.get(block) ?? []) fields.delete(key);
  return fields;
};

const inPlace = (fields: Map<string, AbstractValue>): ObjectValue => markWritten(new ObjectValue(fields));

function allInPlace(table: ObjectValue): ObjectValue {
  for (const field of table.value!.values()) if (isPlainRecord(field)) allInPlace(field);
  return markWritten(table);
}

function copyInPlace(table: ObjectValue): ObjectValue {
  const fields = new Map(table.value!);
  for (const [key, field] of fields) {
    if (isWrittenInPlace(field)) fields.set(key, copyInPlace(field));
  }
  return inPlace(fields);
}

function statedIn(holder: ObjectValue, key: string, value: AbstractValue, definitions: NamedDefinitions): AbstractValue {
  const stated = definitions.changeAt(holder, key, value)?.stated ?? value;
  if (!isPlacedAt(stated, holder, key)) return stated;
  const fields = writtenFields(stated);
  for (const [name, field] of fields) fields.set(name, statedIn(stated, name, field, definitions));
  return inPlace(fields);
}

const unlinked = (value: AbstractValue): AbstractValue => (isBlock(value) ? copyRecords(value) : value);

function copyStores(block: ObjectValue, stores: ReadonlyMap<string, AbstractValue>, written: Written): void {
  const own = writtenFields(block);
  const copied = [...stores].filter(([key]) => !own.has(key));
  written(block);
  block.value!.clear();
  for (const [key, value] of [...own, ...copied]) block.value!.set(key, value);
  storeCopies.set(block, copied.map(([key]) => key));
}

function storesOf(held: ObjectValue, definition: ObjectValue): Map<string, AbstractValue> {
  const stores = new Map<string, AbstractValue>();
  for (const name of storedFieldNames(definition, INDEX_DEPTH_LIMIT)) {
    const value = fieldOf(held, name);
    if (value !== undefined) stores.set(name, value);
  }
  return stores;
}

function inheritHeld(block: ObjectValue, from: Inheritance): void {
  const { definitions, written, mergesGiven } = from;
  const held = inheritedFrom(block);
  const definition = held && definitionNamedBy(held);
  if (!definition) return;
  copyStores(block, storesOf(held, definition), written);
  inheritBlocks(block, from, inheritsStore(block), writtenFields(block).keys());
  const update = () => inheritHeld(block, inheritance(definitions, undefined, mergesGiven));
  for (const level of [held, ...defineChain(definition)]) definitions.follow(level, block, update);
  definitions.wrote(block);
}

const copyPlaced = (block: ObjectValue): ObjectValue =>
  inPlace(
    new Map([...block.value!].map(([key, field]) => [key, isPlacedAt(field, block, key) ? copyPlaced(field) : copyRecords(field)])),
  );

function heldChanges(
  record: ObjectValue,
  source: ObjectValue,
  changes: ObjectValue | null,
  path: ReadonlySet<ObjectValue> = new Set(),
): ObjectValue {
  const fields = new Map<string, AbstractValue>();
  for (const [key, { value, isWritten, isPlaced, within }] of fieldChanges(record, source, changes)) {
    const nested = within && !path.has(within.record)
      ? heldChanges(within.record, within.source, within.changes, new Set(path).add(record))
      : null;
    if (nested && !isWritten && nested.value!.size === 0) continue;
    fields.set(key, nested ?? (isPlaced ? copyPlaced(value as ObjectValue) : copyRecords(value)));
  }
  return inPlace(fields);
}

function inheritChanges(changes: ObjectValue, own: ObjectValue, from: Inheritance, { root, path }: FieldPlace): ObjectValue {
  for (const [key, value] of own.value!) {
    const place = { root, path: [...path, key] };
    const held = changes.value!.get(key);
    const definition = held instanceof ObjectValue ? definitionNamedBy(held) : null;
    const isFilled = isJoinedTable(value) && isWrittenInPlace(value) && isMergeable(held) && (definition || !held.metatable);
    if (!isFilled) {
      changes.value!.set(key, value);
    } else if (definition) {
      const inherited = held === definition ? inPlace(new Map()) : changesHeldIn(held, definition, from.definitions);
      const record = tableFor(earlierTableIn(place, from), from);
      from.definitions.noteMade(record, place);
      const stated = inheritChanges(inherited, value, from, { root: record, path: [] });
      changes.value!.set(key, changedDefinition(definition, stated, from, { stated, held: definition, record }));
    } else {
      inheritChanges(held, value, from, place);
    }
  }
  return changes;
}

function inheritedBlock(
  holder: ObjectValue,
  key: string,
  stated: ObjectValue,
  held: ObjectValue | null,
  isStored: boolean,
  from: Inheritance,
): ObjectValue {
  const { written, definitions, made } = from;
  const known = held && made.get(stated)?.get(held);
  if (known) return known;
  const definition = held && definitionNamedBy(held);
  const earlier = earlierTableAt(holder, key, from);
  if (definition && isStored) {
    const own = isPlacedAt(stated, holder, key) ? (statedIn(holder, key, stated, definitions) as ObjectValue) : copyInPlace(stated);
    const inherited = () => heldChanges(held, definition, changedDefinitionOf(held)?.changes ?? null);
    const record = tableFor(earlier, from);
    const changes = held === definition ? own : (within: Inheritance) => inheritChanges(inherited(), own, within, { root: record, path: [] });
    changedDefinition(definition, changes, from, { stated, held, record });
    definitions.noteChange(record, { stated: own, held, holder, field: key });
    return record;
  }
  const isPlaced: boolean = isPlacedAt(stated, holder, key);
  const block = isPlaced ? stated : blockIn(holder, key, stated.value!, tableFor(earlier, from));
  if (held) madeOver(stated, held, block, from);
  if (definition) {
    inheritHeld(block, from);
    return block;
  }
  const stores = held && isStored ? [...blockFields(held)] : [];
  copyStores(block, new Map(stores.map(([name, value]) => [name, copyRecords(value)])), written);
  inheritBlocks(block, from, () => isStored, writtenFields(block).keys());
  return block;
}

function inheritBlocks(
  holder: ObjectValue,
  from: Inheritance,
  isStored = inheritsStore(holder),
  keys: Iterable<string> = holder.value!.keys(),
): void {
  const above = inheritedFrom(holder);
  const { written, definitions, mergesGiven } = from;
  for (const key of [...keys]) {
    const value = holder.value!.get(key)!;
    if (key.startsWith("__")) {
      if (isWrittenInPlace(value)) settleWritten(value);
      continue;
    }
    const change = definitions.changeAt(holder, key, value);
    const stated = change?.stated ?? value;
    if (!isJoinedTable(stated) || (isInStyle(holder) && namesDefinition(stated))) continue;
    const field = above && fieldOf(above, key);
    const held = isMergeableIn(holder, field) && field !== stated ? field : null;
    if (change && change.held === held && isDefinition(held) && isStored(key)) continue;
    const isOwn = isWrittenInPlace(stated) || isPlacedAt(stated, holder, key);
    const isMerged = mergesGiven && held !== null && writtenFields(above!).has(key);
    const own = isOwn ? stated : isMerged ? unlinked(stated) : null;
    if (!(own instanceof ObjectValue) || (own.metatable && !isOwn)) continue;
    const inherited = inheritedBlock(holder, key, own, held, isStored(key), { ...from, mergesGiven: isMerged });
    if (inherited === value) continue;
    written(holder);
    holder.value!.set(key, inherited);
  }
}

const inheritsStore = (holder: ObjectValue): ((key: string) => boolean) => {
  const above = inheritedFrom(holder);
  const names = new Set(above ? storedFieldNames(definitionNamedBy(above) ?? above, INDEX_DEPTH_LIMIT) : []);
  return (key) => names.has(key);
};

export function inheritStored(story: any, table: ObjectValue, key: string, value: ObjectValue): void {
  if (inheritedFrom(table)) inheritBlocks(table, inheritance(story.namedDefinitions, writtenIn(story)), inheritsStore(table), [key]);
  settleWritten(value);
}

function inheritedPlaces(own: ReadonlyMap<string, AbstractValue>, above: readonly ObjectValue[]): Set<string> {
  const places = new Set<string>();
  for (const level of above.toReversed()) {
    const shared = new Set<string>();
    for (const key of own.keys()) {
      if (!places.has(key) && givesField(level, key)) shared.add(key);
    }
    if (shared.size === 0) continue;
    for (const key of level.value!.keys()) {
      if (!shared.delete(key)) continue;
      places.add(key);
      if (shared.size === 0) break;
    }
  }
  return places;
}

function keepPlaces(table: ObjectValue, places: Iterable<string>, written: Written): void {
  const fields = table.value!;
  const order = new Set<string>();
  for (const key of places) if (fields.has(key)) order.add(key);
  for (const key of fields.keys()) order.add(key);
  const keys = [...order];
  if ([...fields.keys()].every((key, i) => key === keys[i])) return;
  const entries = keys.map((key): [string, AbstractValue] => [key, fields.get(key)!]);
  written(table);
  fields.clear();
  for (const [key, value] of entries) fields.set(key, value);
}

const isSameOrder = (a: readonly string[], b: readonly string[] | undefined): boolean => a.length === b?.length && a.every((key, i) => key === b[i]);

function keepInheritedPlaces(definition: ObjectValue, written: Written): void {
  const fields = definition.value!;
  const before = writtenOrders.get(definition);
  const order = [...new Set([...(before ?? []), ...fields.keys()])].filter((key) => fields.has(key));
  const places = [...new Set([...inheritedPlaces(fields, defineChain(definition).slice(1)), ...order])];
  keepPlaces(definition, places, written);
  const noted = isSameOrder(places, order) ? undefined : order;
  if (noted === before || (noted && isSameOrder(noted, before))) return;
  written(definition);
  if (noted) writtenOrders.set(definition, noted);
  else writtenOrders.delete(definition);
}

function copyStructuralStoreDefaults(
  block: ObjectValue,
  definitions: NamedDefinitions,
  written: Written = () => {},
): void {
  const map = block.value!;
  const copies = storeCopies.get(block) ?? [];
  if (copies.length > 0) written(block);
  for (const key of copies) map.delete(key);
  const own = new Set(map.keys());
  inheritBlocks(block, inheritance(definitions, written));
  copyStoreDefaults(defineChain(block).slice(1), block, written);
  storeCopies.set(
    block,
    [...map.keys()].filter((key) => !own.has(key)),
  );
  keepInheritedPlaces(block, written);
  for (const child of structuralChildren.get(block) ?? []) {
    copyStructuralStoreDefaults(child, definitions, written);
  }
}

function waitForStructuralParent(
  typeTable: ObjectValue,
  parentName: string,
  child: ObjectValue,
): void {
  let waiting = pendingStructuralParents.get(typeTable);
  if (!waiting) {
    waiting = new Map();
    pendingStructuralParents.set(typeTable, waiting);
  }
  const children = waiting.get(parentName) ?? [];
  children.push(child);
  waiting.set(parentName, children);
}

function linkWaitingStructuralChildren(
  typeTable: ObjectValue,
  name: string,
  parent: ObjectValue,
  definitions: NamedDefinitions,
  written: Written = () => {},
): void {
  const waiting = pendingStructuralParents.get(typeTable);
  const children = waiting?.get(name);
  if (!children) return;
  waiting!.delete(name);
  for (const child of children) {
    if (linkStructuralParent(child, parent, written)) {
      copyStructuralStoreDefaults(child, definitions, written);
    }
  }
}

function typeTableNamed(story: any, name: string): ObjectValue | null {
  const flat = story.state.variablesState.GetVariableWithName(
    name,
  ) as AbstractValue | null;
  return isDefineTable(flat) ? flat : null;
}

function definedAs(
  story: any,
  kindName: string,
  name: string,
  table: ObjectValue,
  written: Written,
): { definition: ObjectValue; awaited: boolean } {
  const definition = story.namedDefinitions.take(kindName, name);
  if (!definition) return { definition: table, awaited: false };
  written(definition);
  definition.value!.clear();
  for (const [key, value] of table.value!) definition.value!.set(key, value);
  Object.assign(definition.value!, table.value);
  return { definition, awaited: true };
}

function configParentIn(
  story: any,
  typeTable: ObjectValue,
  parentName: string,
  child: ObjectValue,
): ObjectValue | null {
  const own = coerceString(metatableMap(child)?.get(DEFINE_MARKER) ?? null) === parentName;
  const seen = new Set<ObjectValue>();
  const queue = [typeTable];
  for (let i = 0; i < queue.length; i += 1) {
    const table = queue[i]!;
    if (seen.has(table)) continue;
    seen.add(table);
    const member = own && table === typeTable ? null : (table.value!.get(parentName) ?? null);
    if (isMemberNamed(table, member, parentName) && member !== child) return member;
    for (const [key, entry] of table.value!) {
      if (key === "style" || !isDefineTable(entry) || holdsDefinition(table, entry, key)) continue;
      const subtype = typeTableNamed(story, key);
      if (subtype && !seen.has(subtype)) queue.push(subtype);
    }
  }
  return null;
}

interface WaitingConfigChild {
  typeName: string;
  typeTable: ObjectValue;
  parentName: string;
  child: ObjectValue;
}

const pendingConfigParents = new WeakMap<object, WaitingConfigChild[]>();

function waitForConfigParent(
  story: any,
  typeName: string,
  typeTable: ObjectValue,
  parentName: string,
  child: ObjectValue,
): void {
  const waiting = pendingConfigParents.get(story) ?? [];
  waiting.push({ typeName, typeTable, parentName, child });
  pendingConfigParents.set(story, waiting);
}

function linkWaitingConfigChildren(story: any, written: Written): void {
  const waiting = pendingConfigParents.get(story);
  if (!waiting || waiting.length === 0) return;
  const still: WaitingConfigChild[] = [];
  for (const entry of waiting) {
    if (typeTableNamed(story, entry.typeName) !== entry.typeTable) continue;
    const parent = configParentIn(story, entry.typeTable, entry.parentName, entry.child);
    if (!parent) {
      still.push(entry);
    } else if (linkStructuralParent(entry.child, parent, written)) {
      copyStructuralStoreDefaults(entry.child, story.namedDefinitions, written);
    }
  }
  pendingConfigParents.set(story, still);
}

function isRootTypeTable(v: AbstractValue | null, name: string): boolean {
  const meta = metatableMap(v);
  return (
    meta != null &&
    coerceString(meta.get(DEFINE_MARKER) ?? null) === name &&
    meta.get(DEFINE_PARENT_MARKER) == null
  );
}

function rootTableFor(
  story: any,
  name: string,
  table: ObjectValue,
): ObjectValue | null {
  const held = story.state.variablesState.GetVariableWithName(
    name,
  ) as AbstractValue | null;
  return held instanceof ObjectValue &&
    held !== table &&
    isRootTypeTable(held, name)
    ? held
    : null;
}

function copyRecords(
  value: AbstractValue,
  copies = new Map<ObjectValue, ObjectValue>(),
): AbstractValue {
  if (!isPlainTable(value) || (value.metatable && (!isBlock(value) || definitionNamedBy(value)))) return value;
  const made = copies.get(value);
  if (made) return made;
  const entries = new Map<string, AbstractValue>();
  const copy = new ObjectValue(entries);
  copies.set(value, copy).set(copy, copy);
  for (const [key, entry] of blockFields(value)) entries.set(key, copyRecords(entry, copies));
  return copy;
}

function restateMemberField(
  type: ObjectValue,
  key: string,
  value: AbstractValue,
  written: Written,
  active: Set<ObjectValue>,
  definitions: NamedDefinitions,
): void {
  if (!givesField(type, key)) {
    const listed = type.value!.get(key)!;
    written(type);
    type.value!.delete(key);
    type.value!.set(key, listed);
  }
  const held = shadowedField(type, key);
  const merged =
    isMergeable(held) && isJoinedTable(value)
      ? mergedRecord(held, copyRecords(value) as ObjectValue, written, active, definitions)
      : null;
  if (displacedField(type, key) !== undefined || isUndeclared(type)) {
    setDisplacedField(type, key, merged ?? value, written);
  } else {
    setRestatedField(type, key, merged ?? copyRecords(value), written);
  }
}

function inheritanceOf(table: ObjectValue): ObjectValue | null {
  const meta = metatableMap(table);
  if (!meta?.has(DEFINE_MARKER)) return table.metatable;
  const parent = meta.get("__index");
  return parent ? new ObjectValue(new Map([["__index", parent]])) : null;
}

function newRecord(fields: ObjectValue, stated: ObjectValue, inherited: ObjectValue): ObjectValue {
  const ofDefinition = isDefineTable(fields);
  const record = new ObjectValue(
    new Map([...fields.value!].filter(([key]) => !ofDefinition || !key.startsWith("__"))),
  );
  record.metatable = stated.metatable ?? inheritanceOf(inherited);
  return record;
}

const isPlainRecord = (value: AbstractValue): value is ObjectValue => isRecordTable(value) && !value.metatable;

const isChangedDefinition = (value: AbstractValue | undefined): boolean =>
  value instanceof ObjectValue && !isDefinition(value) && definitionNamedBy(value) !== null;

function changedDefinition(
  definition: ObjectValue,
  source: ObjectValue | ((within: Inheritance) => ObjectValue),
  from: Inheritance,
  over?: Pick<HeldChange, "stated" | "held"> & { readonly record: ObjectValue },
): ObjectValue {
  const { definitions, mergesGiven } = from;
  const { stated, held, record } = over ?? { stated: source as ObjectValue, held: definition, record: new ObjectValue(new Map()) };
  madeOver(stated, held, record, from);
  const change = (within: Inheritance): void => {
    for (const level of [held, ...defineChain(definition)]) definitions.follow(level, record, update);
    const fields = typeof source === "function" ? source(within) : source;
    const isNamed = isDefinition(definition);
    const { value, metatable } = isNamed
      ? { value: fields.value, metatable: changedDefinitionMeta(definition, copyRecords(fields) as ObjectValue) }
      : mergedRecord(definition, fields, within.written, new Set(), definitions);
    noteEarlier(record, within);
    record.value!.clear();
    for (const [key, field] of value!) record.value!.set(key, field);
    record.metatable = metatable;
    if (isNamed) {
      inheritBlocks(record, within);
      copyStoreDefaults(defineChain(definition), record);
    }
    definitions.wrote(record);
  };
  const update = () => change(inheritance(definitions, undefined, mergesGiven));
  change(from);
  return record;
}

export const definitionWithChanges = (definition: ObjectValue, changes: ObjectValue): ObjectValue =>
  changedDefinition(definition, allInPlace(changes), inheritance(new NamedDefinitions()));

export function completeOldChanges(
  record: ObjectValue,
  source: ObjectValue,
  changes: ObjectValue | null = null,
  completed = new Set<ObjectValue>(),
): void {
  if (completed.has(record)) return;
  completed.add(record);
  const definition = definitionOf(source);
  for (const [key, value] of source.value!) {
    const own = record.value!.get(key);
    if (own === undefined) {
      if (definition !== source) record.value!.set(key, copyRecords(value));
    } else if (own !== value && isPlainRecord(own) && isMergeable(value)) {
      completeOldChanges(own, value, changesWithin(changes?.value!.get(key)), completed);
    }
  }
  if (!definition) return;
  copyStoreDefaults(defineChain(definition), record);
  if (!isChangedDefinition(record)) record.metatable = changedDefinitionMeta(definition, changes ?? new ObjectValue(new Map()));
}

function mergedRecord(
  held: ObjectValue,
  value: ObjectValue,
  written: Written,
  active: Set<ObjectValue>,
  definitions: NamedDefinitions,
): ObjectValue {
  if (isChangedDefinition(value)) return value;
  const from = inheritance(definitions, written, true);
  if (isDefinition(held) && !value.metatable) return changedDefinition(held, copyInPlace(value), from);
  const definition = value.metatable ? null : definitionNamedBy(held);
  if (definition) {
    const changes = changesHeldIn(held, definition, definitions);
    mergeEntries(changes, value, written, active, definitions);
    return changedDefinition(definition, changes, from);
  }
  const base = unlinked(held) as ObjectValue;
  const merged = newRecord(base, value, base);
  active.add(held);
  mergeEntries(merged, value, written, active, definitions);
  active.delete(held);
  return keptInPlace(merged, held);
}

function keptInPlace(merged: ObjectValue, held: ObjectValue): ObjectValue {
  if (isWrittenInPlace(held)) markWritten(merged);
  else settleWritten(merged);
  return merged;
}

function changesHeldIn(held: ObjectValue, definition: ObjectValue, definitions: NamedDefinitions): ObjectValue {
  const changed = changedDefinitionOf(held);
  if (!changed) return heldChanges(held, definition, null);
  const names = [...changed.changes.value!.keys()].filter((key) => held.value!.has(key));
  return inPlace(new Map(names.map((key) => [key, statedIn(held, key, held.value!.get(key)!, definitions)])));
}

function mergeEntries(
  into: ObjectValue,
  from: ObjectValue,
  written: Written,
  active: Set<ObjectValue>,
  definitions: NamedDefinitions,
): void {
  written(into);
  const map = into.value!;
  for (const [key, given] of from.value!) {
    const held = map.get(key) ?? null;
    const value = held instanceof ObjectValue && held !== given ? unlinked(given) : given;
    if (into.metatable && isMemberNamed(into, held, key)) {
      const displaced = isUndeclared(into) || displacedField(into, key) !== undefined;
      restateMemberField(into, key, value, written, active, definitions);
      if (displaced || !isJoinedTable(value)) continue;
    }
    if (!(held instanceof ObjectValue) || held === value || active.has(held) || !isJoinedTable(value)) {
      map.set(key, given);
    } else if (isMemberNamed(into, held, key)) {
      active.add(held);
      mergeEntries(held, value, written, active, definitions);
      active.delete(held);
    } else {
      const stated = statedIn(into, key, held, definitions) as ObjectValue;
      map.set(key, isMergeable(stated) ? mergedRecord(stated, value, written, active, definitions) : given);
    }
  }
}

function fillMissingEntries(
  into: ObjectValue,
  from: ObjectValue,
  written: Written,
  active: Set<ObjectValue>,
  definitions: NamedDefinitions,
  holder = from,
  isStyled = isInStyle(holder),
): void {
  const map = into.value!;
  for (const [key, held] of from.value!) {
    if (key.startsWith("__")) continue;
    const given = map.get(key);
    if (given === held) continue;
    const value = statedIn(holder, key, held, definitions);
    const own = given && unlinked(given);
    if (own !== undefined && !isJoinedTable(own)) continue;
    if (own !== undefined && isStyled && [own, value].some((side) => side instanceof ObjectValue && namesDefinition(side))) continue;
    if (own === undefined) {
      written(into);
      map.set(key, value);
    } else if (!own.metatable && isMergeable(value) && (holdsDefinition(from, value, key) || isChangedDefinition(value))) {
      written(into);
      map.set(key, mergedRecord(value, own, written, active, definitions));
    } else if (
      !active.has(own) &&
      !isChangedDefinition(own) &&
      isMergeable(value)
    ) {
      const below = unlinked(value) as ObjectValue;
      const filled = newRecord(own, own, below);
      active.add(own);
      fillMissingEntries(filled, below, written, active, definitions, below, isStyled);
      active.delete(own);
      written(into);
      map.set(key, keptInPlace(filled, value));
    }
  }
  keepPlaces(into, from.value!.keys(), written);
}

const isListedMember = (kind: ObjectValue, key: string, member: AbstractValue): member is ObjectValue => {
  const meta = metatableMap(member);
  return (
    member instanceof ObjectValue &&
    meta?.get(DEFINE_PARENT_MARKER) != null &&
    coerceString(meta.get(DEFINE_MARKER) ?? null) === key &&
    defineChain(member).includes(kind)
  );
};

function mergeIntoRootTable(
  story: any,
  name: string,
  table: ObjectValue,
  written: Written,
): ObjectValue | null {
  const target = rootTableFor(story, name, table);
  if (!target) return null;
  mergeEntries(target, table, written, new Set([target]), story.namedDefinitions);
  markDeclared(target, written);
  const into = target.value!;
  for (const [key, member] of into) {
    if (!isListedMember(target, key, member)) continue;
    if (storeCopies.has(member)) {
      copyStructuralStoreDefaults(member, story.namedDefinitions, written);
    } else {
      copyStoreDefaults(defineChain(member).slice(1), member, written);
      keepInheritedPlaces(member, written);
    }
  }
  return target;
}

const PROPERTY_LISTS = ["__storeProps", "__readProps", "__writeProps"] as const;

function setGivenProperties(story: any, inst: ObjectValue, given: unknown): void {
  if (!isPlainTable(given)) return;
  const table = given as ObjectValue;
  const chain = defineChain(table);
  for (const level of chain) readMetatable(story, level);
  if (chain.some(isDefineTable)) return;
  readTable(story, table);
  const isPropertyList = (key: string) => PROPERTY_LISTS.some((list) => list === key);
  const keys: string[] = [];
  for (const [key, value] of entriesOf(readFields(story, table))) {
    if (isPropertyList(key)) continue;
    inst.value!.set(key, value);
    keys.push(key);
  }
  const { namedDefinitions } = story;
  const inherit = () => inheritBlocks(inst, inheritance(namedDefinitions), inheritsStore(inst), keys);
  for (const level of defineChain(inst).slice(1)) namedDefinitions.follow(level, inst, inherit);
  inherit();
}

function keepPropertyLists(table: ObjectValue, target: ObjectValue): void {
  for (const key of PROPERTY_LISTS) {
    const names = new Set<string>();
    for (const list of [target.value!.get(key), table.value!.get(key)]) {
      if (!(list instanceof ObjectValue)) continue;
      for (const name of list.value!.values()) names.add(coerceString(name) ?? "");
    }
    if (names.size === 0) continue;
    const listed = [...names].map((name, i): [string, AbstractValue] => [String(i + 1), new StringValue(name)]);
    table.value!.set(key, new ObjectValue(new Map(listed)));
  }
}

function holdsWritten(
  held: AbstractValue | undefined,
  value: AbstractValue,
  earlier: AbstractValue | undefined,
  replaces: boolean,
): boolean {
  if (held === value) return true;
  if (!isPlainTable(held) || !isPlainTable(value)) {
    return held instanceof Value && held.valueType === value.valueType && held.value === (value as Value<any>).value;
  }
  if ((held.metatable && !isBlock(held)) || value.metatable) return false;
  const fields = writtenFields(held);
  const isReference = value === earlier;
  const isWhole = replaces || !isJoinedTable(value);
  if (isWhole && (isReference || fields.size !== value.value!.size)) return false;
  const written = isPlainTable(earlier) ? earlier.value : null;
  return [...value.value!].every(([key, entry]) => {
    const kept = fields.get(key);
    if (isReference && !isBlock(kept)) return kept === entry;
    return holdsWritten(kept, entry, written?.get(key), replaces);
  });
}

function keepWrittenTables(target: ObjectValue | null, table: ObjectValue, earlier: ObjectValue, replaces: boolean): void {
  for (const [key, value] of table.value!) {
    const held = target?.value!.get(key);
    if (isPlainTable(held) && holdsWritten(held, value, earlier.value!.get(key), replaces)) table.value!.set(key, held);
  }
}

type ClearedEntries = Map<string, ClearedEntries | null>;

function takeCleared(table: ObjectValue, written: Written, seen = new Set<ObjectValue>()): ClearedEntries {
  const cleared: ClearedEntries = new Map();
  seen.add(table);
  for (const [key, value] of table.value!) {
    if (value === CLEARED) {
      written(table);
      table.value!.delete(key);
      cleared.set(key, null);
    } else if (isPlainTable(value) && !seen.has(value)) {
      const inner = takeCleared(value, written, seen);
      if (inner.size > 0) cleared.set(key, inner);
    }
  }
  if (cleared.size > 0) markWritten(table);
  return cleared;
}

function keepNils(given: ObjectValue, cleared: ClearedEntries): void {
  for (const [key, inner] of cleared) {
    if (inner) keepNils(given.value!.get(key) as ObjectValue, inner);
    else given.value!.set(key, new NullValue());
  }
}

function keepNilsOfHeld(given: ObjectValue, cleared: ClearedEntries, held: AbstractValue | undefined): void {
  if (!(held instanceof ObjectValue)) return;
  if (definitionNamedBy(held)) {
    keepNils(given, cleared);
    cleared.clear();
    return;
  }
  for (const [key, inner] of cleared) {
    if (!inner) continue;
    keepNilsOfHeld(given.value!.get(key) as ObjectValue, inner, fieldOf(held, key));
    if (inner.size === 0) cleared.delete(key);
  }
}

function clearEntry(target: ObjectValue, key: string, written: Written): void {
  written(target);
  if (isMemberNamed(target, target.value!.get(key), key)) setOwnField(target, key, new NullValue(), written);
  else target.value!.delete(key);
}

function dropCleared(table: ObjectValue): void {
  for (const [key, entry] of table.value!) if (entry instanceof NullValue) table.value!.delete(key);
}

function withoutCleared(own: ObjectValue, given: ObjectValue, cleared: ClearedEntries): ObjectValue {
  const kept = newRecord(own, own, own);
  const fields = kept.value!;
  for (const [key, inner] of cleared) {
    const held = fields.get(key);
    if (!inner) fields.delete(key);
    else if (isRecordTable(held) && isMergeable(held)) fields.set(key, withoutCleared(held, given.value!.get(key) as ObjectValue, inner));
  }
  if (isList(fields) && !isList(given.value!)) {
    for (const [key, item] of fields) if (!given.value!.has(key)) given.value!.set(key, item);
  }
  return keptInPlace(kept, own);
}

function clearOwn(target: ObjectValue, given: ObjectValue, cleared: ClearedEntries, written: Written, definitions: NamedDefinitions): void {
  for (const [key, inner] of cleared) {
    if (inner) keepNilsOfHeld(given.value!.get(key) as ObjectValue, inner, fieldOf(target, key));
    const own = inheritedEntry(target, key);
    if (own === undefined || inner?.size === 0) continue;
    if (!inner) {
      clearEntry(target, key, written);
      continue;
    }
    const stated = statedIn(target, key, own, definitions);
    if (isRecordTable(stated) && isMergeable(stated)) {
      setOwnField(target, key, withoutCleared(stated, given.value!.get(key) as ObjectValue, inner), written);
    }
  }
}

function rewriteDefinition(target: ObjectValue, table: ObjectValue, written: Written, definitions: NamedDefinitions): void {
  written(target);
  target.value!.clear();
  for (const [key, value] of table.value!) target.value!.set(key, value);
  storeCopies.delete(target);
  copyStructuralStoreDefaults(target, definitions, written);
}

function mergeDefinition(target: ObjectValue, table: ObjectValue, written: Written, definitions: NamedDefinitions): void {
  const own = new ObjectValue(writtenFields(target));
  keepPropertyLists(table, own);
  for (const [key, value] of own.value!) {
    if (!table.value!.has(key)) table.value!.set(key, value);
  }
  fillMissingEntries(table, own, written, new Set([table]), definitions, target);
  rewriteDefinition(target, table, written, definitions);
}

type StyleKeys = { [key: string]: StyleKeys | number | true };

type LiteralKeys = { [key: string]: LiteralKeys | boolean };

function styleKeys(table: ObjectValue | null, values: AbstractValue[]): StyleKeys {
  const keys: StyleKeys = {};
  for (const [key, field] of table?.value ?? []) {
    const isElsewhere = isBlock(field) && !isPlacedAt(field, table!, key) && !namesDefinition(field);
    const value = isElsewhere ? new ObjectValue(new Map(blockFields(field))) : field;
    setStructField(keys, key, isStyleBlock(value) ? styleKeys(value, values) : values.push(value) - 1);
  }
  return keys;
}

const ownMetatable = (table: ObjectValue | null): ObjectValue | null => (table && blockPlace(table) === null ? table.metatable : null);

function styleName(table: ObjectValue | null, key: string): string {
  const spelling = styleSpelling(key);
  if (!table || spelling === null || table.value!.has(key)) return key;
  return [...table.value!.keys()].find((other) => styleSpelling(other) === spelling) ?? key;
}

function styleBlock(table: ObjectValue | null, name: string): ObjectValue | null {
  const value = table?.value!.get(name);
  return isStyleBlock(value) ? value : null;
}

function literalStyleKeys(table: AbstractValue | null | undefined): LiteralKeys {
  const keys: LiteralKeys = {};
  if (!(table instanceof ObjectValue)) return keys;
  for (const [key, value] of table.value!) {
    setStructField(keys, key, isStyleBlock(value) ? literalStyleKeys(value) : !(value instanceof BoolValue && !value.value));
  }
  return keys;
}

function withLiteralKeys(keys: StyleKeys, literals: LiteralKeys): StyleKeys {
  const all: StyleKeys = {};
  for (const [key, literal] of Object.entries(literals)) {
    const own = Object.hasOwn(keys, key) ? keys[key]! : undefined;
    if (typeof literal === "object" && (own === undefined || typeof own === "object")) setStructField(all, key, withLiteralKeys(own ?? {}, literal));
    else if (own !== undefined || literal) setStructField(all, key, own ?? true);
  }
  for (const [key, own] of Object.entries(keys)) if (!Object.hasOwn(all, key)) setStructField(all, key, own);
  return all;
}

interface StyleSource {
  readonly held: ObjectValue | null;
  readonly given: ObjectValue | null;
  readonly literals: ObjectValue | null;
  readonly ofKind: boolean;
}

function holdsStyle(table: ObjectValue, keys: StyleKeys, values: readonly AbstractValue[]): boolean {
  const [fields, entries] = [blockFields(table), Object.entries(keys)];
  return fields.size === entries.length && entries.every(([key, entry]) => {
    const field = fields.get(key);
    if (typeof entry === "number") return values[entry] === field;
    return entry !== true && isStyleBlock(field) && holdsStyle(field, entry, values);
  });
}

function styleTable(keys: StyleKeys, values: readonly AbstractValue[], { held, given, literals, ofKind }: StyleSource): ObjectValue {
  const map = new Map<string, AbstractValue>();
  for (const [key, entry] of Object.entries(keys)) {
    if (typeof entry === "number") {
      map.set(key, values[entry]!);
    } else if (entry !== true) {
      const name = styleName(held, key);
      const [above, own, literal] = [styleBlock(held, name), styleBlock(given, key), styleBlock(literals, key)];
      const source = above ?? own;
      const isFilled = source === null || isWrittenInPlace(source) || (held !== null && isPlacedAt(above, held, name));
      const isWritten = above !== null && (own ?? literal) !== null;
      if (!isFilled && !isWritten && holdsStyle(source, entry, values)) {
        map.set(key, source);
        continue;
      }
      const inner = styleTable(entry, values, { held: above, given: own, literals: literal, ofKind });
      if (isFilled) {
        markWritten(inner);
      } else {
        settleWritten(inner);
        inner.metatable = ownMetatable(own) ?? ownMetatable(above);
      }
      if (source || !ofKind || inner.value!.size > 0) map.set(key, inner);
    }
  }
  return new ObjectValue(map);
}

function mergedStyle(
  held: ObjectValue | null,
  table: ObjectValue,
  literals: AbstractValue | null | undefined,
  ofKind = false,
): ObjectValue {
  const values: AbstractValue[] = [];
  const base = styleKeys(held, values);
  const changed = withLiteralKeys(styleKeys(table, values), literalStyleKeys(literals));
  return styleTable(joinInPlace(base, changed, true), values, { held, given: table, literals: literals instanceof ObjectValue ? literals : null, ofKind });
}

function mergeStyleDefaults(
  root: ObjectValue,
  table: ObjectValue,
  literals: AbstractValue | null | undefined,
  written: Written,
): void {
  const members = new Map([...root.value!].filter(([key, value]) => isMemberNamed(root, value, key)));
  const defaults = new Map([...inheritedEntries(root)].filter(([key, value]) => members.get(key) !== value));
  const merged = mergedStyle(new ObjectValue(defaults), table, literals, true).value!;
  written(root);
  root.value!.clear();
  for (const [key, value] of [...merged, ...members]) root.value!.set(key, value);
  for (const key of members.keys()) {
    const value = merged.get(key);
    if (value !== undefined || defaults.has(key)) {
      setOwnField(root, key, value ?? new NullValue(), written);
    }
  }
  for (const [key, member] of members) if (isListedMember(root, key, member)) keepInheritedPlaces(member, written);
}

const defineStyle = (story: any, name: string, table: ObjectValue): void => {
  STDLIB_IMPLEMENTATIONS["__defs"]!(story, [table, new StringValue(name), new StringValue("style"), new StringValue("")]);
};

function definedTable(story: any, typeName: string, name: string): ObjectValue | null {
  const type = typeTableNamed(story, typeName);
  const member = type?.value!.get(name);
  return type && isMemberNamed(type, member, name) ? member : null;
}


const spacedText = (story: any, args: readonly any[]): string =>
  args.map((arg) => luauAnyToDisplayString(story, arg)).join(" ");

const displayedText = (
  story: any,
  args: readonly any[],
): PartsValue | StringValue => {
  if (!args.some((arg) => arg instanceof PartsValue)) {
    return new StringValue(spacedText(story, args));
  }
  const texts = args.map((arg) =>
    arg instanceof PartsValue
      ? arg
      : new StringValue(luauAnyToDisplayString(story, arg)),
  );
  return joinedStoryTextList(texts, new StringValue(" "), luauNumberToString)!;
};

function joinDisplayParts(story: any, table: Map<string, AbstractValue>): boolean {
  const parts = table.get("parts");
  if (!(parts instanceof ObjectValue) || !parts.value) return false;
  const runs: StoryPart[] = [];
  const tags = new Map<string, AbstractValue>();
  const ordered = entriesOf(readFields(story, parts)).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  for (const [, part] of ordered) {
    if (part instanceof PartsValue) {
      for (const run of part.parts) appendPart(runs, run);
    } else if (part instanceof StringValue) {
      appendPart(runs, valuePart(part.value ?? ""));
    } else if (part instanceof ObjectValue) {
      const tag = valueIn(readFields(story, part), "tag");
      if (tag instanceof StringValue) {
        tags.set(String(tags.size + 1), tag);
      }
    }
  }
  table.set("text", new PartsValue(runs));
  if (tags.size > 0) {
    table.set("tags", new ObjectValue(tags));
  }
  return true;
}

const NOT_JOINED =
  "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.";

export const STDLIB_IMPLEMENTATIONS: Record<string, StateAwareStdLibFn> = {
  "math.abs": (_, [v]) => Math.abs(v),
  "math.acos": (_, [v]) => Math.acos(v),
  "math.asin": (_, [v]) => Math.asin(v),
  "math.atan": (_, args: number[]) =>
    args.length >= 2 ? Math.atan2(args[0]!, args[1]!) : Math.atan(args[0]!),
  "math.atan2": (_, [y, x]) => Math.atan2(y, x),
  "math.ceil": (_, [v]) => Math.ceil(v),
  "math.cos": (_, [v]) => Math.cos(v),
  "math.cosh": (_, [v]) => Math.cosh(v),
  "math.deg": (_, [v]) => (v * 180) / Math.PI,
  "math.exp": (_, [v]) => Math.exp(v),
  "math.floor": (_, [v]) => Math.floor(v),
  "math.fmod": (_, [a, b]) => a % b,
  "math.ldexp": (_, [m, e]) => m * Math.pow(2, e),
  "math.modf": (_, [x]) => {
    const n = coerceNumber(x) ?? 0;
    const intPart = n >= 0 ? Math.floor(n) : Math.ceil(n);
    return [intPart, n - intPart];
  },
  "math.frexp": (_, [x]) => {
    const n = coerceNumber(x) ?? 0;
    if (n === 0 || !isFinite(n) || isNaN(n)) return [n, 0];
    const sign = n < 0 ? -1 : 1;
    const absX = Math.abs(n);
    let e = Math.floor(Math.log2(absX)) + 1;
    let m = absX / Math.pow(2, e);
    // workaround(node): Math.log2 is implementation-approximated, so floor(log2(x))+1 can be off by one near powers of two; frexp corrects the exponent (seen with Node 26.13.0)
    if (m >= 1) {
      m /= 2;
      e += 1;
    } else if (m < 0.5) {
      m *= 2;
      e -= 1;
    }
    return [sign * m, e];
  },
  "math.log": (_, args: number[]) =>
    args.length >= 2 ? Math.log(args[0]!) / Math.log(args[1]!) : Math.log(args[0]!),
  "math.log10": (_, [v]) => Math.log10(v),
  "math.max": (_, args: number[]) => {
    let m = args.length > 0 ? args[0]! : -Infinity;
    for (let i = 1; i < args.length; i++) {
      if (args[i]! > m) m = args[i]!;
    }
    return m;
  },
  "math.min": (_, args: number[]) => {
    let m = args.length > 0 ? args[0]! : Infinity;
    for (let i = 1; i < args.length; i++) {
      if (args[i]! < m) m = args[i]!;
    }
    return m;
  },
  "math.pow": (_, [a, b]) => Math.pow(a, b),
  "math.rad": (_, [v]) => (v * Math.PI) / 180,
  "math.round": (_, [v]) => {
    const a = Math.abs(v);
    const f = Math.floor(a);
    const r = a - f >= 0.5 ? f + 1 : f;
    return v < 0 ? -r : r;
  },
  "math.sign": (_, [v]) => (v > 0 ? 1 : v < 0 ? -1 : 0),
  "math.sin": (_, [v]) => Math.sin(v),
  "math.sinh": (_, [v]) => Math.sinh(v),
  "math.sqrt": (_, [v]) => Math.sqrt(v),
  "math.tan": (_, [v]) => Math.tan(v),
  "math.tanh": (_, [v]) => Math.tanh(v),

  "plural.category": (story, [nVal, ...counts]) => {
    const n = coerceNumber(nVal);
    if (n === null) {
      story.Error("plural.category expected a number, but got " + nVal);
      return "other";
    }
    if (counts.some((count) => coerceNumber(count) === n)) return n;
    let language = "en";
    const langDirect = coerceString(
      story.state.variablesState.GetVariableWithName("lang.current"),
    );
    if (langDirect !== null) {
      language = langDirect;
    } else {
      const langContainer =
        story.state.variablesState.GetVariableWithName("lang");
      readTable(story, langContainer);
      const obj = (langContainer as any)?.value;
      if (obj instanceof Map) {
        const inner = coerceString(obj.get("current"));
        if (inner !== null) language = inner;
      }
    }
    return getPluralCategory(n, language);
  },

  "math.random": (story, args) => {
    if (args.length > 2) {
      story.Error("math.random: wrong number of arguments");
      return 0;
    }
    const next = drawStoryRandom(story.context, story.state);

    if (args.length === 0) {
      return next / 0x100000000;
    }

    let min: number;
    let max: number;
    if (args.length === 1) {
      const m = coerceNumber(args[0]);
      if (m === null || !Number.isInteger(m)) {
        story.Error("math.random(m): argument must be an integer");
        return 0;
      }
      min = 1;
      max = m;
    } else {
      const m = coerceNumber(args[0]);
      const n = coerceNumber(args[1]);
      if (m === null || !Number.isInteger(m)) {
        story.Error(
          "Invalid value for minimum parameter of math.random(min, max)",
        );
        return 0;
      }
      if (n === null || !Number.isInteger(n)) {
        story.Error(
          "Invalid value for maximum parameter of math.random(min, max)",
        );
        return 0;
      }
      min = m;
      max = n;
    }

    let range = max - min + 1;
    if (!isFinite(range) || range > Number.MAX_SAFE_INTEGER) {
      range = Number.MAX_SAFE_INTEGER;
      story.Error(
        "math.random was called with a range that exceeds the size that ink numbers can use.",
      );
    }
    if (range <= 0) {
      story.Error(
        `math.random was called with minimum as ${min} and maximum as ${max}. The maximum must be larger`,
      );
    }
    return (next % range) + min;
  },

  "math.randomseed": (story, args) => {
    const seed = coerceNumber(args[0]);
    if (seed === null) {
      story.Error("Invalid value passed to math.randomseed");
      return;
    }
    story.context.seedings += 1;
    story.state.storySeed = seed;
    story.state.previousRandom = 0;
  },

  "count.choices": (story) => story.state.generatedChoices.length,

  "count.turns": (story) => story.state.currentTurnIndex + 1,

  "math.clamp": (_, [v, min, max]) => Math.min(Math.max(v, min), max),

  "math.map": (_, [x, iMin, iMax, oMin, oMax]) =>
    iMax === iMin
      ? oMin
      : oMin + ((x - iMin) / (iMax - iMin)) * (oMax - oMin),

  "math.noise": (_, args: number[]) =>
    perlinNoise(args[0] ?? 0, args[1] ?? 0, args[2] ?? 0),

  "math.isnan": (_, [v]) => Number.isNaN(v),
  "math.isinf": (_, [v]) => v === Infinity || v === -Infinity,
  "math.isfinite": (_, [v]) => Number.isFinite(v),

  "math.lerp": (_, [a, b, t]) => (t === 1 ? b : a + t * (b - a)),

  "math.ult": (_, [a, b]) => (a >>> 0) < (b >>> 0),

  tostring: (story, [v]) => {
    requireStdLibArg(story, v, 1, "tostring");
    return luauToString(story, v);
  },

  tonumber: (_, args) => {
    const v = args[0];
    const baseVal = args.length > 1 ? coerceNumber(args[1]) : null;
    const n = coerceNumber(v);
    if (n !== null && baseVal === null) return n;
    const s = coerceString(v);
    if (s === null) return null;
    if (baseVal !== null) {
      const parsed = parseInt(s, baseVal);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return parseLuauNumber(s);
  },

  type: (story, [v]) => {
    requireStdLibArg(story, v, 1, "type");
    return luauTypeOf(v instanceof MultiValue ? v.values[0] : v);
  },

  typeof: (story, [v]) => {
    requireStdLibArg(story, v, 1, "typeof");
    return luauTypeOf(v instanceof MultiValue ? v.values[0] : v);
  },

  error: (story, [msg]) => {
    const raw = coerceString(msg);
    if (raw === null) {
      const value =
        msg == null ? new NullValue() : oneValue(msg as AbstractValue);
      const e = new StoryException(
        `(error object is a ${luauTypeOf(value)} value)`,
      );
      e.errorValue = value;
      throw e;
    }
    const message =
      story.errorMessageFormatter && !story.errorCalledByBuiltin
        ? story.errorMessageFormatter(story, raw)
        : raw;
    story.Error(message);
  },

  rawequal: (_, [a, b]) => {
    const av =
      a != null && typeof a === "object" && "value" in a
        ? (a as any).value
        : a;
    const bv =
      b != null && typeof b === "object" && "value" in b
        ? (b as any).value
        : b;
    return av === bv;
  },

  rawlen: (story, [v]) => {
    if (isPlainTable(v)) {
      readFields(story, v);
      return tableLength(story, v);
    }
    if (v instanceof StringValue) return (v.value ?? "").length;
    return story.Error(
      "invalid argument #1 to 'rawlen' (table or string expected)",
    );
  },

  print: (story, args) => {
    story.context.host.log(
      "info",
      spacedText(story, args),
      story.runningAddress() ?? null,
      story.warningsSinceLog(),
    );
  },
  warn: (story, args) => {
    story.Warning(spacedText(story, args));
  },
  display: (story, args) => {
    const shown = args[0];
    const text =
      shown === undefined || shown instanceof ObjectValue
        ? null
        : displayedText(story, args);
    if (text && story.state.inStringEvaluation) {
      story.state.PushToOutputStream(text);
      return;
    }
    const payload = text
      ? new ObjectValue(new Map<string, AbstractValue>([["text", text]]))
      : isBlock(shown)
        ? new ObjectValue(new Map(entriesOf(readFields(story, shown))))
        : shown;
    if (payload instanceof ObjectValue && payload.value) {
      story.state.variablesState.PrepareTableWrite?.(payload);
      if (joinDisplayParts(story, payload.value)) {
        story.state.variablesState.BookkeepingBarrier(payload);
      }
    }
    const flag = (key: string) => {
      const value =
        payload instanceof ObjectValue ? payload.value?.get(key) : null;
      return value instanceof BoolValue && value.value === true;
    };
    if (flag("continues")) {
      const state = story.state;
      if (state.lineJoinable) {
        state.JoinLineEnd();
      } else if (
        state.outputStreamContainsContent &&
        !state.outputStreamEndsInNewline &&
        !state.lineEndPending
      ) {
      } else {
        story.Warning(NOT_JOINED);
        story.state.variablesState.BookkeepingBarrier(payload as ObjectValue);
        (payload as ObjectValue).value?.delete("continues");
      }
    }
    const tags =
      payload instanceof ObjectValue ? payload.value?.get("tags") : null;
    if (tags instanceof ObjectValue && tags.value) {
      const ordered = entriesOf(readFields(story, tags)).sort(
        ([a], [b]) => Number(a) - Number(b),
      );
      for (const [, tag] of ordered) {
        story.state.PushToOutputStream(ControlCommand.BeginTag());
        if (tag instanceof StringValue) {
          story.state.PushToOutputStream(tag);
        }
        story.state.PushToOutputStream(ControlCommand.EndTag());
      }
    }
    if (payload) {
      story.state.PushToOutputStream(withValueText(payload));
    }
    if (flag("open")) return;
    if (flag("glue")) {
      story.state.lineEndPending = true;
      story.state.lineJoinable = true;
      return;
    }
    if (flag("caption")) {
      story.state.lineEndPending = true;
      return;
    }
    story.state.PushToOutputStream(new StringValue("\n"));
    if (flag("extend")) story.state.lineJoinable = true;
  },
  __unjoined: (story) => {
    story.Warning(NOT_JOINED);
  },

  setmetatable: (story, [t, mt]) => {
    if (!(t instanceof ObjectValue) || isStdLibMarker(t)) {
      story.Error("setmetatable: first argument must be a table");
      return;
    }
    if (t.isFrozen) {
      story.Error("setmetatable: attempt to modify a readonly table");
      return;
    }
    const existing = t.metatable;
    if (existing instanceof ObjectValue) {
      const protect = (existing.value as Map<string, AbstractValue>)?.get(
        "__metatable",
      );
      if (protect != null && !(protect instanceof NullValue)) {
        story.Error("setmetatable: cannot change a protected metatable");
        return;
      }
    }
    if (
      mt != null &&
      !(mt instanceof NullValue) &&
      !(mt instanceof ObjectValue)
    ) {
      story.Error("setmetatable: second argument must be a table or nil");
      return;
    }
    if (isBlock(t)) {
      if (!(mt instanceof ObjectValue)) return t;
      const fields = new Map(entriesOf(readFields(story, t)));
      writtenIn(story)(t);
      endBlock(t, fields, writtenIn(story));
    } else {
      if (existing && existing !== mt) keepBlocksLinked(t, writtenIn(story));
      writtenIn(story)(t);
    }
    const changed = changedDefinitionOf(t);
    t.metatable = mt instanceof ObjectValue ? mt : null;
    if (changed && !changedDefinitionOf(t)) dropCleared(t);
    return t;
  },
  getmetatable: (story, args) => {
    if (args.length === 0) {
      story.Error(missingStdLibArgMessage("getmetatable", 1));
      return;
    }
    const t = args[0];
    if (!(t instanceof ObjectValue)) return new NullValue();
    readMetatable(story, t);
    const mt = blockPlace(t) ? null : t.metatable;
    if (!(mt instanceof ObjectValue)) return new NullValue();
    const protect = (mt.value as Map<string, AbstractValue>)?.get(
      "__metatable",
    );
    if (protect != null && !(protect instanceof NullValue)) {
      return protect;
    }
    return mt;
  },
  newproxy: (_, args) => {
    const out = new ObjectValue();
    (out.value as Map<string, AbstractValue>).set(
      "__userdata",
      new BoolValue(true),
    );
    if (args.length === 0) return out;
    const arg = args[0];
    if (arg instanceof ObjectValue) {
      out.metatable = arg;
      return out;
    }
    if (isTruthy(arg)) {
      out.metatable = new ObjectValue();
    }
    return out;
  },
  loadstring: (_, args) => {
    const chunkRaw = args[0];
    const chunk =
      chunkRaw != null &&
      typeof chunkRaw === "object" &&
      "value" in chunkRaw &&
      typeof (chunkRaw as any).value === "string"
        ? ((chunkRaw as any).value as string)
        : "?";
    const firstLine = chunk.split("\n")[0] ?? chunk;
    return [
      new NullValue(),
      new StringValue(
        `[string "${firstLine}"]:1: loadstring is not supported in sparkdown`,
      ),
    ];
  },
  require: (story) =>
    story.Error(
      "require: not yet implemented in sparkdown — use `run \"path\"` for .sdm loading",
    ),
  collectgarbage: () => 0,
  gcinfo: () => 0,
  getfenv: () => {
    const proxyMap = new Map<string, AbstractValue>();
    proxyMap.set(GLOBALS_PROXY_TAG, new BoolValue(true));
    return new ObjectValue(proxyMap);
  },
  setfenv: (story) =>
    story.Error(
      "setfenv: removed in Lua 5.2 and not in Luau",
    ),
  "coroutine.create": (story) =>
    story.Error(
      "coroutine.create: not yet implemented in sparkdown (needs fiber / CPS infra)",
    ),
  "coroutine.close": (story) =>
    story.Error("coroutine.close: not yet implemented in sparkdown"),
  "coroutine.isyieldable": (story) =>
    story.Error("coroutine.isyieldable: not yet implemented in sparkdown"),
  "coroutine.resume": (story) =>
    story.Error("coroutine.resume: not yet implemented in sparkdown"),
  "coroutine.running": (story) =>
    story.Error("coroutine.running: not yet implemented in sparkdown"),
  "coroutine.status": (story) =>
    story.Error("coroutine.status: not yet implemented in sparkdown"),
  "coroutine.wrap": (story) =>
    story.Error("coroutine.wrap: not yet implemented in sparkdown"),
  "coroutine.yield": (story) =>
    story.Error("coroutine.yield: not yet implemented in sparkdown"),
  "task.spawn": (story) =>
    story.Error("task.spawn: not yet implemented in sparkdown (needs coroutine infra)"),
  "task.defer": (story) => story.Error("task.defer: not yet implemented in sparkdown"),
  "task.delay": (story) => story.Error("task.delay: not yet implemented in sparkdown"),
  "task.wait": (story) => story.Error("task.wait: not yet implemented in sparkdown"),
  "task.cancel": (story) => story.Error("task.cancel: not yet implemented in sparkdown"),
  "buffer.create": (story) =>
    story.Error("buffer.create: not yet implemented in sparkdown (needs Buffer ValueType)"),
  "buffer.fromstring": (story) => story.Error("buffer.fromstring: not yet implemented in sparkdown"),
  "buffer.tostring": (story) => story.Error("buffer.tostring: not yet implemented in sparkdown"),
  "buffer.len": (story) => story.Error("buffer.len: not yet implemented in sparkdown"),
  "vector.create": (story) =>
    story.Error("vector.create: not yet implemented in sparkdown (needs Vector ValueType)"),

  pcall: (story, args) => {
    if (args.length === 0) {
      story.Error("pcall: requires a function argument");
      return new MultiValue([
        new BoolValue(false),
        new StringValue("pcall: missing function argument"),
      ]);
    }
    const fn = args[0];
    const callArgs = args.slice(1) as AbstractValue[];
    const result = story.CallLuauFunctionProtected(fn, callArgs);
    if (result.ok) {
      return protectedSuccess(result.values);
    }
    return new MultiValue([
      new BoolValue(false),
      result.errorValue ??
        new StringValue(result.errorMessage ?? "pcall: unknown error"),
    ]);
  },

  xpcall: (story, args) => {
    if (args.length < 2) {
      story.Error("xpcall: requires a function and a message handler");
      return new MultiValue([
        new BoolValue(false),
        new StringValue("xpcall: missing arguments"),
      ]);
    }
    const fn = args[0];
    const msgh = args[1];
    const callArgs = args.slice(2) as AbstractValue[];
    const result = story.CallLuauFunctionProtected(fn, callArgs);
    if (result.ok) {
      return protectedSuccess(result.values);
    }
    const err =
      result.errorValue ??
      new StringValue(result.errorMessage ?? "xpcall: unknown error");
    const handlerResult = story.CallLuauFunctionProtected(msgh, [err]);
    const handled = handlerResult.ok
      ? oneValue(handlerResult.values[0] ?? new NullValue())
      : new StringValue("error in error handling");
    return new MultiValue([new BoolValue(false), handled]);
  },

  select: (story, args) => {
    if (args.length === 0) {
      story.Error("select: missing first argument");
      return 0;
    }
    const first = coerceString(args[0]);
    if (first === "#") {
      return args.length - 1;
    }
    const n =
      coerceNumber(args[0]) ??
      (first !== null ? parseLuauNumber(first) : null);
    if (n === null) {
      story.Error(
        'select: first argument must be a positive integer or "#"',
      );
      return 0;
    }
    const rest = args.slice(1);
    let idx = Math.trunc(n);
    if (idx < 0) idx = rest.length + idx + 1;
    if (idx < 1) {
      story.Error("select: index out of range");
      return [];
    }
    return rest.slice(idx - 1);
  },

  rawget: (story, [t, k]) => {
    if (t == null || typeof t !== "object" || !("value" in t)) {
      story.Error("rawget: first argument must be a table");
      return null;
    }
    const map = (t as any).value;
    if (!(map instanceof Map)) {
      story.Error("rawget: first argument must be a table");
      return null;
    }
    const key =
      coerceString(k) ??
      (coerceNumber(k) !== null ? String(coerceNumber(k)) : null);
    if (key === null) return null;
    if (map.has(GLOBALS_PROXY_TAG)) {
      return story.state.variablesState.ReadGlobalByName(key) ?? null;
    }
    if (t instanceof ObjectValue) return withClearedEntries(readFields(story, t)).get(key) ?? nameFieldOf(t, key) ?? null;
    return map.get(key) ?? null;
  },

  rawset: (story, [t, k, v]) => {
    if (
      !(t instanceof ObjectValue) ||
      !(t.value instanceof Map) ||
      isStdLibMarker(t)
    ) {
      story.Error("rawset: first argument must be a table");
      return null;
    }
    if (t.isFrozen) {
      story.Error("rawset: cannot mutate a frozen table");
      return null;
    }
    const key =
      coerceString(k) ??
      (coerceNumber(k) !== null ? String(coerceNumber(k)) : null);
    if (key === null) {
      story.Error("rawset: key must be a string or number");
      return null;
    }
    if (t.value.has(GLOBALS_PROXY_TAG)) {
      story.state.variablesState.SetGlobal(key, v as AbstractValue);
      return t;
    }
    writtenIn(story)(t);
    t.value.set(key, v as AbstractValue);
    return t;
  },

  "string.char": (_, args: number[]) => {
    let out = "";
    for (let i = 0; i < args.length; i++) {
      const n = Math.trunc(args[i]!);
      if (!(n >= 0 && n <= 255)) {
        throw new StoryException(
          `invalid argument #${i + 1} to 'char' (value out of range)`,
        );
      }
      out += String.fromCharCode(n);
    }
    return out;
  },
  "string.byte": (_, args) => {
    const s = coerceString(args[0]) ?? "";
    let i = args.length > 1 ? (coerceNumber(args[1]) ?? 1) : 1;
    let j = args.length > 2 ? (coerceNumber(args[2]) ?? i) : i;
    if (i < 0) i = Math.max(1, s.length + i + 1);
    if (j < 0) j = Math.max(0, s.length + j + 1);
    if (i < 1) i = 1;
    if (j > s.length) j = s.length;
    if (j < i) return [];
    const out: number[] = [];
    for (let k = i; k <= j; k++) {
      out.push(s.charCodeAt(k - 1));
    }
    return out;
  },
  "string.len": (_, [s]) => (coerceString(s) ?? "").length,
  "string.upper": (_, [s]) => (coerceString(s) ?? "").toUpperCase(),
  "string.lower": (_, [s]) => (coerceString(s) ?? "").toLowerCase(),
  "string.reverse": (_, [s]) =>
    (coerceString(s) ?? "")
      .split("")
      .reverse()
      .join(""),
  "string.rep": (_, args) => {
    const s = coerceString(args[0]) ?? "";
    const n = Math.max(0, Math.floor(coerceNumber(args[1]) ?? 0));
    if (n === 0) return "";
    const sep = args.length >= 3 ? (coerceString(args[2]) ?? "") : "";
    const total = (s.length + sep.length) * n;
    if (s.length > 0 && total > PACK_MAXSSIZE) {
      throw new StoryException("resulting string too large");
    }
    if (sep === "") return s.repeat(n);
    return new Array(n).fill(s).join(sep);
  },
  "string.sub": (_, args) => {
    const str = coerceString(args[0]) ?? "";
    let i = checkNumberArg(args[1], 2, "sub");
    let j = checkNumberArg(args[2], 3, "sub", true) ?? -1;
    if (i < 0) i = Math.max(str.length + i + 1, 1);
    else if (i === 0) i = 1;
    if (j < 0) j = str.length + j + 1;
    else if (j > str.length) j = str.length;
    if (j < i) return "";
    return str.slice(i - 1, j);
  },
  "string.find": (story, args) => {
    const s = coerceString(args[0]) ?? "";
    const patternStr = coerceString(args[1]) ?? "";
    const init = resolveInit(args[2], s.length);
    const plain = isTruthy(args[3]);
    if (plain) {
      const idx = s.indexOf(patternStr, init - 1);
      if (idx < 0) return new NullValue();
      return new MultiValue([
        new IntValue(idx + 1),
        new IntValue(idx + patternStr.length),
      ]);
    }
    let compiled;
    try {
      compiled = luaPatternToJs(patternStr);
    } catch (e) {
      if (e instanceof LuaPatternError) {
        story.Error(`string.find: ${e.message}`);
        return new NullValue();
      }
      throw e;
    }
    const matched = executeLuaPattern(compiled, s, init - 1);
    if (!matched) return new NullValue();
    const results: AbstractValue[] = [
      new IntValue(matched.index + 1),
      new IntValue(matched.index + matched.length),
      ...patternCapturesToValues(matched),
    ];
    return new MultiValue(results);
  },
  "string.match": (story, args) => {
    const s = coerceString(args[0]) ?? "";
    const patternStr = coerceString(args[1]) ?? "";
    const init = resolveInit(args[2], s.length);
    let compiled;
    try {
      compiled = luaPatternToJs(patternStr);
    } catch (e) {
      if (e instanceof LuaPatternError) {
        story.Error(`string.match: ${e.message}`);
        return new NullValue();
      }
      throw e;
    }
    const matched = executeLuaPattern(compiled, s, init - 1);
    if (!matched) return new NullValue();
    if (compiled.captureCount === 0) {
      return new StringValue(
        s.slice(matched.index, matched.index + matched.length),
      );
    }
    const captures = patternCapturesToValues(matched);
    return captures.length === 1
      ? captures[0]!
      : new MultiValue(captures);
  },
  "string.gsub": (story, args) => {
    const input = coerceString(args[0]) ?? "";
    const patternStr = coerceString(args[1]) ?? "";
    const replArg = args[2];
    const maxN = args.length > 3 ? coerceNumber(args[3]) : null;
    let compiled;
    try {
      compiled = luaPatternToJs(patternStr);
    } catch (e) {
      if (e instanceof LuaPatternError) {
        story.Error(`string.gsub: ${e.message}`);
        return new MultiValue([new StringValue(input), new IntValue(0)]);
      }
      throw e;
    }
    const replKind = classifyGsubRepl(replArg, story);
    if (replKind === "error")
      return new MultiValue([new StringValue(input), new IntValue(0)]);

    const out: string[] = [];
    let cursor = 0;
    let count = 0;
    while (cursor <= input.length) {
      if (maxN != null && count >= maxN) break;
      const matched = executeLuaPattern(compiled, input, cursor);
      if (!matched) break;
      const matchStart = matched.index;
      const matchEnd = matchStart + matched.length;
      const wholeMatch = input.slice(matchStart, matchEnd);
      if (matchStart > cursor) out.push(input.slice(cursor, matchStart));
      let replacement: string | null;
      if (replKind === "string") {
        replacement = expandGsubStringRepl(
          coerceString(replArg) ?? "",
          matched,
          wholeMatch,
          story,
        );
        if (replacement == null)
          return new MultiValue([new StringValue(input), new IntValue(0)]);
      } else if (replKind === "function") {
        const callArgs: AbstractValue[] =
          compiled.captureCount === 0
            ? [new StringValue(wholeMatch)]
            : matched.captures.map((c) => {
                if (c == null) return new NullValue();
                if (typeof c === "number") return new IntValue(c);
                return new StringValue(c);
              });
        let results: AbstractValue[];
        try {
          results = story.CallLuauFunction(replArg, callArgs);
        } catch (e) {
          if (e instanceof StepLimitExceeded) throw e;
          story.ErrorFrom(
            `string.gsub: replacement function threw: ${(e as Error).message}`,
            e,
          );
          return new MultiValue([new StringValue(input), new IntValue(0)]);
        }
        let top = results[0];
        if (top instanceof MultiValue) top = top.values[0];
        if (
          top == null ||
          top instanceof NullValue ||
          top instanceof Void ||
          (top as any).value === false
        ) {
          replacement = wholeMatch;
        } else {
          const raw = (top as any).value;
          if (typeof raw === "string") replacement = raw;
          else if (typeof raw === "number") replacement = String(raw);
          else {
            story.Error(
              "string.gsub: replacement function must return a string, number, or nil",
            );
            return new MultiValue([
              new StringValue(input),
              new IntValue(0),
            ]);
          }
        }
      } else {
        let lookupKey: string;
        if (compiled.captureCount === 0) {
          lookupKey = wholeMatch;
        } else {
          const cap = matched.captures[0];
          lookupKey = cap == null ? "" : String(cap);
        }
        const lookup = gsubTableLookup(
          story,
          replArg as ObjectValue,
          lookupKey,
        );
        if (
          lookup == null ||
          lookup instanceof NullValue ||
          (lookup as any).value === false
        ) {
          replacement = wholeMatch;
        } else {
          const raw = (lookup as any).value;
          if (typeof raw === "string") replacement = raw;
          else if (typeof raw === "number") replacement = String(raw);
          else {
            story.Error(
              `string.gsub: invalid replacement value for key "${lookupKey}" — table values must be strings or numbers`,
            );
            return new MultiValue([
              new StringValue(input),
              new IntValue(0),
            ]);
          }
        }
      }
      out.push(replacement);
      count++;
      if (matched.length === 0) {
        if (matchStart < input.length) out.push(input.charAt(matchStart));
        cursor = matchStart + 1;
      } else {
        cursor = matchEnd;
      }
    }
    if (cursor < input.length) out.push(input.slice(cursor));
    return new MultiValue([
      new StringValue(out.join("")),
      new IntValue(count),
    ]);
  },
  "string.gmatch": (story, [sArg, patArg]) => {
    const input = coerceString(sArg) ?? "";
    const pattern = coerceString(patArg) ?? "";
    try {
      luaPatternToJs(pattern);
    } catch (e) {
      if (e instanceof LuaPatternError) {
        story.Error(`string.gmatch: ${e.message}`);
        return new NullValue();
      }
      throw e;
    }
    const stateMap = new Map<string, AbstractValue>();
    stateMap.set(GMATCH_INPUT, new StringValue(input));
    stateMap.set(GMATCH_PATTERN, new StringValue(pattern));
    const iterMap = new Map<string, AbstractValue>();
    iterMap.set(BUILTIN_ITER_TAG, new StringValue("gmatch"));
    iterMap.set(BUILTIN_ITER_STATE, new ObjectValue(stateMap));
    iterMap.set(BUILTIN_ITER_CURSOR, new IntValue(0));
    return new ObjectValue(iterMap);
  },
  "string.format": (story, args) => {
    const fmt = coerceString(args[0]) ?? "";
    const rest = args.slice(1);
    return formatLuaString(story, fmt, rest);
  },
  "string.split": (_, args) => {
    const str = coerceString(args[0]) ?? "";
    const sep = args.length > 1 ? (coerceString(args[1]) ?? "") : "";
    const parts = sep === "" ? Array.from(str) : str.split(sep);
    const map = new Map<string, AbstractValue>();
    for (let i = 0; i < parts.length; i++) {
      map.set(String(i + 1), new StringValue(parts[i]!));
    }
    return new ObjectValue(map);
  },
  "string.contains": (_, [s, sub]) =>
    (coerceString(s) ?? "").includes(coerceString(sub) ?? ""),
  "string.startswith": (_, [s, prefix]) =>
    (coerceString(s) ?? "").startsWith(coerceString(prefix) ?? ""),
  "string.endswith": (_, [s, suffix]) =>
    (coerceString(s) ?? "").endsWith(coerceString(suffix) ?? ""),
  "string.trim": (_, [s]) => (coerceString(s) ?? "").trim(),
  "string.trimstart": (_, [s]) => (coerceString(s) ?? "").trimStart(),
  "string.trimend": (_, [s]) => (coerceString(s) ?? "").trimEnd(),
  "string.pack": (story, args) => {
    const fmt = coerceString(args[0]) ?? "";
    const result = packString(fmt, args.slice(1), story);
    return result == null ? "" : result;
  },
  "string.unpack": (story, args) => {
    const fmt = coerceString(args[0]) ?? "";
    const data = coerceString(args[1]) ?? "";
    const pos = args.length > 2 ? (coerceNumber(args[2]) ?? 1) : 1;
    const result = unpackString(fmt, data, pos, story);
    if (result == null) return new NullValue();
    return new MultiValue([
      ...result.values,
      new IntValue(result.nextPos),
    ]);
  },
  "string.packsize": (story, [fmtArg]) => {
    const fmt = coerceString(fmtArg) ?? "";
    const size = packSize(fmt, story);
    return size == null ? 0 : size;
  },

  "bit32.bnot": (_, [v]) => (~v) >>> 0,
  "bit32.lshift": (_, [v, n]) => luaLshift(v, n),
  "bit32.rshift": (_, [v, n]) => luaRshift(v, n),
  "bit32.arshift": (_, [v, n]) => {
    const x = v >>> 0;
    const c = Math.trunc(n);
    if (c < 0) return luaLshift(x, -c);
    if (c >= 32) return x & 0x80000000 ? 0xffffffff : 0;
    return ((x | 0) >> c) >>> 0;
  },
  "bit32.byteswap": (_, [v]) => {
    const x = v >>> 0;
    return (
      (((x >>> 24) & 0xff) |
        ((x >>> 8) & 0xff00) |
        ((x & 0xff00) << 8) |
        ((x & 0xff) << 24)) >>> 0
    );
  },
  "bit32.countlz": (_, [v]) => {
    const x = v >>> 0;
    if (x === 0) return 32;
    return Math.clz32(x);
  },
  "bit32.countrz": (_, [v]) => {
    const x = v >>> 0;
    if (x === 0) return 32;
    return 31 - Math.clz32(x & -x);
  },
  "bit32.lrotate": (_, [v, n]) => {
    const x = v >>> 0;
    const r = ((n % 32) + 32) % 32;
    return ((x << r) | (x >>> (32 - r))) >>> 0;
  },
  "bit32.rrotate": (_, [v, n]) => {
    const x = v >>> 0;
    const r = ((n % 32) + 32) % 32;
    return ((x >>> r) | (x << (32 - r))) >>> 0;
  },
  "bit32.band": (_, args: number[]) => {
    let r = 0xffffffff;
    for (const n of args) r &= n >>> 0;
    return r >>> 0;
  },
  "bit32.bor": (_, args: number[]) => {
    let r = 0;
    for (const n of args) r |= n >>> 0;
    return r >>> 0;
  },
  "bit32.bxor": (_, args: number[]) => {
    let r = 0;
    for (const n of args) r ^= n >>> 0;
    return r >>> 0;
  },
  "bit32.btest": (_, args: number[]) => {
    let r = 0xffffffff;
    for (const n of args) r &= n >>> 0;
    return r !== 0;
  },
  "bit32.extract": (_, args: number[]) => {
    const n = (args[0] ?? 0) >>> 0;
    const field = Math.trunc(args[1] ?? 0);
    const width = Math.trunc(args.length > 2 ? (args[2] ?? 1) : 1);
    checkBitField(field, width, "extract");
    const mask = width >= 32 ? 0xffffffff : ((1 << width) - 1) >>> 0;
    return ((n >>> field) & mask) >>> 0;
  },
  "bit32.replace": (_, args: number[]) => {
    let n = (args[0] ?? 0) >>> 0;
    const v = (args[1] ?? 0) >>> 0;
    const field = Math.trunc(args[2] ?? 0);
    const width = Math.trunc(args.length > 3 ? (args[3] ?? 1) : 1);
    checkBitField(field, width, "replace");
    const mask = width >= 32 ? 0xffffffff : ((1 << width) - 1) >>> 0;
    const shiftedMask = (mask << field) >>> 0;
    n = (n & ~shiftedMask) >>> 0;
    n = (n | ((v & mask) << field)) >>> 0;
    return n;
  },

  "table.getn": (story, [t]) => {
    if (!(t instanceof ObjectValue)) {
      story.Error("table.getn: argument must be a table");
      return 0;
    }
    readFields(story, t);
    return tableLength(story, t);
  },
  "table.maxn": (story, [t]) => {
    if (!(t instanceof ObjectValue)) {
      story.Error("table.maxn: argument must be a table");
      return 0;
    }
    const map = readFields(story, t);
    let max = 0;
    for (const k of keysOf(map)) {
      const n = Number(k);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return max;
  },
  "table.concat": (story, args) => {
    const t = args[0];
    if (!(t instanceof ObjectValue)) {
      story.Error("table.concat: first argument must be a table");
      return "";
    }
    const map = readFields(story, t);
    let sep = "";
    const i = args.length > 2 ? (coerceNumber(args[2]) ?? 1) : 1;
    const j = (args.length > 3 ? coerceNumber(args[3]) : null) ?? findTableBorder(map);
    const items: unknown[] = [];
    for (let k = i; k <= j; k++) items.push(valueIn(map, String(k)));
    if (args.length > 1 && args[1] != null && !(args[1] instanceof NullValue) && !(args[1] instanceof PartsValue)) {
      const s = coerceString(args[1]);
      if (s === null) {
        story.Error(
          "table.concat: invalid argument #2 to 'concat' (string expected)",
        );
        return "";
      }
      sep = s;
    }
    if (args[1] instanceof PartsValue || items.some((item) => item instanceof PartsValue)) {
      const separator = args[1] instanceof PartsValue ? args[1] : sep ? new StringValue(sep) : null;
      const joined = joinedStoryTextList(items as InkObject[], separator, luauNumberToString);
      if (joined) return joined;
      story.Error("table.concat: invalid value (not a string, number or story text)");
      return "";
    }
    const parts: string[] = [];
    for (let k = i; k <= j; k++) {
      const v = valueIn(map, String(k));
      const sv = coerceString(v);
      if (sv !== null) {
        parts.push(sv);
        continue;
      }
      const nv = coerceNumber(v);
      if (nv !== null) {
        parts.push(String(nv));
        continue;
      }
      story.Error(
        `table.concat: invalid value (not a string or number) at index ${k}`,
      );
      return "";
    }
    return parts.join(sep);
  },
  "table.find": (story, args) => {
    const t = args[0];
    if (!(t instanceof ObjectValue)) {
      story.Error("table.find: first argument must be a table");
      return null;
    }
    const map = readFields(story, t);
    const target = args[1];
    const targetRaw =
      target != null && typeof target === "object" && "value" in target
        ? (target as any).value
        : target;
    const init = args.length > 2 ? (coerceNumber(args[2]) ?? 1) : 1;
    if (init < 1) {
      story.Error("table.find: index out of range");
      return null;
    }
    const eqViaMetamethod = (a: any, b: any): boolean => {
      if (!(a instanceof ObjectValue) || !(b instanceof ObjectValue)) {
        return false;
      }
      if (luauTypeOf(a) !== luauTypeOf(b)) return false;
      const handlerOf = (o: ObjectValue) =>
        o.metatable instanceof ObjectValue
          ? ((o.metatable.value as Map<string, AbstractValue>)?.get(
              "__eq",
            ) ?? null)
          : null;
      readMetatable(story, a);
      readMetatable(story, b);
      const ha = handlerOf(a);
      const hb = handlerOf(b);
      if (ha == null || hb == null || ha instanceof NullValue) return false;
      const same =
        ha === hb ||
        ((ha as any).value != null && (ha as any).value === (hb as any).value);
      if (!same) return false;
      const results = story.CallMetamethod(ha, [a, b]);
      const top = oneValue(results?.[0] ?? null);
      return (
        top != null &&
        !(top instanceof NullValue) &&
        (top as any).value !== false
      );
    };
    let k = init;
    for (let v = valueIn(map, String(k)); v !== undefined; v = valueIn(map, String(k))) {
      const raw =
        v != null && typeof v === "object" && "value" in v
          ? (v as any).value
          : v;
      if (raw === targetRaw || eqViaMetamethod(v, target)) return k;
      k++;
    }
    return null;
  },
  "table.foreach": (story, [t, fn]) => {
    if (!(t instanceof ObjectValue)) {
      story.Error("table.foreach: first argument must be a table");
      return new NullValue();
    }
    for (const [k, v] of withClearedEntries(readFields(story, t))) {
      if (v instanceof NullValue) continue;
      const keyValue: AbstractValue = /^-?\d+$/.test(k)
        ? new IntValue(parseInt(k, 10))
        : new StringValue(k);
      const results = story.CallLuauFunction(fn, [keyValue, v]);
      const top = oneValue(results[0] ?? null);
      if (
        top != null &&
        !(top instanceof NullValue) &&
        !(top instanceof Void)
      ) {
        return top;
      }
    }
    return new NullValue();
  },
  "table.foreachi": (story, [t, fn]) => {
    if (!(t instanceof ObjectValue)) {
      story.Error("table.foreachi: first argument must be a table");
      return new NullValue();
    }
    const map = readFields(story, t);
    let i = 1;
    for (let v = valueIn(map, String(i)); v !== undefined; v = valueIn(map, String(i))) {
      const results = story.CallLuauFunction(fn, [new IntValue(i), v]);
      const top = oneValue(results[0] ?? null);
      if (
        top != null &&
        !(top instanceof NullValue) &&
        !(top instanceof Void)
      ) {
        return top;
      }
      i++;
    }
    return new NullValue();
  },
  "table.insert": (story, args) => {
    if (!(args[0] instanceof ObjectValue) || isStdLibMarker(args[0])) {
      story.Error("table.insert: first argument must be a table");
      return undefined;
    }
    const t = args[0];
    if (t.isFrozen) {
      story.Error("table.insert: cannot mutate a frozen table");
      return undefined;
    }
    const map = t.value!;
    const held = readInheritedFields(story, t);
    const len = tableLength(story, t);
    let pos: number;
    let value: any;
    if (args.length === 2) {
      pos = len + 1;
      value = args[1];
    } else if (args.length === 3) {
      const p = coerceNumber(args[1]);
      if (p === null) {
        story.Error("table.insert: position must be a number");
        return undefined;
      }
      pos = Math.trunc(p);
      value = args[2];
      if (pos >= 1 && pos <= len) {
        writtenIn(story)(t);
        for (let k = len; k >= pos; k--) {
          const existing = valueIn(held, String(k));
          if (existing !== undefined) {
            map.set(String(k + 1), existing);
          } else {
            map.delete(String(k + 1));
          }
        }
      }
    } else if (args.length > 3) {
      story.Error("wrong number of arguments to 'insert'");
      return undefined;
    } else {
      story.Error("table.insert: missing value argument");
      return undefined;
    }
    writtenIn(story)(t);
    map.set(String(pos), value);
    return undefined;
  },
  "table.remove": (story, args) => {
    if (!(args[0] instanceof ObjectValue) || isStdLibMarker(args[0])) {
      story.Error("table.remove: first argument must be a table");
      return null;
    }
    const t = args[0];
    if (t.isFrozen) {
      story.Error("table.remove: cannot mutate a frozen table");
      return null;
    }
    const held = readFields(story, t);
    const map = t.value!;
    const len = tableLength(story, t);
    if (len === 0) return null;
    let pos: number;
    if (args.length < 2) {
      pos = len;
    } else {
      const p = coerceNumber(args[1]);
      if (p === null || !Number.isInteger(p)) {
        story.Error("table.remove: position must be an integer");
        return null;
      }
      pos = p;
    }
    if (pos < 1 || pos > len) return null;
    writtenIn(story)(t);
    const removed = valueIn(held, String(pos)) ?? null;
    for (let k = pos; k < len; k++) {
      const next = valueIn(held, String(k + 1));
      if (next !== undefined) {
        map.set(String(k), next);
      } else {
        map.delete(String(k));
      }
    }
    map.delete(String(len));
    return removed;
  },
  "table.sort": (story, args) => {
    const t = requireTableArg(story, args[0], 1, "sort");
    const cmpArg = args[1];
    if (
      cmpArg !== undefined &&
      !(cmpArg instanceof NullValue) &&
      !(cmpArg instanceof Void)
    ) {
      const cmpType = luauTypeOf(cmpArg);
      if (cmpType !== "function") {
        story.Error(
          `invalid argument #2 to 'sort' (function expected, got ${cmpType})`,
        );
        return undefined;
      }
    }
    if (t.isFrozen) {
      story.Error("attempt to modify a readonly table");
      return undefined;
    }
    const map = t.value!;
    const held = readInheritedFields(story, t);
    const len = findTableBorder(held);
    if (len < 2) return undefined;
    const arr: AbstractValue[] = [];
    for (let k = 1; k <= len; k++) {
      arr.push(valueIn(held, String(k)) ?? new NullValue());
    }
    const compArg = args.length > 1 ? args[1] : null;
    const comp =
      compArg == null || compArg instanceof NullValue ? null : compArg;
    const defaultLess = (a: AbstractValue, b: AbstractValue): boolean => {
      const av = (a as any)?.value;
      const bv = (b as any)?.value;
      if (typeof av === "number" && typeof bv === "number") return av < bv;
      if (typeof av === "string" && typeof bv === "string") return av < bv;
      readMetatable(story, a);
      readMetatable(story, b);
      const mt =
        luauTypeOf(a) === luauTypeOf(b)
          ? (a as { metatable?: any })?.metatable
          : null;
      const ltFn =
        mt != null && mt.value instanceof Map ? mt.value.get("__lt") : null;
      if (ltFn != null && !(ltFn instanceof NullValue)) {
        const results = story.CallMetamethod(ltFn, [a, b]) as
          | AbstractValue[]
          | null;
        const top = oneValue(results?.[0] ?? null);
        return top != null && isTruthy(top);
      }
      story.Error(
        `attempt to compare two ${luauTypeOf(a)} values`,
      );
      return false;
    };
    let aborted = false;
    const less = (a: AbstractValue, b: AbstractValue): boolean => {
      if (comp == null) return defaultLess(a, b);
      try {
        const results = story.CallLuauFunction(comp, [a, b]);
        const top = oneValue(results[0] ?? null);
        if (top == null) return false;
        return isTruthy(top);
      } catch (e) {
        if (e instanceof StepLimitExceeded) throw e;
        story.ErrorFrom(
          `table.sort: comparator threw: ${(e as Error).message}`,
          e,
        );
        aborted = true;
        return false;
      }
    };
    arr.sort((a, b) => {
      if (aborted) return 0;
      if (less(a, b)) return -1;
      if (less(b, a)) return 1;
      return 0;
    });
    if (aborted) return undefined;
    writtenIn(story)(t);
    for (let k = 1; k <= len; k++) {
      const sorted = arr[k - 1]!;
      if (sorted instanceof NullValue) map.delete(String(k));
      else map.set(String(k), sorted);
    }
    return undefined;
  },
  "table.clear": (story, [tArg]) => {
    const t = requireTableArg(story, tArg, 1, "clear");
    if (t.isFrozen) {
      story.Error("table.clear: cannot mutate a frozen table");
      return undefined;
    }
    const map = t.value!;
    const len = findTableBorder(map);
    const prevCap = (map as any).__luauCapacity ?? 0;
    writtenIn(story)(t);
    map.clear();
    (map as any).__luauCapacity = Math.max(prevCap, len);
    (map as any).__luauBoundary = 0;
    return undefined;
  },
  "table.clone": (story, [t]) => {
    if (!(t instanceof ObjectValue) || isStdLibMarker(t)) {
      story.Error("table.clone: argument must be a table");
      return null;
    }
    readMetatable(story, t);
    if (t.metatable instanceof ObjectValue) {
      const protect = (
        t.metatable.value as Map<string, AbstractValue>
      )?.get("__metatable");
      if (protect != null && !(protect instanceof NullValue)) {
        story.Error("table.clone: table has a protected metatable");
        return null;
      }
    }
    const fields = readFields(story, t);
    const place = blockPlace(t);
    const clone = new ObjectValue(new Map(place ? entriesOf(fields) : withClearedEntries(fields)));
    clone.metatable = place ? null : (t.metatable ?? null);
    return clone;
  },
  "table.create": (story, args) => {
    const count = coerceNumber(args[0]);
    if (count === null || !Number.isInteger(count) || count < 0) {
      story.Error(
        "table.create: first argument must be a non-negative integer",
      );
      return null;
    }
    if (count > 2 ** 26) {
      story.Error("table.create: size out of range");
      return null;
    }
    const map = new Map<string, AbstractValue>();
    const value = args.length > 1 ? args[1] : null;
    const valueIsNil =
      value === null ||
      value === undefined ||
      (value != null &&
        typeof value === "object" &&
        "value" in value &&
        (value as any).value === null);
    if (!valueIsNil) {
      for (let k = 1; k <= count; k++) {
        map.set(String(k), value as AbstractValue);
      }
      (map as any).__luauBoundary = count;
    }
    (map as any).__luauCapacity = count;
    return new ObjectValue(map);
  },
  "table.pack": (_, args) => {
    const map = new Map<string, AbstractValue>();
    for (let i = 0; i < args.length; i++) {
      map.set(String(i + 1), args[i] as AbstractValue);
    }
    map.set("n", new IntValue(args.length));
    return new ObjectValue(map);
  },
  "table.move": (story, args) => {
    const INT_MAX = 2147483647;
    const checkInt = (v: any, idx: number): number => {
      const missing =
        v === undefined ||
        v instanceof Void ||
        (v instanceof MultiValue && v.values.length === 0);
      if (missing) {
        story.Error(`missing argument #${idx} to 'move' (number expected)`);
      }
      const raw = v instanceof MultiValue ? v.values[0] : v;
      const n = coerceNumber(raw);
      if (n === null) {
        story.Error(
          `invalid argument #${idx} to 'move' (number expected, got ${luauTypeOf(raw)})`,
        );
      }
      return Math.trunc(n!);
    };
    const f = checkInt(args[1], 2);
    const e = checkInt(args[2], 3);
    const t = checkInt(args[3], 4);
    const a1 = requireTableArg(story, args[0], 1, "move");
    const src = readFields(story, a1);
    const a5 = args.length > 4 ? args[4] : undefined;
    const a5Absent =
      a5 === undefined ||
      a5 instanceof NullValue ||
      a5 instanceof Void;
    const a2 = a5Absent ? a1 : requireTableArg(story, a5, 5, "move");
    if (e >= f) {
      if (!(f > 0 || e < INT_MAX + f)) {
        story.Error(
          "invalid argument #3 to 'move' (too many elements to move)",
        );
      }
      const n = e - f + 1;
      if (!(t <= INT_MAX - n + 1)) {
        story.Error("invalid argument #4 to 'move' (destination wrap around)");
      }
      if (a2.isFrozen) {
        story.Error("attempt to modify a readonly table");
      }
      const dst = a2.value!;
      const copy = (i: number) => {
        const v = valueIn(src, String(f + i));
        const dk = String(t + i);
        if (v !== undefined) dst.set(dk, v);
        else dst.delete(dk);
      };
      writtenIn(story)(a2);
      if (t > e || t <= f || dst !== withClearedEntries(src)) {
        for (let i = 0; i < n; i++) copy(i);
      } else {
        for (let i = n - 1; i >= 0; i--) copy(i);
      }
    }
    return a2;
  },
  "table.freeze": (story, [t]) => {
    if (!(t instanceof ObjectValue) || isStdLibMarker(t)) {
      story.Error("table.freeze: argument must be a table");
      return t;
    }
    if (t.isFrozen) {
      story.Error("table.freeze: table is already frozen");
      return t;
    }
    if (t.metatable instanceof ObjectValue) {
      const protect = (
        t.metatable.value as Map<string, AbstractValue>
      )?.get("__metatable");
      if (protect != null && !(protect instanceof NullValue)) {
        story.Error("table.freeze: table has a protected metatable");
        return t;
      }
    }
    writtenIn(story)(t);
    t.Freeze();
    return t;
  },
  "table.isfrozen": (story, [t]) => {
    readTable(story, t);
    return t instanceof ObjectValue && t.isFrozen;
  },
  "table.unpack": (story, args) => unpackImpl(story, args, "table.unpack"),
  unpack: (story, args) => unpackImpl(story, args, "unpack"),

  next: (story, args) => {
    const t = args[0];
    if (!(t instanceof ObjectValue)) {
      story.Error("next: first argument must be a table");
      return new NullValue();
    }
    const map = readFields(story, t);
    const keys = keysOf(map);
    const kArg = args[1];
    const isNilKey =
      kArg == null ||
      kArg instanceof NullValue ||
      (kArg as any)?.value === null;
    let idx: number;
    if (isNilKey) {
      idx = 0;
    } else {
      const kStr =
        typeof (kArg as any).value === "string"
          ? (kArg as any).value
          : String((kArg as any).value);
      const i = keys.indexOf(kStr);
      idx = i < 0 ? keys.length : i + 1;
    }
    if (idx >= keys.length) return new NullValue();
    const nextKey = keys[idx]!;
    const nextValue = valueIn(map, nextKey)!;
    const keyValue: AbstractValue = /^-?\d+$/.test(nextKey)
      ? new IntValue(parseInt(nextKey, 10))
      : new StringValue(nextKey);
    return new MultiValue([keyValue, nextValue as AbstractValue]);
  },
  "__new": (story, args) => {
    const cls = args[0];
    if (!(cls instanceof ObjectValue)) {
      story.Error(
        `new: ${luauTypeOf(cls)} value is not a class (expected a \`define\`d type name)`,
      );
      return null;
    }
    const inst = new ObjectValue(new Map<string, AbstractValue>());
    const mtMap = new Map<string, AbstractValue>();
    mtMap.set("__index", cls);
    inst.metatable = new ObjectValue(mtMap);

    const chain = defineChain(cls);
    for (const level of chain) readMetatable(story, level);
    copyStoreDefaults(chain, inst);

    for (const level of chain) {
      const init = readInheritedEntry(story, level, "init");
      if (init != null && !(init instanceof NullValue)) {
        if (args[1] instanceof ObjectValue) settleWritten(args[1]);
        story.CallLuauFunction(init, [
          inst,
          ...(args.slice(1) as AbstractValue[]),
        ]);
        return inst;
      }
    }
    setGivenProperties(story, inst, args[1]);
    if (args[1] instanceof ObjectValue) settleWritten(args[1]);
    return inst;
  },
  "__definition": (story, [kindArg, nameArg]) => {
    const kindName = coerceString(kindArg) ?? "";
    const name = coerceString(nameArg) ?? "";
    return definedTable(story, kindName, name) ?? story.namedDefinitions.named(kindName, name);
  },
  "__def": (story, [tableArg, nameArg, kindArg, parentArg]) => {
    if (!(tableArg instanceof ObjectValue)) return tableArg ?? null;
    const name = coerceString(nameArg) ?? "";
    const kindName = coerceString(kindArg) ?? "";
    const parentName = coerceString(parentArg) ?? "";

    const mt = new Map<string, AbstractValue>();
    mt.set(DEFINE_MARKER, new StringValue(name));
    if (kindName) mt.set(DEFINE_PARENT_MARKER, new StringValue(kindName));

    let kind: ObjectValue | null = null;
    if (kindName) {
      const existing = story.state.variablesState.GetVariableWithName(
        kindName,
      ) as AbstractValue | null;
      if (existing instanceof ObjectValue) {
        kind = existing;
      } else {
        kind = new ObjectValue(new Map<string, AbstractValue>());
        const kmt = new Map<string, AbstractValue>();
        kmt.set(DEFINE_MARKER, new StringValue(kindName));
        kind.metatable = new ObjectValue(kmt);
        markUndeclared(kind);
        story.state.variablesState.SetGlobal(kindName, kind);
      }
      mt.set("__index", kind);
    }
    const written = writtenIn(story);
    const { definition: table, awaited } = kind
      ? definedAs(story, kindName, name, tableArg, written)
      : { definition: tableArg, awaited: false };
    written(table);
    table.metatable = new ObjectValue(mt);

    if (kind) {
      if (parentName) {
        const parent = kind.value!.get(parentName) ?? null;
        if (isMemberNamed(kind, parent, parentName) && parent !== table) {
          linkStructuralParent(table, parent, written);
        } else {
          waitForStructuralParent(kind, parentName, table);
        }
      }
      copyStructuralStoreDefaults(table, story.namedDefinitions, written);
      placeMember(kind, name, table, written, awaited);
      linkWaitingStructuralChildren(kind, name, table, story.namedDefinitions, written);
      linkWaitingConfigChildren(story, written);
    } else if (name) {
      const merged = mergeIntoRootTable(story, name, table, written);
      settleWritten(tableArg);
      if (merged) return merged;
    }
    settleWritten(tableArg);
    return table;
  },
  "__defs": (story, [tableArg, nameArg, typeArg, parentArg]) => {
    if (!(tableArg instanceof ObjectValue)) return tableArg ?? null;
    const name = coerceString(nameArg) ?? "";
    const typeName = coerceString(typeArg) ?? "";
    const parentName = coerceString(parentArg) ?? "";

    const existing = story.state.variablesState.GetVariableWithName(
      typeName,
    ) as AbstractValue | null;
    let typeTable: ObjectValue;
    if (existing instanceof ObjectValue) {
      typeTable = existing;
    } else {
      typeTable = new ObjectValue(new Map<string, AbstractValue>());
      const tmt = new Map<string, AbstractValue>();
      tmt.set(DEFINE_MARKER, new StringValue(typeName));
      typeTable.metatable = new ObjectValue(tmt);
      markUndeclared(typeTable);
      story.state.variablesState.SetGlobal(typeName, typeTable);
    }

    const mt = new Map<string, AbstractValue>();
    mt.set(DEFINE_MARKER, new StringValue(name));
    mt.set(DEFINE_PARENT_MARKER, new StringValue(typeName));
    mt.set("__index", typeTable);
    const written = writtenIn(story);
    const { definition: table, awaited } = definedAs(story, typeName, name, tableArg, written);
    written(table);
    table.metatable = new ObjectValue(mt);

    if (parentName) {
      const member = configParentIn(story, typeTable, parentName, table);
      if (member) {
        linkStructuralParent(table, member, written);
      } else {
        waitForConfigParent(story, typeName, typeTable, parentName, table);
      }
    }
    copyStructuralStoreDefaults(table, story.namedDefinitions, written);

    for (const level of defineChain(typeTable)) {
      placeMember(level, name, table, written, awaited);
    }
    linkWaitingStructuralChildren(typeTable, name, table, story.namedDefinitions, written);
    linkWaitingConfigChildren(story, written);
    settleWritten(tableArg);
    return table;
  },
  "__amend": (story, [tableArg, nameArg, kindArg, modeArg, literalsArg, keepsWrittenArg, clearsArg]) => {
    const done = new BoolValue(true);
    if (!(tableArg instanceof ObjectValue)) return done;
    const written = writtenIn(story);
    const cleared = clearsArg ? takeCleared(tableArg, written) : null;
    if (keepsWrittenArg instanceof BoolValue && keepsWrittenArg.value) story.keepAmendment(tableArg);
    const name = coerceString(nameArg) ?? "";
    const kindName = coerceString(kindArg) ?? "";
    const replaces = coerceString(modeArg) === "replace";
    written(tableArg);
    const root = kindName ? null : rootTableFor(story, name, tableArg);
    const target = kindName ? definedTable(story, kindName, name) : root;
    if (cleared && target) clearOwn(target, tableArg, cleared, written, story.namedDefinitions);
    const earlier = story.runAmendment(tableArg);
    if (earlier) keepWrittenTables(target, tableArg, earlier, replaces);
    if (replaces && target) writtenOrders.delete(target);
    if (!kindName) {
      if (root) {
        keepPropertyLists(tableArg, root);
        if (name === "style") mergeStyleDefaults(root, tableArg, literalsArg as AbstractValue | null, written);
        else mergeIntoRootTable(story, name, tableArg, written);
        settleWritten(root);
      }
      settleWritten(tableArg);
      return done;
    }
    if (kindName === "style") {
      const table = replaces ? tableArg : mergedStyle(target, tableArg, literalsArg as AbstractValue | null);
      if (target) rewriteDefinition(target, table, written, story.namedDefinitions);
      else if (tableArg.value!.size > 0) defineStyle(story, name, table);
    } else if (target) {
      if (replaces) rewriteDefinition(target, tableArg, written, story.namedDefinitions);
      else mergeDefinition(target, tableArg, written, story.namedDefinitions);
    }
    settleWritten(tableArg);
    return done;
  },
  "__adjust_for": (story, bounds) =>
    FOR_BOUNDS.map((bound, k) => {
      const given = bounds[k];
      const value = given instanceof Void ? null : given;
      const number = coerceNumber(value);
      if (number === null) {
        story.Error(`invalid 'for' ${bound} (number expected, got ${luauTypeOf(value)})`);
      }
      return number;
    }),
  "__adjust_iter": (story, [fRaw, s, c]) => {
    let f = fRaw;
    if (f instanceof MultiValue) f = f.values[0] ?? new NullValue();
    if (f instanceof Void) {
      f = new NullValue();
    }
    const map =
      f != null && typeof f === "object" && "value" in f
        ? (f as any).value
        : null;
    if (map instanceof Map) {
      if (!map.has(BUILTIN_ITER_TAG)) readMetatable(story, f);
      const mt = (f as { metatable?: any }).metatable;
      const mtMap =
        mt != null && typeof mt === "object" ? mt.value : null;
      if (mtMap instanceof Map) {
        const iterFn = mtMap.get("__iter");
        if (iterFn != null && !(iterFn instanceof NullValue)) {
          let results = (story.CallMetamethod(iterFn, [f]) ??
            []) as unknown[];
          if (results.length === 1 && results[0] instanceof MultiValue) {
            results = (results[0] as MultiValue).values;
          }
          let r0 = results[0] ?? new NullValue();
          if (r0 instanceof Void) {
            r0 = new NullValue();
          }
          return [
            r0,
            results[1] ?? new NullValue(),
            results[2] ?? new NullValue(),
          ];
        }
      }
      if (
        map instanceof Map &&
        !map.has("__closure_fn") &&
        stdLibMarkerMapName(map) === null &&
        !map.has(BUILTIN_ITER_TAG) &&
        !(mtMap instanceof Map && mtMap.has("__call"))
      ) {
        return [
          makeBuiltinIterator("pairs", f as ObjectValue),
          f as ObjectValue,
          new NullValue(),
        ];
      }
      return [f, s, c];
    }
    const t = luauTypeOf(f);
    if (t !== "function" && t !== "nil") {
      story.Error(`attempt to iterate over a ${t} value`);
    }
    return [f, s, c];
  },

  pairs: (story, [t]) => {
    const map =
      t != null && typeof t === "object" && "value" in t
        ? (t as any).value
        : null;
    if (!(map instanceof Map)) {
      story.Error("pairs: argument must be a table");
      return new NullValue();
    }
    return [
      makeBuiltinIterator("pairs", t as ObjectValue),
      t as ObjectValue,
      new NullValue(),
    ];
  },
  ipairs: (story, [t]) => {
    const map =
      t != null && typeof t === "object" && "value" in t
        ? (t as any).value
        : null;
    if (!(map instanceof Map)) {
      story.Error("ipairs: argument must be a table");
      return new NullValue();
    }
    return [
      makeBuiltinIterator("ipairs", t as ObjectValue),
      t as ObjectValue,
      new IntValue(0),
    ];
  },
  instances: (story, [t]) => {
    const map =
      t != null && typeof t === "object" && "value" in t
        ? (t as any).value
        : null;
    if (!(map instanceof Map)) {
      story.Error("instances: argument must be a `define`d type");
      return new NullValue();
    }
    return [
      makeBuiltinIterator("instances", t as ObjectValue),
      t as ObjectValue,
      new NullValue(),
    ];
  },
  iinstances: (story, [t]) => {
    const map =
      t != null && typeof t === "object" && "value" in t
        ? (t as any).value
        : null;
    if (!(map instanceof Map)) {
      story.Error("iinstances: argument must be a `define`d type");
      return new NullValue();
    }
    return [
      makeBuiltinIterator("iinstances", t as ObjectValue),
      t as ObjectValue,
      new IntValue(0),
    ];
  },
  props: (story, [x]) => {
    if (!(x instanceof ObjectValue)) {
      story.Error("props: argument must be a table");
      return new NullValue();
    }
    const flat = new Map<string, AbstractValue>();
    const shadowed = new Set<string>();
    let cur: ObjectValue | null = x;
    let guard = 0;
    while (cur instanceof ObjectValue && guard++ < 64) {
      readMetatable(story, cur);
      for (const [k, held] of cur.value as Map<string, AbstractValue>) {
        if (k.startsWith("__")) continue;
        if (flat.has(k) || shadowed.has(k)) continue;
        const v = cur === x ? held : readInheritedEntry(story, cur, k);
        if (v === undefined) continue;
        if (luauTypeOf(v) === "function") {
          shadowed.add(k);
          continue;
        }
        flat.set(k, v);
      }
      cur = inheritedFrom(cur, (level) => readMetatable(story, level));
    }
    const flatTable = new ObjectValue(flat);
    return [
      makeBuiltinIterator("pairs", flatTable),
      flatTable,
      new NullValue(),
    ];
  },

  "os.clock": (story) => story.context.clock(),
  "os.time": (story, args) => {
    if (args.length === 0 || args[0] == null || args[0] instanceof NullValue) {
      return Math.floor(story.context.unixTime());
    }
    const t = args[0];
    if (!(t instanceof ObjectValue)) {
      story.Error("os.time: argument must be a table");
      return 0;
    }
    const map = readFields(story, t);
    const field = (k: string): number | null => {
      const v = valueIn(map, k);
      if (v === undefined) return null;
      const n = coerceNumber(v);
      return n == null ? null : Math.trunc(n);
    };
    const requireField = (k: string): number | null => {
      const v = field(k);
      if (v === null) {
        story.Error(`os.time: field '${k}' missing in date table`);
        return null;
      }
      return v;
    };
    const year = requireField("year");
    if (year === null) return 0;
    const month = requireField("month");
    if (month === null) return 0;
    const day = requireField("day");
    if (day === null) return 0;
    const hour = field("hour") ?? 12;
    const min = field("min") ?? 0;
    const sec = field("sec") ?? 0;
    const seconds = utcSeconds(year, month, day, hour, min, sec);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_DATE_SECONDS) return null;
    return seconds;
  },
  "os.difftime": (_, args: number[]) => args[0]! - (args[1] ?? 0),

  "os.date": (story, args) => {
    let fmt =
      args.length > 0 && args[0] != null
        ? (coerceString(args[0]) ?? "%c")
        : "%c";
    const timeArg =
      args.length > 1 && args[1] != null && !(args[1] instanceof NullValue)
        ? coerceNumber(args[1])
        : null;
    if (timeArg != null && timeArg < 0) return null;
    const context: VmContext = story.context;
    const unixTime = Math.floor(timeArg != null ? Math.trunc(timeArg) : context.unixTime());
    let utc = false;
    if (fmt.startsWith("!")) {
      utc = true;
      fmt = fmt.slice(1);
    }
    const fields = utc ? getDateFieldsUTC(unixTime) : getDateFieldsLocal(context, unixTime);
    if (fmt === "*t") {
      const map = new Map<string, AbstractValue>();
      map.set("year", new IntValue(fields.year));
      map.set("month", new IntValue(fields.month));
      map.set("day", new IntValue(fields.day));
      map.set("hour", new IntValue(fields.hour));
      map.set("min", new IntValue(fields.min));
      map.set("sec", new IntValue(fields.sec));
      map.set("wday", new IntValue(fields.wday));
      map.set("yday", new IntValue(fields.yday));
      map.set("isdst", new BoolValue(fields.isdst));
      return new ObjectValue(map);
    }
    return formatDateString(fmt, fields, story);
  },

  "utf8.char": (story, args) => {
    let out = "";
    for (const v of args) {
      const n = coerceNumber(v);
      if (n === null) {
        story.Error("utf8.char: number expected");
        return "";
      }
      const cp = Math.trunc(n);
      if (!(cp >= 0 && cp <= 0x10ffff)) {
        story.Error("utf8.char: value out of range");
        return "";
      }
      if (cp < 0x80) out += String.fromCharCode(cp);
      else if (cp <= 0x7ff) {
        out += String.fromCharCode(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp <= 0xffff) {
        out += String.fromCharCode(
          0xe0 | (cp >> 12),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
      } else {
        out += String.fromCharCode(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
      }
    }
    return out;
  },
  "utf8.codepoint": (story, args) => {
    const s = coerceString(args[0]) ?? "";
    const bytes = luauStringToBytes(s);
    const len = bytes.length;
    const iArg =
      args.length > 1 && !(args[1] instanceof NullValue)
        ? (coerceNumber(args[1]) ?? 1)
        : 1;
    const posi = utf8PosRelat(Math.trunc(iArg), len);
    const jArg =
      args.length > 2 && !(args[2] instanceof NullValue)
        ? (coerceNumber(args[2]) ?? posi)
        : posi;
    const pose = utf8PosRelat(Math.trunc(jArg), len);
    if (posi < 1) {
      story.Error("utf8.codepoint: out of range");
      return [];
    }
    if (pose > len) {
      story.Error("utf8.codepoint: out of range");
      return [];
    }
    if (posi > pose) return [];
    const codepoints: number[] = [];
    let k = posi - 1;
    while (k < pose) {
      const d = utf8DecodeBytes(bytes, k);
      if (d === null) {
        story.Error("utf8.codepoint: invalid UTF-8 code");
        return [];
      }
      codepoints.push(d.code);
      k = d.next;
    }
    return codepoints;
  },
  "utf8.len": (story, args) => {
    const s = coerceString(args[0]) ?? "";
    const bytes = luauStringToBytes(s);
    const len = bytes.length;
    const iArg =
      args.length > 1 && !(args[1] instanceof NullValue)
        ? (coerceNumber(args[1]) ?? 1)
        : 1;
    const jArg =
      args.length > 2 && !(args[2] instanceof NullValue)
        ? (coerceNumber(args[2]) ?? -1)
        : -1;
    let posi = utf8PosRelat(Math.trunc(iArg), len);
    let posj = utf8PosRelat(Math.trunc(jArg), len);
    if (!(1 <= posi && posi - 1 <= len)) {
      story.Error("utf8.len: initial position out of string");
      return null;
    }
    posi--;
    posj--;
    if (!(posj < len)) {
      story.Error("utf8.len: final position out of string");
      return null;
    }
    let n = 0;
    while (posi <= posj) {
      const d = utf8DecodeBytes(bytes, posi);
      if (d === null) {
        return new MultiValue([new NullValue(), new IntValue(posi + 1)]);
      }
      posi = d.next;
      n++;
    }
    return n;
  },
  "utf8.offset": (story, args) => {
    const s = coerceString(args[0]) ?? "";
    const nArg = coerceNumber(args[1]);
    if (nArg === null) {
      story.Error("utf8.offset: number expected");
      return null;
    }
    let n = Math.trunc(nArg);
    const bytes = luauStringToBytes(s);
    const len = bytes.length;
    const defaultI = n >= 0 ? 1 : len + 1;
    const iArg =
      args.length > 2 && !(args[2] instanceof NullValue)
        ? (coerceNumber(args[2]) ?? defaultI)
        : defaultI;
    let posi = utf8PosRelat(Math.trunc(iArg), len);
    if (!(1 <= posi && posi - 1 <= len)) {
      story.Error("utf8.offset: position out of range");
      return null;
    }
    posi--;
    if (n === 0) {
      while (posi > 0 && utf8IsCont(bytes, posi)) posi--;
    } else {
      if (utf8IsCont(bytes, posi)) {
        story.Error("utf8.offset: initial position is a continuation byte");
        return null;
      }
      if (n < 0) {
        while (n < 0 && posi > 0) {
          do {
            posi--;
          } while (posi > 0 && utf8IsCont(bytes, posi));
          n++;
        }
      } else {
        n--;
        while (n > 0 && posi < len) {
          do {
            posi++;
          } while (utf8IsCont(bytes, posi));
          n--;
        }
      }
    }
    if (n === 0) return posi + 1;
    return null;
  },
  "utf8.codes": (_, [sArg]) => {
    const input = coerceString(sArg) ?? "";
    const stateMap = new Map<string, AbstractValue>();
    stateMap.set(UTF8CODES_INPUT, new StringValue(input));
    const iterMap = new Map<string, AbstractValue>();
    iterMap.set(BUILTIN_ITER_TAG, new StringValue("utf8codes"));
    iterMap.set(BUILTIN_ITER_STATE, new ObjectValue(stateMap));
    iterMap.set(BUILTIN_ITER_CURSOR, new IntValue(0));
    return new ObjectValue(iterMap);
  },
  "utf8.nfcnormalize": (_, [s]) => (coerceString(s) ?? "").normalize("NFC"),
  "utf8.nfdnormalize": (_, [s]) => (coerceString(s) ?? "").normalize("NFD"),

  "debug.traceback": (story, args) => {
    const msg = args.length > 0 ? coerceString(args[0]) : null;
    const trace = story.CallStackTrace();
    const header = msg != null && msg !== "" ? msg + "\nstack traceback:\n" : "stack traceback:\n";
    return header + trace;
  },
  "debug.info": (story, [levelArg, optsArg]) => {
    const level = Math.floor(coerceNumber(levelArg) ?? 1);
    const opts = coerceString(optsArg) ?? "";
    const frames = story.CallFrameCount();
    const idx = frames - level;
    if (idx < 0 || idx >= frames) return new NullValue();
    const pathStr = story.CallFramePath(idx) ?? "?";
    const name = story.CallFrameName(idx) ?? "?";
    const results: AbstractValue[] = [];
    for (const c of opts) {
      switch (c) {
        case "s":
          results.push(new StringValue(pathStr));
          break;
        case "l":
          results.push(new IntValue(-1));
          break;
        case "n":
          results.push(new StringValue(name));
          break;
        case "a":
          results.push(new IntValue(0));
          break;
        case "f":
          results.push(new NullValue());
          break;
        case "r":
          results.push(new IntValue(-1));
          results.push(new IntValue(-1));
          break;
        default:
          story.Error(`debug.info: unknown option character "${c}"`);
          return new NullValue();
      }
    }
    return results.length === 0
      ? new NullValue()
      : results.length === 1
        ? results[0]!
        : new MultiValue(results);
  },

  "debug.console.open": (story) => {
    story.context.host.toggleConsole(true);
  },
  "debug.console.close": (story) => {
    story.context.host.toggleConsole(false);
  },

  assert: (story, args) => {
    const raise = (raw: string) => {
      const message = story.errorMessageFormatter
        ? story.errorMessageFormatter(story, raw)
        : raw;
      story.Error(message);
    };
    if (args.length === 0) {
      raise("missing argument #1");
      return [];
    }
    if (!isTruthy(args[0])) {
      raise(coerceString(args[1]) ?? "assertion failed!");
      return [];
    }
    return args;
  },
};

export function joinStdLib(
  signatures: ReadonlyMap<string, StdLibSignature>,
  implementations: Readonly<Record<string, StateAwareStdLibFn>>,
): Map<string, StdLibEntry> {
  const unimplemented = [...signatures.keys()].filter(
    (name) => !Object.hasOwn(implementations, name),
  );
  const undeclared = Object.keys(implementations).filter(
    (name) => !signatures.has(name),
  );
  if (unimplemented.length > 0 || undeclared.length > 0) {
    throw new Error(
      [
        unimplemented.length > 0 &&
          `declared in sparkdown.stdlib.yaml with no implementation: ${unimplemented.join(", ")}`,
        undeclared.length > 0 &&
          `implemented with no declaration in sparkdown.stdlib.yaml: ${undeclared.join(", ")}`,
      ]
        .filter(Boolean)
        .join("; "),
    );
  }
  return new Map(
    [...signatures].map(([name, signature]) => [
      name,
      { ...signature, fn: implementations[name]! },
    ]),
  );
}

export const STDLIB: ReadonlyMap<string, StdLibEntry> = joinStdLib(
  STDLIB_SIGNATURES,
  STDLIB_IMPLEMENTATIONS,
);

export function lookupAnyStdLib(name: string): StdLibEntry | null {
  return STDLIB.get(name) ?? null;
}

export function lookupStateAwareStdLib(name: string): StdLibEntry | null {
  const entry = lookupAnyStdLib(name);
  if (entry == null || entry.pure) return null;
  return entry;
}

export function firstMissingStdLibArg(
  entry: StdLibEntry,
  args: readonly unknown[],
): number {
  if (entry.validatesArgs) return 0;
  const required = stdLibRequiredArgs(entry);
  for (let i = 0; i < required; i++) {
    const v = args[i];
    if (
      v === undefined ||
      v instanceof Void ||
      (v instanceof MultiValue && v.values.length === 0)
    ) {
      return i + 1;
    }
  }
  return 0;
}

export function unwrapArgsForPureStdLibFn(
  entry: StdLibEntry,
  args: any[],
  story?: any,
  name?: string,
): any[] {
  const types = pureStdLibTypes(entry);
  if (!types) return args;
  const numeric = types.length === 1 && types[0] === "number";
  const shortName =
    name != null && name.includes(".")
      ? name.slice(name.lastIndexOf(".") + 1)
      : name;
  return args.map((v, i) => {
    if (v != null && typeof v === "object" && "value" in v) {
      const raw = (v as { value: unknown }).value;
      if (numeric) {
        if (typeof raw === "number") return raw;
        if (typeof raw === "string") {
          const n = parseLuauNumber(raw);
          if (n !== null) return n;
        }
        if (story && shortName) {
          story.Error(
            `invalid argument #${i + 1} to '${shortName}' (number expected, got ${luauTypeOf(v)})`,
          );
        }
      }
      return raw;
    }
    return v;
  });
}

export function getPureStdLibEntries(): Array<
  [string, StdLibEntry, PureStdLibType[]]
> {
  const result: Array<[string, StdLibEntry, PureStdLibType[]]> = [];
  for (const [name, entry] of STDLIB) {
    const types = pureStdLibTypes(entry);
    if (types) result.push([name, entry, types]);
  }
  return result;
}
