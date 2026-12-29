const preludeTrees = new WeakSet<object>();

export const preludeTreeCopy = (copies: WeakMap<object, object>, tree: object): object => {
  let copy = copies.get(tree);
  if (!copy) {
    copy = structuredClone(tree);
    copies.set(tree, copy);
    preludeTrees.add(copy);
  }
  return copy;
};

export const isPreludeTree = (tree: object): boolean => preludeTrees.has(tree);
