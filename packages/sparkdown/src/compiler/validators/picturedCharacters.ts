import type { ProjectReadView } from "./contracts";
import { PICTURE_OWNERS } from "./tables/pictureOwners";

export { PICTURE_OWNER_TYPES } from "./tables/pictureOwners";

export const picturedCharacters = (read: ProjectReadView): Set<string> => new Set(read.get(PICTURE_OWNERS, ""));
