import { Port2MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port2MessageConnection";
import { ANALYSIS_ARTIFACT_NAME } from "../analysis-backend/artifact";
import { createWorkerAnalysisBackend } from "../analysis-backend/worker-loader";
import { ReadAnalysisArtifactMessage } from "../typecheck/typecheckMessages";
import ANALYSIS_INLINE_WORKER_STRING from "./analysis.worker";
import { installSparkdownWorker } from "./installSparkdownWorker";

const connection = new Port2MessageConnection((message: any, transfer) =>
  self.postMessage(message, { transfer }),
);
connection.listen();

let analysisWorkerUrl: string | undefined;

installSparkdownWorker(connection, {
  typeAnalysis: {
    backend: createWorkerAnalysisBackend({
      createWorker() {
        analysisWorkerUrl ??= URL.createObjectURL(
          new Blob([ANALYSIS_INLINE_WORKER_STRING], { type: "text/javascript" }),
        );
        return new Worker(analysisWorkerUrl);
      },
      async readArtifact() {
        const { bytes } = await connection.sendRequest(ReadAnalysisArtifactMessage, {
          name: ANALYSIS_ARTIFACT_NAME,
        });
        return bytes;
      },
    }),
  },
});

export default "";
