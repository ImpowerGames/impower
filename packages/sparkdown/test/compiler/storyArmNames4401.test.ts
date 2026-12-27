import { expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { collectLuauLints } from "../../src/compiler/lint/collectLuauLints";

const URI = "file:///names.sd";

const resolved = (text: string): string[] => {
  const registry = new SparkdownDocumentRegistry(["references"]);
  registry.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const { names, uncertainGlobalUses } = collectLuauLints(registry.tree(URI)!, (from, to) => text.slice(from, to));
  const declared = new Map(names.declarations.map(({ local, from }) => [local, from]));
  const line = (offset: number) => text.slice(0, offset).split("\n").length;
  return names.references
    .filter(({ name }) => name === "v")
    .map(({ from, access, local }) => `${access} at ${line(from)}: ${local ? line(declared.get(local)!) : uncertainGlobalUses.has(from) ? "uncertain" : "global"}`);
};

const BODY = "& print(v)\n& v = 2\n";
const IN_IF = `if true then\n\n${BODY}end\n`;
const IN_ARM = `queue\n|\n${BODY}end\n`;

const SCENES: [name: string, script: (block: string) => string, declaredAt: number | "global"][] = [
  ["below a local", (block) => `scene a\n& local v = 1\n${block}end\n`, 2],
  ["below a parameter", (block) => `scene a(v)\n${block}end\n`, 1],
  ["below two locals and above a third", (block) => `scene a\n& local v = 1\n& local v = 2\n${block}& local v = 3\nend\n`, 3],
  ["in a scene that has no `end`", (block) => `scene a\n& local v = 1\n${block}`, 2],
  ["below a parameter of a scene that has no `end`", (block) => `scene a(v)\n${block}`, 1],
  ["in the first of two scenes that have no `end`", (block) => `scene a\n& local v = 1\n${block}scene b\n& local v = 2\n`, 2],
  ["in the second of two scenes that have no `end`", (block) => `scene a\n& local v = 1\nscene b\n${block}`, "global"],
  ["below a scene", (block) => `scene a\n& local v = 1\nend\nscene b\n${block}end\n`, "global"],
  ["in a scene that stands in another", (block) => `scene a\n& local v = 1\nscene b\n${block}end\nend\n`, "global"],
  ["below a scene that stands in another", (block) => `scene a\n& local v = 1\nscene b\n& local v = 2\nend\n${block}`, "global"],
  ["in a branch, below a local of the scene", (block) => `scene a\n& local v = 1\nbranch b\n${block}end\nend\n`, 3],
  ["in a branch, below a parameter of the scene", (block) => `scene a(v)\nbranch b\n${block}end\nend\n`, 1],
  ["below a branch with its own local", (block) => `scene a\n& local v = 1\nbranch b\n& local v = 2\nend\n${block}end\n`, 2],
  ["below a branch that has no `end`", (block) => `scene a\nbranch b\n& local v = 2\nbranch d\n${block}`, "global"],
  ["in a loop over the name", (block) => `scene a\n& local v = 1\nfor v = 1, 2 do\n${block}end\nend\n`, 3],
  ["below a loop over the name", (block) => `scene a\nfor v = 1, 2 do\nHi.\nend\n${block}end\n`, "global"],
  ["below a function with the parameter", (block) => `scene a\n& local g = function(v) return 1 end\n${block}end\n`, "global"],
  ["below a local at the top level", (block) => `local v = 1\nscene a\n${block}end\n`, "global"],
  ["outside every scene, below a local", (block) => `local v = 1\n${block}`, 1],
];

test.each(SCENES)("a name in an arm %s resolves as in an `if`", (_name, script, declaredAt) => {
  const inIf = resolved(script(IN_IF));
  const [read, write] = inIf.filter((use) => /^(read|write)/.test(use));
  expect([read, write].map((use) => use!.split(": ")[1])).toEqual([String(declaredAt), String(declaredAt)]);
  expect(resolved(script(IN_ARM))).toEqual(inIf);
});
