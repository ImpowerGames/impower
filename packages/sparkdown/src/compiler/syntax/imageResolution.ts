import { buildAttributeVocabulary, buildSVGAttributeVocabulary, evaluateAttributeVisibility, resolveAttributes, type AttributeDiagnostic, type AttributeSelection, type AttributeVocabulary, filterSVGAttributes } from "../../attributes";
import { buildFilteredSrc } from "../../filters/filteredSvg";
import { getContextEntry } from "./contextEntries";
import { MORPH_PICK_NONE } from "../../morph/types";

type ImageContext = { [type: string]: { [name: string]: any } };

const lookup = (context: ImageContext, ref: any): any => {
  if (!ref?.$name) return undefined;
  if (ref.$type) return getTypedImageEntry(context, ref.$type, ref.$name);
  return getContextEntry(context, "filteredimage", ref.$name) ??
    getContextEntry(context, "layeredimage", ref.$name) ??
    getContextEntry(context, "image", ref.$name);
};

interface AttributeDerivation {
  selection: AttributeSelection;
  diagnostics: AttributeDiagnostic[];
  visibility?: { visible: Record<string, boolean>; diagnostics: AttributeDiagnostic[] };
  filteredSrc?: string | undefined;
  filteredLayers?: any[];
}

interface RootMemo {
  $type: unknown;
  $name: unknown;
  src: unknown;
  data: unknown;
  ext: unknown;
  attribute_vocabulary: unknown;
  assets: unknown;
  vocabulary?: AttributeVocabulary;
  derivations: Map<string, AttributeDerivation>;
}

const MAX_DERIVATIONS_PER_ROOT = 64;

const memo = new WeakMap<object, RootMemo>();

const rootMemo = (image: any): RootMemo => {
  const cached = memo.get(image);
  if (
    cached &&
    cached.$type === image.$type &&
    cached.$name === image.$name &&
    cached.src === image.src &&
    cached.data === image.data &&
    cached.ext === image.ext &&
    cached.attribute_vocabulary === image.attribute_vocabulary &&
    cached.assets === image.assets
  ) {
    return cached;
  }
  let vocabulary: AttributeVocabulary | undefined = image.attribute_vocabulary;
  if (!vocabulary && image.$type === "image" && image.data) {
    vocabulary = buildSVGAttributeVocabulary(image.data);
  }
  if (!vocabulary && image.$type === "layeredimage") {
    vocabulary = buildAttributeVocabulary(Object.keys(image.assets ?? {}).map((key) => ({
      key,
      name: key,
    })));
  }
  const entry: RootMemo = {
    $type: image.$type, $name: image.$name, src: image.src, data: image.data,
    ext: image.ext, attribute_vocabulary: image.attribute_vocabulary, assets: image.assets,
    vocabulary, derivations: new Map(),
  };
  memo.set(image, entry);
  return entry;
};

const derivationOf = (entry: RootMemo, attributes: string[]): AttributeDerivation => {
  const key = JSON.stringify(attributes);
  const cached = entry.derivations.get(key);
  if (cached) return cached;
  const resolved = resolveAttributes(entry.vocabulary!, attributes);
  const derivation: AttributeDerivation = {
    selection: resolved.selection,
    diagnostics: [...entry.vocabulary!.diagnostics, ...resolved.diagnostics],
  };
  if (entry.derivations.size >= MAX_DERIVATIONS_PER_ROOT) {
    entry.derivations.delete(entry.derivations.keys().next().value!);
  }
  entry.derivations.set(key, derivation);
  return derivation;
};

const visibilityOf = (entry: RootMemo, derivation: AttributeDerivation) =>
  (derivation.visibility ??= evaluateAttributeVisibility(
    entry.vocabulary!,
    derivation.selection,
  ));

export const resolveChain = (context: ImageContext, struct: any): {
  image?: any;
  attributes: string[];
  cycle?: any[];
} => {
  const attributes: string[] = [];
  const seen = new Set<any>();
  const looks: any[] = [];
  let cycle: any[] | undefined;
  const visit = (current: any): any => {
    if (!current || typeof current !== "object") return undefined;
    if (seen.has(current)) {
      const start = looks.indexOf(current.$type ? current : lookup(context, current));
      cycle = looks.slice(Math.max(start, 0));
      return undefined;
    }
    seen.add(current);
    if (!current.$type) return visit(lookup(context, current));
    if (current.$type !== "filteredimage") return current;
    looks.push(current);
    const image = visit(lookup(context, current.image));
    if (Array.isArray(current.attributes)) {
      attributes.push(...current.attributes.filter((value: unknown): value is string => typeof value === "string"));
    }
    return image;
  };
  const image = visit(struct);
  if (cycle) return { attributes, cycle };
  return { image, attributes };
};

export const resolveImageRoot = (context: ImageContext | undefined, struct: any): any =>
  context ? resolveChain(context, struct).image : undefined;

export const resolveImageMember = (
  context: ImageContext | undefined,
  ref: any,
  containing: ReadonlySet<any>,
): any => {
  if (!ref || typeof ref !== "object" || !ref.$name || ref.$type) {
    return resolveImageReference(context, ref);
  }
  for (const type of UNTYPED_IMAGE_TYPES) {
    const entry = getContextEntry(context, type, ref.$name);
    if (entry === undefined || containing.has(entry)) continue;
    if (type === "filteredimage" && containing.has(resolveImageRoot(context, entry))) continue;
    return entry;
  }
  return undefined;
};

export const resolveImageAttributes = (context: ImageContext, struct: any, options?: {
  visibility?: boolean;
}): {
  image?: any;
  attributes: string[];
  vocabulary?: AttributeVocabulary;
  selection: AttributeSelection;
  diagnostics: AttributeDiagnostic[];
  cycle?: any[];
} => {
  const { image, attributes, cycle } = resolveChain(context, struct);
  if (cycle) return { attributes, selection: {}, diagnostics: [], cycle };
  const entry = image && typeof image === "object" ? rootMemo(image) : undefined;
  if (!entry?.vocabulary) return { image, attributes, selection: {}, diagnostics: [] };
  const derivation = derivationOf(entry, attributes);
  const selection = { ...derivation.selection };
  if (options?.visibility === false) {
    return { image, attributes, vocabulary: entry.vocabulary,
      selection, diagnostics: [...derivation.diagnostics] };
  }
  const visibility = visibilityOf(entry, derivation);
  return { image, attributes, vocabulary: entry.vocabulary, selection,
    diagnostics: [...derivation.diagnostics, ...visibility.diagnostics] };
};

export const layeredImageShownKeys = (context: ImageContext, struct: any): string[] | undefined => {
  const { image, attributes } = resolveChain(context, struct);
  if (!image || typeof image !== "object" || image.$type !== "layeredimage") return undefined;
  const entry = rootMemo(image);
  const derivation = entry.vocabulary ? derivationOf(entry, attributes) : undefined;
  const visible = derivation && entry.vocabulary ? visibilityOf(entry, derivation).visible : undefined;
  return Object.keys(image.assets ?? {}).filter((key) => !visible || visible[key] !== false);
};

export interface FilteredImageResult {
  src?: string;
  layers?: any[];
}

export const filterImage = (context: ImageContext, filteredImage: any): FilteredImageResult => {
  if (!filteredImage) return {};
  const { image, attributes } = resolveChain(context, filteredImage);
  if (!image || typeof image !== "object") return {};
  const entry = rootMemo(image);
  const derivation = entry.vocabulary
    ? derivationOf(entry, attributes)
    : undefined;
  const selection = derivation?.selection ?? {};
  if (image.$type === "image") {
    if (derivation && "filteredSrc" in derivation) {
      return { src: derivation.filteredSrc };
    }
    let filteredSrc: string | undefined;
    if (image.data && (image.ext === "svg" || image.data.includes("<svg") || /^data:image\/svg\+xml[;,]/i.test(image.data))) {
      const filtered = filterSVG(image.data, selection);
      filteredSrc = filtered.startsWith("data:") ? filtered : buildSVGSource(filtered);
    } else {
      filteredSrc = buildFilteredSrc(image, selection) ?? image.src;
    }
    if (derivation) derivation.filteredSrc = filteredSrc;
    return { src: filteredSrc };
  }
  if (image.$type === "layeredimage") {
    let layers = derivation?.filteredLayers;
    if (!layers) {
      const visible = derivation && entry.vocabulary
        ? visibilityOf(entry, derivation).visible
        : undefined;
      layers = Object.entries(image.assets ?? {})
        .filter(([key]) => !visible || visible[key] !== false)
        .map(([, value]) => value);
      if (derivation) derivation.filteredLayers = layers;
    }
    return { layers: [...layers] };
  }
  return {};
};

export interface ImageLayer {
  src: string;
  uri?: string;
  version?: number;
  struct?: any;
}

const resolveLeafImageLayer = (
  context: ImageContext | undefined,
  struct: any,
): ImageLayer[] => {
  const filtered = context ? filterImage(context, struct) : {};
  const src = filtered.src || struct["src"] || struct["data"] || struct["uri"];
  const version = /\.url(?:[?#]|$)/i.test(struct["uri"] ?? "")
    ? undefined
    : struct["version"];
  const validVersion =
    typeof version === "number" && Number.isFinite(version) && version >= 0
      ? { version }
      : {};
  return src ? [{ src, uri: struct["uri"], ...validVersion, struct }] : [];
};

const resolveFilteredImageLayers = (
  context: ImageContext | undefined,
  struct: any,
  visited: Set<any>,
): ImageLayer[] => {
  const filtered = context ? filterImage(context, struct) : {};
  if (filtered.src) return [{ src: filtered.src, struct }];
  const filteredLayers = filtered.layers;
  if (filteredLayers) {
    const containing = new Set(visited).add(resolveImageRoot(context, struct));
    return filteredLayers.flatMap((layer: unknown) =>
      resolveImageLayers(
        context,
        resolveImageMember(context, layer, containing),
        new Set(containing),
      ),
    );
  }
  return resolveImageLayers(context, resolveImageReference(context, struct["image"]), visited);
};

const resolveLayeredImageLayers = (
  context: ImageContext | undefined,
  struct: any,
  visited: Set<any>,
): ImageLayer[] => {
  const assets = (context ? filterImage(context, struct).layers : undefined) ?? struct["assets"];
  const layers = Array.isArray(assets)
    ? assets
    : assets && typeof assets === "object"
      ? Object.values(assets)
      : [];
  return layers.flatMap((layer) =>
    resolveImageLayers(context, resolveImageMember(context, layer, visited), new Set(visited)),
  );
};

export const resolveImageLayers = (
  context: ImageContext | undefined,
  struct: any,
  visited = new Set<any>(),
): ImageLayer[] => {
  if (!struct || typeof struct !== "object" || visited.has(struct)) {
    return [];
  }
  visited.add(struct);
  const type = struct["$type"];
  if (type === "image") return resolveLeafImageLayer(context, struct);
  if (type === "filteredimage") return resolveFilteredImageLayers(context, struct, visited);
  if (type === "layeredimage") return resolveLayeredImageLayers(context, struct, visited);
  if (!type) {
    const resolved = resolveImageReference(context, struct);
    if (resolved && resolved !== struct) return resolveImageLayers(context, resolved, visited);
  }
  return [];
};

export const typedImageTypes = (type: string): string[] =>
  type === "image" ? ["image", "layeredimage"] : [type];

export const getTypedImageEntry = (
  context: ImageContext | undefined,
  type: string,
  name: string,
): any => {
  for (const table of typedImageTypes(type)) {
    const entry = getContextEntry(context, table, name);
    if (entry !== undefined) return entry;
  }
  return undefined;
};

export const UNTYPED_IMAGE_TYPES = ["filteredimage", "image", "layeredimage"];

export const resolveImageReference = (
  context: ImageContext | undefined,
  ref: any,
): any => {
  if (!ref || typeof ref !== "object" || !ref["$name"]) {
    return undefined;
  }
  const name = ref["$name"];
  if (ref["$type"]) {
    return getTypedImageEntry(context, ref["$type"], name);
  }
  for (const type of UNTYPED_IMAGE_TYPES) {
    const entry = getContextEntry(context, type, name);
    if (entry !== undefined) return entry;
  }
  return undefined;
};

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
      filteredImage: (look) => getContextEntry(context, "filteredimage", look),
    },
    name,
  );

const THING_END = /[@:]/;

export const getImageThing = (name: string): string => {
  const end = name.search(THING_END);
  return end > 0 ? name.slice(0, end) : name;
};

export const linePick = (
  context: Record<string, any>,
  imageName: string,
  layer: ImageLayer,
  pick: string | undefined,
  speaker: string | undefined,
): string | undefined => {
  const owner = getImageOwner(context, imageName) ?? getImageOwner(context, layer.struct?.$name);
  return owner !== undefined && owner !== speaker ? MORPH_PICK_NONE : pick;
};

export const sortFilteredName = (name: string) => {
  return name.split(":").map((part) => part.trim()).join(":");
};

const ENCODED_CHARS_REGEX = /%|#|"|\s+/g;

const encodeChar = (s: string) => (s === "%" ? "%25" : s == "#" ? "%23" : s === '"' ? "'" : " ");

export const encodeSVG = (svg: string) => {
  return svg.replace(ENCODED_CHARS_REGEX, encodeChar);
};

export const buildSVGSource = (svg: string) => {
  const mime = "image/svg+xml";
  const encoded = svg.replace(ENCODED_CHARS_REGEX, encodeChar);
  return `data:${mime},${encoded}`;
};

export const filterSVG = (svg: string, selection: AttributeSelection): string =>
  filterSVGAttributes(svg, selection);
