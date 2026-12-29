export const LUAU_EXTENSION = ".sdm";

export const UNREAD_LUAU_EXTENSION = ".luau";

export const hasLuauExtension = (path: string): boolean =>
  path.endsWith(LUAU_EXTENSION);

export const withoutLuauExtension = (path: string): string =>
  hasLuauExtension(path) ? path.slice(0, -LUAU_EXTENSION.length) : path;

export const hasUnreadLuauExtension = (path: string): boolean =>
  path.endsWith(UNREAD_LUAU_EXTENSION);

export const renamedLuauFile = (path: string): string =>
  path.slice(0, -UNREAD_LUAU_EXTENSION.length) + LUAU_EXTENSION;
