import { describe, expect, test } from "vitest";
import { errors } from "./defineReadings";
import { coded } from "../reportText";

const SCENE = "\nscene start\n  Hello.\nend\n";

const headerErrors = (text: string) => errors(text).filter((e) => !e.includes("Expected <eof>"));

describe("a define header names what stopped its read", () => {
  test("a block comment before the body is a comment", () => {
    expect(headerErrors(`define character.X --[[c]] { name = "X" }${SCENE}`)).toEqual([]);
  });

  test("a block comment between `as` and the parent stops the read after the name", () => {
    expect(headerErrors(`define character.X as --[[c]] hero { name = "X" }${SCENE}`)).toEqual([
      `0:0-0:18 ${coded("unread-define-header", { header: "define character.X" })}`,
    ]);
  });

  test("a literal parent is named as not being a parent name", () => {
    expect(headerErrors(`define character.X as true { name = "X" }${SCENE}`)).toEqual([
      `0:22-0:26 ${coded("invalid-define-parent", { parent: "true" })}`,
    ]);
  });

  test("a quoted parent with a space is named whole", () => {
    expect(headerErrors(`define character.X as "hello world" { name = "X" }${SCENE}`)).toEqual([
      `0:22-0:35 ${coded("invalid-define-parent", { parent: "\"hello world\"" })}`,
    ]);
  });

  test("text after the parent is named by where the read stopped", () => {
    expect(headerErrors(`define character.X as hero f() { name = "X" }${SCENE}define character.hero {\n}\n`)).toEqual([
      `0:0-0:26 ${coded("unread-define-header", { header: "define character.X as hero" })}`,
    ]);
  });
});
