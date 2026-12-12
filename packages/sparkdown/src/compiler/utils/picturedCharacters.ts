import type { ProjectReadView } from "../validators/contracts";
import { PICTURE_OWNERS } from "../validators/tables/pictureOwners";

export { PICTURE_OWNER_TYPES } from "../validators/tables/pictureOwners";

export const picturedCharacters = (read: ProjectReadView): Set<string> => new Set(read.get(PICTURE_OWNERS, ""));
