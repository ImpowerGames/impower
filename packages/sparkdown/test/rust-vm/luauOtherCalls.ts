import type { LibraryCall } from "./luauStringCalls.ts";

type Draw = (seed: number) => (below: number) => number;

const PLAIN = /^[A-Za-z0-9_.+-]*$/;

const textOf = (bytes: string): string =>
  PLAIN.test(bytes) ? `s:${bytes}` : `x:${Buffer.from(bytes, "latin1").toString("hex")}`;

const utf8Of = (text: string): string => textOf(Buffer.from(text, "utf8").toString("latin1"));

const written = (name: string, lists: readonly string[]): LibraryCall[] =>
  lists.map((operands) => ({ op: name, operands: operands === "" ? [] : operands.split(" ") }));

const BITS = ["0", "1", "-1", "6", "2147483648", "4294967295", "4294967296", "9007199254740992", "1e300", "-1e300", "inf", "nan", "1.9", "-1.9", "s:0x10"];
const SHIFTS = ["0", "1", "4", "31", "32", "33", "-1", "-4", "-31", "-32", "1e10", "-1e10", "2.9"];
const UNFIT = ["nil", "true", "t:", "s:x"];

const bits = (): LibraryCall[] => [
  ...["bnot", "byteswap", "countlz", "countrz"].flatMap((name) => written(`bit32.${name}`, ["", ...BITS, ...UNFIT])),
  ...["lshift", "rshift", "arshift", "lrotate", "rrotate"].flatMap((name) =>
    written(`bit32.${name}`, [
      "",
      "1",
      "t: t:",
      ...["1", "2147483649", "4042322160"].flatMap((number) => [...SHIFTS, ...UNFIT].map((shift) => `${number} ${shift}`)),
    ]),
  ),
  ...["band", "bor", "bxor", "btest"].flatMap((name) =>
    written(`bit32.${name}`, ["", ...BITS, "12 10", "12 10 8", "12 3", "-1 1e300", "12 nil", "12 s:x", "t:"]),
  ),
  ...written("bit32.extract", ["", "255", "255 0", "255 4 4", "255 0 32", "-1 31", "-1 31 1", "-1 31 2", "-1 32", "-1 -1", "-1 0 0", "-1 0 -1", "-1 0 33", "-1 3.9 2.9", "-1 0 nil", "-1 0 t:", "t: 0"]),
  ...written("bit32.replace", ["", "255", "255 0", "255 0 0", "255 0 4 4", "0 -1 4 4", "0 -1 0 32", "0 -1 31 2", "0 5 -1", "0 5 0 0", "0 5 0 nil", "0 t: 0", "0 5 0 t:"]),
];

const drawnBits = (draw: Draw): LibraryCall[] =>
  Array.from({ length: 300 }, (_, at) => {
    const next = draw(11000 + at);
    const number = (): string => String(next(0x10000) * 0x10000 + next(0x10000));
    const calls: (readonly [string, string[]])[] = [
      ["band", [number(), number()]],
      ["bxor", [number(), number(), number()]],
      ["lshift", [number(), String(next(70) - 35)]],
      ["arshift", [number(), String(next(70) - 35)]],
      ["rrotate", [number(), String(next(70) - 35)]],
      ["extract", [number(), String(next(32)), String(1 + next(8))]],
      ["replace", [number(), number(), String(next(32)), String(1 + next(8))]],
      ["byteswap", [number()]],
      ["countlz", [String(next(2 ** (1 + next(29))))]],
      ["countrz", [String((1 + next(255)) * 2 ** next(24))]],
    ];
    const [name, operands] = calls[at % calls.length]!;
    return { op: `bit32.${name}`, operands };
  });

const TEXTS = [
  ...["", "abc", "aé", "é", "日本", "a😀b", "é", "߿ࠀ￿\u{10000}\u{10ffff}"].map(utf8Of),
  ...["\x80", "a\x80", "\xc3", "\xc3(", "\xc0\x80", "\xe0\x80\x80", "\xed\xa0\x80", "\xf4\x90\x80\x80", "\xf8\x88\x80\x80\x80", "\xff", "a\0b", "\xe6\x97a"].map(textOf),
];
const SPANS = ["", "1", "2", "0", "-1", "-2", "9", "1 -1", "2 -1", "1 2", "3 1", "1 99", "-99 1", "1.9 2.9", "nil nil", "t:", "1 t:"];

const characters = (): LibraryCall[] => [
  ...["len", "codepoint"].flatMap((name) => [
    ...written(`utf8.${name}`, ["", "nil", "t:", "55 1 2"]),
    ...TEXTS.flatMap((text) => written(`utf8.${name}`, SPANS.map((span) => `${text} ${span}`.trimEnd()))),
  ]),
  ...written("utf8.offset", ["", "s:abc", "nil 1", "s:abc nil", "s:abc t:", "s:abc 1 t:"]),
  ...TEXTS.flatMap((text) =>
    written("utf8.offset", ["0", "1", "2", "3", "-1", "-2", "-9", "9", "0 2", "0 3", "1 2", "2 1", "-1 2", "1 99", "1 -99", "1 0", "1.9"].map((places) => `${text} ${places}`)),
  ),
  ...written("utf8.char", ["", "65", "65 233 8364 128512", "0", "127 128", "2047 2048", "55296", "57343", "65535 65536", "1114111", "1114112", "-1", "1.9", "s:65", "nil", "65 nil", "t:"]),
  ...written("utf8.codes", ["", "nil", "5", "s:abc", "t:"]),
];

const drawnCharacters = (draw: Draw): LibraryCall[] =>
  Array.from({ length: 200 }, (_, at) => {
    const next = draw(11500 + at);
    const pieces = ["a", "é", "日", "😀"].map((text) => Buffer.from(text, "utf8").toString("latin1"));
    const bytes = Array.from({ length: next(8) }, () => (next(6) === 0 ? String.fromCharCode(128 + next(128)) : pieces[next(4)]!)).join("");
    const place = (): string => String(next(24) - 8);
    const name = ["len", "codepoint", "offset"][at % 3]!;
    return { op: `utf8.${name}`, operands: [textOf(bytes), place(), place()] };
  });

const LETTERS = "aAbBcdHIjmMpSUwWxXyYzZ".split("");
const TIMES = ["0", "-1", "-86400", "0.5", "-0.5", "nan", "951782400", "951868799", "1779287445", "1798675199", "1798675200", "4102444800", "253402300799"];
const DATE = "%Y-%m-%d %H:%M:%S %U %W %w %j";
const DAYS_FROM_YEAR_MINUS_4800 = [0, 58, 59, 60, 364, 365, 366, -1, -365, -366, -36525, -146097, 146097];
const EARLY_DAYS = DAYS_FROM_YEAR_MINUS_4800.map((days) => days - 2472692);

const dates = (): LibraryCall[] => [
  ...LETTERS.flatMap((letter) => TIMES.map((time) => ({ op: "os.date", operands: [textOf(`!%${letter}`), time] }))),
  ...EARLY_DAYS.map((day) => ({ op: "os.date", operands: [textOf(`!${DATE}`), String(day * 86400)] })),
  ...["!%%", "!%", "!a%", "!%Q", "!%e", "!%Ex", "!", "!%d%d", "!*tx", "%Q", "%"].map((format) => ({ op: "os.date", operands: [textOf(format), "86400"] })),
  ...written("os.date", ["s:x -1", "s:x t:", "s:x s:y", "s:x s:86400", "t:", "s:x nil", "5 0"]),
  ...written("os.difftime", ["", "5", "5 2", "5.7 2.9", "-5.7 2.9", "nan 1", "1e300 1", "5 nil", "5 s:x", "nil", "s:5 s:2"]),
  ...written("os.time", [
    "5",
    "s:x",
    "true",
    "t:",
    "d:day=1",
    "d:day=1,month=1",
    "d:month=1,year=1970",
    "d:year=1970,month=1,day=1",
    "d:year=1970,month=1,day=1,hour=0",
    "d:year=1970,month=1,day=1,hour=0,sec=-1",
    "d:year=1970,month=1,day=2,hour=-25",
    "d:year=1970,month=1,day=1,hour=25,min=-600",
    "d:year=1969,month=12,day=31",
    "d:year=70,month=1,day=2",
    "d:year=nan,month=1,day=1",
    "d:year=2020,month=1.9,day=2.9,hour=1.9",
    "d:year=s:2020,month=s:1,day=s:2.7",
    "d:year=s:x,month=1,day=1",
    "d:year=2020,month=1,day=1,min=s:x,sec=true",
    "d:year=2020,month=2,day=30",
    "d:year=2020,month=1,day=0",
    "d:year=2020,month=1,day=2000000000",
    ...Array.from({ length: 40 }, (_, at) => `d:year=2020,month=${at - 20},day=1`),
  ]),
];

const drawnDates = (draw: Draw): LibraryCall[] =>
  Array.from({ length: 200 }, (_, at) => {
    const next = draw(12000 + at);
    if (at % 2 === 0) {
      return { op: "os.date", operands: [textOf(`!${DATE}`), String(next(0x40000000) * 8 + next(8))] };
    }
    const part = (name: string, from: number, count: number): string => `${name}=${from + next(count)}`;
    const parts = [part("year", 1970, 300), part("month", -30, 90), part("day", -60, 200), part("hour", -60, 200), part("min", -100, 400), part("sec", -100, 9000)];
    return { op: "os.time", operands: [`d:${parts.join(",")}`] };
  });

export const otherCallsToRecord = (draw: Draw): LibraryCall[] => [
  ...bits(),
  ...drawnBits(draw),
  ...characters(),
  ...drawnCharacters(draw),
  ...dates(),
  ...drawnDates(draw),
];
