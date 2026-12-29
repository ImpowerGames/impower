import type { ImageSize } from "@impower/sparkdown/src/workspace/utils/imageSize";

export const decodedImageSize = async (bytes: BlobPart): Promise<ImageSize | null> => {
  const url = URL.createObjectURL(new Blob([bytes]));
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
};
