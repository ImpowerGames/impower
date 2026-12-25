import { KIND_DEFAULTS } from "../../../../../compiler/syntax/amendSyntax";
import { initialReads, type Target } from "./InitialReads";
import type { Reference } from "../Flow/FunctionReads";
import type { VariableAssignment } from "./VariableAssignment";

type BlocksByMember = Map<string | null, VariableAssignment[]>;

interface KindBlocks {
  readonly all: VariableAssignment[];
  readonly definitionsOf: BlocksByMember;
  readonly amendmentsOf: BlocksByMember;
}

function targetOf(declaration: VariableAssignment): Target {
  const { amends, variableName } = declaration;
  if (amends) return { kind: amends.type, member: amends.name === KIND_DEFAULTS ? null : amends.name };
  return initialReads(declaration).defines ?? { kind: variableName, member: null };
}

function addTo(blocks: BlocksByMember, member: string | null, block: VariableAssignment): void {
  const ofMember = blocks.get(member);
  if (ofMember) ofMember.push(block);
  else blocks.set(member, [block]);
}

export class DeclaredBlocks {
  private readonly _kinds = new Map<string, KindBlocks>();

  constructor(
    readonly all: readonly VariableAssignment[],
    readonly stores: ReadonlyMap<string, VariableAssignment>,
  ) {
    for (const block of all) {
      const { kind, member } = targetOf(block);
      const blocks = this.blocksOf(kind);
      blocks.all.push(block);
      addTo(block.amends ? blocks.amendmentsOf : blocks.definitionsOf, member, block);
    }
  }

  definitionsOf(kind: string, member: string | null = null): readonly VariableAssignment[] {
    const definitionsOf = this._kinds.get(kind)?.definitionsOf;
    return [...(definitionsOf?.get(null) ?? []), ...((member && definitionsOf?.get(member)) || [])];
  }

  firstDefinitionOfSame(block: VariableAssignment): VariableAssignment {
    const { kind, member } = targetOf(block);
    return this._kinds.get(kind)?.definitionsOf.get(member)?.[0] ?? block;
  }

  builtOnBy(block: VariableAssignment): readonly VariableAssignment[] {
    const { kind, member } = targetOf(block);
    const { definitionsOf } = this.blocksOf(kind);
    return this.lineageOf(kind, member).flatMap((name) => (name === member ? [] : (definitionsOf.get(name) ?? [])));
  }

  extendedBy(block: VariableAssignment): readonly VariableAssignment[] {
    const { kind, member } = targetOf(block);
    const definitions = this.definitionsOf(kind, member);
    if (!block.amends) return definitions;
    const { amendmentsOf } = this.blocksOf(kind);
    return [...definitions, ...this.lineageOf(kind, member).flatMap((name) => amendmentsOf.get(name) ?? [])];
  }

  declarationsNamed({ name, member }: Reference): readonly VariableAssignment[] {
    const store = this.stores.get(name);
    return [...(store ? [store] : []), ...this.blocksRead(name, member)];
  }

  private blocksRead(kind: string, member: string | null | undefined): readonly VariableAssignment[] {
    const blocks = this._kinds.get(kind);
    if (!blocks) return [];
    if (member === undefined) return blocks.all;
    return this.lineageOf(kind, member).flatMap((name) => [
      ...(blocks.definitionsOf.get(name) ?? []),
      ...(blocks.amendmentsOf.get(name) ?? []),
    ]);
  }

  private lineageOf(kind: string, member: string | null): readonly (string | null)[] {
    const lineage = new Set([null, member]);
    for (const name of lineage) {
      if (name === null) continue;
      for (const definition of this.blocksOf(kind).definitionsOf.get(name) ?? []) {
        const parent = targetOf(definition).parent;
        if (parent) lineage.add(parent);
      }
    }
    return [...lineage];
  }

  private blocksOf(kind: string): KindBlocks {
    const blocks = this._kinds.get(kind) ?? {
      all: [],
      definitionsOf: new Map(),
      amendmentsOf: new Map(),
    };
    this._kinds.set(kind, blocks);
    return blocks;
  }
}
