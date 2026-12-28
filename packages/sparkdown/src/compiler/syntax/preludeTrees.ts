const preludeTrees = new WeakSet<object>();

export const markPreludeTree = (tree: object): void => {
  preludeTrees.add(tree);
};

export const isPreludeTree = (tree: object): boolean => preludeTrees.has(tree);
