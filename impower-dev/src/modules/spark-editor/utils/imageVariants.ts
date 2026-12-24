import { own } from "@impower/sparkdown/src/morph/own";
import { isWritableImageName, stemOf } from "@impower/sparkdown/src/attributes/imageFileName";
import { parseLayerName } from "@impower/sparkdown/src/attributes/parseLayerName";
import { byRasterStackingTopFirst, rasterLayerOfPath } from "@impower/sparkdown/src/attributes/rasterSource";
import type { AttributeVocabulary } from "@impower/sparkdown/src/attributes/types";
import { evaluateAttributeVisibility } from "@impower/sparkdown/src/attributes/visibility";
import { bytesLabel, compareNames, plural } from "./fileListModel";
import {
  AS_IS,
  choicesOf,
  restingOptions,
  type ImageStack,
  type StackMember,
  type StackPicture,
} from "./imageStacks";

export { AS_IS };

export const ALTERNATE = "@";

export type VariantForm = "portrait" | "backdrop";

export type VariantSelection = Readonly<Record<string, string>>;

export interface TesterGroup {
  key: string;
  label: string;
  options: string[];
  default: string;
  switch: boolean;
}

export interface ImageVariant {
  image: string;
  attributes: string[];
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const words = (text: string) => text.replace(/[-_]+/g, " ");

export const optionLabel = (option: string): string =>
  option === AS_IS ? "As is" : capital(words(option));

export const groupLabel = (group: TesterGroup): string =>
  group.key === ALTERNATE ? "Alternate" : capital(words(group.label));

export const pictureFor = (stack: ImageStack, selection: VariantSelection): StackPicture => {
  const picked = selection[ALTERNATE];
  return stack.pictures.find((picture) => (picture.alternate ?? AS_IS) === picked) ?? stack.pictures[0]!;
};

export const testerGroups = (stack: ImageStack, selection: VariantSelection): TesterGroup[] => {
  const groups: TesterGroup[] = [];
  if (stack.pictures.length > 1) {
    groups.push({
      key: ALTERNATE,
      label: "Alternate",
      options: stack.pictures.map((picture) => picture.alternate ?? AS_IS),
      default: stack.pictures[0]!.alternate ?? AS_IS,
      switch: false,
    });
  }
  const offered: TesterGroup[] = [];
  const picture = pictureFor(stack, selection);
  const chosen = Object.fromEntries(
    picture.groups.flatMap((group) => {
      const value = selection[group.name];
      return value !== undefined && value !== AS_IS && group.options.includes(value) ? [[group.name, value]] : [];
    }),
  );
  const restingWithout = (name: string): string | undefined => {
    const { [name]: _own, ...others } = chosen;
    return own(restingOptions(picture.vocabulary!, others), name);
  };
  for (const group of picture.groups) {
    const offeredGroup = picture.vocabulary ? { ...group, default: restingWithout(group.name) } : group;
    const resting = offeredGroup.default ?? (group.switch ? "off" : AS_IS);
    const options = choicesOf(offeredGroup);
    if (options.length > 1) {
      offered.push({ key: group.name, label: group.name, options, default: resting, switch: group.switch });
    }
  }
  if (stack.kind === "files") {
    offered.sort((a, b) => a.key.localeCompare(b.key));
  }
  offered.sort((a, b) => Number(a.switch) - Number(b.switch));
  return [...groups, ...offered];
};

export const chosenIn = (group: TesterGroup, selection: VariantSelection): string => {
  const value = selection[group.key];
  return value !== undefined && group.options.includes(value) ? value : group.default;
};

export const changedGroups = (stack: ImageStack, selection: VariantSelection): ReadonlySet<string> => {
  const groups = testerGroups(stack, selection);
  const vocabulary = pictureFor(stack, selection).vocabulary;
  const moved = (group: TesterGroup) => chosenIn(group, selection) !== group.default;
  if (!vocabulary) {
    return new Set(groups.filter(moved).map((group) => group.key));
  }
  const needed = neededGroups(vocabulary, groups.filter((group) => group.key !== ALTERNATE), selection);
  return new Set(
    groups.filter((group) => (group.key === ALTERNATE ? moved(group) : needed.has(group.key))).map((group) => group.key),
  );
};

const shownBy = (vocabulary: AttributeVocabulary, chosen: Readonly<Record<string, string>>): string => {
  const { visible } = evaluateAttributeVisibility(vocabulary, { ...chosen });
  return vocabulary.layers.map((layer) => (visible[layer.key] ? "1" : "0")).join("");
};

const neededGroups = (
  vocabulary: AttributeVocabulary,
  groups: readonly TesterGroup[],
  selection: VariantSelection,
): Set<string> => {
  let chosen: Record<string, string> = Object.fromEntries(
    groups.flatMap((group) => {
      const value = selection[group.key];
      return value !== undefined && value !== AS_IS && group.options.includes(value) ? [[group.key, value]] : [];
    }),
  );
  const wanted = shownBy(vocabulary, chosen);
  for (const group of groups) {
    if (!Object.hasOwn(chosen, group.key)) {
      continue;
    }
    const { [group.key]: _dropped, ...rest } = chosen;
    if (shownBy(vocabulary, rest) === wanted) {
      chosen = rest;
    }
  }
  return new Set(Object.keys(chosen));
};

export const variantOf = (stack: ImageStack, selection: VariantSelection): ImageVariant => {
  const picture = pictureFor(stack, selection);
  const image =
    stack.kind === "files" && picture.alternate !== null ? `${stack.name}@${picture.alternate}` : stack.name;
  const accepting = (option: string) =>
    picture.groups.filter((group) => group.options.includes(option)).length;
  const named = new Set(picture.groups.map((group) => group.name));
  const groups = testerGroups(stack, selection).filter((group) => group.key !== ALTERNATE);
  const needed = picture.vocabulary ? neededGroups(picture.vocabulary, groups, selection) : undefined;
  const attributes = groups
    .flatMap((group) => {
      const value = chosenIn(group, selection);
      if (needed ? !needed.has(group.key) : value === group.default) {
        return [];
      }
      if (group.switch) {
        return [value === "on" ? group.key : `${group.key}.off`];
      }
      const bare = accepting(value) === 1 && !named.has(value) && value !== "on" && value !== "off";
      return [bare ? value : `${group.key}.${value}`];
    });
  return { image, attributes };
};

export const referenceOf = (variant: ImageVariant, form: VariantForm): string => {
  const name = [variant.image, ...variant.attributes].join(":");
  return form === "backdrop" ? `[[show backdrop ${name}]]` : `[[${name}]]`;
};

export const writableReferenceOf = (variant: ImageVariant, form: VariantForm): string | null =>
  isWritableImageName(variant.image) ? referenceOf(variant, form) : null;

const SHOWN_AS_BACKDROP =/\[\[\s*show\s+backdrop\b/;

export const defaultForm = ({
  kinds,
  lines,
  pixels,
}: {
  kinds: readonly string[];
  lines: readonly string[];
  pixels?: { width: number; height: number } | null;
}): VariantForm => {
  if (kinds.includes("portrait") !== kinds.includes("backdrop")) {
    return kinds.includes("portrait") ? "portrait" : "backdrop";
  }
  const backdrops = lines.filter((line) => SHOWN_AS_BACKDROP.test(line)).length;
  const portraits = lines.length - backdrops;
  if (backdrops || portraits) {
    return backdrops >= portraits ? "backdrop" : "portrait";
  }
  return pixels && pixels.height > pixels.width ? "portrait" : "backdrop";
};

const conditionsOf = (layer: string): string[] | null => {
  const parsed = parseLayerName(layer);
  if (parsed.diagnostics.length) {
    return null;
  }
  return parsed.conditions.map((condition) => [condition.group, ...condition.options].join("."));
};

export const fileRole = (stack: ImageStack, member: StackMember): string => {
  if (member.duplicate) {
    return `Asset name collision · also provides ${member.alternate === null ? stack.name : `${stack.name}@${member.alternate}`}`;
  }
  if (member.layer === undefined) {
    if (member.alternate !== null) {
      return `Alternate · ${member.alternate}`;
    }
    return stack.pictures.length > 1 ? "Alternate · plain" : "Base";
  }
  const own = conditionsOf(member.layer);
  const inherited = (stack.kind === "folder" ? (rasterLayerOfPath(member.path)?.folders ?? []) : []).flatMap(
    (folder) => conditionsOf(folder.name) ?? [folder.name],
  );
  const conditions = [...inherited, ...(own ?? [member.layer])];
  const isDefault = parseLayerName(member.layer).default;
  if (stack.kind === "folder" && stack.members[0]?.path === member.path && own?.length === 0 && !inherited.length && !isDefault) {
    return "Base";
  }
  return [
    member.order === undefined ? "Layer" : `Layer ${member.order}`,
    ...(conditions.length ? conditions : ["always shown"]),
    isDefault ? "default" : "",
    member.alternate !== null ? `on ${member.alternate}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
};

export interface FileRow {
  path: string;
  name: string;
  role: string;
  size: number;
}

const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const fileRows = (stack: ImageStack, sizes: Readonly<Record<string, number>>): FileRow[] => {
  const nameOf = (path: string) => (stack.kind === "folder" ? path.slice(stack.folder.length + 1) : leafOf(path));
  return [...stack.members]
    .sort(
      stack.kind === "folder"
        ? (a, b) =>
            byRasterStackingTopFirst(
              { path: a.path, layer: rasterLayerOfPath(a.path)! },
              { path: b.path, layer: rasterLayerOfPath(b.path)! },
            )
        : (a, b) => compareNames(stemOf(a.path), stemOf(b.path)) || compareNames(leafOf(a.path), leafOf(b.path)),
    )
    .map((member) => ({
      path: member.path,
      name: nameOf(member.path),
      role: fileRole(stack, member),
      size: sizes[member.path] ?? 0,
    }));
};

export const filesSummary = (rows: readonly FileRow[]): string =>
  `${plural(rows.length, "file")} · ${bytesLabel(rows.reduce((sum, row) => sum + row.size, 0))}`;
