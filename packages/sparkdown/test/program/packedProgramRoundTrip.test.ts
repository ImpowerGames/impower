import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { loadProgram } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";
import { NO_BASE, type PackedProgram } from "../../src/program/packedProgram";
import {
  PACKED_SECTION_NAMES,
  decodePacked,
  encodePacked,
  isPackedProgram,
} from "../../src/program/packedProgramCodec";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { describeRoot } from "./describeRoot";
import {
  editingSession,
  firstDifference,
  runtimeFixtureProjects,
  scriptProject,
  transcriptOf,
  type ScriptProject,
} from "./packedProgramHarness";

const COMPILE_ERROR_FIXTURES = ["functions/function-call-restrictions"];

const roundTrip = (root: ProgramRoot) => {
  const packed = packProgram(root);
  const loaded = loadProgram(packed);
  return {
    repacked: firstDifference(packProgram(loaded), packed),
    described: describeRoot(loaded).join("\n") === describeRoot(root).join("\n"),
    played:
      JSON.stringify(transcriptOf(loaded)) === JSON.stringify(transcriptOf(root)),
  };
};

const ROUND_TRIPPED = { repacked: -1, described: true, played: true };

const benchFixtureProject = (): ScriptProject =>
  scriptProject(
    "preview-bench-fixture",
    [...buildPreviewFixture().files].filter(([path]) => path.endsWith(".sd")),
  );

describe("a packed program loads as the program it was packed from", () => {
  test("every runtime fixture packs, loads and plays to the transcript of the program read by reference", () => {
    const failed: Record<string, unknown> = {};
    const withoutProgram: string[] = [];
    for (const project of runtimeFixtureProjects()) {
      const root = editingSession(project).compile();
      if (!root) {
        withoutProgram.push(project.name);
        continue;
      }
      const outcome = roundTrip(root);
      if (JSON.stringify(outcome) !== JSON.stringify(ROUND_TRIPPED)) {
        failed[project.name] = outcome;
      }
    }
    expect(failed).toEqual({});
    expect(withoutProgram).toEqual(COMPILE_ERROR_FIXTURES);
  }, 300_000);

  test("the preview bench's fixture project packs, loads and plays to the same transcript", () => {
    const root = editingSession(benchFixtureProject()).compile();
    expect(root === undefined).toBe(false);
    expect(roundTrip(root!)).toEqual(ROUND_TRIPPED);
    expect(transcriptOf(root!).beats.length).toBeGreaterThan(100);
  }, 300_000);

  test("a transcript holds the beats, tags, tables, choices and errors a story shows", () => {
    const root = editingSession(
      scriptProject("transcript", [
        [
          "main.sd",
          [
            "store visits = 0",
            "scene start",
            "  First line.",
            "  choose",
            "    * One",
            "      You chose one.",
            "    * Two",
            "      You chose two.",
            "  end",
            "  & visits = visits + nothing.field",
            "  Last line.",
            "end",
            "",
          ].join("\n"),
        ],
      ]),
    ).compile();
    const transcript = transcriptOf(root!);
    expect(transcript.thrown).toBe(null);
    expect({
      beats: transcript.beats.map((beat) => beat.text),
      menus: transcript.menus.map((menu) => menu.choices.map((choice) => choice.text)),
      errors: transcript.errors.length,
    }).toEqual({
      beats: ["First line.\n", "One\n", "You chose one.\n"],
      menus: [["One", "Two"]],
      errors: 1,
    });
    expect(roundTrip(root!)).toEqual(ROUND_TRIPPED);
  });
});

describe("the packed form of a program's values", () => {
  const compiled = (): PackedProgram => {
    const root = editingSession(
      scriptProject("values", [["main.sd", "scene start\n  Hello.\nend\n"]]),
    ).compile();
    const file = decodePacked(packProgram(root!));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    return file;
  };

  const withAppended = (
    file: PackedProgram,
    name: "strings" | "numbers",
    items: readonly (string | number)[],
  ): Uint8Array =>
    encodePacked({
      header: file.header,
      sections: {
        ...file.sections,
        [name]: { base: 0, items: [...file.sections[name].items, ...items] },
      },
    });

  test("a number keeps its 64 bits, so negative zero, the infinities and NaN survive", () => {
    const file = compiled();
    const numbers = [0, -0, NaN, Infinity, -Infinity, 5e-324, 1.7976931348623157e308, 0.1 + 0.2];
    const root = loadProgram(withAppended(file, "numbers", numbers));
    const loaded = root.table.numbers.slice(-numbers.length);
    expect(loaded.map((n, i) => Object.is(n, numbers[i]))).toEqual(numbers.map(() => true));
    expect(Object.is(root.table.numbers[root.table.numberIds.get(0)!], 0)).toBe(true);
    expect(Object.is(decodePacked(packProgram(root)).sections.numbers!.items.at(-7), -0)).toBe(true);
  });

  test("a string keeps every code unit, a lone surrogate, a NUL and a leading byte order mark among them", () => {
    const file = compiled();
    const strings = ["", "\u0000", "\ud800", "a\udc00b", "\udc00\ud800", "﻿marked", "\u{1f600}", "café", "😀\ud83d"];
    const root = loadProgram(withAppended(file, "strings", strings));
    expect(root.table.strings.slice(-strings.length)).toEqual(strings);
    expect(
      decodePacked(packProgram(root)).sections.strings!.items.slice(-strings.length),
    ).toEqual(strings);
  });

  test("a program names its sections in the order the format gives them", () => {
    expect(PACKED_SECTION_NAMES).toEqual([
      "strings",
      "numbers",
      "symbols",
      "countIds",
      "symbolRemaps",
      "definitions",
      "labels",
      "runFiles",
      "sequences",
      "chunks",
      "flows",
      "scriptFlows",
      "declarations",
      "initialization",
      "constantNames",
      "structDefinitions",
    ]);
    expect(compiled().header.base).toBe(NO_BASE);
  });

  test("a struct definition keeps its key order, its nesting and the bits of its numbers", () => {
    const root = editingSession(
      scriptProject("structs", [
        [
          "main.sd",
          [
            "define hero as character with",
            '  name = "Hero"',
            '  color = "#3366cc"',
            "end",
            "define cfg as object with",
            "  speed = 1.5",
            "  flags = { 1, 2, 3 }",
            '  nested = { deep = { deeper = "x" }, on = true }',
            "end",
            "scene start",
            "  Hello.",
            "end",
            "",
          ].join("\n"),
        ],
      ]),
    ).compile();
    const loaded = loadProgram(packProgram(root!));
    const original = root!.tables!.structDefinitions;
    const copy = loaded.tables!.structDefinitions;
    expect(JSON.stringify(copy)).toBe(JSON.stringify(original));
    expect(Object.keys(copy).length).toBeGreaterThan(0);
    expect(Object.getPrototypeOf(copy)).toBe(null);
    expect([...loaded.tables!.constantNames]).toEqual([...root!.tables!.constantNames]);
  });
});
