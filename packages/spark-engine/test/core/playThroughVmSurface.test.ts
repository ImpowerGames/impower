import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "../../src/game/core");

const SPARKDOWN = "@impower/sparkdown/src/";

const VM_INTERNALS = [
  /^program\/ProgramStory$/,
  /^program\/ProgramStoryState$/,
  /^program\/ProgramImages$/,
  /^runtime\//,
];

const internalsImportedBy = (text: string): string[] =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map((file) => file.fileName)
    .filter((spec) => spec.startsWith(SPARKDOWN))
    .map((spec) => spec.slice(SPARKDOWN.length).replace(/\.(m?ts|m?js)$/, ""))
    .filter((module) => VM_INTERNALS.some((internal) => internal.test(module)));

const sourceOf = (file: string): string => readFileSync(join(CORE, file), "utf8");

describe("play, choices, endings and checkpoints reach the story VM through its surface", () => {
  test.each([
    "classes/CheckpointStore.ts",
    "classes/RuntimeState.ts",
    "utils/storyPositions.ts",
  ])("%s imports no module of the VM's internals", (file) => {
    expect(internalsImportedBy(sourceOf(file))).toEqual([]);
  });

  test("checkpoint sizes come from the surface rather than from reading images", () => {
    expect(existsSync(join(CORE, "utils/imageParts.ts"))).toBe(false);
  });

  test("the game imports none of the VM's images, positions, step limit or process-wide counters", () => {
    expect(
      internalsImportedBy(sourceOf("classes/Game.ts")).filter((module) =>
        [
          "program/ProgramImages",
          "program/ProgramStoryState",
          "runtime/StoryException",
          "runtime/AmbientReads",
          "runtime/StoryRandom",
        ].includes(module),
      ),
    ).toEqual([]);
  });
});

describe("the scan the check is held to", () => {
  test("names an import of the story, its state, its images or the runtime, and passes the surface", () => {
    const text = [
      'import { ProgramStory } from "@impower/sparkdown/src/program/ProgramStory";',
      'import type { ProgramImage } from "@impower/sparkdown/src/program/ProgramImages";',
      'import { NullValue } from "@impower/sparkdown/src/runtime/Value";',
      'import type { Vm } from "@impower/sparkdown/src/vm";',
      'import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";',
    ].join("\n");
    expect(internalsImportedBy(text)).toEqual([
      "program/ProgramStory",
      "program/ProgramImages",
      "runtime/Value",
    ]);
  });
});
