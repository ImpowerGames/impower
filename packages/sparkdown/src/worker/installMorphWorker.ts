import { bakeMorphArtifactAsync, MorphBakeTurns } from "../morph/bake";
import { stillMorphArtifact, type MorphBakerAnswer, type MorphBakerRequest } from "../morph/baker";
import { MorphGeometryStore } from "../morph/service";

const TURN_MILLISECONDS = 30;

export interface MorphWorkerScope {
  onmessage: ((event: MessageEvent<MorphBakerRequest>) => void) | null;
  postMessage(answer: MorphBakerAnswer): void;
}

export function installMorphWorker(scope: MorphWorkerScope) {
  const geometry = new MorphGeometryStore();
  const turns = new MorphBakeTurns(TURN_MILLISECONDS);
  const baking = new Map<number, AbortController>();
  scope.onmessage = ({ data }) => {
    const { id } = data;
    if (data.type === "cancel") {
      baking.get(id)?.abort();
      baking.delete(id);
      return;
    }
    const controller = new AbortController();
    baking.set(id, controller);
    bakeMorphArtifactAsync(data.input, { signal: controller.signal, geometry: geometry.for(data.source), turns }).then(
      (artifact) => {
        if (baking.delete(id)) scope.postMessage({ id, artifact: stillMorphArtifact(artifact) });
      },
      (error) => {
        if (baking.delete(id)) scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
      },
    );
  };
}
