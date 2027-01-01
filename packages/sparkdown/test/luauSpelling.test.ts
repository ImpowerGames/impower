import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Json } from "./compiler/officialLuau";
import { parseOfficialSyntax } from "./compiler/officialSyntax";
import { columnBefore, toLuau, toSparkdown, type Respelling } from "./luauSpelling";
import { loadOfficialLuauVm } from "./luau-conformance/officialLuauVm";
import { escapedText, UPSTREAM_DIR, upstreamFiles } from "./luau-conformance/upstreamCorpus";

const columnsBefore = (respelling: Respelling, line: number, unit?: "byte"): number[] =>
  [...`${respelling.text.split("\n")[line]!} `].map((_, column) => columnBefore(respelling, line, column, unit));

describe("Luau text in Sparkdown's spelling", () => {
  test.each([
    ["a division", "local a = b // c", "local a = b \\  c"],
    ["a division with no space", "return a//b//2", "return a\\ b\\ 2"],
    ["a compound division", "x //= 2", "x \\=  2"],
    ["a division before an equals sign", "x // = 2", "x \\  = 2"],
    ["a division at the end of a line", "return a //\n  b", "return a \\ \n  b"],
    ["a line comment", "x = 1 -- note", "x = 1 // note"],
    ["a documentation comment", "--- note", "/// note"],
    ["a mode", "--!strict", "//!strict"],
    ["a rule of dashes", "-----", "///--"],
    ["a line comment that begins with a bracket", "--[ note", "//[ note"],
    ["a documentation comment that begins with two brackets", "---[[ note", "///[[ note"],
    ["a block comment", "a = --[[ one ]] 1", "a = /*   one */ 1"],
    ["a block comment with equals signs", "a = --[==[ one ]] ]==] 1", "a = /*     one ]] */   1"],
    ["a block comment over lines", "--[[ one\n  two ]] a = 1", "/*   one\n  two */ a = 1"],
    ["a block comment never closed", "--[[ one\n  two", "/*   one\n  two"],
    ["a block comment that holds `*/`", "--[[ a */ b ]] x = 1", "/*   a *  b */ x = 1"],
    ["a block comment that ends in a star", "--[[ a *]] x = 1", "/*   a **/ x = 1"],
    ["a block comment that begins with a slash", "--[[/ a ]] x = 1", "/*  / a */ x = 1"],
    ["a comment that holds a division", "-- a // b", "// a // b"],
    ["a division beside a comment", "a = b //--[[c]] d // e -- f", "a = b \\ /*  c*/ d \\  e // f"],
    ["a comment beside a division sign", "a = b / --c", "a = b / //c"],
    ["a line comment that touches a slash", "a = b /--c\n  d", "a = b / //c\n  d"],
    ["a block comment that touches a slash", "a = b /--[[c]] d", "a = b / /* c*/ d"],
  ])("%s", (_name, luau, sparkdown) => {
    const { text, moves } = toSparkdown(luau, "all");
    expect(text).toBe(sparkdown);
    expect(moves.length > 0).toBe(text.length !== luau.length);
  });

  test("the division half leaves comments", () => {
    expect(toSparkdown("a // b -- c // d\n--[[ e // f ]] g //= 1", "divisions").text).toBe("a \\  b -- c // d\n--[[ e // f ]] g \\=  1");
  });

  test("no column moves where no sign is glued to a slash", () => {
    const luau = "local é = a//b --[==[ c ]==] + d -- e\nx //= y";
    const respelling = toSparkdown(luau, "all");
    expect(respelling.moves).toEqual([]);
    expect(respelling.text).toHaveLength(luau.length);
  });

  test("a line comment that touches a slash moves one column", () => {
    const respelling = toSparkdown("b /--c", "all");
    expect(respelling.text).toBe("b / //c");
    expect(columnBefore(respelling, 0, respelling.text.indexOf("c"))).toBe(5);
  });
});

describe("Sparkdown text in Luau's spelling", () => {
  test.each([
    ["a division", "local a = b \\ c", "local a = b //c"],
    ["a division with no space", "return a\\b\\2", "return a//b//2"],
    ["a compound division", "x \\= 2", "x //=2"],
    ["a division before an equals sign", "x \\ = 2", "x // = 2"],
    ["a line comment", "x = 1 // note", "x = 1 -- note"],
    ["a documentation comment", "/// note", "--- note"],
    ["a mode", "//!strict", "--!strict"],
    ["a line comment that begins with two brackets", "//[[ note\nx = 1", "-- [ note\nx = 1"],
    ["a line comment that begins with a long bracket", "//[==[ note\nx = 1", "-- ==[ note\nx = 1"],
    ["a block comment", "a = /*  one */ 1", "a = --[[one ]] 1"],
    ["a block comment with one space", "a = /* one */ 1", "a = --[[one ]] 1"],
    ["a block comment with no space", "a = /*one*/ 1", "a = --[[one]] 1"],
    ["a block comment that holds `]]`", "/*  a]]] b */ x = 1", "--[[a  ] b ]] x = 1"],
    ["a block comment that ends in a bracket", "/*  a]*/ x = 1", "--[[a ]] x = 1"],
    ["a block comment never closed", "/*  a ]]\n b", "--[[a  ]\n b"],
    ["a `--` comment", "a = 1 -- b \\ c // d /* e */", "a = 1 -- b \\ c // d /* e */"],
    ["a line comment that touches a minus", "a = b -//c\n  d", "a = b - --c\n  d"],
    ["a block comment that touches a minus", "a = b -/*c*/ d", "a = b - --[[c]] d"],
  ])("%s", (_name, sparkdown, luau) => {
    expect(toLuau(sparkdown, "all").text).toBe(luau);
  });

  test("the division half leaves `//` and `/*`, and what a `--` comment holds", () => {
    expect(toLuau("a // b \\ c -- d \\ e\nf /* g \\  h", "divisions").text).toBe("a // b //c -- d \\ e\nf /* g // h");
  });

  test("a sign that grows takes the space after it, and no column after the space moves", () => {
    const respelling = toLuau("local x = a \\ b + /*  c */ d \\= e", "all");
    expect(respelling.moves).toEqual([]);
    expect(respelling.text).toBe("local x = a //b + --[[c ]] d //=e");
  });

  test("a sign that grows with no space after it moves the rest of its line, and each column maps back", () => {
    const respelling = toLuau("é\\b\\ c\\d\nx\\y", "divisions");
    expect(respelling.text).toBe("é//b//c//d\nx//y");
    expect(columnsBefore(respelling, 0)).toEqual([0, 1, 2, 2, 3, 4, 5, 6, 7, 7, 8]);
    expect(columnsBefore(respelling, 1)).toEqual([0, 1, 2, 2, 3]);
    expect(columnBefore(respelling, 0, 4, "byte")).toBe(3);
    expect(columnBefore(respelling, 0, 11, "byte")).toBe(9);
  });

  test("a comment sign that grows maps back", () => {
    const respelling = toLuau("a /*b*/ c\n/* d */ e", "all");
    expect(respelling.text).toBe("a --[[b]] c\n--[[d ]] e");
    expect(columnBefore(respelling, 0, respelling.text.indexOf("c"))).toBe(8);
    expect(columnBefore(respelling, 1, "--[[d ]] e".indexOf("e"))).toBe(8);
  });
});

describe("a sign that is text", () => {
  const HELD = [
    `"a // b -- c"`,
    `'a \\' // b --[[ c ]]'`,
    `"a \\z\n  // b"`,
    `"a \\\n // b"`,
    `[[ a // b\n -- c ]]`,
    `[==[ a // ]] -- c ]==]`,
    "`a // b -- c`",
    "`a \\{ // \\` -- c`",
    "`\\u{2F2F} // c`",
  ];

  test.each(HELD)("%s", (string) => {
    for (const signs of ["divisions", "all"] as const) {
      expect(toSparkdown(`x = ${string} // 2`, signs).text).toBe(`x = ${string} \\  2`);
      expect(toLuau(`x = ${string} \\  2`, signs).text).toBe(`x = ${string} // 2`);
    }
  });

  test("a string that its line leaves open ends with the line", () => {
    expect(toSparkdown(`x = "a // b\ny = c // d`, "all").text).toBe(`x = "a // b\ny = c \\  d`);
    expect(toSparkdown("x = `a // b\ny = c // d", "all").text).toBe("x = `a // b\ny = c \\  d");
  });

  test("an interpolated string's braces hold code", () => {
    const luau = "x = `a // {b // {c // 1}[1] .. `{d // e} // f` --[[ } ]]} // g` // h";
    const sparkdown = "x = `a // {b \\  {c \\  1}[1] .. `{d \\  e} // f` /*   } */} // g` \\  h";
    expect(toSparkdown(luau, "all").text).toBe(sparkdown);
    expect(toLuau(sparkdown, "all").text).toBe(luau);
  });

  test("an index is no long string", () => {
    expect(toSparkdown("x = a[b[c // 2]] // d", "all").text).toBe("x = a[b[c \\  2]] \\  d");
  });
});

const lineOf = (value: Json): Json => {
  if (Array.isArray(value)) return value.map(lineOf);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" && /^(location|.*Location)$/.test(key) ? item.replace(/,\d+/g, "") : lineOf(item),
    ]),
  );
};

describe("the vendored upstream Luau files", () => {
  test("there are 54", () => {
    expect(upstreamFiles()).toHaveLength(54);
  });

  test.each(upstreamFiles())("%s comes back from Sparkdown's spelling", (file) => {
    const bytes = readFileSync(join(UPSTREAM_DIR, file));
    const raw = bytes.toString("latin1");
    const divided = toSparkdown(raw, "divisions");
    expect(divided.moves).toEqual([]);
    expect(divided.text).toHaveLength(raw.length);
    expect(toLuau(divided.text, "divisions").text === raw, "the divisions come back as the file writes them").toBe(true);

    const text = escapedText(bytes);
    const sparkdown = toSparkdown(text, "all").text;
    const back = toLuau(sparkdown, "all").text;
    expect(sparkdown.split("\n")).toHaveLength(text.split("\n").length);
    expect(back.split("\n")).toHaveLength(text.split("\n").length);
    const [written, read] = [parseOfficialSyntax(text), parseOfficialSyntax(back)];
    expect(read.errors).toBe(written.errors);
    expect(JSON.stringify(lineOf(read.root)) === JSON.stringify(lineOf(written.root)), "the official parser reads the same tokens at the same lines").toBe(true);
  });
});

describe("the official tools read Sparkdown's division", () => {
  test("the parser's places and the sign its messages quote are those of the text", () => {
    const { root, errors } = parseOfficialSyntax(`local x = "é"\\b + (c\\ d)`);
    expect(errors).toBe(0);
    expect(JSON.stringify(root)).toContain(`"location":"0,10 - 0,25"`);
    expect(parseOfficialSyntax("a\\b = 1 \\= 2").diagnostics[0]).toEqual({
      message: "Incomplete statement: expected assignment or a function call",
      location: { begin: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
    });
    expect(parseOfficialSyntax("x = a\\b\ny = 1; \\ 2").diagnostics[0]).toEqual({
      message: "Expected identifier when parsing expression, got '\\'",
      location: { begin: { line: 1, column: 7 }, end: { line: 1, column: 8 } },
    });
  });

  test("the VM divides", async () => {
    const run = (await loadOfficialLuauVm())(`local n = 9\\2 n \\= 3 print(7 \\ 2, n, "\\92 // \\\\")`);
    expect(run.error).toBeNull();
    expect(run.prints).toEqual(["3\t1\t\\ // \\"]);
  });
});
