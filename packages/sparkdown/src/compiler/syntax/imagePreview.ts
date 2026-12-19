import { filterImage, resolveImageMember, resolveImageRoot, resolveImageReference, resolveImageLayers, type ImageLayer } from "./imageResolution";
import { bytesToBase64, clampCompositeEdge, composeCompositeBlob, thumbnailCacheKey, THUMB_MIN_WIDTH, type ThumbnailSource } from "../../thumbnails/composeThumbnail";
import type { PictureLook } from "../../morph/look";

type PreviewContext = { [type: string]: { [name: string]: any } } | undefined;

const firstLayerPreviewSrc = (
  context: PreviewContext,
  layers: unknown[],
  visited: Set<any>,
): string | undefined => {
  for (const layer of layers) {
    const src = getImagePreviewSrc(
      context,
      resolveImageMember(context, layer, visited),
      visited,
    );
    if (src) return src;
  }
  return undefined;
};

const filteredPreviewSrc = (
  context: PreviewContext,
  struct: any,
  visited: Set<any>,
): string | undefined => {
  const filtered = context ? filterImage(context, struct) : {};
  if (filtered.src) return filtered.src;
  if (filtered.layers) {
    visited.add(resolveImageRoot(context, struct));
    return firstLayerPreviewSrc(context, filtered.layers, visited);
  }
  return getImagePreviewSrc(context, resolveImageReference(context, struct["image"]), visited);
};

const layeredPreviewSrc = (
  context: PreviewContext,
  struct: any,
  visited: Set<any>,
): string | undefined => {
  const assets = (context ? filterImage(context, struct).layers : undefined) ?? struct["assets"];
  const layers = Array.isArray(assets)
    ? assets
    : assets && typeof assets === "object"
      ? Object.values(assets)
      : [];
  return firstLayerPreviewSrc(context, layers, visited);
};

export const getImagePreviewSrc = (
  context: PreviewContext,
  struct: any,
  visited = new Set<any>(),
): string | undefined => {
  if (!struct || typeof struct !== "object" || visited.has(struct)) {
    return undefined;
  }
  visited.add(struct);
  const type = struct["$type"];
  if (type === "image") {
    const filteredSrc = context && struct.attribute_vocabulary ? filterImage(context, struct).src : undefined;
    return filteredSrc || struct["src"] || struct["data"] || struct["uri"] || undefined;
  }
  if (type === "filteredimage") return filteredPreviewSrc(context, struct, visited);
  if (type === "layeredimage") return layeredPreviewSrc(context, struct, visited);
  if (!type) {
    const resolved = resolveImageReference(context, struct);
    if (resolved && resolved !== struct) return getImagePreviewSrc(context, resolved, visited);
  }
  return undefined;
};

const escapeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const IMAGE_PREVIEW_HEIGHT = 180;

// workaround(vscode): the markdown sanitizer drops the style attribute, so the thumbnail height is also written as an HTML height attribute (https://github.com/microsoft/vscode/blob/main/src/vs/base/browser/markdownRenderer.ts)
export const buildImagePreviewMarkup = (src: string, name: string): string =>
  `<img src="${escapeAttribute(src)}" alt="${escapeAttribute(
    name,
  )}" height="${IMAGE_PREVIEW_HEIGHT}" style="height:${IMAGE_PREVIEW_HEIGHT}px" />`;

export const getImagePreviewMarkup = (
  context: PreviewContext,
  struct: any,
): string | undefined => {
  const src = getImagePreviewSrc(context, struct);
  if (!src) {
    return undefined;
  }
  const name = struct?.["$name"] ?? "";
  return buildImagePreviewMarkup(src, name);
};

export type ReadFileBytes = (uri: string) => Promise<string | undefined>;

export type ImagePick = string | ((layer: ImageLayer) => string | undefined);

const layerPick = (pick: ImagePick | undefined, layer: ImageLayer) => (typeof pick === "function" ? pick(layer) : pick);

const MAX_CACHE_ENTRIES = 64;

export class ImageCompositeCache {
  protected readonly _entries = new Map<string, string>();
  protected readonly _maxEntries: number;

  constructor(maxEntries = MAX_CACHE_ENTRIES) {
    this._maxEntries = maxEntries;
  }

  get(key: string): string | undefined {
    const hit = this._entries.get(key);
    if (hit !== undefined) {
      this._entries.delete(key);
      this._entries.set(key, hit);
    }
    return hit;
  }

  set(key: string, value: string): void {
    this._entries.delete(key);
    this._entries.set(key, value);
    while (this._entries.size > this._maxEntries) {
      const oldest = this._entries.keys().next();
      if (oldest.done) break;
      this._entries.delete(oldest.value);
    }
  }

  clear(): void {
    this._entries.clear();
  }
}

export interface ImageCompositeOptions {
  readFileBytes?: ReadFileBytes;
  cache?: ImageCompositeCache;
  size?: number;
  pick?: ImagePick;
  morphRest?: (
    context: PreviewContext,
    struct: any,
    pick?: string,
  ) => Promise<string | undefined>;
  shownLayers?: (
    context: PreviewContext,
    struct: any,
    pick?: ImagePick,
  ) => (ImageLayer & { shown?: true })[];
  look?: (
    context: PreviewContext,
    struct: any,
    pick?: ImagePick,
  ) => PictureLook;
}

const shownLayersOf = (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): (ImageLayer & { shown?: true })[] =>
  options?.look
    ? options.look(context, struct, options.pick).rest
    : options?.shownLayers
      ? options.shownLayers(context, struct, options.pick)
      : resolveImageLayers(context, struct);

// workaround(vscode): the markdown hover sanitizer drops style and class, so a layered image is flattened to one <img src> instead of a CSS stack (https://github.com/microsoft/vscode/blob/main/src/vs/base/browser/markdownRenderer.ts)

const HOVER_PREVIEW_EDGE = 360;

// workaround(vscode): the markdown sanitizer strips vscode-vfs:, vscode-userdata: and vscode-resource: img srcs, so those are inlined as data: uris (https://github.com/microsoft/vscode/blob/main/src/vs/base/browser/markdownRenderer.ts)
const DIRECTLY_LOADABLE_SCHEMES = new Set(["http", "https", "data", "file"]);

const isDirectlyLoadable = (src: string) => {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1];
  return !scheme || DIRECTLY_LOADABLE_SCHEMES.has(scheme.toLowerCase());
};

const MAX_BYTES = 512 * 1024;

const bridgeCaches = new WeakMap<ReadFileBytes, ImageCompositeCache>();

const resolveCompositeCache = (options?: ImageCompositeOptions): ImageCompositeCache | undefined => {
  if (options?.cache) return options.cache;
  const bridge = options?.readFileBytes;
  if (!bridge) return undefined;
  let cache = bridgeCaches.get(bridge);
  if (!cache) {
    cache = new ImageCompositeCache();
    bridgeCaches.set(bridge, cache);
  }
  return cache;
};

const toDataUri = (bytes: Uint8Array, mime: string) =>
  `data:${mime};base64,${bytesToBase64(bytes)}`;

const base64ToBlob = (base64: string) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes]);
};

const loadLayer = async (
  layer: ImageLayer,
  readFileBytes?: ReadFileBytes,
): Promise<ThumbnailSource | undefined> => {
  const path = layer.src;
  const identify = async (blob: Blob): Promise<string> => {
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    return JSON.stringify([path, digest]);
  };
  try {
    const response = await fetch(layer.src, /\.url(?:[?#]|$)/i.test(layer.uri ?? "")
      ? { cache: "no-cache" }
      : undefined);
    if (response.ok) {
      const blob = await response.blob();
      const lastModified = Date.parse(
        response.headers.get("last-modified") || "",
      );
      return {
        path: await identify(blob),
        blob,
        lastModified: Number.isFinite(lastModified) ? lastModified : 0,
        size: blob.size,
      };
    }
  } catch {
  }
  if (readFileBytes && layer.uri) {
    try {
      const base64 = await readFileBytes(layer.uri);
      if (base64) {
        const blob = base64ToBlob(base64);
        return { path: await identify(blob), blob, lastModified: 0, size: blob.size };
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
};

export const resolvePreviewLayers = async (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): Promise<(ImageLayer & { rest?: true; shown?: true })[]> => restOfLayers(context, shownLayersOf(context, struct, options), options);

const restOfLayers = async (
  context: PreviewContext,
  layers: (ImageLayer & { shown?: true })[],
  options?: ImageCompositeOptions,
): Promise<(ImageLayer & { rest?: true; shown?: true })[]> => {
  const morphRest = options?.morphRest;
  if (!morphRest) return layers;
  return Promise.all(
    layers.map(async (layer) => {
      const rest = layer.struct ? await morphRest(context, layer.struct, layerPick(options?.pick, layer)) : undefined;
      return rest ? { src: `data:image/svg+xml,${encodeURIComponent(rest)}`, rest: true as const } : layer;
    }),
  );
};

export const getImageCompositeSrc = async (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): Promise<string | undefined> => compositeOfLayers(await resolvePreviewLayers(context, struct, options), options);

const provisionalKeyFor = (
  layers: readonly (ImageLayer & { rest?: true; shown?: true })[],
  edge: number,
): string | undefined =>
  layers.every((layer) => layer.version !== undefined || layer.src.startsWith("data:"))
    ? JSON.stringify([edge, ...layers.map((layer) => [layer.src, layer.uri, layer.version])])
    : undefined;

const encodeCompositeWithinLimit = async (
  loaded: ThumbnailSource[],
  edge: number,
): Promise<string | null> => {
  for (let fit = edge; ; ) {
    const drawn = await composeCompositeBlob(loaded, fit);
    if (!drawn) return null;
    const uri = toDataUri(new Uint8Array(await drawn.blob.arrayBuffer()), drawn.blob.type);
    if (uri.length <= MAX_BYTES) return uri;
    fit = Math.floor(drawn.edge * Math.min(0.9, Math.sqrt(MAX_BYTES / uri.length)));
    if (fit < THUMB_MIN_WIDTH) return "";
  }
};

const rememberCached = (
  cache: ImageCompositeCache | undefined,
  key: string | undefined,
  provisionalKey: string | undefined,
  value: string,
): void => {
  if (!cache) return;
  if (key !== undefined) cache.set(key, value);
  if (provisionalKey !== undefined) cache.set(provisionalKey, value);
};

const compositeOfLayers = async (
  layers: (ImageLayer & { rest?: true; shown?: true })[],
  options?: ImageCompositeOptions,
): Promise<string | undefined> => {
  if (layers.length === 0) return undefined;
  if (layers.length === 1 && isDirectlyLoadable(layers[0]!.src)) {
    return layers[0]!.rest || layers[0]!.shown ? layers[0]!.src : undefined;
  }
  const edge = clampCompositeEdge(options?.size ?? HOVER_PREVIEW_EDGE);
  const bridge = options?.readFileBytes;
  const cache = resolveCompositeCache(options);
  const provisionalKey = provisionalKeyFor(layers, edge);
  const provisional = provisionalKey === undefined ? undefined : cache?.get(provisionalKey);
  if (provisional !== undefined) return provisional || undefined;

  const sources = await Promise.all(layers.map((layer) => loadLayer(layer, bridge)));
  if (sources.some((s) => !s)) {
    if (!bridge) rememberCached(cache, undefined, provisionalKey, "");
    return undefined;
  }
  const loaded = sources as ThumbnailSource[];
  const key = thumbnailCacheKey(loaded, edge);
  const cached = cache?.get(key);
  if (cached !== undefined) {
    rememberCached(cache, undefined, provisionalKey, cached);
    return cached || undefined;
  }

  const encoded = await encodeCompositeWithinLimit(loaded, edge);
  if (encoded === null) {
    if (!bridge) rememberCached(cache, key, provisionalKey, "");
    return undefined;
  }
  rememberCached(cache, key, provisionalKey, encoded);
  return encoded || undefined;
};

export const getImagePreviewComposited = async (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): Promise<{ src: string; composited: boolean } | undefined> => {
  const look = options?.look?.(context, struct, options.pick);
  const picked = look ? look.pick : layerPick(options?.pick, resolveImageLayers(context, struct)[0] ?? { src: "", struct });
  const rest = await options?.morphRest?.(context, struct, picked);
  if (rest) {
    return { src: `data:image/svg+xml,${encodeURIComponent(rest)}`, composited: false };
  }
  const layers = await restOfLayers(context, look ? look.rest : shownLayersOf(context, struct, options), options);
  const composite = await compositeOfLayers(layers, options);
  if (composite !== undefined) {
    return { src: composite, composited: true };
  }
  if (look ? look.empty : layers.length === 0 && resolveImageLayers(context, struct).length > 0) {
    return undefined;
  }
  const single = getImagePreviewSrc(context, struct);
  return single === undefined ? undefined : { src: single, composited: false };
};

export const getImagePreviewSrcComposited = async (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): Promise<string | undefined> => (await getImagePreviewComposited(context, struct, options))?.src;

export const getImagePreviewMarkupComposited = async (
  context: PreviewContext,
  struct: any,
  options?: ImageCompositeOptions,
): Promise<string | undefined> => {
  const src = await getImagePreviewSrcComposited(context, struct, options);
  return src ? buildImagePreviewMarkup(src, struct?.["$name"] ?? "") : undefined;
};
