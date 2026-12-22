import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { REPO_ROOT } from "./corpus/corpusRoot";
import { scanOf } from "./repositoryScan";
import { VM_FOLDER, namesExportedBy, vmModulesNamedIn } from "./vmTies";

const ENTRY_POINT = "packages/sparkdown/src/program/ProgramVmBackend.ts";

const FORMER_FOLDER = "packages/sparkdown/src/runtime";

const NOT_SOURCE = new Set(["node_modules", "test", "scripts", "dist", "out"]);

const productSourcesOf = (repo: string): string[] => {
  const under = (folder: string): string[] =>
    readdirSync(join(repo, folder), { withFileTypes: true }).flatMap((entry) => {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const passed = entry.name.startsWith(".") || NOT_SOURCE.has(entry.name) || `${path}/` === VM_FOLDER;
        return passed ? [] : under(path);
      }
      return folder && /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
    });
  return under("");
};

const breaksIn = (repo: string): string[] => [
  ...(existsSync(join(repo, FORMER_FOLDER)) ? [`${FORMER_FOLDER} exists`] : []),
  ...productSourcesOf(repo)
    .filter((path) => path !== ENTRY_POINT)
    .flatMap((path) => vmModulesNamedIn(repo, path).map((module) => `${path} -> ${module}`)),
];

describe("the boundary of the TypeScript VM", () => {
  test("no product source outside its folder reaches one of its modules, except the default backend", { timeout: 120_000 }, () => {
    const sources = productSourcesOf(REPO_ROOT);
    const unscanned = [
      "packages/spark-engine/src/",
      "packages/spark-web-player/src/",
      "packages/sparkdown/src/compiler/",
      "impower-dev/src/",
      "vscode-sparkdown/src/",
    ].filter((folder) => !sources.some((path) => path.startsWith(folder)));
    expect(unscanned).toEqual([]);
    expect(breaksIn(REPO_ROOT)).toEqual([]);
  });

  test("the default backend reaches only the VM's adapter and passes on none of its modules", () => {
    expect(vmModulesNamedIn(REPO_ROOT, ENTRY_POINT)).toEqual([`${VM_FOLDER}storyVm/StoryVm.ts`]);
    expect(namesExportedBy(REPO_ROOT, ENTRY_POINT)).toEqual(["ProgramVmBackend", "STORY_VM_BACKEND"]);
  });

  test("the legacy story interface is gone", () => {
    expect(existsSync(join(REPO_ROOT, VM_FOLDER, "StoryEngine.ts"))).toBe(false);
  });
});

describe("the scan the boundary is held to", () => {
  const STORY = `${VM_FOLDER}ProgramStory.ts`;
  const ENGINE = "packages/spark-engine/src/game/Probe.ts";
  const ENGINE_RELATIVE = "packages/spark-engine/src/game/Relative.ts";
  const COMPILER = "packages/sparkdown/src/compiler/Probe.ts";
  const PACKAGE = "@impower/sparkdown/src/ts-vm/ProgramStory";

  const breaksOf = (files: Record<string, string>): string[] =>
    scanOf("vm-boundary-", { [STORY]: "export class ProgramStory {}\n", ...files }, breaksIn);

  const FORMS: readonly [form: string, written: (at: string) => string][] = [
    ["a static import", (at) => `import { ProgramStory } from "${at}";\nnew ProgramStory();\n`],
    ["a default import", (at) => `import story from "${at}";\nstory;\n`],
    ["a namespace import", (at) => `import * as story from "${at}";\nstory;\n`],
    ["an import for its effects", (at) => `import "${at}";\n`],
    ["an import of no names", (at) => `import {} from "${at}";\n`],
    ["a type-only import", (at) => `import type { ProgramStory } from "${at}";\nexport let story: ProgramStory;\n`],
    ["an inline type import", (at) => `import { type ProgramStory } from "${at}";\nexport let story: ProgramStory;\n`],
    ["an import type", (at) => `export let story: import("${at}").ProgramStory;\n`],
    ["a typeof import type", (at) => `export let story: typeof import("${at}");\n`],
    ["a dynamic import", (at) => `export const load = () => import("${at}");\n`],
    ["a dynamic import in a template", (at) => `export const load = () => import(\`${at}\`);\n`],
    ["a dynamic import a template completes", (at) => `export const load = (end: string) => import(\`${at}\${end}\`);\n`],
    ["a dynamic import a condition chooses", (at) => `export const load = (a: boolean) => import(a ? "${at}" : "./other");\n`],
    ["a named re-export", (at) => `export { ProgramStory } from "${at}";\n`],
    ["a type re-export", (at) => `export type { ProgramStory } from "${at}";\n`],
    ["a re-export of everything", (at) => `export * from "${at}";\n`],
    ["a namespace re-export", (at) => `export * as story from "${at}";\n`],
    ["a require", (at) => `const { ProgramStory } = require("${at}");\nnew ProgramStory();\n`],
    ["an import by require", (at) => `import story = require("${at}");\nstory;\n`],
    ["a module named by a constant", (at) => `const at = "${at}";\nexport const load = () => import(at);\n`],
    ["a worker's URL", (at) => `new Worker(new URL("${at}", import.meta.url));\n`],
    ["a module augmentation", (at) => `declare module "${at}" {\n  interface ProgramStory { probe: 1 }\n}\n`],
    ["a TypeScript extension", (at) => `import { ProgramStory } from "${at}.ts";\nnew ProgramStory();\n`],
    ["a JavaScript extension", (at) => `import { ProgramStory } from "${at}.js";\nnew ProgramStory();\n`],
  ];

  test.each(FORMS)("finds %s, by package name and by relative path", (_form, written) => {
    expect(
      breaksOf({
        [ENGINE]: written(PACKAGE),
        [ENGINE_RELATIVE]: written("../../../sparkdown/src/ts-vm/ProgramStory"),
        [COMPILER]: written("../ts-vm/ProgramStory"),
      }),
    ).toEqual([`${ENGINE} -> ${STORY}`, `${ENGINE_RELATIVE} -> ${STORY}`, `${COMPILER} -> ${STORY}`]);
  });

  test("finds a referenced file, the folder itself, a nested module, a prefixed path, a winding one and an installed one", () => {
    expect(
      breaksOf({
        "packages/a/src/folder.ts": 'import "@impower/sparkdown/src/ts-vm";\n',
        "packages/a/src/installed.ts": 'import "../../../node_modules/@impower/sparkdown/src/ts-vm/ProgramStory";\n',
        "packages/a/src/nested.ts": 'import "@impower/sparkdown/src/ts-vm/storyVm/StoryVm";\n',
        "packages/a/src/prefixed.ts": 'export const load = (root: string) => import(`${root}/sparkdown/src/ts-vm/ProgramStory`);\n',
        "packages/a/src/reference.ts": '/// <reference path="../../sparkdown/src/ts-vm/ProgramStory.ts" />\n',
        "packages/a/src/winding.ts": 'import "@impower/sparkdown/src/program/../ts-vm/ProgramStory";\n',
      }),
    ).toEqual([
      "packages/a/src/folder.ts -> packages/sparkdown/src/ts-vm",
      "packages/a/src/installed.ts -> node_modules/@impower/sparkdown/src/ts-vm/ProgramStory",
      "packages/a/src/nested.ts -> packages/sparkdown/src/ts-vm/storyVm/StoryVm",
      "packages/a/src/prefixed.ts -> packages/a/src/sparkdown/src/ts-vm/ProgramStory",
      `packages/a/src/reference.ts -> ${STORY}`,
      `packages/a/src/winding.ts -> ${STORY}`,
    ]);
  });

  test("finds one in any product folder and any kind of source file", () => {
    const paths = [
      "impower-dev/build.ts",
      "impower-dev/src/view.tsx",
      "packages/a/src/worker.mjs",
      "packages/sparkdown/src/program/Other.ts",
      "vscode-sparkdown/webviews/game/view.js",
    ];
    expect(breaksOf(Object.fromEntries(paths.map((path) => [path, `import "${PACKAGE}";\n`])))).toEqual(
      paths.map((path) => `${path} -> ${STORY}`),
    );
  });

  test("finds a product source that goes through a test helper", () => {
    expect(
      breaksOf({
        "packages/sparkdown/test/helper.ts": 'export * from "../src/ts-vm/ProgramStory";\n',
        [ENGINE]: 'import { ProgramStory } from "@impower/sparkdown/test/helper";\nnew ProgramStory();\n',
      }),
    ).toEqual([`${ENGINE} -> packages/sparkdown/test/helper.ts`]);
  });

  test("finds the VM's former folder", () => {
    expect(breaksOf({ [`${FORMER_FOLDER}/Value.ts`]: "export {};\n" })).toEqual([`${FORMER_FOLDER} exists`]);
  });

  test("names what the entry point passes on", () => {
    const passed = scanOf(
      "vm-boundary-",
      {
        [STORY]: "export class ProgramStory {}\n",
        [ENTRY_POINT]:
          'import { ProgramStory } from "../ts-vm/ProgramStory";\nexport { ProgramStory };\nexport * from "../ts-vm/ProgramStory";\n',
      },
      (repo) => namesExportedBy(repo, ENTRY_POINT),
    );
    expect(passed).toEqual([`* from ${STORY}`, "ProgramStory"]);
  });

  test("passes the VM's own modules, the entry point, the surface, tests and a folder of the same name elsewhere", () => {
    expect(
      breaksOf({
        [`${VM_FOLDER}StoryVm.ts`]: 'import "./ProgramStory";\n',
        [ENTRY_POINT]:
          'import { ProgramStory } from "../ts-vm/ProgramStory";\nexport const backend = new ProgramStory();\n',
        [ENGINE]:
          'import type { Vm } from "@impower/sparkdown/src/vm";\nimport "@impower/sparkdown/src/program/ProgramVmBackend";\nimport "./ts-vm/local";\nexport let vm: Vm;\n',
        "packages/a/test/story.test.ts": `import "${PACKAGE}";\n`,
      }),
    ).toEqual([]);
  });
});
