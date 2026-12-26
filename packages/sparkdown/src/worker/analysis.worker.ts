import createLuauAnalysis from "../../vendor/luau-analysis/backend.js";
import { handleAnalysisRequest } from "../analysis-backend/runtime.mjs";

let module: WebAssembly.Module | undefined;

const initialize = () =>
  createLuauAnalysis({
    instantiateWasm(imports, receive) {
      if (!module) throw new Error("The analysis worker has no module");
      const instance = new WebAssembly.Instance(module, imports);
      receive(instance, module);
      return instance.exports;
    },
    print() {},
    printErr() {},
  });

self.onmessage = async (event: MessageEvent) => {
  if (event.data.module) {
    module = event.data.module;
    return;
  }
  self.postMessage(await handleAnalysisRequest(event.data, initialize));
};

export default "";
