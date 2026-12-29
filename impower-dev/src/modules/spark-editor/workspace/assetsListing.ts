import {
  ASSET_TYPES,
  assetTypeOf,
  assetTypeSpec,
  isLinkPath,
  type AssetEndings,
  type AssetType,
} from "../utils/assetTypes";
import {
  compareNames,
  parseSort,
  plural,
  sortEntries,
  sortKey,
  UNREACHED,
  type ListEntry,
  type SortField,
} from "../utils/fileListModel";
import { ASSETS_HOME } from "@impower/spark-editor-protocol/src/utils/assetFolders";
import { isScriptPath } from "../utils/scriptFiles";
import { hasUnreadLuauExtension } from "@impower/sparkdown/src/program/luauExtensions";
import { rasterLayerOfPath } from "@impower/sparkdown/src/attributes/rasterSource";
import { imageStacks, isStacked, portraitOfFolder, stackFolderOf, type ImageStack } from "../utils/imageStacks";
import { storyPlace, usesOf, type AssetUsage } from "./assetUsage";
import { INTO_ITSELF, isInside, joinPath, nameOf, outermost, parentOf } from "./scriptsListing";

export interface AssetFacts {
  modified: number;
  size: number;
  src?: string;
  address?: string;
}

export interface AssetPaths {
  files: Readonly<Record<string, unknown>>;
  folders: readonly string[];
}

export interface AssetListing extends AssetPaths {
  projectId?: string;
  files: Record<string, AssetFacts>;
  folders: string[];
}

export interface AssetPicture {
  path: string;
  paths?: string[];
}

export interface AssetRow extends ListEntry {
  type: AssetType;
  link?: boolean;
  holdings?: string;
  location?: string;
  paths?: string[];
  variantCount?: number;
  covers?: AssetPicture[];
  folderStack?: true;
}

export const pictureKey = (listing: AssetListing, paths: readonly string[]): string =>
  paths.map((path) => `${path} ${listing.files[path]?.src ?? ""}`).join("\n");

export const folderStackReason = (name: string): string =>
  `${name} is made of the numbered files in its folder. Rename or move the folder ${name} instead.`;

export interface AssetLevel {
  type: AssetType;
  root: string;
  folder: string;
  rows: AssetRow[];
  files: number;
  empty: boolean;
  none: boolean;
}

export interface AssetGroup {
  type: AssetType;
  title: string;
  rows: AssetRow[];
}

export const DEFAULT_ASSETS_HOME = ASSETS_HOME;

export const ASSET_SORT_FIELDS: readonly SortField[] = ["name", "modified", "size", "uses", "story"];

const COUNTED_FIELDS: readonly SortField[] = ["uses", "story"];

export const countsUses = (sort: unknown): boolean => COUNTED_FIELDS.includes(parseSort(sort).field);

const sortOf = (sort: unknown, usage: AssetUsage | null | undefined): unknown =>
  !usage && countsUses(sort) ? "name-asc" : sort;

const withUsage = (
  listing: AssetListing,
  rows: AssetRow[],
  usage: AssetUsage | null | undefined,
): AssetRow[] => {
  if (!usage) {
    return rows;
  }
  const place = storyPlace(usage);
  const files = Object.keys(listing.files);
  return rows.map((row) => {
    const paths = row.kind === "folder" ? files.filter((path) => isInside(path, row.path)) : (row.paths ?? [row.path]);
    const uses = usesOf(usage, paths);
    return { ...row, uses: uses.length, position: place(uses) };
  });
};

export const assetSort = (value: unknown): string => {
  const parsed = parseSort(value);
  return sortKey(
    ASSET_SORT_FIELDS.includes(parsed.field) ? parsed : { field: "name", direction: "asc" },
  );
};

const allFolders = (listing: AssetPaths): string[] => {
  const result = new Set<string>();
  for (const start of [...listing.folders, ...Object.keys(listing.files).map(parentOf)]) {
    for (let folder = start; folder; folder = parentOf(folder)) {
      result.add(folder);
    }
  }
  return [...result];
};

export const assetHomes = (listing: AssetPaths): string[] => {
  const found = allFolders(listing)
    .filter((folder) => !folder.includes("/") && folder.toLowerCase() === "assets")
    .sort();
  return found.length ? found : [DEFAULT_ASSETS_HOME];
};

export const listsAsset = (path: string, homes: readonly string[]): boolean =>
  (homes.some((home) => isInside(path, home) && path !== home) || hasUnreadLuauExtension(path)) &&
  !nameOf(path).startsWith(".") &&
  !isScriptPath(path);

export const assetsPageLists = (path: string, folders: readonly string[]): boolean =>
  listsAsset(path, assetHomes({ files: { [path]: true }, folders }));

export const assetsHome = (listing: AssetPaths): string => assetHomes(listing)[0]!;

const homeOf = (path: string, homes: readonly string[]): string | undefined =>
  homes.find((home) => isInside(path, home) && path !== home);

export const typeFolder = (
  listing: AssetPaths,
  type: AssetType,
): string => {
  const home = assetsHome(listing);
  const wanted = assetTypeSpec(type).folder;
  const inHome = allFolders(listing)
    .filter((folder) => parentOf(folder) === home)
    .map(nameOf);
  return joinPath(
    home,
    inHome.find((name) => name.toLowerCase() === wanted.toLowerCase()) ?? wanted,
  );
};

export const assetName = (path: string): string => {
  const name = nameOf(path);
  const dot = name.indexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};

export const assetFiles = (listing: AssetPaths): string[] => {
  const homes = assetHomes(listing);
  return Object.keys(listing.files).filter(
    (path) => homeOf(path, homes) !== undefined || hasUnreadLuauExtension(path),
  );
};

const knownFolders = (listing: AssetListing, homes: readonly string[]): string[] => {
  const result = new Set(listing.folders.filter((folder) => homeOf(folder, homes) !== undefined));
  for (const path of assetFiles(listing).filter((file) => homeOf(file, homes) !== undefined)) {
    for (let folder = parentOf(path); folder && !homes.includes(folder); folder = parentOf(folder)) {
      result.add(folder);
    }
  }
  return [...result].sort();
};

export const foldersUnder = (listing: AssetListing, root: string): string[] =>
  [root, ...knownFolders(listing, assetHomes(listing)).filter((folder) => isInside(folder, root) && folder !== root)];

export const assetTrail = (
  listing: AssetPaths,
  root: string,
  folder: string,
): { crumbs: { name: string; path: string }[]; parent: string } => {
  if (folder === root) {
    return { crumbs: [], parent: root };
  }
  const homes = assetHomes(listing);
  const base = isInside(folder, root) ? root : (homeOf(folder, homes) ?? root);
  const parts = folder.slice(base.length + 1).split("/");
  const up = parentOf(folder);
  return {
    crumbs: parts.map((name, i) => ({ name, path: joinPath(base, parts.slice(0, i + 1).join("/")) })),
    parent: homes.includes(up) && !isInside(up, root) ? root : up,
  };
};

const typeOf = (listing: AssetListing, path: string, endings: AssetEndings): AssetType =>
  assetTypeOf(path, endings, listing.files[path]?.address);

const fileRow = (
  listing: AssetListing,
  path: string,
  type: AssetType,
  location?: string,
): AssetRow => {
  const facts = listing.files[path]!;
  return {
    kind: "file",
    path,
    name: assetName(path),
    modified: facts.modified,
    size: facts.size,
    uses: 0,
    position: UNREACHED,
    type,
    link: isLinkPath(path) || undefined,
    location,
  };
};

const stackedRows = (
  listing: AssetListing,
  paths: readonly string[],
  type: AssetType,
  locate: (path: string) => string | undefined,
): AssetRow[] => {
  if (type !== "image") {
    return paths.map((path) => fileRow(listing, path, type, locate(path)));
  }
  return imageStacks(paths).map((stack) => {
    const row = fileRow(listing, stack.cover, type, locate(stack.cover));
    if (!isStacked(stack)) {
      return row;
    }
    const facts = stack.paths.map((path) => listing.files[path]!);
    return {
      ...row,
      name: stack.name,
      modified: Math.max(...facts.map((fact) => fact.modified)),
      size: facts.reduce((sum, fact) => sum + fact.size, 0),
      paths: stack.paths,
      ...(stack.variantCount > 1 ? { variantCount: stack.variantCount } : {}),
      ...(stack.kind === "folder" ? { folderStack: true as const } : {}),
    };
  });
};

export const FOLDER_COVERS = 4;

const isDirect = (stack: ImageStack, folder: string): boolean =>
  stack.folder === folder || (stack.kind === "folder" && parentOf(stack.folder) === folder);

const byStackName = (a: ImageStack, b: ImageStack): number =>
  compareNames(a.name, b.name) || compareNames(a.cover, b.cover);

const folderCovers = (folder: string, stacks: readonly ImageStack[]): AssetPicture[] => {
  const direct = stacks.filter((stack) => isDirect(stack, folder)).sort(byStackName);
  const deeper = stacks.filter((stack) => !isDirect(stack, folder)).sort(byStackName);
  return [...direct, ...deeper].slice(0, FOLDER_COVERS)
    .map((stack) => (isStacked(stack) ? { path: stack.cover, paths: stack.paths } : { path: stack.cover }));
};

const byFolderName = (a: string, b: string): number =>
  compareNames(nameOf(a), nameOf(b)) || compareNames(a, b);

const placeOf = (root: string, path: string, type: AssetType): string => {
  const folder = parentOf(path);
  if (folder === root) {
    return assetTypeSpec(type).title;
  }
  return isInside(folder, root) ? folder.slice(root.length + 1) : folder;
};

export interface AssetLevelOptions {
  listing: AssetListing;
  type: AssetType;
  folder?: string;
  sort: unknown;
  endings: AssetEndings;
  usage?: AssetUsage | null;
}

export const assetLevel = ({
  listing,
  type,
  folder,
  sort,
  endings,
  usage,
}: AssetLevelOptions): AssetLevel => {
  const homes = assetHomes(listing);
  const root = typeFolder(listing, type);
  const files = assetFiles(listing);
  const ofType = files.filter((path) => typeOf(listing, path, endings) === type);
  const folders = knownFolders(listing, homes);
  const typeRoots = ASSET_TYPES.map((spec) => typeFolder(listing, spec.type));
  const holds = (at: string) => ofType.some((path) => isInside(path, at));
  const empty = (at: string) => !files.some((path) => isInside(path, at));
  const outside = (at: string) => !isInside(at, root);
  const shown = (at: string) => !outside(at) || holds(at) || empty(at);
  const reachable = (at: string): boolean =>
    folders.includes(at) &&
    (!outside(at) ||
      (!typeRoots.some((typeRoot) => isInside(at, typeRoot)) && (holds(at) || empty(at))));
  const at = folder && folder !== root && reachable(folder) ? folder : root;
  const atRoot = at === root;

  const layerFolderOf = (path: string): string | undefined => {
    const portrait = type === "image" ? portraitOfFolder(path) : undefined;
    return portrait !== undefined && ofType.some((p) => isInside(p, path) && stackFolderOf(p) === portrait)
      ? portrait
      : undefined;
  };

  const folderRow = (path: string): AssetRow => {
    const inside = ofType.filter((p) => isInside(p, path));
    const layered = layerFolderOf(path) !== undefined;
    const stacks = type === "image" && !layered ? imageStacks(inside) : [];
    const things = type === "image" && !layered ? stacks.length : inside.length;
    const subfolders = folders.filter(
      (f) =>
        parentOf(f) === path &&
        shown(f) &&
        !stacks.some((stack) => stack.kind === "folder" && stack.folder === f),
    ).length;
    return {
      kind: "folder",
      path,
      name: nameOf(path),
      modified: Math.max(0, ...inside.map((p) => listing.files[p]!.modified)),
      size: inside.reduce((sum, p) => sum + listing.files[p]!.size, 0),
      uses: 0,
      position: UNREACHED,
      type,
      holdings: things
        ? plural(things, layered ? "file" : assetTypeSpec(type).unit)
        : subfolders
          ? plural(subfolders, "folder")
          : "Empty",
      ...(type === "image"
        ? { covers: folderCovers(path, stacks) }
        : {}),
    };
  };

  const childFolders = folders.filter((f) => parentOf(f) === at && shown(f)).sort(byFolderName);
  const strays = atRoot
    ? folders.filter(
        (f) =>
          homes.includes(parentOf(f)) &&
          !typeRoots.includes(f) &&
          (holds(f) || (type === "other" && empty(f))),
      ).sort(byFolderName)
    : [];
  const folderRows = withUsage(listing, [...childFolders, ...strays].map(folderRow), usage);
  const portrait = layerFolderOf(at);
  const listedHere = (path: string): boolean =>
    type !== "image"
      ? parentOf(path) === at
      : stackFolderOf(path) === at || (portrait !== undefined && stackFolderOf(path) === portrait && rasterLayerOfPath(path) !== undefined);
  const fileRows: AssetRow[] = [
    ...stackedRows(
      listing,
      ofType.filter(listedHere),
      type,
      () => (outside(at) ? at : undefined),
    ),
    ...(atRoot
      ? stackedRows(
          listing,
          ofType.filter(
            (path) =>
              homes.includes(parentOf(path)) ||
              homeOf(path, homes) === undefined ||
              (outside(path) && typeRoots.some((typeRoot) => isInside(path, typeRoot))),
          ),
          type,
          (path) => parentOf(path) || undefined,
        )
      : []),
  ];
  return {
    type,
    root,
    folder: at,
    rows: [...folderRows, ...sortEntries(withUsage(listing, fileRows, usage), sortOf(sort, usage))],
    files: ofType.length,
    empty: folderRows.length + fileRows.length === 0,
    none: files.length === 0,
  };
};

export interface AssetSearchOptions {
  listing: AssetListing;
  query: string;
  sort: unknown;
  endings: AssetEndings;
  usage?: AssetUsage | null;
}

export const assetSearch = ({
  listing,
  query,
  sort,
  endings,
  usage,
}: AssetSearchOptions): AssetGroup[] => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [];
  }
  const homes = assetHomes(listing);
  const files = assetFiles(listing);
  const searched = (path: string): string => {
    const home = homeOf(path, homes);
    return (home === undefined ? path : path.slice(home.length + 1)).toLowerCase();
  };
  const hits = new Set(files.filter((path) => words.every((word) => searched(path).includes(word))));
  return ASSET_TYPES.map(({ type, title }) => {
    const ofType = files.filter((path) => typeOf(listing, path, endings) === type);
    const root = typeFolder(listing, type);
    const shown =
      type === "image"
        ? imageStacks(ofType)
            .filter((stack) => stack.paths.some((path) => hits.has(path)))
            .flatMap((stack) => stack.paths)
        : ofType.filter((path) => hits.has(path));
    return {
      type,
      title,
      rows: sortEntries(
        withUsage(listing, stackedRows(listing, shown, type, (path) => placeOf(root, path, type) || undefined), usage),
        sortOf(sort, usage),
      ),
    };
  }).filter((group) => group.rows.length > 0);
};

export const stackOfPath = (
  listing: AssetListing,
  path: string,
  endings: AssetEndings,
): string[] => {
  if (!Object.hasOwn(listing.files, path) || typeOf(listing, path, endings) !== "image") {
    return [path];
  }
  const folder = stackFolderOf(path);
  const pictures = Object.keys(listing.files).filter(
    (p) => stackFolderOf(p) === folder && typeOf(listing, p, endings) === "image",
  );
  return imageStacks(pictures).find((stack) => stack.paths.includes(path))?.paths ?? [path];
};

export const sameNamedPictures = (
  listing: AssetListing,
  name: string,
  endings: AssetEndings,
): string[] => {
  const byFolder = new Map<string, string[]>();
  for (const path of Object.keys(listing.files)) {
    if (typeOf(listing, path, endings) === "image") {
      byFolder.set(parentOf(path), [...(byFolder.get(parentOf(path)) ?? []), path]);
    }
  }
  return [...byFolder.values()]
    .flatMap((paths) => imageStacks(paths))
    .filter((stack) => stack.kind === "files" && stack.name === name)
    .flatMap((stack) => stack.paths);
};

export const folderStacksIn = (
  listing: AssetListing,
  covered: readonly string[],
  endings: AssetEndings,
): string[] => {
  const names = new Set<string>();
  for (const path of covered) {
    if (Object.hasOwn(listing.files, path) && typeOf(listing, path, endings) === "image") {
      const [stack] = imageStacks(stackOfPath(listing, path, endings));
      if (stack?.kind === "folder") {
        names.add(stack.name);
      }
    }
  }
  return [...names];
};

export const coveredPaths = (
  listing: AssetListing,
  picked: readonly string[],
  endings: AssetEndings,
): string[] =>
  outermost([...new Set(picked.flatMap((path) => stackOfPath(listing, path, endings)))]);

export const coveredFiles = (listing: AssetListing, covered: readonly string[]): string[] =>
  Object.keys(listing.files)
    .filter((path) => covered.some((item) => isInside(path, item)))
    .sort();

export const thingNames = (
  listing: AssetListing,
  covered: readonly string[],
  endings: AssetEndings,
): string[] => {
  const things = new Map<string, string>();
  for (const path of covered) {
    if (Object.hasOwn(listing.files, path)) {
      const members = stackOfPath(listing, path, endings);
      const first = members[0]!;
      things.set(first, typeOf(listing, first, endings) === "image" ? imageStacks(members)[0]!.name : assetName(first));
    } else {
      things.set(path, nameOf(path));
    }
  }
  return [...things.values()];
};

export const thingsLabel = (
  listing: AssetListing,
  covered: readonly string[],
  endings: AssetEndings,
): string => {
  const names = thingNames(listing, covered, endings);
  return names.length === 1 ? names[0]! : `${names.length} items`;
};

export type AssetMoveCheck = { refused: string } | { moving: string[] };

export const assetMoveCheck = (
  listing: AssetListing,
  covered: readonly string[],
  folder: string,
  endings: AssetEndings,
): AssetMoveCheck => {
  const [kept] = folderStacksIn(listing, covered, endings);
  if (kept) {
    return { refused: folderStackReason(kept) };
  }
  if (covered.some((path) => !Object.hasOwn(listing.files, path) && isInside(folder, path))) {
    return { refused: INTO_ITSELF };
  }
  const moving = covered.filter((path) => parentOf(path) !== folder);
  const taken = new Set(
    [...Object.keys(listing.files), ...listing.folders]
      .filter((path) => parentOf(path) === folder)
      .map((path) => nameOf(path).toLowerCase()),
  );
  const leaves = new Set<string>();
  for (const path of moving) {
    const leaf = nameOf(path).toLowerCase();
    if (taken.has(leaf) || leaves.has(leaf)) {
      return { refused: `${nameOf(folder) || "That folder"} already has ${nameOf(path)}.` };
    }
    leaves.add(leaf);
  }
  return { moving };
};

export const landingFolder = (
  listing: AssetPaths,
  type: AssetType,
  current: string,
): string => {
  const root = typeFolder(listing, type);
  return current && isInside(current, root) ? current : root;
};
