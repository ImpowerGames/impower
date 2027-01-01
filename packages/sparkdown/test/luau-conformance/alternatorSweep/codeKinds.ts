export interface CodeKind {
  readonly name: string;
  readonly body: string;
  readonly value: string;
  readonly last?: string;
  readonly answer?: string;
  readonly read?: (value: string) => string;
  readonly notText?: true;
}

export interface KindGroup {
  readonly name: string;
  readonly kinds: readonly CodeKind[];
}

type Written = readonly [name: string, body: string, value: string];

const luau = (name: string, kinds: readonly Written[]): KindGroup => ({
  name,
  kinds: kinds.map(([kind, body, value]) => ({ name: kind, body, value })),
});

const STATEMENTS = luau("statements", [
  ["local", "local a = 1", "a"],
  ["two locals", "local a, b = 1, 2", "a + b"],
  ["annotated local", "local a: number = 1", "a"],
  ["assignment", "local a = 1 a = 5", "a"],
  ["assignment of a sum", "local a = 1 a = 5 + 2", "a"],
  ["assignment of a call", "local a = 1 a = math.abs(-4)", "a"],
  ["assignment of a function", "local a = nil a = function() return 5 end", "a()"],
  ["assignment of a cast", "local a = 1 a = 2 :: number", "a"],
  ["assignment, then another", "local a = 1 a = 5 a = a + 1", "a"],
  ["assignment, then a comment", "local a = 1 a = 2 --[[ c ]]", "a"],
  ["compound assignment", "local a = 1 a += 5", "a"],
  ["two assignments at once", "local a, b = 1, 2 a, b = b, a", "a - b"],
  ["field assignment", "local t = {} t.x = 4", "t.x"],
  ["index assignment", 'local t = {} t["x"] = 4', "t.x"],
  ["call", "local t = {} table.insert(t, 4)", "t[1]"],
  ["method call", "local t = { n = 1, add = function(self, by) self.n = self.n + by end } t:add(3)", "t.n"],
  ["call with a bare string", 'local s = "" local function put(x) s = s .. x end put "q"', "s"],
  ["call with a bare table", "local s = 0 local function put(x) s = x.v end put { v = 6 }", "s"],
  ["do block", "local a = 1 do local a = 2 end", "a"],
  ["do block that assigns", "local a = 1 do a = 2 end", "a"],
  ["if", "local a = 1 if a == 1 then a = 7 end", "a"],
  ["if with else", "local a = 1 if a == 2 then a = 7 else a = 8 end", "a"],
  ["if with elseif", "local a = 1 if a == 2 then a = 7 elseif a == 1 then a = 9 end", "a"],
  ["local function", "local function g() return 3 end", "g()"],
  ["recursive local function", "local function g(x) if x == 0 then return 0 end return 2 + g(x - 1) end", "g(3)"],
  ["local function with an attribute", "@native local function g() return 3 end", "g()"],
  ["local function with an attribute list", "@[native] local function g() return 3 end", "g()"],
  [
    "library name, called by a closure before its own local",
    'local math = { abs = function() return "own" end }',
    "tostring((function() local r = math.abs(-3) local math = {} return r end)())",
  ],
  [
    "library name, read by a closure before its own local",
    "local math = { pi = 7 }",
    "tostring((function() local r = math.pi local math = {} return r end)())",
  ],
  [
    "builtin name, called by a closure before its own local",
    'local type = function() return "own" end',
    "tostring((function() local r = type(1) local type = 2 return r end)())",
  ],
]);

const LOOPS = luau("loops", [
  ["while", "local a = 1 while a < 4 do a = a + 1 end", "a"],
  ["while with break", "local a = 1 while true do a = a + 1 if a == 3 then break end end", "a"],
  ["while with continue", "local a, b = 0, 0 while a < 4 do a = a + 1 if a == 2 then continue end b = b + a end", "b"],
  ["for", "local a = 0 for i = 6, 1, -2 do a = a + i end", "a"],
  ["for in", "local a = 0 for _, v in ipairs({ 1, 2, 3 }) do a = a + v end", "a"],
  ["for in a table", "local a = 0 for k, v in { 4, 5 } do a = a + k * v end", "a"],
  ["repeat", "local a = 0 repeat a = a + 1 until a == 2", "a + 1"],
  ["repeat whose condition reads its local", "local a = 0 repeat local b = a a = a + 1 until b == 2", "a"],
  ["repeat with break", "local a = 0 repeat a = a + 1 if a == 2 then break end until false", "a"],
  ["repeat in a loop", "local a = 0 for i = 1, 2 do repeat a = a + 1 until a >= i * 2 end", "a"],
  ["repeat that hides a library", "local a = 0 repeat local math = { pi = 7 } a = a + 1 until a == 2", "math.floor(2.5)"],
  [
    "repeat that hides a library, before a closure",
    "local a = 0 repeat local math = { pi = 7 } a = a + 1 until a == 2",
    "tostring((function() return math.floor(2.5) end)())",
  ],
]);

const SEMICOLONS = luau("statements that end with a semicolon", [
  ["local, then `;`", "local a = 1;", "a"],
  ["assignment, then `;`", "local a = 1 a = 5;", "a"],
  ["local and assignment, each before a `;`", "local a = 1; a = 5;", "a"],
  ["compound assignment, then `;`", "local a = 1 a += 5;", "a"],
  ["call, then `;`", "local t = {} table.insert(t, 4);", "t[1]"],
  ["do block, then `;`", "local a = 1 do a = 2 end;", "a"],
  ["if, then `;`", "local a = 1 if a == 1 then a = 7 end;", "a"],
  ["while, then `;`", "local a = 1 while a < 4 do a = a + 1 end;", "a"],
  ["repeat, then `;`", "local a = 0 repeat a = a + 1 until a == 2;", "a"],
  ["local function, then `;`", "local function g() return 3 end;", "g()"],
]);

const DECLARATIONS = luau("declarations a function's body takes", [
  ["const", "const a = 1", "a"],
  ["type", "type T = number local a: T = 1", "a"],
  ["function", "function first() return 3 end", "first()"],
  ["function with an attribute", "@native function second() return 4 end", "second()"],
  ["function with an attribute list", "@[native] function third() return 5 end", "third()"],
  ["function with both", "@native @[checked] function fourth() return 6 end", "fourth()"],
  ["function of a table", "local t = {} @[native] function t.g() return 3 end", "t.g()"],
  ["method of a table", "local t = { n = 3 } function t:g() return self.n end", "t:g()"],
]);

const LAST_STATEMENTS: KindGroup = {
  name: "statements that end their arm",
  kinds: [
    ["local", "local b = 2"],
    ["local with no value", "local b"],
    ["two locals", "local b, c = 1, 2"],
    ["local of a string", 'local b = "x"'],
    ["local of a call", "local b = math.abs(-2)"],
    ["annotated local", "local b: number = 2"],
    ["assignment", "a = 2"],
    ["compound assignment", "a += 2"],
    ["call", "keep(a)"],
    ["do block", "do a = 2 end"],
    ["if", "if a == 1 then a = 2 end"],
    ["while", "while a < 3 do a = a + 1 end"],
    ["repeat", "repeat a = a + 1 until a == 3"],
    ["local function", "local function g() return a end"],
  ].map(([name, last]) => ({ name: `${name!}, last in its arm`, body: "local a = 1", value: "a + 4", last: last! })),
};

const LINE_BREAKS = luau("values on the line after their `=`", [
  ["local, its value on the next line", "local a =\n  5", "a"],
  ["local, its sum on the next line", "local a =\n  5 + 2", "a"],
  ["local, its call on the next line", "local a =\n  math.abs(-4)", "a"],
  ["assignment, its value on the next line", "local a = 1\na =\n  5", "a"],
  ["compound assignment, its value on the next line", "local a = 1\na +=\n  5", "a"],
]);

const VALUES = [
  "12",
  "1.5",
  "1e3",
  "0x1F",
  "0b101",
  '"x"',
  "'x'",
  "[[x]]",
  "`x{1 + 1}`",
  "true",
  "-3",
  "#{ 1, 2 }",
  "1 + 2 * 3",
  "2 ^ 3 ^ 2",
  "7 // 2",
  "7 % 4",
  "1 < 2",
  "1 ~= 2",
  '"a" .. "b" .. 1',
  "false and 1 or 2",
  "(1 + 2) * 3",
  "({ 4, 5 })[2]",
  "({ a = 6 }).a",
  "math.huge",
  "math.abs(-3)",
  '("x"):upper()',
  "tostring(12):rep(2)",
  'type "x"',
  "type {}",
  "type [[x]]",
  "(if 1 == 2 then 3 else 4)",
  "(function() return 8 end)()",
  "(function(a, b) return a - b end)(5, 2)",
  "(function() return function() return 9 end end)()()",
  "not true",
  "not (1 == 2)",
  "not true or 5",
  "if 1 == 2 then 3 else 4",
  "if 1 == 2 then 3 elseif 1 == 1 then 5 else 4",
];

const called = (value: string) => `${value}()`;
const FUNCTION_VALUES = ["function() return 8 end", "function(a) return 8, a end"];

const BEFORE_VALUES: [name: string, body: string][] = [
  ["alone", ""],
  ["after a local", "local n = 2"],
  ["after an assignment", "local n = 0 n = 2"],
  ["after a `repeat`", "local n = 0 repeat n = n + 1 until n == 2"],
];

const placed = (value: string, before: string) => (before === "alone" ? value : `${value}, ${before}`);
const continuesValue = (value: string) => /^[-(]/.test(value);

const VALUE_GROUPS = BEFORE_VALUES.map(([name, body]): KindGroup => ({
  name: `values ${name}`,
  kinds: [
    ...VALUES.filter((value) => body === "" || !continuesValue(value)).map((value) => ({ name: placed(value, name), body, value })),
    ...FUNCTION_VALUES.map((value) => ({ name: placed(value, name), body, value, read: called })),
  ],
}));

const sharpness = (value: string) => `${value}.sharpness`;
const AWAY = "function: away";
const OWN_VALUES: readonly CodeKind[] = BEFORE_VALUES.slice(0, 2).flatMap(([name, body]) => [
  { name: placed("new item", name), body, value: "new item", read: sharpness, answer: "1" },
  { name: placed("new item()", name), body, value: "new item()", read: sharpness, answer: "1" },
  { name: placed("new item { sharpness = 5 }", name), body, value: "new item { sharpness = 5 }", read: sharpness, answer: "5" },
  { name: placed("-> away", name), body, value: "-> away", notText: true, answer: AWAY },
]);

const OWN = {
  name: "Sparkdown's own values",
  kinds: [
    ...OWN_VALUES,
    { name: "field of a `new item()`", body: "", value: "(new item()).sharpness", answer: "1" },
    { name: "local of a `new item()`", body: "local a = new item()", value: "a.sharpness", answer: "1" },
    { name: "local of a `new item { sharpness = 5 }`", body: "local a = new item { sharpness = 5 }", value: "a.sharpness", answer: "5" },
    { name: "assignment of a `new item()`", body: "local a = nil a = new item()", value: "a.sharpness", answer: "1" },
    { name: "local of a divert target", body: "local a = -> away", value: "tostring(a)", answer: AWAY },
    { name: "assignment of a divert target", body: "local a = nil a = -> away", value: "tostring(a)", answer: AWAY },
    { name: "table of a divert target", body: "local a = { -> away }", value: "tostring(a[1])", answer: AWAY },
    { name: "call given a divert target", body: "", value: "tostring(-> away)", answer: AWAY },
  ],
} satisfies KindGroup;

export const KIND_GROUPS: readonly KindGroup[] = [
  STATEMENTS,
  LOOPS,
  SEMICOLONS,
  DECLARATIONS,
  LINE_BREAKS,
  LAST_STATEMENTS,
  ...VALUE_GROUPS,
  OWN,
];

const SHORT_LIST = new Set([
  "local",
  "assignment, then another",
  "call",
  "if with else",
  "for",
  "repeat",
  "local function",
  "local, then `;`",
  "1 + 2 * 3",
  '"x"',
  "not true",
  "if 1 == 2 then 3 else 4",
  "new item()",
  "local, last in its arm",
  "local of a divert target",
]);

export const SHORT_KINDS: readonly CodeKind[] = KIND_GROUPS.flatMap(({ kinds }) => kinds).filter(({ name }) => SHORT_LIST.has(name));

export const needsLines = ({ body }: CodeKind): boolean => body.includes("\n");
export const isDeclaration = (kind: CodeKind): boolean => DECLARATIONS.kinds.includes(kind);
export const isText = ({ read, notText }: CodeKind): boolean => !read && !notText;
export const readAs = ({ read }: CodeKind, value: string): string => `tostring(${read ? read(value) : value})`;
