import type { Harness } from "./storyWays";

interface Placed {
  id: string;
  name: string;
  children: Placed[];
}

const withClass = (element: Placed, name: string): string[] => [
  ...(element.name.split(" ").includes(name) ? [element.id] : []),
  ...element.children.flatMap((child) => withClass(child, name)),
];

export const idsWithClass = (h: Harness, name: string): string[] =>
  withClass((h.game.module.ui as unknown as { _root: Placed })._root, name);
