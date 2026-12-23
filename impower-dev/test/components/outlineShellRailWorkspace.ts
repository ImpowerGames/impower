import workspace from "../../src/modules/spark-editor/workspace/WorkspaceStore";
import { shellWindow } from "../shellWindow";

export const Workspace = {
  window: shellWindow(() => workspace, {
    openOutlineLocation: async () => {},
    setOutlineSceneCollapsed: () => {},
  }),
};
