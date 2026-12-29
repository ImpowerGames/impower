import { readFileSync } from "node:fs";
import type { LuauVm } from "../luau-conformance/officialLuauVm.ts";

export const TABLE_RULES = new URL("./luau/tableRules.txt", import.meta.url);
export const NUMBER_TEXT = new URL("./luau/numberText.txt", import.meta.url);

const RANDOM_TITLE = "random ";

export interface TableCase {
  readonly title: string;
  readonly ops: readonly string[];
  readonly outputs: readonly string[];
}

export interface NumberCase {
  readonly bits: bigint;
  readonly text: string;
}

const NUMBER = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/;
const STRING = /^s:[A-Za-z0-9_.+-]*$/;
const TABLE_KEY = /^t:[1-4]$/;

const PRELUDE = `
local T = {{}, {}, {}, {}}
local function index(v) for i = 1, #T do if T[i] == v then return i end end return 0 end
local function fmt(v)
  if type(v) == "string" then return "s:" .. v end
  if type(v) == "table" then return "t:" .. index(v) end
  return tostring(v)
end
local function out(ok, e) if not ok then print("! " .. e) end end
local function rank(v)
  local kind = type(v)
  if kind == "number" then return 1 elseif kind == "string" then return 2 elseif kind == "boolean" then return 3 end
  return 4
end
local function before(a, b)
  local ra, rb = rank(a), rank(b)
  if ra ~= rb then return ra < rb end
  if ra == 1 or ra == 2 then return a < b end
  if ra == 3 then return (not a) and b end
  return index(a) < index(b)
end
`;

const luauValue = (token: string): string => {
  if (token === "nil" || token === "true" || token === "false") return token;
  if (token === "nan") return "(0/0)";
  if (token === "inf") return "(1/0)";
  if (token === "-inf") return "(-1/0)";
  if (STRING.test(token)) return JSON.stringify(token.slice(2));
  if (TABLE_KEY.test(token)) return `T[${token.slice(2)}]`;
  if (NUMBER.test(token)) return `(${token})`;
  throw new Error(`The value ${JSON.stringify(token)} is none a table rule case writes.`);
};

const luauOp = (op: string): string => {
  const [name, ...rest] = op.split(" ");
  const values = rest.map(luauValue);
  const [first, second] = values;
  if (name === "new" && values.length === 0) return "local t = {}";
  if (name === "create" && rest.length === 1 && /^\d+$/.test(rest[0]!)) return `local t = table.create(${rest[0]})`;
  if (name === "list") return `local t = {${values.join(", ")}}`;
  if (name === "set" && values.length === 2) return `out(pcall(rawset, t, ${first}, ${second}))`;
  if (name === "get" && values.length === 1) return `print(fmt(rawget(t, ${first})))`;
  if (name === "len" && values.length === 0) return "print(#t)";
  if (name === "next" && values.length === 1) {
    return `do local ok, k, v = pcall(next, t, ${first}); if not ok then print("! " .. k) elseif k == nil then print("nil") else print(fmt(k) .. " " .. fmt(v)) end end`;
  }
  if (name === "push" && values.length === 1) return `rawset(t, #t + 1, ${first})`;
  if (name === "pop" && values.length === 0) return "do local n = #t; if n > 0 then rawset(t, n, nil) end end";
  if (name === "sweep" && values.length === 0) {
    return "do local n = 0; local k = next(t); while k ~= nil do n += 1; rawset(t, k, nil); k = next(t, k) end; print(n) end";
  }
  if (name === "keys" && values.length === 0) {
    return 'do local ks = {}; for k in next, t do ks[#ks + 1] = k end; table.sort(ks, before); local shown = {}; for i, k in ks do shown[i] = fmt(k) end; print(#shown == 0 and "-" or table.concat(shown, " ")) end';
  }
  if (name === "freeze" && values.length === 0) return "table.freeze(t)";
  if (name === "clear" && values.length === 0) return "out(pcall(table.clear, t))";
  throw new Error(`The operation ${JSON.stringify(op)} is none a table rule case writes.`);
};

export const playedTable = (vm: LuauVm, ops: readonly string[]): string[] => {
  const run = vm([PRELUDE, ...ops.map(luauOp)].join("\n"));
  if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for:\n${ops.join("\n")}`);
  return run.prints;
};

export const writtenNumbers = (vm: LuauVm, bits: readonly bigint[]): string[] => {
  const texts: string[] = [];
  for (let from = 0; from < bits.length; from += 256) {
    const lines = bits.slice(from, from + 256).map((each) => {
      const low = Number(each & 0xffffffffn);
      const high = Number(each >> 32n);
      return `print((string.unpack("<d", string.pack("<I4I4", ${low}, ${high}))))`;
    });
    const run = vm(lines.join("\n"));
    if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for a number.`);
    texts.push(...run.prints);
  }
  return texts;
};

export const parseTableCases = (text: string): TableCase[] => {
  const cases: { title: string; ops: string[]; outputs: string[] }[] = [];
  for (const line of text.split("\n")) {
    const last = cases[cases.length - 1];
    if (line.startsWith("case ")) {
      cases.push({ title: line.slice(5), ops: [], outputs: [] });
    } else if (line.startsWith("= ") && last) {
      last.outputs.push(line.slice(2));
    } else if (line !== "" && last) {
      last.ops.push(line);
    } else if (line !== "") {
      throw new Error(`The line ${JSON.stringify(line)} is in no case.`);
    }
  }
  return cases;
};

export const formatTableCases = (cases: readonly TableCase[]): string =>
  cases
    .map(({ title, ops, outputs }) => [`case ${title}`, ...ops, ...outputs.map((output) => `= ${output}`), ""].join("\n"))
    .join("\n");

export const parseNumberCases = (text: string): NumberCase[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [bits, written] = line.split(" ");
      if (bits === undefined || written === undefined || !/^[0-9a-f]{16}$/.test(bits)) {
        throw new Error(`The line ${JSON.stringify(line)} is no number and its text.`);
      }
      return { bits: BigInt(`0x${bits}`), text: written };
    });

export const formatNumberCases = (cases: readonly NumberCase[]): string =>
  cases.map(({ bits, text }) => `${bits.toString(16).padStart(16, "0")} ${text}\n`).join("");

export const heldTableCases = (): TableCase[] => parseTableCases(readFileSync(TABLE_RULES, "utf8"));

export const heldNumberCases = (): NumberCase[] => parseNumberCases(readFileSync(NUMBER_TEXT, "utf8"));

const random = (seed: number): ((below: number) => number) => {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
};

const OTHER_KEYS = ["s:a", "s:b", "s:c", "s:1", "s:2", "true", "false", "0", "-1", "0.5", "1.5", "1000", "2000", "t:1", "t:2"];

const holedArrays = (): TableCase[] =>
  Array.from({ length: 60 }, (_, number) => {
    const next = random(1000 + number);
    const size = 1 + next(24);
    const start =
      next(2) === 0
        ? `create ${size}`
        : `list ${Array.from({ length: size }, () => (next(10) < 3 ? "nil" : String(1 + next(9)))).join(" ")}`;
    const ops = [start, "len"];
    for (let step = 0; step < 24; step += 1) {
      const key = 1 + next(size);
      ops.push(next(100) < 58 ? `set ${key} ${1 + next(9)}` : `set ${key} nil`, "len");
    }
    return { title: `${RANDOM_TITLE}holes in an array part of ${size} slots, ${number}`, ops, outputs: [] };
  });

const runsBesideOtherKeys = (): TableCase[] =>
  Array.from({ length: 60 }, (_, number) => {
    const next = random(2000 + number);
    const starts = ["new", `create ${next(13)}`, `list ${Array.from({ length: 1 + next(12) }, () => String(1 + next(9))).join(" ")}`];
    const ops = [starts[next(3)]!, "len"];
    for (let step = 0; step < 30; step += 1) {
      const roll = next(100);
      if (roll < 45) ops.push(`push ${1 + next(9)}`);
      else if (roll < 65) ops.push("pop");
      else ops.push(`set ${OTHER_KEYS[next(OTHER_KEYS.length)]} ${1 + next(9)}`);
      ops.push("len");
    }
    ops.push("keys");
    return { title: `${RANDOM_TITLE}a run from 1 beside keys of other kinds, ${number}`, ops, outputs: [] };
  });

const scatteredKeys = (): TableCase[] =>
  Array.from({ length: 120 }, (_, number) => {
    const next = random(3000 + number);
    const starts = [
      "new",
      `create ${next(17)}`,
      `list ${Array.from({ length: 1 + next(12) }, () => (next(10) < 4 ? "nil" : String(1 + next(9)))).join(" ")}`,
    ];
    const ops = [starts[next(3)]!];
    const steps = 6 + next(23);
    for (let step = 0; step < steps; step += 1) {
      const key = next(100) < 80 ? String(1 + next(40)) : OTHER_KEYS[next(OTHER_KEYS.length)]!;
      ops.push(`set ${key} ${1 + next(9)}`);
    }
    ops.push("len", "keys");
    if (number % 3 === 0) ops.push("sweep", "len", "keys");
    return { title: `${RANDOM_TITLE}keys given in any order and measured once, ${number}`, ops, outputs: [] };
  });

export const tableCasesToRecord = (held: readonly TableCase[]): TableCase[] => [
  ...held.filter(({ title }) => !title.startsWith(RANDOM_TITLE)),
  ...holedArrays(),
  ...runsBesideOtherKeys(),
  ...scatteredKeys(),
];

export const numbersToRecord = (): bigint[] => {
  const view = new DataView(new ArrayBuffer(8));
  const bitsOf = (number: number): bigint => {
    view.setFloat64(0, number);
    return view.getBigUint64(0);
  };
  const named = [
    0, -0, 1, -1, 0.1, 0.5, 1.5, -1.5, 1 / 3, 0.1 + 0.2, 100, 255, 123456.789, 3.14159265358979, 0.00001234,
    2 ** 53, 2 ** 53 + 2, 2 ** 63, 2 ** 64, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308,
    123456789012345678, 12345678901234567890123, 1.25e-6, 1.25e-7, 1.234e-7, 2251799813685246.25, 2251799813685247.75,
    Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN,
  ];
  const bits = named.map(bitsOf);
  bits.push(
    0xfff8000000000000n,
    0x7ff0000000000001n,
    0xfff0000000000001n,
    0x7ff8000000000001n,
    0x7fffffffffffffffn,
    0xffffffffffffffffn,
  );
  for (let power = -323; power <= 308; power += 1) {
    bits.push(bitsOf(Number(`1e${power}`)), bitsOf(Number(`-9.5e${power}`)));
  }
  for (let power = -1074; power <= 1023; power += 1) {
    const at = bitsOf(2 ** power);
    bits.push(at);
    if (power % 8 === 0) bits.push(at + 1n, at > 1n ? at - 1n : at);
  }
  const next = random(4000);
  const word = (): bigint => (BigInt(next(0x10000)) << 16n) | BigInt(next(0x10000));
  for (let count = 0; count < 600; count += 1) {
    const drawn = (word() << 32n) | word();
    if (((drawn >> 52n) & 0x7ffn) !== 0x7ffn) bits.push(drawn);
  }
  for (let count = 0; count < 150; count += 1) {
    const odd = (1n << 52n) | (word() << 20n) | BigInt(next(0x100000)) | 1n;
    bits.push(bitsOf(Number(odd) / 4), bitsOf(Number(odd) / 2), bitsOf(Number(odd)), bitsOf(Number(odd % 1000000n) / 8));
  }
  return bits;
};
