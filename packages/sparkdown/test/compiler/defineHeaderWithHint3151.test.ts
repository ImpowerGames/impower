import { describe, expect, test } from "vitest";
import { errors } from "./defineReadings";

const SCENE = "\nscene start\n  Hello.\nend\n";

const headerErrors = (text: string) => errors(text).filter((e) => !e.includes("Expected <eof>"));

const UNREADABLE =
  "A define header is `define KIND.NAME [as PARENT] {` or `define NAME {`, and its body goes inside the braces. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

describe("a define header that reaches `with` names what stopped its read", () => {
  test("a block comment before `with` is named as what stopped the read", () => {
    expect(headerErrors(`define X as typewriter --[[c]] with f() return 1 end end${SCENE}`)).toEqual([
      "0:23-0:30 The comment `--[[c]]` before `with` stops this define header from being read. Move the comment after `with`.",
    ]);
  });

  test("a block comment between `as` and the parent is named, not the parent", () => {
    expect(headerErrors(`define X as --[[c]] hero with f() return 1 end end${SCENE}`)).toEqual([
      "0:12-0:19 The comment `--[[c]]` before `with` stops this define header from being read. Move the comment after `with`.",
    ]);
  });

  test("a literal parent is named as not being a parent name", () => {
    expect(headerErrors(`define X as true with f() return 1 end end${SCENE}`)).toEqual([
      "0:12-0:16 `true` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).",
    ]);
  });

  test("a quoted parent with a space is named whole", () => {
    expect(headerErrors(`define X as "hello world" with f() return 1 end end${SCENE}`)).toEqual([
      "0:12-0:25 `\"hello world\"` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).",
    ]);
  });

  test("a broken header's body and `end` are the define's", () => {
    expect(headerErrors(`define hero as true with\n  name = "Hero"\nend${SCENE}`)).toEqual([
      "0:15-0:19 `true` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).",
    ]);
  });
});

describe("a define header names what stopped its read", () => {
  test("a block comment before the body is a comment", () => {
    expect(headerErrors(`define character.X --[[c]] { name = "X" }${SCENE}`)).toEqual([]);
  });

  test("a block comment between `as` and the parent stops the read after the name", () => {
    expect(headerErrors(`define character.X as --[[c]] hero { name = "X" }${SCENE}`)).toEqual([
      `0:0-0:18 This define header cannot be read past \`define character.X\`. ${UNREADABLE}`,
    ]);
  });

  test("a literal parent is named as not being a parent name", () => {
    expect(headerErrors(`define character.X as true { name = "X" }${SCENE}`)).toEqual([
      "0:22-0:26 `true` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).",
    ]);
  });

  test("a quoted parent with a space is named whole", () => {
    expect(headerErrors(`define character.X as "hello world" { name = "X" }${SCENE}`)).toEqual([
      "0:22-0:35 `\"hello world\"` cannot be an `as` parent. Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).",
    ]);
  });

  test("text after the parent is named by where the read stopped", () => {
    expect(headerErrors(`define character.X as hero f() { name = "X" }${SCENE}define character.hero {\n}\n`)).toEqual([
      `0:0-0:26 This define header cannot be read past \`define character.X as hero\`. ${UNREADABLE}`,
    ]);
  });
});
