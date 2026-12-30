export interface LibraryCall {
  readonly op: string;
  readonly operands: readonly string[];
}

type Draw = (seed: number) => (below: number) => number;

const PLAIN = /^[A-Za-z0-9_.+-]*$/;

const textOf = (text: string): string =>
  PLAIN.test(text) ? `s:${text}` : `x:${Buffer.from(text, "latin1").toString("hex")}`;

const call = (name: string, operands: readonly string[]): LibraryCall => ({ op: `string.${name}`, operands });

const written = (name: string, lists: readonly string[]): LibraryCall[] =>
  lists.map((operands) => call(name, operands === "" ? [] : operands.split(" ")));

const ALL_BYTES = String.fromCharCode(...Array.from({ length: 256 }, (_, byte) => byte));
const PLACES = ["-7", "-5", "-2", "-1", "0", "1", "2", "5", "6", "9", "1.9", "-1.9", "inf", "-inf", "nan"];

const whole = (): LibraryCall[] => {
  const subjects = ["", "abc", "aBc@Z[`z{", "\xc3\xa9\xc3\x89", "a\0b", ALL_BYTES].map(textOf);
  return ["len", "lower", "upper", "reverse"].flatMap((name) => [
    call(name, []),
    ...[...subjects, "5", "-0", "1.5", "nil", "true", "t:"].map((subject) => call(name, [subject])),
  ]);
};

const cut = (): LibraryCall[] =>
  ["sub", "byte"].flatMap((name) => [
    ...PLACES.map((first) => call(name, ["s:hello", first])),
    ...PLACES.flatMap((first) => PLACES.map((last) => call(name, ["s:hello", first, last]))),
    ...written(name, [
      "", "s:abc", "s:abc nil", "s:abc nil 2", "s:abc 1 nil", "s:abc s:2", "s:abc s:x", "s:abc 1 s:x", "s:abc 1 t:",
      "12345 2 3", "nil 1", "t: 1", "s: 1 1", "s:abc 1 2 3",
    ]),
  ]);

const made = (): LibraryCall[] => [
  ...written("rep", [
    "", "s:ab", "s:ab 3", "s:ab 0", "s:ab -1", "s:ab 1", "s:ab 2.9", "s:ab s:3", "s:ab s:x", "s:ab nil", "s:ab t:",
    "s: 1e300", "s:ab 1e300", "s:a 1073741825", "5 3", "nil 3", "s:a 3 s:-", "s:a nan", "x:00c3 2",
  ]),
  ...written("char", [
    "", "65", "72 105 33", "0", "255", "256", "-1", "65.9", "s:65", "s:x", "65 256", "nil", "65 nil", "nan", "inf",
    "195 169",
  ]),
];

const MATCHED: readonly (readonly [subject: string, pattern: string])[] = [
  ["before (a (b c) d) after", "%b()"], ["(unbalanced", "%b()"], ["{x {y} z}", "%b{}"], ["foo (bar) baz (qux)", "%b()"],
  ["empty()", "%b()"], ["prefix [a [b] c] suffix", "%b[]"], ["fn(args)", "%a+%b()"], ["x(1) y(2)", "(%a)%b()"],
  ["hello", "()"], ["hello", "()hello"], ["hello world", "(%a+)() (%a+)"], ["abcdef", "abc()def"], ["abc", "(%a)()(%a)"],
  ["the dog ate", "%f[%a]%a+"], ["123 abc 456 def", "%f[%a]%a+"], ["abc123def", "%f[%d]%d+"],
  ["hello world", "%f[%w]%w+%f[%W]"], ["abcdef", "%f[%a]"], ["   abc", "%f[%a]"], ["hello world", "world"],
  ["abc", "xyz"], ["abc 12345 def", "%d+"], ["123 abc 456", "%a+"], ["a1b2c3", "%a%d"], ["foo BAR baz", "%u+"],
  ["foo bar BAZ", "%l+"], ["abc!def?ghi.", "%p"], ["abc def", "%s+"], ["abc_def", "%w+"], ["x1y_z9", "[%a%d]+"],
  ["abc123", "^%a+"], ["123abc", "^%a+"], ["file.txt", "%.txt$"], ["file.sd", "%.txt$"], ["hello world", "(%a+) world"],
  ["2026-05-20", "(%d+)-(%d+)-(%d+)"], ["k=v", "(%a+)=(%a+)"], ["color", "colou?r"], ["colour", "colou?r"],
  ["<a><b>", "<(.-)>"], ["<a><b>", "<(.*)>"], ["aaaa", "a*"], ["bbb", "a*"], ["aaaa", "a+"], ["bbb", "a+"],
  ["1+1=2", "1%+1"], ["a.b.c", "%."], ["abc123", "[^%a]+"], ["abc XYZ", "[a-z]+"], ["abc XYZ", "[A-Z]+"],
  ["caf\xc3\xa9", ".$"], ["caf\xc3\xa9", "[\xc3][\xa9]"], ["caf\xc3\xa9", "%a+"], ["caf\xc3\xa9", "%w*%W"],
  ["a\0b", "%z"], ["a\0b", "\0"], ["a\0b", "[%z]b"], ["a\0", "%b\0b"], ["", "%b\0b"], ["a\0b", "a%Zb"], [ALL_BYTES, "%c+"],
  ["say \"hi\" 'yo'", "([\"'])(.-)%1"], ["abab", "(ab)%1"], ["abac", "(ab)%1"], ["aa", "()%1"], ["", "(.-)%1"],
  ["x]y", "[]]"], ["x]y", "[^]]+"], ["a-b", "[a-]+"], ["a-b", "[-b]+"], ["a%b", "[%%]"], ["a^b", "[b^]+"],
  ["a$b", "a$b"], ["a$", "a$$"], ["^a", "%^a"], ["^a", "^^a"], ["ab", "a^b"], ["b", "[%a-z]"], ["-", "[%a-z]"],
  ["z", "[z-a]"], ["[", "%["], ["aXb", "%u"], ["a b", "%S+$"], ["(a)", "%((%a)%)"], ["abc", "%A*"],
  ["key = value", "^(%w+)%s*=%s*(%w+)$"], ["  trim  ", "^%s*(.-)%s*$"], ["aaa", "a-"], ["aaab", "a-b"], ["aaa", "^a-$"],
  ["aab", "a?a?a?b"], ["abc", ""], ["", ""], ["", "^$"], ["", "."], ["abc", ".-c"], ["abc", "(a)(b)(c)"],
  ["THE (quick) fox", "%((%a+)%)"], ["\x01\x7f~", "%c%C?"], ["09afAFgG", "%x+"], ["09afAFgG", "%X+"], ["!~ \x7f", "%g+"],
  ["!~ \x7f", "%G+"], ["b", "%b"], ["b", "%bx"], ["a", "%"], ["a", "a%"], ["a", "["], ["a", "[a"], ["a", "[]"], ["a", "[^]"],
  ["a", "[%"], ["a", "[%]"], ["a", "[%a"], ["a", "%f"], ["a", "%fa"], ["a", "%f["], ["a", "("], ["a", "(a"], ["a", ")"],
  ["a", "a)"], ["a", "(a))"], ["a", "%1"], ["a", "(%1)"], ["a", "(a)%2"], ["a", "%0"], ["a", "(a)%0"], ["a", "(()"],
  ["a", "*"], ["*", "*"], ["a", "a**"], ["a+", "a++"], ["?", "?"], ["a", "%q"], ["q", "%q"], ["Q", "%Q"],
  ["a".repeat(40), "(a)".repeat(32)], ["a".repeat(40), "(a)".repeat(33)], ["a".repeat(40), "()".repeat(33)],
  ["a".repeat(250), "a?".repeat(199)], ["a".repeat(250), "a?".repeat(200)], ["a".repeat(250), "a".repeat(250)],
  ["a".repeat(250), "a-".repeat(199)], ["a".repeat(250), "a-".repeat(250)], ["a".repeat(250), "a*".repeat(250)],
  ["b".repeat(250), "a?".repeat(250)],
];
const REPLACEMENTS = ["s:-", textOf("<%0>"), textOf("%1"), "f:string.upper"];

const REPLACED: readonly (readonly [subject: string, pattern: string, ...rest: string[]])[] = [
  ["hello world", "o", "s:0"], ["abc", "%a", textOf("[%0]")], ["year=2026, month=05", "(%a+)=(%d+)", textOf("%2 %1")],
  ["abc", "b", textOf("%%%%")], ["aaaaaa", "a", "s:X", "3"], ["hello", "%d+", "s:X"], ["abc", "", "s:-"], ["", "", "s:-"],
  ["abc", "x*", "s:-"], ["abc", "%w", textOf("%0%0"), "2"], ["abc", "%w", "s:x", "0"], ["abc", "%w", "s:x", "-1"],
  ["abc", "%w", "s:x", "1.9"], ["abc", "%w", "s:x", "nan"], ["abc", "%w", "s:x", "nil"], ["abc", "%w", "s:x", "s:2"],
  ["abc", "%w", "s:x", "s:y"], ["abc", "%w", "s:x", "t:"], ["aaa", "^a", "s:b"], ["baa", "^a", "s:b"], ["aaa", "^", "s:b"],
  ["abc", "(b)", textOf("%1%1")], ["abc", "b", textOf("%1")], ["abc", "b", textOf("%2")], ["abc", "(b)", textOf("%2")],
  ["abc", "()", textOf("%1")], ["abc", "b", textOf("%")], ["abc", "b", textOf("%x")], ["abc", "b", textOf("x%")],
  ["abc", "x", textOf("%")], ["abc", "b", "5"], ["abc", "b", "1.5"], ["abc", "b", "nil"], ["abc", "b"], ["abc", "b", "true"],
  ["abc", "b", "t:"], ["abc", "%w", "f:string.upper"], ["abc", "(a)(b)", "f:string.rep"], ["abc", "%w", "f:type"],
  ["abc", "(%w)", "f:tostring"], ["abc", "%w", "f:tonumber"], ["1 2", "%w", "f:tonumber"], ["abc", "()", "f:tostring"],
  ["abc", "%w", "f:string.byte"], ["abc", "%w", "f:math.abs"], ["abc", "%w", "f:error"], ["abc", "%w", "f:string.split"],
  ["abc", "%w", "f:string.gmatch"], ["abc", "%", "s:x"], ["abc", "(b", "s:x"], ["abc", "(b", textOf("%1")],
  ["a\0b", "%z", "s:-"], ["abc", "b", textOf("\0")], ["caf\xc3\xa9", "[\x80-\xff]", textOf("%%%0")],
];

const searched = (): LibraryCall[] => [
  ...MATCHED.flatMap((pair) => {
    const operands = pair.map(textOf);
    return [
      call("find", operands),
      call("match", operands),
      ...REPLACEMENTS.map((replacement) => call("gsub", [...operands, replacement])),
    ];
  }),
  ...REPLACED.map(([subject, pattern, ...rest]) => call("gsub", [textOf(subject), textOf(pattern), ...rest])),
  ...["find", "match"].flatMap((name) => [
    ...PLACES.flatMap((start) =>
      ["l", "l+", "()", "^l", "", "$"].map((pattern) => call(name, ["s:hello", textOf(pattern), start])),
    ),
    ...written(name, [
      "", "s:a", "nil s:a", "s:a nil", "t: s:a", "s:a t:", "s:a s:a s:x", "s:a s:a t:", "s:a s:a nil", "123 2",
      "123 s:2 2",
    ]),
  ]),
  ...[
    ["a.+? then", ".+?", "1", "true"], ["a.b", ".", "1", "true"], ["a.b", ".", "3", "true"], ["a.b", ".", "1", "false"],
    ["a.b", ".", "1", "nil"], ["a.b", ".", "1", "0"], ["a.b", "", "2", "true"], ["a.b", "", "4", "true"],
    ["a.b", "", "5", "true"], ["aab", "ab", "1", "true"], ["a%", "%", "1", "true"], ["a%", "%", "9", "false"],
    ["a\0b", "\0b", "1", "true"], ["ab", "abc", "1", "true"],
  ].map(([subject, sought, ...rest]) => call("find", [textOf(subject!), textOf(sought!), ...rest])),
  ...written("gmatch", ["", "s:a", "s:a s:b", "nil s:a", "s:a nil", "5 5", "t: s:a", "s:a s:b 1"]),
  ...written("split", ["", "nil", "t:", "s:a t:", "s:a true", "s:a", "s:a nil", "12 1"]),
];

const FORMATTED: readonly (readonly [format: string, ...rest: string[]])[] = [
  [""], ["%%"], ["100%%"], ["%"], ["%", "1"], ["%d"], ["%s"], ["%*"], ["%d %d", "1"], ["%*", "nil"], ["%*", "true"],
  ["%*", "s:a"], ["%*", "1.5"], ["%*", "1e300"], ["%*", textOf("a\0b")], ["%* and %*", "1", "2"], ["%5*", "1"], ["%-*", "1"],
  ["%d", "s:x"], ["%d", "s:0x10"], ["%d", "s:12.7"], ["%d", "nil"], ["%d", "t:"], ["%d", "true"], ["%f", "s:x"], ["%c", "s:x"],
  ["%x", "nil"], ["%q", "nil"], ["%q", "t:"], ["%q", "5"], ["%q", "1.5"], ["%s", "nil"], ["%s", "true"], ["%s", "t:"],
  ["%s", "f:print"], ["%s", "5"], ["%s", "-0"], ["%s", "0.1"], ["%s", "1e21"], ["%5s|%-5s|", "s:ab", "s:cd"],
  ["%.1s|%.0s|%.s|%.9s", "s:abc", "s:abc", "s:abc", "s:abc"], ["%5.1s|%-5.2s|", "s:abc", "s:abc"],
  ["%05s|%+s|% s|%#s", "s:ab", "s:cd", "s:ef", "s:gh"], ["%s", textOf("a\0b")], ["%5s", textOf("a\0b")],
  ["%.5s", textOf("a\0b")], ["%5s", textOf("\xc3\xa9")], ["%.1s", textOf("\xc3\xa9")], ["%5s", `s:${"y".repeat(99)}`],
  ["%-99s|", `s:${"y".repeat(98)}`], ["%99s", `s:${"y".repeat(100)}`], ["%.99s", `s:${"y".repeat(120)}`],
  ["%5s", textOf(`\0${"y".repeat(100)}`)], ["%q", textOf("a\"b\\c\nd\re\0f\tg\xc3\xa9")], ["%5q", "s:a"], ["%.1q", "s:abc"],
  ["%c%c%c", "72", "105", "33"], ["%c", "0"], ["%5c|%-5c|%05c", "65", "66", "67"], ["%c", "321"], ["%c", "-191"],
  ["%c", "65.9"], ["%c", "inf"], ["%.3c", "65"], ["%y", "1"], ["%l", "1"], ["%ld", "1"], ["%p", "1"], ["%a", "1"], ["%5", "1"],
  ["%.", "1"], ["%\0", "1"], ["%-+ #0d", "5"], ["%-+ #00d", "5"], ["%-----d", "5"], ["%------d", "5"], ["%      d", "5"],
  ["%99d", "5"], ["%100d", "5"], ["%.99d", "5"], ["%.100d", "5"], ["%5.100d", "5"], ["%1.2.3d", "5"], ["%\xc3", "1"],
  ["%99.99f", "-1e308"], ["%f", "-1e308"], ["%.99e", "0.1"], ["%.99g", "0.1"], ["%#.99g", "0.1"], ["%d", "1", "2"],
  ["a%db%sc", "1", "s:x"], ["%d", "inf"], ["%d", "-inf"], ["%d", "nan"], ["%u", "nan"], ["%x", "inf"], ["%i", "3"], ["", "1"],
];
const WHOLE_LETTERS = ["d", "i", "u", "o", "x", "X", "c"];
const FLOAT_LETTERS = ["e", "E", "f", "g", "G"];
const WHOLE = [
  "0", "-0", "1", "-1", "7", "8", "42", "-42", "255", "3.9", "-3.9", "65535", "2147483648", "9007199254740993",
  "9223372036854775807", "-9223372036854775808", "18446744073709551615", "1e300", "-1e300",
];
const FRACTIONS = [
  "0", "-0", "1", "-1", "0.5", "1.5", "2.5", "3.5", "-0.5", "0.25", "0.125", "0.375", "0.05", "0.15", "1.005", "2.675",
  "9.5", "99.5", "999999.5", "9999995", "99999.95", "0.0001", "0.00001", "0.00009999995", "0.000123456789", "100000",
  "1000000", "123456789", "1e15", "1e16", "1e20", "1e21", "1e22", "1e100", "1.7976931348623157e308", "5e-324",
  "2.2250738585072014e-308", "3.141592653589793", "0.1", "0.3", "1e-5", "1e23", "inf", "-inf",
];

const formatted = (): LibraryCall[] => [
  ...written("format", ["", "nil", "t:", "5", "f:print"]),
  ...FORMATTED.map(([format, ...rest]) => call("format", [textOf(format), ...rest])),
  ...WHOLE_LETTERS.flatMap((letter) => WHOLE.map((number) => call("format", [textOf(`%${letter}`), number]))),
  ...FLOAT_LETTERS.flatMap((letter) =>
    ["", ".0", ".1", ".3", ".15", "#", "#.0"].flatMap((form) =>
      FRACTIONS.map((number) => call("format", [textOf(`%${form}${letter}`), number])),
    ),
  ),
];

const PACKED: readonly (readonly [format: string, ...rest: string[]])[] = [
  [""], [" "], ["b", "1"], ["b", "127"], ["b", "128"], ["b", "-128"], ["b", "-129"], ["B", "255"], ["B", "256"], ["B", "-1"],
  ["h", "-2"], [">h", "-2"], ["H", "65535"], ["H", "65536"], ["l", "-2"], ["L", "-2"], [">l", "-2"], ["l", "9007199254740993"],
  ["j", "-5"], ["J", "5"], ["T", "4294967295"], ["T", "4294967296"], ["i", "-1"], ["I", "1"], ["i3", "-1"], [">i3", "-2"],
  ["i3", "8388607"], ["i3", "8388608"], ["I3", "16777215"], ["I3", "16777216"], ["i7", "-1"], ["i8", "-1"], ["i9", "-1"],
  ["i16", "-2"], [">i16", "-2"], ["I16", "2"], [">I16", "2"], ["I16", "-2"], ["i17", "1"], ["i0", "1"], ["I99", "1"],
  ["i4", "1e300"], ["i8", "1e300"], ["I8", "1e300"], ["i8", "nan"], ["i4", "3.9"], ["i4", "-3.9"], ["f", "1.5"], [">f", "1.5"],
  ["f", "0.1"], ["f", "1e300"], ["d", "0.1"], [">d", "0.1"], ["n", "-0"], ["d", "inf"], ["f", "-inf"], ["d", "5e-324"],
  ["f", "s:1.5"], ["f", "s:x"], ["i", "nil"], ["i"], ["i i", "1"], ["c3", "s:abc"], ["c3", "s:ab"], ["c3", "s:abcd"],
  ["c0", "s:"], ["c0", "s:a"], ["c", "s:a"], ["c3", "5"], ["c3", "nil"], ["c2147483647", "s:a"], ["c99999999999", "s:a"],
  ["c1073741825", "s:a"], ["i214748364", "1"], ["i2147483640", "1"], ["s", "s:abc"], ["s1", "s:abc"], [">s2", "s:abc"],
  ["s16", "s:abc"], ["s1", `s:${"y".repeat(255)}`], ["s1", `s:${"y".repeat(256)}`], ["s17", "s:a"], ["s", "12"], ["s", "nil"],
  ["z", "s:abc"], ["z", "s:"], ["z", textOf("a\0b")], ["z", "nil"], ["x"], ["xx"], ["bxb", "1", "2"], ["!bi", "1", "2"],
  ["!4bi", "1", "2"], ["!2bi", "1", "2"], ["!bh", "1", "2"], ["!bd", "1", "2"], ["!16bi16", "1", "2"], ["!3bi3", "1", "2"],
  ["!bi3", "1", "2"], ["bi3", "1", "2"], ["!17b", "1"], ["!0b", "1"], ["!bs", "1", "s:ab"], ["!bz", "1", "s:ab"],
  ["!bc3", "1", "s:ab"], ["!Xi", "1"], ["!bXi", "1"], ["!bXib", "1", "2"], ["bXi", "1"], ["!bXd", "1"], ["X"], ["bX", "1"],
  ["Xz"], ["Xc4"], ["X "], ["Xx"], ["XX"], ["!bXs", "1"], ["!bXi3", "1"], ["<i>i=i", "1", "2", "3"], [" < i2 > i2 ", "1", "2"],
  ["y", "1"], ["Q", "1"], ["\xc3", "1"], ["b\0b", "1"], ["i4b", "1", "2", "3"],
];
const UNPACKED: readonly (readonly [format: string, packed: string, ...rest: string[]])[] = [
  ["", ""], ["", "abc", "2"], ["b", "\xff"], ["B", "\xff"], ["h", "\xfe\xff"], [">h", "\xff\xfe"], ["H", "\xfe\xff"],
  ["i3", "\xff\xff\x7f"], ["i3", "\0\0\x80"], ["I3", "\0\0\x80"], ["i8", "\xff".repeat(8)], ["I8", "\xff".repeat(8)],
  ["l", "\xff".repeat(8)], ["L", "\xff".repeat(8)], ["i9", "\xff".repeat(9)], ["I9", "\xff".repeat(9)],
  ["I9", `${"\xff".repeat(8)}\0`], ["i9", `${"\xff".repeat(8)}\0`], ["i16", `\x01${"\0".repeat(15)}`],
  [">i16", `${"\0".repeat(15)}\x01`], ["i16", `${"\0".repeat(15)}\x01`], ["f", "\0\0\xc0\x3f"], [">f", "\x3f\xc0\0\0"],
  ["d", "\x9a\x99\x99\x99\x99\x99\xb9\x3f"], ["n", "\0\0\0\0\0\0\0\x80"], ["f", "\0\0\x80\x7f"], ["d", "\0\0\0\0\0\0\xf0\xff"],
  ["c3", "abc"], ["c3", "ab"], ["c0", ""], ["c", "a"], ["s1", "\x02abc"], ["s1", "\x04abc"], ["s", "\x02\0\0\0abc"],
  [">s2", "\0\x02abc"], ["s16", `\x01${"\0".repeat(15)}a`], ["s8", `${"\xff".repeat(8)}abc`], ["z", "abc\0d"], ["z", "abc"],
  ["z", "\0"], ["zz", "a\0b\0"], ["x", ""], ["x", "a"], ["bxb", "\x01\0\x02"], ["!bi", "\x01\0\0\0\x02\0\0\0"],
  ["bi", "\x01\x02\0\0\0"], ["!bi", "\x01\x02\0\0\0"], ["!i", "\0\0\0\x02\0\0\0", "4"], ["!Xi", ""], ["!bXi", "\x01\0\0\0"],
  ["!bXi", "\x01"], ["i4", "\x01\0\0"], ["b", ""], ["b", "ab", "2"], ["b", "ab", "3"], ["b", "ab", "4"], ["b", "ab", "0"],
  ["b", "ab", "-1"], ["b", "ab", "-9"], ["b", "ab", "s:2"], ["b", "ab", "s:x"], ["b", "ab", "nil"], ["b", "ab", "inf"],
  ["y", "a"], ["bbb", "\x01\x02\x03", "1"], ["b b", "\x01\x02"], ["b\0b", "\x01\x02"], ["i17", "a"], ["Xc", "a"], ["X", "a"],
];

const packed = (): LibraryCall[] => [
  ...["pack", "packsize", "unpack"].flatMap((name) => written(name, ["", "nil", "t:"])),
  ...written("unpack", ["s:b", "s:b nil", "s:b t:", "t: s:a", "s:b 12", "12 s:a"]),
  ...PACKED.map(([format, ...rest]) => call("pack", [textOf(format), ...rest])),
  ...[
    ...PACKED.map(([format]) => format),
    "c1073741824", "c1073741823b", "c1073741823bb", "c1073741823!h", "ic1073741820",
  ].map((format) => call("packsize", [textOf(format)])),
  ...UNPACKED.map(([format, bytes, ...rest]) => call("unpack", [textOf(format), textOf(bytes), ...rest])),
];

const drawnPatterns = (draw: Draw): LibraryCall[] =>
  Array.from({ length: 1200 }, (_, number) => {
    const next = draw(8000 + number);
    const pick = (from: readonly string[]): string => from[next(from.length)]!;
    const bytes = ["a", "a", "b", "b", "1", " ", "(", ")", "-", "\xc3", "\0"];
    const subject = Array.from({ length: next(14) }, () => pick(bytes)).join("");
    const singles = ["a", "b", ".", "%a", "%d", "%s", "%W", "%p", "[ab]", "[^a]", "[a-b1]", "[%s%-]", "%(", "\xc3", "%z", "[^%w]"];
    let open = 0;
    let closed = 0;
    let pattern = next(6) === 0 ? "^" : "";
    for (let left = 1 + next(6); left > 0; left -= 1) {
      const roll = next(20);
      if (roll < 3) {
        pattern += "(";
        open += 1;
      } else if (roll < 6 && open > 0) {
        pattern += ")";
        open -= 1;
        closed += 1;
      } else if (roll === 6) {
        pattern += "%b()";
      } else if (roll === 7) {
        pattern += "%f[%w]";
      } else if (roll === 8 && closed > 0) {
        pattern += `%${1 + next(closed)}`;
      } else if (roll === 9) {
        pattern += "()";
      } else {
        pattern += pick(singles) + pick(["", "", "", "*", "+", "-", "?"]);
      }
    }
    if (next(12) > 0) pattern += ")".repeat(open);
    if (next(5) === 0) pattern += "$";
    const name = pick(["find", "match", "gsub"]);
    const operands = [textOf(subject), textOf(pattern)];
    if (name === "gsub") {
      operands.push(pick([textOf("%0-"), "s:x", textOf("%1"), "f:string.upper"]));
      if (next(4) === 0) operands.push(String(next(4)));
    } else if (next(3) === 0) {
      operands.push(String(next(20) - 5));
    }
    return call(name, operands);
  });

const drawnFormats = (draw: Draw): LibraryCall[] =>
  Array.from({ length: 900 }, (_, at) => {
    const next = draw(9500 + at);
    const pick = (from: readonly string[]): string => from[next(from.length)]!;
    const flags = Array.from({ length: next(4) }, () => pick(["-", "+", " ", "#", "0"])).join("");
    const width = next(3) === 0 ? "" : String(1 + next(24));
    const precision = pick(["", "", ".", ".0", ".1", ".2", ".5", ".10", ".17", ".25"]);
    const isFloat = next(5) < 3;
    const letter = pick(isFloat ? FLOAT_LETTERS : WHOLE_LETTERS);
    const drawn = (next(0x40000000) / 0x20000000 - 1) * Number(`1e${next(24) - 10}`);
    const number = isFloat ? drawn : Math.trunc(drawn);
    const given = next(2) === 0 ? pick(isFloat ? FRACTIONS : WHOLE) : String(number);
    return call("format", [textOf(`%${flags}${width}${precision}${letter}|`), given]);
  });

export const stringCallsToRecord = (draw: Draw): LibraryCall[] => [
  ...whole(),
  ...cut(),
  ...made(),
  ...searched(),
  ...formatted(),
  ...packed(),
  ...drawnPatterns(draw),
  ...drawnFormats(draw),
];
