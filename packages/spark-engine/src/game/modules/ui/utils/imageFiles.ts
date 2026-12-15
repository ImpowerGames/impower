import { type ImageLayer } from "@impower/sparkdown/src/compiler/utils/resolveImageLayers";

export function isVectorFile(layer: ImageLayer): boolean {
  const ext = typeof layer.struct?.ext === "string" ? layer.struct.ext.toLowerCase() : "";
  return ext === "svg" || /^data:image\/svg\+xml/i.test(layer.src) || [layer.uri ?? "", layer.src].some((path) => /\.svg(?:[?#]|$)/i.test(path));
}

export function isPictureFile(layer: ImageLayer): boolean {
  return layer.struct?.$type === "image" || (layer.struct?.$type === "filtered_image" && !!layer.src);
}

function isImageFile(layer: ImageLayer): boolean {
  return layer.struct?.$type === "image" && !isVectorFile(layer);
}

export function isLayeredImage(layers: readonly ImageLayer[]): boolean {
  return layers.length > 1 && layers.every(isImageFile);
}
