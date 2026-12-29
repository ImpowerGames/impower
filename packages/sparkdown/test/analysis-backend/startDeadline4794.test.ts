import fs from "node:fs";
import { setImmediate as nextTurn } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnalysisBackend } from "../../src/analysis-backend/contract";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { createWorkerAnalysisBackend } from "../../src/analysis-backend/worker-loader";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { HeldAnalysis } from "../typecheck/heldAnalysis";
import { newCompiler, URI } from "./analysisSession";

const LIMIT = 240_000;
const SOURCE = '---\ntypecheck: strict\n---\nscene start\n  local n: number = "text"\nend\n';
const NEVER_ANSWERS = new URL("data:text/javascript,setInterval(() => {}, 1000)");
const live: ProgramTypeChecks[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(live.splice(0).map((checks) => checks.dispose()));
});

const holdTime = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await nextTurn();
}

function startOf(backend: AnalysisBackend) {
  const start: { ended?: string } = {};
  backend.createProject({ mode: "strict" }).then(
    () => (start.ended = "started"),
    (error: Error) => (start.ended = error.message),
  );
  return start;
}

async function expectLimit(start: { ended?: string }, limitMs: number): Promise<void> {
  await until(() => vi.getTimerCount() === 1);
  await vi.advanceTimersByTimeAsync(limitMs - 1);
  expect(vi.getTimerCount()).toBe(1);
  expect(start.ended).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  await until(() => start.ended !== undefined);
  expect(start.ended).toBe("Analysis initialization failed (deadline): ");
}

describe("the time a type checker has to start (I-4794)", () => {
  it("lets a check wait for a start that takes 59 seconds", async () => {
    const held = new HeldAnalysis();
    const checks = new ProgramTypeChecks(held.backend);
    live.push(checks);
    const compiler = newCompiler({ [URI]: SOURCE });
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    holdTime();
    held.hold("initialize");
    const checking = checks.check(compiler.validation.typeCheckRequest(program)!);
    await until(() => held.count("initialize") === 1);
    await vi.advanceTimersByTimeAsync(59_000);
    held.release();
    const outcome = await checking;
    expect("diagnostics" in outcome && outcome.diagnostics[URI]?.map(({ message }) => message)).toEqual([
      "Expected this to be 'number', but got 'string'",
    ]);
    expect(outcome.status).toBe("checked");
  }, LIMIT);

  it("ends a start in Node after 60 seconds", async () => {
    holdTime();
    await expectLimit(startOf(createNodeAnalysisBackend(NEVER_ANSWERS)), 60_000);
  }, LIMIT);

  it("ends a start in an editor after 10 seconds", async () => {
    holdTime();
    const readArtifact = async () => new Uint8Array(fs.readFileSync(new URL("../../vendor/luau-analysis/backend.wasm", import.meta.url)));
    const createWorker = () => ({ postMessage() {}, terminate() {} }) as unknown as Worker;
    await expectLimit(startOf(createWorkerAnalysisBackend({ readArtifact, createWorker })), 10_000);
  }, LIMIT);
});
