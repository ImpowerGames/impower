import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import type { Identifier } from "../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { VariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { CompiledBlock } from "../classes/annotators/CompilationAnnotator";
import {
  classifyDefine,
  isScopedDefine,
  scopedDefineKey,
} from "./scopeDefineInstances";

export interface DefineScopeStats {
  blocks: number;
  blocksWalked: number;
  objectsVisited: number;
  declarations: number;
  classified: number;
  renamed: number;
}

export class DefineScopeRecord {
  static verify = false;
  static verifyFailures: string[] = [];

  protected _blocks = new WeakMap<object, BlockDefines>();

  stats: DefineScopeStats = DefineScopeRecord.emptyStats();

  static emptyStats(): DefineScopeStats {
    return {
      blocks: 0,
      blocksWalked: 0,
      objectsVisited: 0,
      declarations: 0,
      classified: 0,
      renamed: 0,
    };
  }

  scope(
    blocks: readonly object[],
    renamed: ParsedObject[],
    preview?: { undo: (() => void)[]; rolledBack: () => ParsedObject[] },
  ): ParsedObject[] {
    const stats = (this.stats = DefineScopeRecord.emptyStats());
    const declarations: ParsedObject[] = [];
    stats.blocks = blocks.length;
    for (const block of blocks) {
      let entry = this._blocks.get(block);
      if (!entry) {
        const held = this.walk(block as CompiledBlock);
        entry = held.length > 0 ? { held } : NO_DEFINES;
        this._blocks.set(block, entry);
        stats.blocksWalked++;
      }
      const held = entry.held;
      if (held.length === 0) {
        continue;
      }
      for (const va of held) {
        declarations.push(va);
      }
      if (entry.scoped) {
        continue;
      }
      for (const va of held) {
        stats.classified++;
        const journal = preview
          ? (previous: Identifier | null) => {
              preview.undo.push(() => {
                va.identifier = previous;
                preview.rolledBack().push(va);
              });
            }
          : undefined;
        if (classifyDefine(va, journal)) {
          stats.renamed++;
          renamed.push(va);
        }
      }
      if (!preview) {
        entry.scoped = true;
      }
    }
    stats.declarations = declarations.length;
    return declarations;
  }

  protected walk(block: CompiledBlock): VariableAssignment[] {
    const found: VariableAssignment[] = [];
    const seen = new Set<ParsedObject>();
    const stack: ParsedObject[] = [];
    if (block.content) {
      stack.push(...block.content);
    }
    if (block.hoistedKnots) {
      stack.push(...block.hoistedKnots);
    }
    while (stack.length > 0) {
      const obj = stack.pop()!;
      if (seen.has(obj)) {
        continue;
      }
      seen.add(obj);
      this.stats.objectsVisited++;
      if (isScopedDefine(obj)) {
        found.push(obj);
      }
      const content = obj.content;
      if (content) {
        for (const c of content) stack.push(c);
      }
      if (obj instanceof FlowBase) {
        if (obj._weave) {
          stack.push(obj._weave);
        }
        for (const sub of obj._subFlowsByName.values()) {
          stack.push(sub);
        }
      }
    }
    return found;
  }

  static check(
    story: ParsedObject,
    held: readonly ParsedObject[],
    skip: ReadonlySet<ParsedObject>,
  ): void {
    const declarations = new Set(held);
    if (declarations.size !== held.length) {
      DefineScopeRecord.verifyFailures.push(
        `${held.length - declarations.size} declarations held by more than one chunk`,
      );
    }
    const inStory = new Set<ParsedObject>();
    const stack: ParsedObject[] = [story];
    while (stack.length > 0) {
      const obj = stack.pop()!;
      if (isScopedDefine(obj) && !skip.has(obj)) {
        inStory.add(obj);
        const desired = scopedDefineKey(obj);
        if (desired !== undefined && obj.identifier?.name !== desired) {
          DefineScopeRecord.verifyFailures.push(
            `${obj.structDefinition?.name?.name}: holds ${obj.identifier?.name}, a walk of the story gives ${desired}`,
          );
        }
      }
      if (obj.content) {
        for (const c of obj.content) stack.push(c);
      }
    }
    for (const obj of inStory) {
      if (!declarations.has(obj)) {
        DefineScopeRecord.verifyFailures.push(
          `${(obj as VariableAssignment).structDefinition?.name?.name}: in the story, in no chunk's record`,
        );
      }
    }
    for (const obj of declarations) {
      if (!inStory.has(obj)) {
        DefineScopeRecord.verifyFailures.push(
          `${(obj as VariableAssignment).structDefinition?.name?.name}: in a chunk's record, not in the story`,
        );
      }
    }
  }
}

interface BlockDefines {
  readonly held: readonly VariableAssignment[];
  scoped?: boolean;
}

const NO_DEFINES: BlockDefines = Object.freeze({ held: [] });
