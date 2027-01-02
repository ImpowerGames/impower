import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import {
  blockCommentOpener,
  blockCommentsFromEachOpener,
  commentAt,
  frontMatterValueText,
  hotCommentContent,
  isBlankOrComment,
  startsComment,
  startsFrontMatterComment,
  textBeforeComment,
  withBlockCommentsBlank,
  withoutFrontMatterComment,
} from "../../src/compiler/syntax/codeComments";

const commentText = (text: string, at = text.search(/--|\/[/*]/), limit?: number): string | undefined => {
  const comment = commentAt(text, at, limit);
  return comment && text.slice(comment.from, comment.to);
};

describe("where a comment starts", () => {
  it.each(["-- note", "--- note", "--!strict", "--[[ note ]]", "--[==[ note ]==]", "--", "// note", "//note", "//!strict", "/* note */", "/*", "//"])("starts one at `%s`", (text) => {
    expect(startsComment(text)).toBe(true);
    expect(startsComment(`x ${text}`, 2)).toBe(true);
    expect(commentAt(`x ${text}`, 2)?.from).toBe(2);
  });

  it.each(["- note", "/ note", "* note */", " -- note", " // note", ""])("starts none at `%s`", (text) => {
    expect(startsComment(text)).toBe(false);
    expect(commentAt(text)).toBeUndefined();
  });

  it("reads the content of a hot comment", () => {
    expect(hotCommentContent("--!strict")).toBe("strict");
    expect(hotCommentContent("//!strict")).toBe("strict");
    expect(hotCommentContent("-- !strict")).toBeUndefined();
    expect(hotCommentContent("/*!strict*/")).toBeUndefined();
  });
});

describe("where a comment ends", () => {
  it.each(["-- a", "--- a", "--!strict", "--[ a", "--[= a ]=]", "// a", "//a /* b", "//[[ a"])("ends the line comment `%s` with its line", (comment) => {
    expect(commentAt(`${comment}\nlocal b`)).toEqual({ from: 0, to: comment.length, isBlock: false, isClosed: true });
    expect(commentText(comment)).toBe(comment);
  });

  it.each([0, 1, 2, 5, 80])("ends a block comment with %i equals signs at the closer of its own level", (level) => {
    const equals = "=".repeat(level);
    const other = `]${"=".repeat(level + 1)}]`;
    const comment = `--[${equals}[ a ${other}\n -- b ]${equals}]`;
    expect(blockCommentOpener(comment)).toEqual({ to: 4 + level, closer: `]${equals}]` });
    expect(commentAt(`x ${comment} y`, 2)).toEqual({ from: 2, to: 2 + comment.length, isBlock: true, isClosed: true });
  });

  it("ends a `/*` comment at the first `*/`", () => {
    const comment = "/* a ]] /* b\n // c **/";
    expect(blockCommentOpener(comment)).toEqual({ to: 2, closer: "*/" });
    expect(commentAt(`x ${comment} y */`, 2)).toEqual({ from: 2, to: 2 + comment.length, isBlock: true, isClosed: true });
    expect(commentAt("/* a", 0)).toEqual({ from: 0, to: 4, isBlock: true, isClosed: false });
    expect(commentAt("/*/", 0)).toEqual({ from: 0, to: 3, isBlock: true, isClosed: false });
  });

  it("runs an unclosed block comment to the limit", () => {
    expect(commentAt("--[=[ a ]]\nb")).toEqual({ from: 0, to: 12, isBlock: true, isClosed: false });
    expect(commentAt("--[[ a ]]", 0, 5)).toEqual({ from: 0, to: 5, isBlock: true, isClosed: false });
    expect(commentText("-- a long note", 0, 4)).toBe("-- a");
  });

  it("reads nothing past the limit", () => {
    expect(commentAt("--[[a]]", 0, 6)).toEqual({ from: 0, to: 6, isBlock: true, isClosed: false });
    expect(commentAt("--[[a]]", 0, 7)).toEqual({ from: 0, to: 7, isBlock: true, isClosed: true });
    expect(commentAt("--[[a]]", 0, 3)).toEqual({ from: 0, to: 3, isBlock: false, isClosed: true });
    expect(commentAt("-- a", 0, 1)).toBeUndefined();
  });

  it("reads a block comment from each opener, closed or not", () => {
    const text = "a --[[b]] c --[=[ d --[[e\nf]] g";
    expect([...blockCommentsFromEachOpener(text)].map(({ from, isClosed }) => [from, isClosed])).toEqual([[2, true], [12, false], [20, true]]);
    expect(withBlockCommentsBlank(text)).toBe("a         c --[=[ d           g");
    expect(withBlockCommentsBlank("a /* b */ c // d")).toBe("a         c // d");
  });

  it("reads one opener inside another's comment, and blanks the outer comment alone", () => {
    const text = "--[=[ a --[[ b ]=] c ]] d";
    expect([...blockCommentsFromEachOpener(text)].map(({ from, to }) => [from, to])).toEqual([[0, 18], [8, 23]]);
    expect(withBlockCommentsBlank(text)).toBe(`${" ".repeat(18)} c ]] d`);
  });
});

describe("a line without its comment", () => {
  it.each([
    ["local a = 1 -- note", "local a = 1 "],
    ["local a = 1 --[[ note ]]", "local a = 1 "],
    ["-- note", ""],
    ["a - b", "a - b"],
    ['a = "x -- y" -- note', 'a = "x -- y" '],
    ["a = 'x -- y' -- note", "a = 'x -- y' "],
    ['a = "x \\" -- y"', 'a = "x \\" -- y"'],
    ["a = [[x -- y]] -- note", "a = [[x -- y]] "],
    ["a = [==[x ]] -- y]==] -- note", "a = [==[x ]] -- y]==] "],
    ["a = [[x -- y", "a = [[x -- y"],
    ["a = b[c] -- note", "a = b[c] "],
    ["a = `x -- y` -- note", "a = `x -- y` "],
    ["a = `x \\` -- y \\{ -- z`", "a = `x \\` -- y \\{ -- z`"],
    ["a = `x {b} -- y {c} -- z` -- note", "a = `x {b} -- y {c} -- z` "],
    ["a = `x {{ b = {} }} -- y` -- note", "a = `x {{ b = {} }} -- y` "],
    ["a = `x {`{b} -- y`} -- z` -- note", "a = `x {`{b} -- y`} -- z` "],
    ["a = `x {b -- note", "a = `x {b "],
    ["a = { b } -- note", "a = { b } "],
    ["local a = 1 // note", "local a = 1 "],
    ["local a = 1 /* note */", "local a = 1 "],
    ["a = b / c", "a = b / c"],
    ['a = "x // y /* z" // note', 'a = "x // y /* z" '],
    ["a = [[x // y]] // note", "a = [[x // y]] "],
    ["a = `x // {b} /* y` // note", "a = `x // {b} /* y` "],
    ["a = @/b\\// // note", "a = @/b\\// "],
  ])("reads `%s`", (line, before) => {
    expect(textBeforeComment(line)).toBe(before);
  });

  it("tells a line that holds nothing but a comment", () => {
    for (const line of ["", "  \t", "-- a", "  --[[ a ]]", " -- a\r", "// a", " //a", "/* a */ /* b */ // c", "/* a"]) expect(isBlankOrComment(line)).toBe(true);
    for (const line of ["a", "a -- b", "- a", "/ a", "/* a */ b", "--[[ a ]] b"]) expect(isBlankOrComment(line)).toBe(false);
  });
});

describe("a comment on the title page", () => {
  it("starts with two dashes, two slashes or a slash and a star", () => {
    for (const sign of ["--", "//", "/*"]) expect(startsFrontMatterComment(`${sign} note`)).toBe(true);
    expect(startsFrontMatterComment("a -- note")).toBe(false);
  });

  it("is cut from a line after a space", () => {
    expect(withoutFrontMatterComment("title: The Fare  -- note")).toBe("title: The Fare");
    expect(withoutFrontMatterComment("title: The--Fare")).toBe("title: The--Fare");
  });

  it("is cut from a line at its slashes, with no space before them", () => {
    expect(withoutFrontMatterComment("title: The Fare // note")).toBe("title: The Fare");
    expect(withoutFrontMatterComment("title: The Fare/* note */")).toBe("title: The Fare");
    expect(withoutFrontMatterComment("title: http:\\//a.b `http://a.b` // note")).toBe("title: http:\\//a.b `http://a.b`");
  });

  it("is cut from the text of a value", () => {
    expect(frontMatterValueText("The Fare  -- note\nauthor: A")).toBe("The Fare");
    expect(frontMatterValueText("The Fare \r\nauthor: A")).toBe("The Fare");
    expect(frontMatterValueText("-- note")).toBe("");
    expect(frontMatterValueText("The Fare // note -- a\nauthor: A")).toBe("The Fare");
    expect(frontMatterValueText("The Fare -- note // a")).toBe("The Fare");
  });
});

it("reads a store's whole type when a long string in it holds two dashes", () => {
  const uri = "inmemory:///main.sd";
  const text = 'store x: "a--b" | [[c--d]] = "a--b" -- note\n';
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] } as never);
  const { program } = compiler.compile({ textDocument: { uri } } as never);
  expect(program.storeTypes).toEqual({ x: '"a--b" | [[c--d]]' });
});
