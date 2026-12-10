const NAME_LIMIT = 72;
const HASH_DIGITS = 8;

const kebab = (text: string): string =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Za-z])([0-9])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const hashOf = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(HASH_DIGITS, "0");
};

export const areaOfTestFile = (path: string): string =>
  kebab(path.replace(/^.*[/\\]/, "").replace(/\.(test|spec)\.[a-z]+$/, ""));

export const titlesShareCaseName = (title: string, other: string): boolean => kebab(title) === kebab(other);

export const caseNameOfTest = (title: string, ordinal: number, sharedBy: string | null = null): string => {
  const whole = kebab(title);
  const kept = NAME_LIMIT - HASH_DIGITS - 1;
  const name =
    whole.length > 0 && whole.length <= NAME_LIMIT && sharedBy === null
      ? whole
      : `${whole.slice(0, kept).replace(/-+$/, "")}${whole.length > 0 ? "-" : "case-"}${hashOf(sharedBy ?? title)}`;
  return ordinal > 1 ? `${name}-${ordinal}` : name;
};
