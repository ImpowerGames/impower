import { installMorphWorker } from "./installMorphWorker";

installMorphWorker(self as unknown as DedicatedWorkerGlobalScope);

export default "";
