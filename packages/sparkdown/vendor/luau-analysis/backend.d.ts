import type { AnalysisModule } from "../../src/analysis-backend/runtime.mjs";

export default function createLuauAnalysis(options: {
  instantiateWasm?(
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): object;
  print?(text: string): void;
  printErr?(text: string): void;
}): Promise<AnalysisModule>;
