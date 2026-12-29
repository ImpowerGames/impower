export const LUAU_EXTENSION = ".luau";

export const LUAU_EXTENSIONS: readonly string[] = [".sdm", LUAU_EXTENSION];

export const luauExtensionOf = (path: string): string =>
  LUAU_EXTENSIONS.find((extension) => path.endsWith(extension)) ?? "";

export const hasLuauExtension = (path: string): boolean =>
  luauExtensionOf(path) !== "";

export const withoutLuauExtension = (path: string): string =>
  path.slice(0, path.length - luauExtensionOf(path).length);

export function unshadowedLuauFiles(luauUris: readonly string[]): string[] {
  const present = new Set(luauUris);
  return luauUris.filter((uri) => {
    const extension = luauExtensionOf(uri);
    const preferred = LUAU_EXTENSIONS.slice(0, LUAU_EXTENSIONS.indexOf(extension));
    return !preferred.some((other) => present.has(withoutLuauExtension(uri) + other));
  });
}
