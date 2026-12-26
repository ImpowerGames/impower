export type LayoutPath = readonly string[];

export const topOf = (path: LayoutPath): string => path[0]!;

export const leafOf = (path: LayoutPath): string => path[path.length - 1]!;

export const pathStartsWith = (path: LayoutPath, start: LayoutPath): boolean =>
  path.length >= start.length && start.every((name, index) => path[index] === name);

export const samePath = (a: LayoutPath, b: LayoutPath): boolean => a.length === b.length && pathStartsWith(a, b);

export const isInside = (path: LayoutPath, outer: LayoutPath): boolean =>
  path.length > outer.length && pathStartsWith(path, outer);

export const pathKey = (path: LayoutPath): string => path.join("/");

export const showingName = (key: string): string => key.slice(key.lastIndexOf("/") + 1);
