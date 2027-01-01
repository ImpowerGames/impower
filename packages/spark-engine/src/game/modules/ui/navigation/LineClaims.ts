import { claimsVariantLine, holdsLine } from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { LineLabels } from "../state/UIStateStore";
import { mountedBranch, type BranchingNode } from "../utils/mountedBranch";
import type { ScopeEnv, TemplatedScopes } from "../utils/templatedScopes";
import { showingName } from "./layoutPaths";
import { hostsOf, type MountedLayouts } from "./MountedLayouts";
import type { OpenShowings } from "./OpenShowings";
import type { ReplayedBranches } from "./ReplayedBranches";

export interface LineClaimParts {
  readonly showings: Pick<OpenShowings, "showingsAfter" | "showingsOf">;
  readonly layouts: Pick<MountedLayouts, "get" | "has">;
  readonly scopes: Pick<TemplatedScopes, "branchOf" | "labelOf">;
  readonly replayed: Pick<ReplayedBranches, "branchOf" | "has">;
}

export interface LineClaimPort {
  sparkle(): SparkProgram["sparkle"];
  envOf(showing: string, template: ElementNode): ScopeEnv;
}

export class LineClaims {
  constructor(
    protected readonly _parts: LineClaimParts,
    protected readonly _port: LineClaimPort,
  ) {}

  holds(showing: string, element: string, line: LineLabels): boolean {
    const { scopes } = this._parts;
    return holdsLine(
      this._port.sparkle(),
      showingName(showing),
      element,
      line,
      (node) => scopes.branchOf(showing, node, () => this.mountedBranch(showing, node)),
      (template, key) => scopes.labelOf(showing, template, key, () => this._port.envOf(showing, template)),
    );
  }

  claims(layoutName: string, element: string, line: LineLabels): boolean {
    const { showings, layouts, scopes } = this._parts;
    const open = showings.showingsAfter([]);
    return showings.showingsOf(layoutName).some((showing) => {
      const closed = !layouts.has(showing) && !open.includes(showing);
      return claimsVariantLine(
        this._port.sparkle(),
        layoutName,
        element,
        line,
        (node) => (closed ? undefined : scopes.branchOf(showing, node, () => this.mountedBranch(showing, node))),
        (template, key) => scopes.labelOf(showing, template, key, () => (closed ? {} : this._port.envOf(showing, template))),
      );
    });
  }

  protected mountedBranch(showing: string, node: BranchingNode): number | undefined {
    const { layouts, replayed } = this._parts;
    if (replayed.has(showing, node)) {
      return replayed.branchOf(showing, node);
    }
    const mounted = layouts.get(showing);
    return mounted && mountedBranch(hostsOf(mounted).map(({ scope }) => scope), node);
  }
}
