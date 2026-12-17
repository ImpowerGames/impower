import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { migrateDeclarations } from "../../../../scripts/migrate-declarations/migrateDeclarations";

function errorsOf(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: "inmemory:///main.sd", type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" } as any,
    ],
  });
  const program: any = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } }).program;
  return (program.diagnostics?.["inmemory:///main.sd"] ?? []).filter((d: any) => d.severity === 1).map((d: any) => d.message);
}

describe("a table written after `=` that holds block syntax (I-3307)", () => {
  const MORPH = "morph blink {\n  paints = { { targets { a }; fill = red } }\n  keyframes = { from { eyes { state = open } } to { eyes { state = closed } } }\n}\n";

  test("is written as a nested block, so its keys and entries keep their block reading", () => {
    expect(migrateDeclarations(MORPH).text).toBe(
      'define morph.blink {\n  paints { { targets { "a" }, fill = "red" } }\n  keyframes { (from) { eyes { state = "open" } }, (to) { eyes { state = "closed" } } }\n}\n',
    );
  });

  test("reports what the keyword form reported, and nothing about its syntax", { timeout: 60_000 }, () => {
    expect(errorsOf(migrateDeclarations(MORPH).text)).toEqual(errorsOf(MORPH));
  });

  test("a table of plain fields keeps its `=`", () => {
    expect(migrateDeclarations("animation fade {\n  keyframes = {}\n  timing = { duration = 1; easing = linear }\n}\n").text).toBe(
      'define animation.fade {\n  keyframes = {}\n  timing = { duration = 1, easing = "linear" }\n}\n',
    );
  });
});

describe("a `with` define whose parent is a keyword-form block (I-3307)", () => {
  test("names the parent's root kind", () => {
    expect(
      migrateDeclarations("morph blink {\n  method = match\n}\n\nmorph middle as blink {\n  method = match\n}\n\ndefine alias as middle with\n  method = \"bend\"\nend\n").text,
    ).toBe(
      'define morph.blink {\n  method = "match"\n}\n\ndefine morph.middle as blink {\n  method = "match"\n}\n\ndefine morph.alias as middle {\n  method = "bend"\n}\n',
    );
  });
});

describe("the declaration migration keeps what the keyword form read (I-3307)", () => {
  test("list entries that share a line are separated by a comma", () => {
    expect(
      migrateDeclarations("animation fade {\n  keyframes { { opacity = 0 } { opacity = 1 } }\n}\n").text,
    ).toBe("define animation.fade {\n  keyframes { { opacity = 0 }, { opacity = 1 } }\n}\n");
  });

  test("entries already separated, or on their own lines, gain no comma", () => {
    expect(
      migrateDeclarations("animation fade {\n  keyframes {\n    { opacity = 0 }\n    { opacity = 1 }\n  }\n  timing { duration = 1; delay = 2 }\n}\n").text,
    ).toBe("define animation.fade {\n  keyframes {\n    { opacity = 0 }\n    { opacity = 1 }\n  }\n  timing { duration = 1, delay = 2 }\n}\n");
  });

  test("a bare number is quoted where the kind's builtin default for its key is text", () => {
    expect(migrateDeclarations("stream log {\n  pause = 0\n  carry = 2\n}\n").text).toBe(
      'define stream.log {\n  pause = "0"\n  carry = 2\n}\n',
    );
  });

  test("a bare number stays a number where the builtin default is a number or there is none", () => {
    expect(migrateDeclarations("framing sofa {\n  x = 60\n  zoom = 2\n}\n").text).toBe(
      'define framing.sofa {\n  x = "60"\n  zoom = 2\n}\n',
    );
    expect(migrateDeclarations("animation fade {\n  timing { duration = 1 }\n}\n").text).toBe(
      "define animation.fade {\n  timing { duration = 1 }\n}\n",
    );
    expect(migrateDeclarations("style card {\n  opacity = 0.5\n}\n").text).toBe(
      "define style.card {\n  opacity = 0.5\n}\n",
    );
  });

  test("a nested key is matched by its path in the builtin default", () => {
    expect(migrateDeclarations("morph blink {\n  timing { easing = 1; frame_rate = 30 }\n}\n").text).toBe(
      'define morph.blink {\n  timing { easing = "1", frame_rate = 30 }\n}\n',
    );
  });
});
