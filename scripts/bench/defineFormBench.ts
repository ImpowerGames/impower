import { getHeapStatistics } from "node:v8";
import { SparkdownCompiler } from "../../packages/sparkdown/src/compiler/classes/SparkdownCompiler";
import { defineFormScript, defineKeystrokeScript } from "./define-form-fixture.mjs";

const { form, count, prelude, edits, scenes } = JSON.parse(process.argv[2]!) as {
  form: string;
  count: number;
  prelude: boolean;
  edits: number;
  scenes: number;
};
const uri = "file:///bench/main.sd";
const keystroke = edits > 0 ? defineKeystrokeScript(form, count, scenes) : null;
const text = keystroke ? keystroke.text : defineFormScript(form, count);
const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};
const started = performance.now();
const cpuStarted = process.cpuUsage();
const compiler = new SparkdownCompiler();
compiler.configure({
  useBuiltinsPrelude: prelude,
  files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
} as never);
let program = quiet(() => compiler.compile({ textDocument: { uri } } as never).program);
const cpu = process.cpuUsage(cpuStarted);
const elapsed = performance.now() - started;
const LETTERS = "abcdfghijklmnopqstuvwxyz";
let editCpu = 0;
let editWall = 0;
if (keystroke) {
  for (let i = 0; i < edits; i += 1) {
    const { line, character } = keystroke.edits[i % keystroke.edits.length]!;
    const editStarted = performance.now();
    const editCpuStarted = process.cpuUsage();
    compiler.updateDocument({
      textDocument: { uri, version: i + 2 },
      contentChanges: [
        { range: { start: { line, character }, end: { line, character: character + 1 } }, text: LETTERS[i % LETTERS.length] },
      ],
    } as never);
    program = quiet(() => compiler.compile({ textDocument: { uri } } as never).program);
    const used = process.cpuUsage(editCpuStarted);
    editCpu += (used.user + used.system) / 1000;
    editWall += performance.now() - editStarted;
  }
}
const errors = Object.values(program.diagnostics ?? {})
  .flat()
  .filter((diagnostic) => diagnostic.severity === 1)
  .map((diagnostic) => (typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value));
const heap = getHeapStatistics();
console.log(
  JSON.stringify({
    form,
    ms: Math.round(elapsed),
    cpuMs: keystroke ? Math.round((editCpu / edits) * 10) / 10 : Math.round((cpu.user + cpu.system) / 1000),
    editWallMs: keystroke ? Math.round((editWall / edits) * 10) / 10 : undefined,
    heapMB: Math.round(heap.total_heap_size / 2 ** 20),
    rssMB: Math.round(process.resourceUsage().maxRSS / 1024),
    errors,
  }),
);
