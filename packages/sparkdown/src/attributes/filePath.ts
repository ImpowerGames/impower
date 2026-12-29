const PLAIN = /[^!-~]|[#?]|%(?![0-9a-f]{2})/i;

const URI_ROOT = /^[a-z][a-z0-9+.-]*:(?:\/\/[^/]*)?/i;

export const isPlainPath = (path: string): boolean => PLAIN.test(path);

export const readPath = (path: string): string => {
  if (isPlainPath(path)) return path;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

export const readSpaces = (part: string): string =>
  part.includes(" ") ? part : part.replaceAll("%20", " ");

export const pathOfUri = (uri: string): string | undefined => {
  const root = URI_ROOT.exec(uri)?.[0];
  return root === undefined ? undefined : readPath(uri.slice(root.length));
};

export const fileNameOfUri = (uri: string): string => {
  const leaf = uri.slice(uri.lastIndexOf("/") + 1);
  return isPlainPath(uri) ? leaf : readPath(leaf);
};
