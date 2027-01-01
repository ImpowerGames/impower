import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { packageAnalysisArtifact } from "../../scripts/packageAnalysisArtifact";
import { ANALYSIS_ARTIFACT_NAME, compileAnalysisArtifact } from "../../src/analysis-backend/artifact";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { createWorkerAnalysisBackend } from "../../src/analysis-backend/worker-loader";
import { compileWithTypes } from "../../src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { newCompiler, URI } from "../analysis-backend/analysisSession";
import entries from "../../src/typecheck/ProgramTypeChecks.diagnostics.ts";
import { report } from "../../src/compiler/diagnostics/defineDiagnostics.ts";

const VENDOR = fileURLToPath(new URL("../../vendor/luau-analysis/", import.meta.url));
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true });
});

const wasm = () => new Uint8Array(fs.readFileSync(path.join(VENDOR, "backend.wasm")));

describe("the packaged type checker (I-914)", () => {
  it("is copied with its licence under a name of its own content, and replaces an older one", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "analysis-artifact-"));
    directories.push(directory);
    fs.writeFileSync(path.join(directory, "luau-analysis.0123456789abcdef.wasm"), "old");
    fs.writeFileSync(path.join(directory, "sparkdown-language-server.js"), "kept");
    expect(packageAnalysisArtifact(directory)).toBe(ANALYSIS_ARTIFACT_NAME);
    expect(fs.readdirSync(directory).sort()).toEqual([
      ANALYSIS_ARTIFACT_NAME.replace(".wasm", ".LICENSE.txt"),
      ANALYSIS_ARTIFACT_NAME,
      "sparkdown-language-server.js",
    ]);
    const packaged = new Uint8Array(fs.readFileSync(path.join(directory, ANALYSIS_ARTIFACT_NAME)));
    expect(await compileAnalysisArtifact(packaged)).toBeInstanceOf(WebAssembly.Module);
  });

  it("refuses any other bytes, and reads the file again for the next project", async () => {
    const changed = wasm();
    changed[changed.length - 1]! ^= 1;
    const answers = [changed, wasm(), wasm()];
    const readArtifact = vi.fn(async () => answers.shift()!);
    const createWorker = vi.fn((): Worker => {
      throw new Error("no worker here");
    });
    const backend = createWorkerAnalysisBackend({ readArtifact, createWorker });
    await expect(backend.createProject({ mode: "strict" })).rejects.toThrow(`${ANALYSIS_ARTIFACT_NAME} is not the file this build expects`);
    expect(createWorker).not.toHaveBeenCalled();
    await expect(backend.createProject({ mode: "strict" })).rejects.toThrow("no worker here");
    await expect(backend.createProject({ mode: "strict" })).rejects.toThrow("no worker here");
    expect(readArtifact).toHaveBeenCalledTimes(2);
  });
});

describe("a compile that waits for its types (I-914)", () => {
  const SOURCE = '---\ntypecheck: strict\n---\nscene start\n  local n: number = "text"\nend\n';

  it("returns the program with its type warnings, once each, and leaves the compiler's own program alone", async () => {
    const compiler = newCompiler({ [URI]: SOURCE });
    const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });
    try {
      for (let i = 0; i < 2; i++) {
        const { program, types } = await compileWithTypes(compiler, { textDocument: { uri: URI } }, checks);
        expect(types).toBe("checked");
        expect(program.diagnostics?.[URI]?.map(({ message }) => message)).toEqual(["Expected this to be 'number', but got 'string'"]);
      }
      const plain = compiler.compile({ textDocument: { uri: URI } });
      expect(plain.types).toBe("unchecked");
      expect(plain.program.diagnostics?.[URI] ?? []).toEqual([]);
    } finally {
      await checks.dispose();
    }
  }, 240_000);

  it("fails when the compile validated nothing", async () => {
    const compiler = newCompiler({ [URI]: SOURCE });
    compiler.configure({ skipValidation: true });
    const checks = new ProgramTypeChecks(createNodeAnalysisBackend());
    await expect(compileWithTypes(compiler, { textDocument: { uri: URI } }, checks)).rejects.toThrow(
      "The compile did not validate the program, so its types cannot be checked",
    );
  });

  it("fails when the types could not be checked", async () => {
    const compiler = newCompiler({ [URI]: SOURCE });
    const checks = new ProgramTypeChecks({ createProject: () => Promise.reject(new Error("missing file")) });
    await expect(compileWithTypes(compiler, { textDocument: { uri: URI } }, checks)).rejects.toThrow(
      report(entries["unloaded-type-checker"], { failure: "missing file" }).message.value,
    );
  }, 240_000);
});
