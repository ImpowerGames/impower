import { describe, expect, test } from "vitest";
import { errors } from "./defineReadings";

const SCENE = "\nscene start\n  Hello.\nend\n";

const headerErrors = (text: string) => errors(text).filter((e) => !e.includes("Expected <eof>"));

describe("a define header that already has `with`", () => {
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

  test("a header with properties and no `with` keeps the `with` hint", () => {
    expect(headerErrors(`define X as true f() return 1 end end${SCENE}`)).toEqual([
      "0:9-0:29 Unexpected `as true f() return 1` in the define header. A header with properties ends in `with`: `define hero as character with` … `end`.",
    ]);
  });
});
