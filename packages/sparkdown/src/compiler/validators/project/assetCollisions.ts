import { assetCollisionReport } from "../../diagnostics/compilerDiagnostics";
import type { ProjectCheck } from "../contracts";
import { ASSET_COLLISIONS, COLLIDING_NAMES, REFERENCED_COLLISION } from "../inputTables";

export const UNREFERENCED_COLLISIONS: ProjectCheck<string> = {
  name: "asset-collisions",
  keys: (read) => read.get(COLLIDING_NAMES, ""),
  check: (name, read) =>
    read
      .get(ASSET_COLLISIONS, name)
      .filter(({ table }) => !read.get(REFERENCED_COLLISION, `${table}/${name}`))
      .map((collision) => {
        const { uri } = collision.files[0]!;
        return {
          kind: "diagnostic",
          place: { uri },
          from: 0,
          to: 0,
          ...assetCollisionReport(collision, uri),
        };
      }),
};
