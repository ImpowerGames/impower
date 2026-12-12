import { imageOwnerThrough } from "../../utils/getImageOwner";
import type { DerivedTable } from "../contracts";
import { sameStrings } from "../inputTables";

export const PICTURE_OWNER_TYPES = ["image", "layered_image", "filtered_image", "graphic"];

export const IMAGE_OWNER: DerivedTable<string, string | undefined> = {
  name: "imageOwner",
  compute: (picture, read) =>
    imageOwnerThrough(
      {
        isCharacter: (thing) => read.has("character", thing),
        filteredImage: (look) => read.entry("filtered_image", look),
      },
      picture,
    ),
};

export const PICTURE_OWNERS: DerivedTable<"", readonly string[]> = {
  name: "picturedCharacters",
  compute: (_, read) => {
    const owners = new Set<string>();
    for (const type of PICTURE_OWNER_TYPES) {
      for (const picture of read.names(type)) {
        const owner = read.get(IMAGE_OWNER, picture);
        if (owner) {
          owners.add(owner);
        }
      }
    }
    return [...owners].sort();
  },
  equal: sameStrings,
};

export const PICTURED_CHARACTER: DerivedTable<string, boolean> = {
  name: "picturedCharacter",
  compute: (name, read) => read.get(PICTURE_OWNERS, "").includes(name),
};
