import { getHeapStatistics } from "node:v8";
import { SparkdownCompiler } from "../../packages/sparkdown/src/compiler/classes/SparkdownCompiler";
import { defineFormScript } from "./define-form-fixture.mjs";

const { form, count, prelude } = JSON.parse(process.argv[2]!) as { form: string; count: number; prelude: boolean };
const uri = "file:///bench/main.sd";
const text = defineFormScript(form, count);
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
const program = quiet(() => compiler.compile({ textDocument: { uri } } as never).program);
const cpu = process.cpuUsage(cpuStarted);
const elapsed = performance.now() - started;
const errors = Object.values(program.diagnostics ?? {})
  .flat()
  .filter((diagnostic) => diagnostic.severity === 1)
  .map((diagnostic) => (typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value));
const heap = getHeapStatistics();
console.log(
  JSON.stringify({
    form,
    ms: Math.round(elapsed),
    cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    heapMB: Math.round(heap.total_heap_size / 2 ** 20),
    rssMB: Math.round(process.resourceUsage().maxRSS / 1024),
    errors,
  }),
);
