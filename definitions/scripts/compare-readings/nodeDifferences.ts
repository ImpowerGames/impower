const GROUP_NODE = /_c\d+$/;

export interface NodeDifferences {
  namedNow: string[];
  namedBefore: string[];
  first: { base?: string; now?: string } | null;
}

const rangeOf = (node: string): string => node.slice(0, node.indexOf(" "));

const nameOf = (node: string): string => node.slice(node.indexOf(" ") + 1);

const countOf = (items: string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
};

const takeOne = (counts: Map<string, number>, key: string): boolean => {
  const left = counts.get(key) ?? 0;
  if (left > 0) counts.set(key, left - 1);
  return left > 0;
};

const split = (nodes: string[]) => ({
  named: nodes.filter((node) => !GROUP_NODE.test(node)),
  groups: nodes.filter((node) => GROUP_NODE.test(node)).map(rangeOf),
});

const setAside = (named: string[], otherNamed: string[], otherGroups: string[]) => {
  const inOther = countOf(otherNamed);
  const groups = countOf(otherGroups);
  const kept: string[] = [];
  const aside: string[] = [];
  for (const node of named) {
    if (!takeOne(inOther, node) && takeOne(groups, rangeOf(node))) aside.push(nameOf(node));
    else kept.push(node);
  }
  return { kept, aside };
};

export const compareNodes = (baseNodes: string[], nowNodes: string[]): NodeDifferences => {
  const base = split(baseNodes);
  const now = split(nowNodes);
  const before = setAside(base.named, now.named, now.groups);
  const after = setAside(now.named, base.named, base.groups);
  const length = Math.max(before.kept.length, after.kept.length);
  const at = Array.from({ length }, (_, i) => i).find((i) => before.kept[i] !== after.kept[i]);
  return {
    namedNow: after.aside,
    namedBefore: before.aside,
    first: at === undefined ? null : { base: before.kept[at], now: after.kept[at] },
  };
};
