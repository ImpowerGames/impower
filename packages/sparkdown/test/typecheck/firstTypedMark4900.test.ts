import { describe, expect, test } from "vitest";
import { reports, SCENE, wrong } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";
import { compileTyped } from "./compiledTypes";

const LIMIT = 240_000;

const TYPES = lines("type Point = { x: number, y: number? }", "type Home = { town: string, zip: number? }");

const stats = (header: string, ...body: string[]) => lines(`${header} {`, "  stats {", ...body.map((line) => `    ${line}`), "  }", "}");

const unknownNames = async (text: string): Promise<(string | undefined)[]> =>
  ((await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program.diagnostics?.[MAIN] ?? []).flatMap(({ data }) => (data?.unknownProperty ? [data.unknownProperty.name] : []));

describe("the first typed `...` of a definition's `override` blocks holds (I-4900)", { timeout: LIMIT }, () => {
  const blocks = (first: string, second: string, entry: string) =>
    TYPES + stats("define hero", "...") + lines("define hero.bob {}") + stats("override hero.bob", `...: ${first}`) + stats("override hero.bob", `...: ${second}`) + stats("override hero.bob", entry) + SCENE;

  test("for the names in an entry", async () => {
    expect(await unknownNames(blocks("Point", "Home", "a = { x = 1, zip = 2 }"))).toEqual(["zip"]);
    expect(await unknownNames(blocks("Home", "Point", 'a = { town = "a", zip = 2 }'))).toEqual([]);
    expect(await unknownNames(blocks("Home", "Point", 'a = { town = "a", y = 2 }'))).toEqual(["y"]);
  });

  test("as it does for the type of a value", async () => {
    expect(await reports(blocks("number", "boolean", "a = true"))).toEqual([wrong("true", "number", "boolean")]);
    expect(await reports(blocks("boolean", "number", "a = true"))).toEqual([]);
  });
});
