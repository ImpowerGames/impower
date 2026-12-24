import { Tree, TreeBuffer } from "@lezer/common";

export const repeat = (count: number, block: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => block(i)).join("");

export function countTreeReads(tree: Tree): () => number {
  let reads = 0;
  const counted = <T extends object>(items: T): T =>
    new Proxy(items, {
      get(target, key) {
        if (typeof key === "string" && /^[0-9]+$/.test(key)) reads += 1;
        return Reflect.get(target, key, target);
      },
    });
  const watched = new Set<Tree | TreeBuffer>();
  const watch = (part: Tree | TreeBuffer) => {
    if (watched.has(part)) return;
    watched.add(part);
    if (part instanceof TreeBuffer) {
      Object.defineProperty(part, "buffer", { value: counted(part.buffer) });
      return;
    }
    part.children.forEach(watch);
    Object.defineProperty(part, "children", { value: counted(part.children) });
  };
  watch(tree);
  return () => reads;
}
