import { ChangeDesc, MapMode } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

export type BindingKind = "function" | "variable" | "const-variable" | "namespace";
export type Binding = { kind: BindingKind; fromStdlib: boolean };

type Site = { from: number; to: number; name: string };
export type Declaration = Site & { scope: number; kind: BindingKind };
type Reference = Site & { scopes: number[]; declaration: boolean; nameFallback?: true };

type Scope = { from: number; to: number };

export const GLOBAL_SCOPE = -1;

export const FUNCTION_SCOPE_NAMES: ReadonlySet<string> = new Set([
  "LuauFunctionDefinition",
  "LuauFunctionTypeDeclaration",
]);

function scopesAt(node: SyntaxNode): number[] {
  const scopes: number[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (FUNCTION_SCOPE_NAMES.has(parent.name)) {
      scopes.push(parent.from);
    }
  }
  scopes.push(GLOBAL_SCOPE);
  return scopes;
}

export interface SemanticDependenciesSnapshot {
  declarations: Declaration[];
  references: Map<string, Reference[]>;
  changedNames: Set<string>;
  observedDeclarations: Declaration[];
  observedReferences: Reference[];
}

export class SemanticDependencies {
  private declarations: Declaration[] = [];
  private references = new Map<string, Reference[]>();
  private observedDeclarations: Declaration[] = [];
  private observedReferences: Reference[] = [];
  private changedNames = new Set<string>();
  private scopesPastWindow: Scope[] = [];

  begin() {
    this.scopesPastWindow = [];
    this.observedDeclarations = [];
    this.observedReferences = [];
  }

  snapshot(): SemanticDependenciesSnapshot {
    const references = new Map<string, Reference[]>();
    for (const [name, sites] of this.references) {
      references.set(name, sites.slice());
    }
    return {
      declarations: this.declarations,
      references,
      changedNames: new Set(this.changedNames),
      observedDeclarations: this.observedDeclarations,
      observedReferences: this.observedReferences,
    };
  }

  restore(snapshot: SemanticDependenciesSnapshot) {
    this.declarations = snapshot.declarations;
    this.references = snapshot.references;
    this.changedNames = snapshot.changedNames;
    this.observedDeclarations = snapshot.observedDeclarations;
    this.observedReferences = snapshot.observedReferences;
  }

  bind(node: SyntaxNode, name: string, kind: BindingKind) {
    this.observedDeclarations.push({
      from: node.from,
      to: node.to,
      name,
      kind,
      scope: scopesAt(node)[0]!,
    });
  }

  declaredBefore(at: number): Declaration[] {
    return this.declarations.filter((site) => site.to < at);
  }

  scopeEndsPast(from: number, to: number) {
    this.scopesPastWindow.unshift({ from, to });
  }

  private outerScopes(site: Site): number[] {
    const holding = this.scopesPastWindow.filter((scope) => site.from < scope.to);
    return [...holding.map((scope) => scope.from), GLOBAL_SCOPE];
  }

  private holdsItsScopes(site: Reference, windowTo: number): boolean {
    const { scopes } = site;
    let at = 0;
    while (scopes[at]! > windowTo) at += 1;
    for (const scope of this.scopesPastWindow) {
      if (site.from < scope.to && scopes[at++] !== scope.from) return false;
    }
    return scopes[at] === GLOBAL_SCOPE;
  }

  private rescope(windowTo: number) {
    this.declarations = this.declarations.map((site) => {
      if (site.from <= windowTo || site.scope > windowTo) return site;
      const scope = this.outerScopes(site)[0]!;
      if (scope === site.scope) return site;
      this.changedNames.add(site.name);
      return { ...site, scope };
    });
    for (const [name, sites] of this.references) {
      const moved = (site: Reference) => site.from > windowTo && !this.holdsItsScopes(site, windowTo);
      if (!sites.some(moved)) continue;
      this.changedNames.add(name);
      this.references.set(
        name,
        sites.map((site) =>
          moved(site)
            ? { ...site, scopes: [...site.scopes.filter((scope) => scope > windowTo), ...this.outerScopes(site)] }
            : site,
        ),
      );
    }
  }

  reference(node: SyntaxNode, name: string, declaration: boolean, nameFallback = false) {
    this.observedReferences.push({
      from: node.from,
      to: node.to,
      name,
      declaration,
      scopes: scopesAt(node),
      ...(nameFallback ? { nameFallback: true as const } : {}),
    });
  }

  map(changes: ChangeDesc) {
    const mapSite = <T extends Site>(site: T): T | null => {
      const from = changes.mapPos(site.from, 1, MapMode.TrackDel);
      const to = changes.mapPos(site.to, -1, MapMode.TrackDel);
      return from == null || to == null || from > to ? null : { ...site, from, to };
    };
    const mapScope = (scope: number) =>
      scope === GLOBAL_SCOPE ? scope : changes.mapPos(scope, 1);
    this.declarations = this.declarations.flatMap((site) => {
      const mapped = mapSite(site);
      if (!mapped) {
        this.changedNames.add(site.name);
        return [];
      }
      return [{ ...mapped, scope: mapScope(site.scope) }];
    });
    for (const [name, sites] of this.references) {
      const mapped = sites.flatMap((site) => {
        const next = mapSite(site);
        return next ? [{ ...next, scopes: site.scopes.map(mapScope) }] : [];
      });
      if (mapped.length) this.references.set(name, mapped);
      else this.references.delete(name);
    }
  }

  finish(
    from: number,
    to: number,
    stdlib: Map<string, Binding>,
    replace: (site: Reference, binding: Binding | undefined) => void,
  ) {
    this.rescope(to);
    const overlaps = (site: Site) => site.to >= from && site.from <= to;
    const previous = this.declarations.filter(overlaps);
    const key = (site: Declaration) =>
      `${site.from}:${site.scope}:${site.name}:${site.kind}`;
    const oldKeys = new Set(previous.map(key));
    const newKeys = new Set(this.observedDeclarations.map(key));
    for (const site of previous) {
      if (!newKeys.has(key(site))) this.changedNames.add(site.name);
    }
    for (const site of this.observedDeclarations) {
      if (!oldKeys.has(key(site))) this.changedNames.add(site.name);
    }
    this.declarations = [
      ...this.declarations.filter((site) => !overlaps(site)),
      ...this.observedDeclarations,
    ].sort((a, b) => a.from - b.from);
    for (const [name, sites] of this.references) {
      const kept = sites.filter((site) => !overlaps(site));
      if (kept.length) this.references.set(name, kept);
      else this.references.delete(name);
    }
    for (const site of this.observedReferences) {
      const sites = this.references.get(site.name);
      if (sites) sites.push(site);
      else this.references.set(site.name, [site]);
    }
    const declarationsByName = new Map<string, Declaration[]>();
    for (const site of this.declarations) {
      if (!this.changedNames.has(site.name)) continue;
      const sites = declarationsByName.get(site.name);
      if (sites) sites.push(site);
      else declarationsByName.set(site.name, [site]);
    }
    for (const name of this.changedNames) {
      const refs = this.references.get(name);
      if (!refs || refs.every(overlaps)) continue;
      refs.sort((a, b) => a.from - b.from);
      const bindings = declarationsByName.get(name) ?? [];
      const visible = new Map<number, Binding>();
      const builtin = stdlib.get(name);
      if (builtin) visible.set(GLOBAL_SCOPE, builtin);
      let i = 0;
      for (const ref of refs) {
        while (i < bindings.length && bindings[i]!.from <= ref.from) {
          const binding = bindings[i++]!;
          visible.set(binding.scope, { kind: binding.kind, fromStdlib: false });
        }
        if (overlaps(ref)) continue;
        let binding: Binding | undefined;
        for (const scope of ref.scopes) {
          binding = visible.get(scope);
          if (binding) break;
        }
        replace(ref, binding);
      }
    }
    this.changedNames.clear();
  }
}
