import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANALYSIS_ARTIFACT_NAME,
  ANALYSIS_ARTIFACT_PATTERN,
  ANALYSIS_ARTIFACT_STEM,
} from "../src/analysis-backend/artifact.ts";
import manifest from "../vendor/luau-analysis/manifest.json" with { type: "json" };

const VENDOR = fileURLToPath(new URL("../vendor/luau-analysis/", import.meta.url));

export function removeStaleAnalysisArtifacts(directory: string): void {
  if (!fs.existsSync(directory)) return;
  for (const name of fs.readdirSync(directory)) {
    if (ANALYSIS_ARTIFACT_PATTERN.test(name) && !name.startsWith(ANALYSIS_ARTIFACT_STEM)) {
      fs.rmSync(path.join(directory, name));
    }
  }
}

export function packageAnalysisArtifact(directory: string): string {
  const read = (name: keyof typeof manifest.artifacts) => {
    const bytes = fs.readFileSync(path.join(VENDOR, name));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== manifest.artifacts[name].sha256) {
      throw new Error(`${name} does not match vendor/luau-analysis/manifest.json`);
    }
    return bytes;
  };
  read("backend.js");
  const wasm = read("backend.wasm");
  const license = read("LICENSE.txt");
  fs.mkdirSync(directory, { recursive: true });
  removeStaleAnalysisArtifacts(directory);
  fs.writeFileSync(path.join(directory, ANALYSIS_ARTIFACT_NAME), wasm);
  fs.writeFileSync(path.join(directory, `${ANALYSIS_ARTIFACT_STEM}.LICENSE.txt`), license);
  return ANALYSIS_ARTIFACT_NAME;
}
