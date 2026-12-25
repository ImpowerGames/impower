import manifest from "../../vendor/luau-analysis/manifest.json" with { type: "json" };

const WASM = manifest.artifacts["backend.wasm"];

export const ANALYSIS_ARTIFACT_PATTERN = /^luau-analysis\.[0-9a-f]+\.(?:wasm|LICENSE\.txt)$/;

export const ANALYSIS_ARTIFACT_STEM = `luau-analysis.${WASM.sha256.slice(0, 16)}`;

export const ANALYSIS_ARTIFACT_NAME = `${ANALYSIS_ARTIFACT_STEM}.wasm`;

export async function compileAnalysisArtifact(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<WebAssembly.Module> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (sha256 !== WASM.sha256) {
    throw new Error(`${ANALYSIS_ARTIFACT_NAME} is not the file this build expects (${bytes.byteLength} of ${WASM.bytes} bytes)`);
  }
  return WebAssembly.compile(bytes);
}
