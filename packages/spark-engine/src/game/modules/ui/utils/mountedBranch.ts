import type { Binding, ForNode, IfNode, MatchNode } from "@impower/sparkdown/src/compiler/types";

export type BranchingNode = IfNode | MatchNode | ForNode;

const bindingsOf = (node: BranchingNode): (Binding | undefined)[] => {
  switch (node.kind) {
    case "if":
      return node.branches.map(({ condition }) => condition);
    case "match":
      return [node.expr, ...node.cases.map(({ value }) => value)];
    case "for":
      return [node.each, node.numeric?.from, node.numeric?.to, node.numeric?.step];
  }
};

export const branchSource = (node: BranchingNode): string =>
  JSON.stringify([node.kind, ...bindingsOf(node).map((binding) => binding?.source)]);

type MountedRegion = { ended?: true } & (
  | { kind: "cond"; node: IfNode | MatchNode; active: number; scope: MountedScope }
  | { kind: "for"; node: ForNode; iterations: readonly { scope: MountedScope }[]; elseScope?: MountedScope }
  | { kind: "component"; scope: MountedScope }
  | { kind: "slot" }
);

export interface MountedScope {
  regions: readonly MountedRegion[];
  streams: readonly { entries: readonly { scope: MountedScope }[] }[];
  casts: readonly { views: ReadonlyMap<number, { scope: MountedScope }> }[];
}

export function mountedBranch(scopes: readonly MountedScope[], node: BranchingNode): number | undefined {
  const chosen = new Set<number>();
  const visit = (scope: MountedScope): void => {
    for (const region of scope.regions) {
      if (region.ended) {
        continue;
      }
      if (region.kind === "cond") {
        if (region.node === node) {
          chosen.add(region.active);
        }
        visit(region.scope);
      } else if (region.kind === "for") {
        if (region.node === node) {
          chosen.add(region.iterations.length > 0 ? 0 : -1);
        }
        region.iterations.forEach((iteration) => visit(iteration.scope));
        if (region.elseScope) {
          visit(region.elseScope);
        }
      } else if (region.kind === "component") {
        visit(region.scope);
      }
    }
    for (const stream of scope.streams) {
      stream.entries.forEach((view) => visit(view.scope));
    }
    for (const cast of scope.casts) {
      cast.views.forEach((view) => visit(view.scope));
    }
  };
  scopes.forEach(visit);
  return chosen.size === 1 ? [...chosen][0] : undefined;
}
