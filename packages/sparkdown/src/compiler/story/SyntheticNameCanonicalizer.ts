import { Choice } from "../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Identifier } from "../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Statement } from "../../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { parsedChildren } from "../../program/ProgramResolver";
import { NUMBERED_SYNTHETIC_NAME } from "../../program/ProgramSymbols";
import { noteResolved } from "../../program/StatementWatch";
import { ContinuationGroup } from "../lower/display/displayCall";
import {
  IDENTIFIER_FIELDS,
  NAME_STRING_FIELDS,
} from "../lower/memo/syntheticNameFields";

const RAW_SYNTH =
  /^(?:__anon_fn_|__define_fn_|__mcall_|__forIdx_|__forStop_|__forStep_|__pa_base_|__pa_key_)\w*\$\d+$|^(?:__for_|__forIn_|__while_|__repeat_)\w*\$\d+_[A-Za-z]+$|^__mt_\w*\$\d+_\d+$/;
const SYNTH = new RegExp(
  `${NUMBERED_SYNTHETIC_NAME.source}|${RAW_SYNTH.source}`,
);

interface CollectedSyntheticSites {
  remap: Map<string, string>;
  groupRemap: Map<string, string>;
  nameScope: Map<string, string>;
  groupScope: Map<string, string>;
  matchedIds: Array<{ id: Identifier; owner: ParsedObject }>;
  seenIds: Set<Identifier>;
  matchedStrings: Array<{ node: any; field: string; name: string }>;
  seenStrings: Map<object, Set<string>>;
  flowsToRekey: FlowBase[];
  matchedGroups: Array<{ group: ContinuationGroup; text: string }>;
  seenGroups: Set<ContinuationGroup>;
  matchedUuids: Array<{ node: Statement | Choice; next: string }>;
  seenUuids: Set<Statement | Choice>;
  changed: boolean;
}

function noteScope(
  scopes: Map<string, string>,
  key: string,
  scope: string,
): void {
  const was = scopes.get(key);
  if (scope === `>${key}`) {
    return;
  }
  if (was === undefined || (was[0] === ">" && scope[0] === "=")) {
    scopes.set(key, scope);
  }
}

function considerName(
  sites: CollectedSyntheticSites,
  name: string,
  scope: string,
): void {
  if (!sites.remap.has(name)) {
    sites.remap.set(name, "");
  }
  noteScope(sites.nameScope, name, scope);
}

function considerId(
  sites: CollectedSyntheticSites,
  id: Identifier,
  owner: ParsedObject,
  scope: string,
): void {
  const name = id.name;
  if (name && SYNTH.test(name) && !sites.seenIds.has(id)) {
    sites.seenIds.add(id);
    considerName(sites, name, scope);
    sites.matchedIds.push({ id, owner });
  }
}

function collectNodeIdentifiers(
  sites: CollectedSyntheticSites,
  node: ParsedObject,
  scope: string,
): boolean {
  let found = false;
  for (const field of IDENTIFIER_FIELDS) {
    const val = (node as any)[field];
    if (val instanceof Identifier) {
      if (val.name && SYNTH.test(val.name)) found = true;
      considerId(sites, val, node, scope);
    } else if (Array.isArray(val)) {
      for (const el of val) {
        if (el instanceof Identifier) {
          if (el.name && SYNTH.test(el.name)) found = true;
          considerId(sites, el, node, scope);
        }
      }
    }
  }
  return found;
}

function collectNodeStrings(
  sites: CollectedSyntheticSites,
  node: ParsedObject,
  scope: string,
): boolean {
  let found = false;
  for (const field of NAME_STRING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(node, field)) {
      continue;
    }
    const v = (node as any)[field];
    if (typeof v === "string" && SYNTH.test(v)) {
      found = true;
      let fields = sites.seenStrings.get(node);
      if (!fields) {
        fields = new Set();
        sites.seenStrings.set(node, fields);
      }
      if (!fields.has(field)) {
        fields.add(field);
        considerName(sites, v, scope);
        sites.matchedStrings.push({ node, field, name: v });
      }
    }
  }
  return found;
}

function resolveFlowScope(
  nameScope: ReadonlyMap<string, string>,
  scope: string | undefined,
  seen = new Set<string>(),
): string {
  if (scope === undefined) return "";
  if (scope[0] === "=") return scope.slice(1);
  const name = scope.slice(1);
  if (seen.has(name)) return "";
  seen.add(name);
  return resolveFlowScope(nameScope, nameScope.get(name), seen);
}

function assignRemapNames(sites: CollectedSyntheticSites): void {
  const ordinals = new Map<string, number>();
  const numbered = (family: string, flow: string): string => {
    const key = `${family}$${flow}`;
    const n = ordinals.get(key) ?? 0;
    ordinals.set(key, n + 1);
    return `${key}$${n}`;
  };
  for (const name of sites.remap.keys()) {
    const next = numbered(
      "__synth",
      resolveFlowScope(sites.nameScope, sites.nameScope.get(name)),
    );
    sites.remap.set(name, next);
    if (next !== name) sites.changed = true;
  }
  for (const text of sites.groupRemap.keys()) {
    const next = numbered(
      "__group",
      resolveFlowScope(sites.nameScope, sites.groupScope.get(text)),
    );
    sites.groupRemap.set(text, next);
    if (next !== text) sites.changed = true;
  }
}

function rekeyFlows(
  flowsToRekey: readonly FlowBase[],
  undo: (() => void)[] | undefined,
): void {
  for (const flow of flowsToRekey) {
    const subFlows = flow._subFlowsByName;
    const declarations = flow.variableDeclarations;
    undo?.push(() => {
      flow._subFlowsByName = subFlows;
      flow.variableDeclarations = declarations;
    });
    const next = flow.subFlowTable();
    for (const [, sub] of flow._subFlowsByName) {
      const nm = sub.identifier?.name;
      if (nm) {
        next.set(nm, sub);
      }
    }
    flow._subFlowsByName = next;
    if ([...flow.variableDeclarations.keys()].some((k) => SYNTH.test(k))) {
      const decls = FlowBase.declarationTable();
      for (const [key, decl] of flow.variableDeclarations) {
        decls.set(SYNTH.test(key) ? (decl.variableName ?? key) : key, decl);
      }
      flow.variableDeclarations = decls;
    }
  }
}

export class SyntheticNameCanonicalizer {
  protected _synthFreeSubtrees = new WeakMap<object, number>();
  protected _renamedNames: ParsedObject[] = [];
  protected _namesRolledBack: ParsedObject[] = [];
  protected _syntheticNamesLastRun: ReadonlyMap<string, string> = new Map();

  get renamedNamesLastRun(): readonly ParsedObject[] {
    return this._renamedNames;
  }

  get syntheticNamesLastRun(): ReadonlyMap<string, string> {
    return this._syntheticNamesLastRun;
  }

  get rolledBackNames(): ParsedObject[] {
    return this._namesRolledBack;
  }

  seedRenamedNames(): ParsedObject[] {
    return this._namesRolledBack.slice();
  }

  commitRenamedNames(renamedNames: ParsedObject[]): void {
    this._renamedNames = renamedNames;
    this._namesRolledBack = [];
  }

  isSynthFree(obj: ParsedObject): boolean {
    for (let at: ParsedObject | null = obj; at; at = at.parent) {
      const marked = this._synthFreeSubtrees.get(at);
      if (marked !== undefined && marked === (at.content?.length ?? 0)) {
        return true;
      }
    }
    return false;
  }

  canonicalize(
    root: ParsedObject,
    commit: boolean,
    renamedNames: ParsedObject[],
    previewUndo?: (() => void)[],
  ): void {
    const sites: CollectedSyntheticSites = {
      remap: new Map(),
      groupRemap: new Map(),
      nameScope: new Map(),
      groupScope: new Map(),
      matchedIds: [],
      seenIds: new Set(),
      matchedStrings: [],
      seenStrings: new Map(),
      flowsToRekey: [],
      matchedGroups: [],
      seenGroups: new Set(),
      matchedUuids: [],
      seenUuids: new Set(),
      changed: false,
    };
    this.collectTree(sites, root, "=", commit);
    assignRemapNames(sites);
    const lastRun = this._syntheticNamesLastRun;
    previewUndo?.push(() => {
      this._syntheticNamesLastRun = lastRun;
    });
    this._syntheticNamesLastRun = sites.remap;
    if (!sites.changed) {
      return;
    }
    this.applyRenames(sites, renamedNames, previewUndo);
    rekeyFlows(sites.flowsToRekey, previewUndo);
  }

  protected flowScopeFor(node: ParsedObject, outer: string): string {
    if (node instanceof FlowBase && node.parent instanceof Story) {
      const name = node.identifier?.name ?? "";
      return SYNTH.test(name)
        ? `>${name}`
        : name.includes("$")
          ? "="
          : `=${name}`;
    }
    return outer;
  }

  protected collectSpecialNodes(
    sites: CollectedSyntheticSites,
    node: ParsedObject,
    scope: string,
  ): boolean {
    let found = false;
    if (node instanceof ContinuationGroup) {
      found = true;
      if (!sites.seenGroups.has(node)) {
        sites.seenGroups.add(node);
        const text = node.text;
        if (!sites.groupRemap.has(text)) sites.groupRemap.set(text, "");
        noteScope(sites.groupScope, text, scope);
        sites.matchedGroups.push({ group: node, text });
      }
    }
    if (
      (node instanceof Statement || node instanceof Choice) &&
      node.uuid &&
      !sites.seenUuids.has(node)
    ) {
      found = true;
      sites.seenUuids.add(node);
      const next = `${sites.seenUuids.size - 1}`;
      if (next !== node.uuid) sites.changed = true;
      sites.matchedUuids.push({ node, next });
    }
    if (
      node instanceof FlowBase &&
      (node._subFlowsByName.size > 0 || node.variableDeclarations.size > 0)
    ) {
      sites.flowsToRekey.push(node);
    }
    return found;
  }

  protected collectTree(
    sites: CollectedSyntheticSites,
    node: ParsedObject,
    outer: string,
    commit: boolean,
  ): boolean {
    const markedLength = this._synthFreeSubtrees.get(node);
    if (
      markedLength !== undefined &&
      markedLength === (node.content?.length ?? 0)
    ) {
      return false;
    }
    const scope = this.flowScopeFor(node, outer);
    let found = collectNodeIdentifiers(sites, node, scope);
    if (collectNodeStrings(sites, node, scope)) found = true;
    if (this.collectSpecialNodes(sites, node, scope)) found = true;
    for (const child of parsedChildren(node)) {
      if (this.collectTree(sites, child, scope, commit)) found = true;
    }
    if (!found && commit) {
      this._synthFreeSubtrees.set(node, node.content?.length ?? 0);
    }
    return found;
  }

  protected applyRenames(
    sites: CollectedSyntheticSites,
    renamedNames: ParsedObject[],
    undo: (() => void)[] | undefined,
  ): void {
    for (const { id, owner } of sites.matchedIds) {
      const next = id.name ? sites.remap.get(id.name) : undefined;
      if (next) {
        if (next !== id.name) {
          renamedNames.push(owner);
          const was = id.name;
          undo?.push(() => {
            id.name = was;
            this._namesRolledBack.push(owner);
          });
        }
        id.name = next;
      }
    }
    for (const { node, field, name } of sites.matchedStrings) {
      const next = sites.remap.get(name);
      if (next) {
        if (next !== name) {
          renamedNames.push(node);
          undo?.push(() => {
            node[field] = name;
            this._namesRolledBack.push(node);
          });
        }
        node[field] = next;
      }
    }
    for (const { group, text } of sites.matchedGroups) {
      const next = sites.groupRemap.get(text)!;
      if (next !== group.text) {
        const was = group.text;
        undo?.push(() => {
          group.text = was;
          noteResolved(group);
        });
        group.text = next;
        noteResolved(group);
      }
    }
    for (const { node, next } of sites.matchedUuids) {
      if (next !== node.uuid) {
        const was = node.uuid;
        undo?.push(() => {
          node.uuid = was;
        });
        node.uuid = next;
      }
    }
  }
}
