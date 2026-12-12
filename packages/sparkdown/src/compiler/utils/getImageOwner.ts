import { getContextEntry } from "./getContextEntry";

export interface ImageOwnerLookups {
  isCharacter(name: string): boolean;
  filteredImage(name: string): any;
}

export const imageOwnerThrough = (lookups: ImageOwnerLookups, name: string | undefined): string | undefined => {
  const seen = new Set<string>();
  let current = name;
  while (current && !seen.has(current)) {
    seen.add(current);
    const at = current.indexOf("@");
    const thing = at > 0 ? current.slice(0, at) : current;
    if (!thing.startsWith("$") && lookups.isCharacter(thing)) {
      return thing;
    }
    const base = lookups.filteredImage(current)?.["image"];
    current = typeof base === "string" ? base : base?.["$name"];
  }
  return undefined;
};

export const getImageOwner = (
  context: { [type: string]: { [name: string]: any } } | undefined,
  name: string | undefined,
): string | undefined =>
  imageOwnerThrough(
    {
      isCharacter: (thing) => Boolean(getContextEntry(context, "character", thing)),
      filteredImage: (look) => getContextEntry(context, "filtered_image", look),
    },
    name,
  );
