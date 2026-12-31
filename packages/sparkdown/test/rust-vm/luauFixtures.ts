import { readFileSync } from "node:fs";
import type { LuauVm } from "../luau-conformance/officialLuauVm.ts";
import { otherCallsToRecord } from "./luauOtherCalls.ts";
import { stringCallsToRecord } from "./luauStringCalls.ts";

export const TABLE_RULES = new URL("./luau/tableRules.txt", import.meta.url);
export const NUMBER_TEXT = new URL("./luau/numberText.txt", import.meta.url);
export const NUMBER_READ = new URL("./luau/numberRead.txt", import.meta.url);
export const OPERATOR_RULES = new URL("./luau/operatorRules.txt", import.meta.url);
export const LIBRARY_RULES = new URL("./luau/libraryRules.txt", import.meta.url);
export const LIST_RULES = new URL("./luau/listRules.txt", import.meta.url);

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

export interface ReadCase {
  readonly text: string;
  readonly read: string;
}

export interface OperatorCase {
  readonly op: string;
  readonly operands: readonly string[];
  readonly result: string;
}

const NUMBER = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/;
const STRING = /^s:[A-Za-z0-9_.+-]*$/;
const TABLE_KEY = /^t:[1-4]$/;
const HELD = /^m:[a-z]+[0-9]?$/;
const BYTES = /^x:(?:[0-9a-f]{2})*$/;
const FUNCTION = /^f:[a-z0-9.]+$/;
const LIST = /^l:/;
const ORDER = /^o:[a-z]+$/;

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
  if (HELD.test(token)) return `M.${token.slice(2)}`;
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

const READER = `
local function r(s)
  local n = tonumber(s)
  if n == nil then
    print("nil")
  elseif n ~= n then
    print("nan")
  else
    local low, high = string.unpack("<I4I4", string.pack("<d", n))
    print(string.format("%08x%08x", high, low))
  end
end
`;

const EMPTY_TEXT = "-";

const luauBytes = (hex: string): string => {
  if (hex === EMPTY_TEXT) return '""';
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new Error(`The text ${JSON.stringify(hex)} is no bytes written in hex.`);
  return `"${hex.replace(/../g, (byte) => `\\x${byte}`)}"`;
};

export const readNumbers = (vm: LuauVm, texts: readonly string[]): string[] => {
  const read: string[] = [];
  for (let from = 0; from < texts.length; from += 256) {
    const lines = texts.slice(from, from + 256).map((text) => `r(${luauBytes(text)})`);
    const run = vm([READER, ...lines].join("\n"));
    if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for a text.`);
    read.push(...run.prints);
  }
  return read;
};

const FAMILY = `
local EVENTS = { "add", "sub", "mul", "div", "idiv", "mod", "pow", "unm", "concat", "len", "eq", "lt", "le", "index", "newindex", "call", "namecall" }
local calls, names, M
local function shown(v)
  return names[v] or fmt(v)
end
local function note(tag, ...)
  local parts = table.pack(...)
  for i = 1, parts.n do parts[i] = shown(parts[i]) end
  calls[#calls + 1] = tag .. "(" .. table.concat(parts, ",", 1, parts.n) .. ")"
end
local function answer(set, event, method)
  if event == "eq" or event == "lt" or event == "le" then
    if set == "A" then return 1 end
    if set == "D" then return false end
    return
  elseif event == "len" then
    if set == "A" then return 42 end
    return "long"
  elseif event == "index" then
    if set == "A" then return method end
    return
  elseif event == "newindex" then
    return
  elseif set == "A" then
    return set .. "." .. event, 99
  end
  return false
end
local function handlers(set, method)
  local held = {}
  for _, event in EVENTS do
    held["__" .. event] = function(...)
      note(set .. "." .. event, ...)
      return answer(set, event, method)
    end
  end
  return held
end
local function copy(held)
  local made = {}
  for k, v in held do made[k] = v end
  return made
end
local function proxy(held)
  local made = newproxy(true)
  local meta = getmetatable(made)
  for k, v in held do meta[k] = v end
  return made
end
local function fresh()
  calls, names = {}, {}
  T = {{}, {}, {}, {}}
  local method = function(...) note("A.method", ...) return "A.method" end
  local A, B = handlers("A", method), handlers("B")
  local D = { __lt = handlers("D").__lt }
  local kh = setmetatable({}, { __call = function(...) note("K.call", ...) return 7 end })
  local K, N = {}, {}
  for _, event in EVENTS do K["__" .. event] = kh; N["__" .. event] = 5 end
  local family = {
    a1 = setmetatable({}, A), a2 = setmetatable({}, A), b1 = setmetatable({}, B), c1 = setmetatable({}, copy(A)),
    d1 = setmetatable({}, D), d2 = setmetatable({}, D), e1 = setmetatable({}, {}), n1 = setmetatable({}, N),
    k1 = setmetatable({}, K), kh = kh,
    ua1 = proxy(A), ua2 = proxy(A), ub1 = proxy(B), ue1 = proxy({}), ui1 = proxy({ __index = A.__index }),
    uj1 = proxy({ __index = B.__index }), um1 = proxy({ __namecall = A.__namecall }), un1 = proxy(N), uk1 = proxy(K),
  }
  for name, member in family do names[member] = "m:" .. name end
  names[method] = "f:A.method"
  return family
end
`;

const OPERATORS = `
local ops = {
  add = function(a, b) return a + b end,
  sub = function(a, b) return a - b end,
  mul = function(a, b) return a * b end,
  div = function(a, b) return a / b end,
  idiv = function(a, b) return a // b end,
  mod = function(a, b) return a % b end,
  pow = function(a, b) return a ^ b end,
  unm = function(a) return -a end,
  eq = function(a, b) return a == b end,
  ne = function(a, b) return a ~= b end,
  lt = function(a, b) return a < b end,
  le = function(a, b) return a <= b end,
  gt = function(a, b) return a > b end,
  ge = function(a, b) return a >= b end,
  concat = function(a, b) return a .. b end,
  len = function(a) return #a end,
  ["not"] = function(a) return not a end,
  index = function(a, b) return a[b] end,
  newindex = function(a, b) a[b] = true return nil end,
  call = function(a, b) return a(b) end,
  method = function(a, b) return a:foo(b) end,
  gsub = function(a, b) return a:gsub(b) end,
}
local written = {
  [2] = function(a) return a ^ 2 end,
  [0.5] = function(a) return a ^ 0.5 end,
  [3] = function(a) return a ^ 3 end,
}
local function run(name, a, b)
  local op = ops[name]
  if name == "pow" and type(b) == "number" and written[b] then op = written[b] end
  local ok, result = pcall(op, a, b)
  local trace = #calls > 0 and (" | " .. table.concat(calls, " ")) or ""
  if ok then print("= " .. shown(result) .. trace) else print("! " .. (string.gsub(result, "^.-:%d+: ", "")) .. trace) end
end
`;

export const playedOperators = (vm: LuauVm, cases: readonly Pick<OperatorCase, "op" | "operands">[]): string[] => {
  const results: string[] = [];
  for (let from = 0; from < cases.length; from += 256) {
    const lines = cases
      .slice(from, from + 256)
      .map(({ op, operands }) => `M = fresh() run(${[JSON.stringify(op), ...operands.map(luauValue)].join(", ")})`);
    const run = vm([PRELUDE, FAMILY, OPERATORS, ...lines].join("\n"));
    if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for an operator.`);
    results.push(...run.prints);
  }
  return results;
};

const LIBRARY = `
local function token(v)
  if type(v) == "string" then
    if string.match(v, "^[%w_.+-]*$") then return "s:" .. v end
    return "x:" .. (string.gsub(v, ".", function(c) return string.format("%02x", string.byte(c)) end))
  end
  if type(v) == "number" or type(v) == "boolean" or v == nil then return tostring(v) end
  return type(v)
end
local function run(f, ...)
  local given = table.pack(pcall(f, ...))
  if not given[1] and type(given[2]) == "string" and string.match(given[2], "^[ -~]*$") then return print("! " .. given[2]) end
  local shown = { given[1] and "=" or "!!" }
  for i = 2, given.n do shown[i] = token(given[i]) end
  print(table.concat(shown, " "))
end
`;

const libraryValue = (token: string): string => {
  if (token === "t:") return "{}";
  if (token.startsWith("d:")) {
    const fields = token.slice(2).split(",").map((field) => field.split("="));
    return `{ ${fields.map(([key, value]) => `${key} = ${libraryValue(value!)}`).join(", ")} }`;
  }
  if (FUNCTION.test(token)) return token.slice(2);
  if (BYTES.test(token)) return luauBytes(token.slice(2));
  return luauValue(token);
};

export const playedLibrary = (vm: LuauVm, cases: readonly Pick<OperatorCase, "op" | "operands">[]): string[] => {
  const results: string[] = [];
  for (let from = 0; from < cases.length; from += 256) {
    const lines = cases
      .slice(from, from + 256)
      .map(({ op, operands }) => `run(${[op, ...operands.map(libraryValue)].join(", ")})`);
    const run = vm([LIBRARY, ...lines].join("\n"));
    if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for a library function.`);
    if (run.prints.length !== lines.length) throw new Error("A library function that was called printed a line of its own.");
    results.push(...run.prints);
  }
  return results;
};

const LISTS = `
local calls, sum, first
local function list(n, ...)
  local made = table.create(n)
  for i = 1, n do
    local v = select(i, ...)
    if v ~= nil then made[i] = v end
  end
  first = first or made
  return made
end
local function heard(...)
  calls += 1
  for i = 1, 2 do
    local v = select(i, ...)
    sum = (sum * 31 + (type(v) == "number" and v or 7)) % 4294967296
  end
end
local function ordered(before)
  return function(a, b) heard(a, b) return before(a or 0, b or 0) end
end
local O = {
  lt = ordered(function(a, b) return a < b end),
  gt = ordered(function(a, b) return a > b end),
  le = ordered(function(a, b) return a <= b end),
  tens = ordered(function(a, b) return a // 10 < b // 10 end),
  always = ordered(function() return true end),
  never = ordered(function() return false end),
  number = ordered(function() return 0 end),
  odd = ordered(function(a, b) return (a * 7 + b * 3) % 5 < 2 end),
  grow = ordered(function(a, b) if calls == 3 then first[#first + 1] = 0 end return a < b end),
  empty = ordered(function(a, b) if calls == 3 then table.clear(first) end return a < b end),
  visit = function(k, v) heard(k, v) end,
  stop = function(k, v) heard(k, v) if v == 2 then return k, v end end,
  drop = function(k, v) heard(k, v) first[k] = nil end,
}
local function contents(held)
  local keys = {}
  for k in pairs(held) do keys[#keys + 1] = k end
  table.sort(keys, function(a, b)
    if type(a) ~= type(b) then return type(a) == "number" end
    return a < b
  end)
  local shown = { "#" .. #held }
  for i, k in ipairs(keys) do shown[i + 1] = tostring(k) .. "=" .. token(held[k]) end
  return table.concat(shown, ",")
end
local function play(f, ...)
  local given = table.pack(pcall(f, ...))
  local shown = {}
  if not given[1] then
    shown[1] = "! " .. tostring(given[2])
  else
    shown[1] = "="
    for i = 2, given.n do
      shown[i] = type(given[i]) == "table" and contents(given[i]) or token(given[i])
    end
  end
  for i = 1, select("#", ...) do
    local passed = select(i, ...)
    if type(passed) == "table" then shown[#shown + 1] = "| " .. contents(passed) end
  end
  if calls > 0 then shown[#shown + 1] = "| " .. calls .. " " .. sum end
  print(table.concat(shown, " "))
end
`;

const listValue = (token: string): string => {
  if (ORDER.test(token)) return `O.${token.slice(2)}`;
  if (!LIST.test(token)) return libraryValue(token);
  const values = token === "l:" ? [] : token.slice(2).split(",");
  return `list(${[String(values.length), ...values.map(luauValue)].join(", ")})`;
};

export const playedLists = (vm: LuauVm, cases: readonly Pick<OperatorCase, "op" | "operands">[]): string[] => {
  const results: string[] = [];
  for (let from = 0; from < cases.length; from += 128) {
    const lines = cases
      .slice(from, from + 128)
      .map(({ op, operands }) => `calls, sum, first = 0, 0, nil play(${[op, ...operands.map(listValue)].join(", ")})`);
    const run = vm([LIBRARY, LISTS, ...lines].join("\n"));
    if (run.status !== "ok") throw new Error(`The official Luau VM raised ${run.error} for a function of lists.`);
    results.push(...run.prints);
  }
  return results;
};

export const parseReadCases = (text: string): ReadCase[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [written, read] = line.split(" ");
      if (written === undefined || read === undefined || !/^(?:[0-9a-f]{16}|nil|nan)$/.test(read)) {
        throw new Error(`The line ${JSON.stringify(line)} is no text and what it reads as.`);
      }
      return { text: written, read };
    });

export const formatReadCases = (cases: readonly ReadCase[]): string =>
  cases.map(({ text, read }) => `${text} ${read}\n`).join("");

export const parseOperatorCases = (text: string): OperatorCase[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const at = line.search(/ (?:=|!!?)(?: |$)/);
      if (at < 0) throw new Error(`The line ${JSON.stringify(line)} is no operator, its operands and what it gives.`);
      const [op, ...operands] = line.slice(0, at).split(" ");
      if (op === undefined) throw new Error(`The line ${JSON.stringify(line)} names no operator.`);
      return { op, operands, result: line.slice(at + 1) };
    });

export const formatOperatorCases = (cases: readonly OperatorCase[]): string =>
  cases.map(({ op, operands, result }) => `${[op, ...operands].join(" ")} ${result}\n`).join("");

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

export const heldReadCases = (): ReadCase[] => parseReadCases(readFileSync(NUMBER_READ, "utf8"));

export const heldOperatorCases = (): OperatorCase[] => parseOperatorCases(readFileSync(OPERATOR_RULES, "utf8"));

export const heldLibraryCases = (): OperatorCase[] => parseOperatorCases(readFileSync(LIBRARY_RULES, "utf8"));

export const heldListCases = (): OperatorCase[] => parseOperatorCases(readFileSync(LIST_RULES, "utf8"));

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

const WRITTEN_TEXTS: readonly string[] = [
  "", " ", "0", "1", "10", " 10 ", "\t10\n", "\v\f\r 10 \v\f\r", "1.", ".5", "1.5", "-1.5", "+1.5", "- 1", "-", "+", ".", "-.",
  "--1", "+-1", "-+1", "1e5", "1E5", "1e+5", "1e-5", "1e", "1e+", "1e-", "e5", ".e5", "1.e5", "1e5.5", "1e 5", "1 e5",
  "1 2", "1a", "1..2", "1.2.3", "1,5", "1_000", "1f", "1d5", "1L", "0b101", "0o7", "0b", "00012", "-00.50",
  "0x", "0X", "-0x", "+0x", "0x.", "0xg", "0x10", "0X10", "0x1F", "0xfF", "-0x10", "+0x10", " 0x10 ", "0x.8", "0x8.", "0x8.8",
  "0x.p1", "0x1p4", "0x1P4", "0x1p-4", "0x1p+4", "0x1p", "0x1p+", "0x1p-", "0x1.8p1", "0x.8p1", "0x1e5", "0x1e+5", "0xp1",
  "0x1.2.3", "0x 10", "0x1 0", "0x-1", "0xffffffffffffffff", "0x10000000000000000", "0x1fffffffffffff", "0x20000000000001",
  "0x20000000000002", "0x20000000000003", "0x3fffffffffffff", "0x1.fffffffffffffp1023", "0x1.fffffffffffff8p1023",
  "0x1p1024", "0x1p-1074", "0x1p-1075", "0x1.8p-1075", "0x1.0000000000001p-1075", "0x0.8p-1073", "0x1p99999",
  "0x1p-99999", "-0x1p-99999", "0x0p99999", "0x00000000000000000000000001", "0x000000000000000000000000.1",
  `0x1${"0".repeat(300)}`, `0x.${"0".repeat(300)}1`, "1e308", "1.7976931348623157e308", "1.7976931348623158e308",
  "1.7976931348623159e308", "1e309", "-1e309", "1e-323", "1e-324", "4.9e-324", "2.4703282292062327e-324",
  "2.4703282292062328e-324", "2.4703282292062329e-324", "2.2250738585072011e-308", "2.2250738585072012e-308",
  "2.2250738585072014e-308", "0.1", "0.30000000000000004", "9007199254740992", "9007199254740993", "9007199254740994",
  "9007199254740995", "123456789012345678901234567890", `1${"0".repeat(400)}`, `0.${"0".repeat(400)}1`,
  `1.${"0".repeat(800)}1`, `${"9".repeat(400)}e-400`, "inf", "INF", "Inf", "infinity", "Infinity", "INFINITY", "-inf",
  "+inf", " inf ", "infi", "infinit", "infinityx", "inf inity", "in", "i", "nan", "NaN", "NAN", "-nan", "+nan", " nan ",
  "nan()", "nan(abc)", "nan(a_1)", "nan(", "nan(a b)", "nan(a)b", "nanx", "na", "n", "1\x00", "1\x00x", "\x001",
  "1 \x00 2", " \x00", "0x\x00", "1e\x005", "\xef\xbc\x91", "1\xa0", "\xa01", "true", "nil", "one", "0x1p4f", "1e5f",
  "0x1.8", "1e400", "-1e400", "1e-400", "-1e-400", "-0", "-0.0", "+0", "-0x0", "0e0", "0x0p0", "-.0", "0.", "00",
  "0000.0000",
];

const hexOfBytes = (text: string): string =>
  text === ""
    ? EMPTY_TEXT
    : Array.from(text, (byte) => {
        const code = byte.charCodeAt(0);
        if (code > 0xff) throw new Error(`The text ${JSON.stringify(text)} holds more than bytes.`);
        return code.toString(16).padStart(2, "0");
      }).join("");

const drawnDecimals = (): string[] =>
  Array.from({ length: 300 }, (_, number) => {
    const next = random(5000 + number);
    const digits = Array.from({ length: 1 + next(25) }, () => String(next(10))).join("");
    const point = next(3) === 0 ? digits.length : next(digits.length + 1);
    const body = point === digits.length ? digits : `${digits.slice(0, point)}.${digits.slice(point)}`;
    const exponent = next(4) === 0 ? "" : `${next(2) === 0 ? "e" : "E"}${next(661) - 330}`;
    return `${["", "-", "+"][next(3)]}${body}${exponent}`;
  });

const drawnHexadecimals = (): string[] =>
  Array.from({ length: 300 }, (_, number) => {
    const next = random(6000 + number);
    const digits = Array.from({ length: 1 + next(20) }, () => "0123456789abcdefABCDEF"[next(22)]).join("");
    const point = next(2) === 0 ? digits.length : next(digits.length + 1);
    const body = point === digits.length ? digits : `${digits.slice(0, point)}.${digits.slice(point)}`;
    const exponent = next(3) === 0 ? "" : `${next(2) === 0 ? "p" : "P"}${next(2131) - 1100}`;
    return `${["", "-"][next(2)]}0${next(2) === 0 ? "x" : "X"}${body}${exponent}`;
  });

const drawnSurroundings = (): string[] =>
  Array.from({ length: 120 }, (_, number) => {
    const next = random(7000 + number);
    const around = [" ", "\t", "\n", "\r", "\v", "\f", "x", ".", "e", "\x00", "-", "0"];
    const bodies = ["7", "-7", "0.5", "1e2", "0x1f", "inf", "nan", ".5", "5."];
    const before = Array.from({ length: next(3) }, () => around[next(6)]).join("");
    const after = Array.from({ length: next(4) }, () => around[next(around.length)]).join("");
    return `${before}${bodies[next(bodies.length)]}${after}`;
  });

export const textsToRead = (): string[] =>
  [...WRITTEN_TEXTS, ...drawnDecimals(), ...drawnHexadecimals(), ...drawnSurroundings()].map(hexOfBytes);

const ARITHMETIC = ["add", "sub", "mul", "div", "idiv", "mod", "pow"];
const COMPARISONS = ["eq", "ne", "lt", "le", "gt", "ge"];
const NUMBERS = ["0", "-0", "1", "-1", "2", "3", "0.5", "-0.5", "1.5", "7", "-7", "10", "9007199254740992", "inf", "-inf", "nan"];
const COMPARED = ["0", "-0", "1", "-1", "1.5", "inf", "-inf", "nan"];
const MIXED = ["1", "s:10", "s:abc", "nil", "true", "t:1"];
const COERCED: readonly (readonly [string, string])[] = [
  ["s:10", "1"],
  ["1", "s:10"],
  ["s:0x10", "s:1e2"],
  ["s:1.5", "s:-5"],
  ["s:.5", "2"],
  ["s:inf", "1"],
  ["s:nan", "1"],
  ["s:", "1"],
  ["s:10", "s:abc"],
];
const STRINGS = ["s:a", "s:b", "s:10", "s:9", "s:", "s:abc"];
const UNLIKE = ["1", "s:1", "nil", "true", "false", "t:1", "t:2"];
const JOINED = ["1", "1.5", "-0", "9007199254740992", "inf", "nan", "s:a", "s:", "nil", "true", "t:1"];
const SINGLE = [...NUMBERS, "s:10", "s:-5", "s:0x10", "s:1e2", "s:abc", "s:", "nil", "true", "false", "t:1"];
const HELD_ANSWERING = ["m:a1", "m:b1", "m:e1", "m:n1", "m:k1", "m:ua1", "m:ue1"];
const HELD_BESIDE = ["1", "s:10", "nil", "t:1"];
const HELD_ORDERED = [
  "m:a1", "m:a2", "m:b1", "m:c1", "m:d1", "m:d2", "m:e1", "m:n1", "m:k1", "m:ua1", "m:ua2", "m:ub1", "m:ue1",
];
const HELD_SINGLE = [...HELD_ORDERED, "m:un1", "m:uk1"];
const HELD_READ = [
  "m:a1", "m:b1", "m:e1", "m:n1", "m:k1", "m:ua1", "m:ub1", "m:ue1", "m:ui1", "m:uj1", "m:um1", "m:un1", "m:uk1",
  "1", "nil", "true", "s:abc", "t:1",
];
const HELD_NAMED = ["m:a1", "m:n1", "m:ua1", "m:ub1", "m:ue1", "m:ui1", "m:uj1", "m:um1", "m:un1", "m:uk1"];

const heldOperators = (): Pick<OperatorCase, "op" | "operands">[] => {
  const beside = (ops: readonly string[], held: readonly string[], plain: readonly string[]) => {
    const all = [...held, ...plain];
    return ops.flatMap((op) =>
      all.flatMap((a) => all.filter((b) => held.includes(a) || held.includes(b)).map((b) => ({ op, operands: [a, b] }))),
    );
  };
  const each = (op: string, held: readonly string[], second: readonly string[]) =>
    held.flatMap((a) => second.map((b) => ({ op, operands: [a, b] })));
  return [
    ...beside(["add", "concat"], HELD_ANSWERING, HELD_BESIDE),
    ...beside(["sub", "mul", "div", "idiv", "mod", "pow"], ["m:a1", "m:b1", "m:ua1"], ["1", "s:10"]),
    ...beside(["eq", "lt", "le"], HELD_ORDERED, ["1", "t:1"]),
    ...beside(["ne", "gt", "ge"], ["m:a1", "m:a2", "m:b1", "m:d1", "m:d2", "m:ua1"], ["1"]),
    ...["unm", "len", "not"].flatMap((op) => HELD_SINGLE.map((a) => ({ op, operands: [a] }))),
    ...each("index", HELD_READ, ["s:x", "1"]),
    ...each("newindex", HELD_READ, ["s:x"]),
    ...each("newindex", ["m:a1", "m:e1", "t:1"], ["nil", "nan"]),
    ...each("call", HELD_READ, ["1"]),
    ...each("method", HELD_READ, ["1"]),
    ...each("gsub", HELD_NAMED, ["1"]),
  ];
};

export const operatorsToRecord = (): Pick<OperatorCase, "op" | "operands">[] => {
  const pairs = (ops: readonly string[], left: readonly string[], right: readonly string[]) =>
    ops.flatMap((op) => left.flatMap((a) => right.map((b) => ({ op, operands: [a, b] }))));
  return [
    ...pairs(ARITHMETIC, NUMBERS, NUMBERS),
    ...pairs(ARITHMETIC, MIXED, MIXED),
    ...ARITHMETIC.flatMap((op) => COERCED.map((operands) => ({ op, operands: [...operands] }))),
    ...pairs(COMPARISONS, COMPARED, COMPARED),
    ...pairs(COMPARISONS, STRINGS, STRINGS),
    ...pairs(COMPARISONS, UNLIKE, UNLIKE),
    ...pairs(["concat"], JOINED, JOINED),
    ...["unm", "len", "not"].flatMap((op) => SINGLE.map((a) => ({ op, operands: [a] }))),
    ...heldOperators(),
  ];
};

const PLACES = [
  "0", "-0", "0.5", "-0.5", "1", "-1", "2", "3.7", "-3.7", "2.5", "-2.5", "100.25", "0.49999999999999994", "1e-7", "1e300",
  "-1e300", "4503599627370497.5", "inf", "-inf", "nan", "s:10", "s:0x10",
];
const UNFIT = ["s:abc", "nil", "true", "t:", "f:print"];
const PLACED = ["0", "-0", "1", "-1", "2.5", "-3", "10", "1e10", "inf", "-inf", "nan"];
const OF_ONE = [
  "abs", "acos", "asin", "atan", "ceil", "cos", "cosh", "deg", "exp", "floor", "frexp", "isfinite", "isinf", "isnan", "log",
  "log10", "modf", "noise", "rad", "round", "sign", "sin", "sinh", "sqrt", "tan", "tanh",
].map((name) => `math.${name}`);
const OF_TWO = ["atan2", "fmod", "ldexp", "log", "max", "min", "pow"].map((name) => `math.${name}`);
const OF_SEVERAL: readonly (readonly [name: string, operands: string])[] = [
  ...["0 0 1", "5 0 1", "-5 0 1", "0.5 0 1", "nan 0 1", "1 2 1", "1 nan 2", "1 1 1", "1 0", "s:5 s:0 s:1"].map(
    (operands) => ["math.clamp", operands] as const,
  ),
  ...["0 10 0", "0 10 1", "0 10 0.5", "10 0 0.1", "0.1 0.3 1", "1 2", "0 inf 0", "nan 1 1"].map(
    (operands) => ["math.lerp", operands] as const,
  ),
  ...["5 0 10 0 100", "5 0 0 0 1", "0 0 0 0 1", "-1 0 10 5 6", "1 2 3 4", "1 2 3 4 t:"].map(
    (operands) => ["math.map", operands] as const,
  ),
  ...["1 5 3", "1 nan 3", "nan 1", "s:3 2 1", "1 2 t:", "1 nil 3"].flatMap((operands) => [
    ["math.max", operands] as const,
    ["math.min", operands] as const,
  ]),
  ...["", "0.5 0.5", "0.5 0.5 0.5", "0.5 nil 0.5", "0.5 0.5 nil", "300.7 1e9 0.3", "1e20 0.5 0.5", "-3.2 7.7 100.1", "0.1 t:", "0.1 0.1 s:x"].map(
    (operands) => ["math.noise", operands] as const,
  ),
  ...["0", "-5", "5 1", "1 2 3", "s:x", "1 s:x", "nil", "-2147483648 2147483647", "-inf inf", "5 nan"].map((operands) => ["math.random", operands] as const),
  ...["", "s:x", "nil"].map((operands) => ["math.randomseed", operands] as const),
  ...["", "nil", "false", "true", "1 2 3", "nil s:no", "false 5", "false t:", "false nil"].map((operands) => ["assert", operands] as const),
  ...["", "s:no", "s:no 0", "s:no 1", "s:no 99", "s:no -1", "5", "5 0", "t:", "nil", "true", "s:no t:", "s:no s:0", "5 1", "5 -1", "nan 0", "-0 0", "x:ff00 0", "x:ff00", "s:nil 0", "s:true", "s:table 0", "true 1"].map(
    (operands) => ["error", operands] as const,
  ),
  ...["-1", "99", "t:", "s:x"].map((operands) => ["getfenv", operands] as const),
  ...["", "1", "t: t:", "f:print t:", "99 t:", "-1 t:"].map((operands) => ["setfenv", operands] as const),
  ...["", "nil", "5", "s:a", "t:", "f:print"].flatMap((operands) =>
    ["ipairs", "next", "pairs", "rawlen", "type", "typeof"].map((name) => [name, operands] as const),
  ),
  ...["", "nil", "5", "t:", "f:print"].map((operands) => ["getmetatable", operands] as const),
  ...["", "nil", "true", "false", "1", "t:"].map((operands) => ["newproxy", operands] as const),
  ...["t: nil", "t: 1", "t: s:x", "t: nan"].map((operands) => ["next", operands] as const),
  ...["", "nil", "5", "f:tostring 5", "f:error s:no", "f:error t:", "f:error s:no 0", "f:pcall", "f:pcall f:error s:no", "f:select 9"].map(
    (operands) => ["pcall", operands] as const,
  ),
  ...["", "f:tostring", "f:tostring 5", "f:tostring f:tostring 5", "f:error f:tostring s:no", "f:error f:error s:no", "f:error f:type t:", "nil f:tostring", "f:error f:pcall s:no", "f:error f:select 9", "f:error f:type 5 0", "f:error f:type 5", "f:error f:error 5 0", "f:select f:type 9", "5 f:tostring", "f:tostring t:"].map(
    (operands) => ["xpcall", operands] as const,
  ),
  ...["", "1", "1 1", "1 s:1", "nan nan", "0 -0", "nil nil", "t: t:", "s:a s:a"].map((operands) => ["rawequal", operands] as const),
  ...["", "t:", "t: 1", "t: nil", "s:a 1", "1 1"].map((operands) => ["rawget", operands] as const),
  ...["", "t:", "t: 1", "t: 1 2", "t: nil 1", "t: nan 1", "s:a 1 1"].map((operands) => ["rawset", operands] as const),
  ...["", "nil", "s:x", "x:23 1 2", "x:2378 1 2", "s:2 1 2 3", "0", "1", "1 5 6", "2 5 6", "9 5 6", "-1 5 6", "-2 5 6", "-3 5 6", "1.9 5 6", "x:23"].map(
    (operands) => ["select", operands] as const,
  ),
  ...["", "t:", "t: nil", "t: t:", "t: 1", "1 t:", "nil nil"].map((operands) => ["setmetatable", operands] as const),
  ...["", "nil", "true", "5", "-0", "1e-7", "1e21", "nan", "inf", "s:a"].map((operands) => ["tostring", operands] as const),
  ...["t:", "t: 1 3", "t: 3 1", "t: -1 1", "t: 1 1e7", "t: 1 1e300", "t: 1 7998", "t: 1 8000", "t: 1 1000000", "t: -inf inf", "t: 1e15 1e15", "t: 2147483647 1e300", "t: nan nan", "t: s:x", "t: 1 t:", "s:a", ""].map((operands) => ["unpack", operands] as const),
];
const READ_IN_BASES = [
  ...["s:10", "s:0x10", "s:0X1f", "s:0x", "s:0xg", "s:zz", "s:Zz", "s:-ff", "s:+7", "s:-", "s:", "s:8", "s:1.5", "s:12", "10", "1.5", "nil", "t:"].flatMap(
    (text) => ["2", "8", "16", "36"].map((base) => `${text} ${base}`),
  ),
  ...["x:202b3720", "x:0b0c370d0a", "x:370078", "x:3720 37", "x:2d2031", "x:20", "x:00"].map((text) => `${text.split(" ").join("")} 8`),
  ...["s:ffffffffffffffff", "s:10000000000000000", "s:ffffffffffffffffffff", "s:-ffffffffffffffffffff", "s:-1", "s:8000000000000001"].map(
    (text) => `${text} 16`,
  ),
  ...["", "nil", "t:", "s:1 1", "s:1 37", "s:1 0", "s:1 -2", "s:1 s:10", "s:1 t:", "s:1e1 10.7", "s:-1 10", "s:1 nil", "s:7 8.9", "5", "s:x"],
];
const CURVES = [
  "acos", "asin", "atan", "cos", "cosh", "exp", "log", "log10", "sin", "sinh", "sqrt", "tan", "tanh",
].map((name) => `math.${name}`);

const drawnCurves = (): Pick<OperatorCase, "op" | "operands">[] =>
  CURVES.flatMap((op, at) => {
    const next = random(3041 + at);
    const within = op === "math.acos" || op === "math.asin" ? 1 : 40;
    return Array.from({ length: 40 }, () => {
      const number = ((next(0x40000000) / 0x20000000 - 1) * within).toPrecision(12);
      return { op, operands: [String(Number(number))] };
    });
  });

const isSettled = ({ op, operands }: Pick<OperatorCase, "op" | "operands">): boolean =>
  op !== "math.frexp" || !["inf", "-inf", "nan"].includes(operands[0]!);

export const libraryToRecord = (): Pick<OperatorCase, "op" | "operands">[] => {
  const split = (operands: string): string[] => (operands === "" ? [] : operands.split(" "));
  return [
    ...OF_ONE.flatMap((op) => [...PLACES, ...UNFIT].map((a) => ({ op, operands: [a] }))).filter(isSettled),
    ...OF_ONE.map((op) => ({ op, operands: [] })),
    ...OF_TWO.flatMap((op) => PLACED.flatMap((a) => PLACED.map((b) => ({ op, operands: [a, b] })))),
    ...OF_TWO.map((op) => ({ op, operands: ["1", "s:x"] })),
    ...OF_SEVERAL.map(([op, operands]) => ({ op, operands: split(operands) })),
    ...READ_IN_BASES.map((operands) => ({ op: "tonumber", operands: split(operands) })),
    ...drawnCurves(),
    ...stringCallsToRecord(random),
    ...otherCallsToRecord(random),
  ];
};

const LIST_CALLS: readonly (readonly [name: string, operands: string])[] = [
  ...["l: 1", "l:1,2 9", "l:1,2 nil", "l:1,2,3 1 9", "l:1,2,3 2 9", "l:1,2,3 3 9", "l:1,2,3 4 9", "l:1,2,3 9 9", "l:1,2,3 0 9", "l:1,2,3 -4 9", "l:1,2,3 2 nil", "l:1,2,3 2.9 9", "l:1,2,3 s:2 9", "l:1,2,3 s:x 9", "l:1,2,3 nil 9", "l:1,nil,3 2 9", "l:1,nil,3,nil 9", "l:1 2 3 4", "l:1", "", "1 2", "l:1 2147483647 5", "l:1 1e300 5"].map(
    (operands) => ["table.insert", operands] as const,
  ),
  ...["l:", "l:1", "l:1,2,3", "l:1,2,3 1", "l:1,2,3 2", "l:1,2,3 3", "l:1,2,3 4", "l:1,2,3 0", "l:1,2,3 -1", "l:1,2,3 nil", "l:1,2,3 s:1", "l:1,2,3 s:x", "l:1,2,3 t:", "l:1,nil,3 1", "l: 0", "", "nil"].map(
    (operands) => ["table.remove", operands] as const,
  ),
  ...["l:1,2,3 1 3 2", "l:1,2,3 2 3 1", "l:1,2,3 1 3 1", "l:1,2,3 1 3 3", "l:1,2,3 1 3 4", "l:1,2,3 1 3 9", "l:1,2,3 1 0 5", "l:1,2,3 1 3 -5", "l:1,2,3 1 3 0", "l:1,2,3 -1 2 1", "l:1,2,3 0 4 3", "l:1,2,3 1 3 1 l:", "l:1,2,3 1 3 2 l:7", "l:1,2,3 2 2 4 l:7,8,9", "l:1,2,3 1 3 5 l:7", "l:1,2,3 3 5 1 l:7,8,9", "l:1,2,3 1 3 1 nil", "l:1,2,3 1 3 1 5", "l:1,2,3 1 3", "l:1 1 s:x 1", "l:1 1 1 t:", "l:1 -5 2147483647 1", "l:1 0 2147483647 1", "l:1 1 2147483647 2", "l:1 1 2 2147483647", "l:1 1 1 2147483647", "l:1,2 1.9 2.9 3.9", "l: 1 1000000000 1", "l:1 -2147483648 -2147483647 1", "", "l:1", "f:print 1 1 1"].map(
    (operands) => ["table.move", operands] as const,
  ),
  ...["l:", "l:1", "l:1,2,3", "l:1,2,3 s:-", "l:1,2,3 5", "l:1,2,3 nil", "l:1,2,3 s:", "l:1,2,3 s:- 2", "l:1,2,3 s:- 2 2", "l:1,2,3 s:- 3 2", "l:1,2,3 s:- 0", "l:1,2,3 s:- 1 4", "l:1,true", "l:s:a,1.5,-0,s:b s:+", "l:1,2,3 t:", "5 t:", "5", "", "l:1,nil,3", "l:1 s:- s:x", "l:1 s:- 1 t:", "l:1,2 s:- nil nil", "l:1 s:- 2147483647 2147483647", "l:nan,inf,0.1"].map(
    (operands) => ["table.concat", operands] as const,
  ),
  ...["", "1", "1 nil", "nil", "nil nil 3", "s:a true t:"].map((operands) => ["table.pack", operands] as const),
  ...["l:", "l:1,2,3", "l:1,2,3 2", "l:1,2,3 2 5", "l:1,2,3 0 1", "l:1,nil,3", "5"].map((operands) => ["table.unpack", operands] as const),
  ...["0", "3", "3 7", "3 nil", "0 7", "-1", "-1 7", "2.9 s:a", "s:2 1", "s:x", "nil", "", "67108865", "1e300", "nan 1"].map((operands) => ["table.create", operands] as const),
  ...["l:1,2,1 1", "l:1,2,1 1 2", "l:1,2,1 1 4", "l:1,2,1 3", "l:1,nil,3 3", "l:1,nil,3 3 3", "l:1,2 s:1", "l:nan nan", "l:0 -0", "l:1 nil", "l:1", "l:1 1 0", "l:1 1 -1", "l:1 1 s:x", "l:1 1 nil", "l:1 1 2147483647", "l:s:a,s:b s:b", "l:true,false false", "", "5 1"].map(
    (operands) => ["table.find", operands] as const,
  ),
  ...["l:", "l:1,2,3", "l:1,nil,3", "", "nil", "5", "s:a", "f:print"].flatMap((operands) =>
    ["table.clear", "table.clone", "table.freeze", "table.isfrozen", "table.getn", "table.maxn"].map((name) => [name, operands] as const),
  ),
  ...["l:", "l:1,2,3", "l:1,3,2", "l:1,nil,2"].flatMap((list) =>
    ["o:visit", "o:stop", "o:drop"].flatMap((order) => [
      ["table.foreach", `${list} ${order}`] as const,
      ["table.foreachi", `${list} ${order}`] as const,
    ]),
  ),
  ...["", "l:1", "l:1 5", "l:1 t:", "o:visit l:1"].flatMap((operands) => [["table.foreach", operands] as const, ["table.foreachi", operands] as const]),
  ...["", "nil", "5", "l:", "l:1", "l:1,2 5", "l:1,2 t:", "l:1,2 s:x", "l:1,s:a", "l:s:a,1", "l:true,false", "l:3,nil,1", "l:3,1,nil,2", "l:3,1 nil", "l:s:b,s:a,s:,s:ab,s:B", "l:2,1,nan,0", "l:nan,1", "l:3,2,1 f:rawequal"].map(
    (operands) => ["table.sort", operands] as const,
  ),
];

const QUADRATIC = "1,39,3,37,5,35,7,33,9,31,11,29,13,27,15,25,17,23,19,2,4,6,8,10,12,14,16,18,20,30,38,28,34,26,40,24,32,22,36,21";
const ORDERS = ["lt", "gt", "le", "tens", "always", "never", "number", "odd", "grow", "empty"];

const drawnSorts = (): Pick<OperatorCase, "op" | "operands">[] => [
  { op: "table.sort", operands: [`l:${QUADRATIC}`, "o:lt"] },
  ...Array.from({ length: 300 }, (_, number) => {
    const next = random(9000 + number);
    const size = number % 30 < 10 && number < 60 ? 100 + next(120) : 2 + next(24);
    const range = [size, 5, 1000][next(3)]!;
    const values = Array.from({ length: size }, () => 1 + next(range));
    if (next(6) === 0) values.sort((a, b) => a - b);
    return { op: "table.sort", operands: [`l:${values.join(",")}`, `o:${ORDERS[number % ORDERS.length]}`] };
  }),
];

const drawnListCalls = (): Pick<OperatorCase, "op" | "operands">[] =>
  Array.from({ length: 300 }, (_, number) => {
    const next = random(9500 + number);
    const drawn = (): string => `l:${Array.from({ length: next(9) }, () => (next(8) === 0 ? "nil" : String(1 + next(9)))).join(",")}`;
    const place = (): string => String(next(13) - 2);
    const operands = [
      ["table.insert", drawn(), place(), "50"],
      ["table.remove", drawn(), place()],
      ["table.move", drawn(), place(), place(), place()],
      ["table.move", drawn(), place(), place(), place(), drawn()],
    ][number % 4]!;
    return { op: operands[0]!, operands: operands.slice(1) };
  });

export const listsToRecord = (): Pick<OperatorCase, "op" | "operands">[] => [
  ...LIST_CALLS.map(([op, operands]) => ({ op, operands: operands === "" ? [] : operands.split(" ") })),
  ...drawnSorts(),
  ...drawnListCalls(),
];
