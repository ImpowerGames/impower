import { KIND_DEFAULTS } from "../../../../../compiler/syntax/amendSyntax";
import { initialReads, type InitialReads, type Target } from "./InitialReads";
import type { VariableAssignment } from "./VariableAssignment";

type BlocksByMember = Map<string | null, VariableAssignment[]>;

interface KindBlocks {
  readonly all: VariableAssignment[];
  readonly definitions: VariableAssignment[];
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

const isDeclared = (block: VariableAssignment): boolean => !!block.expression || block.isPreludeDeclaration;

export class DeclaredBlocks {
  private readonly _kinds = new Map<string, KindBlocks>();
  private readonly _runsScript = new Map<VariableAssignment, boolean>();

  constructor(
    readonly all: readonly VariableAssignment[],
    private readonly _isScriptName: (name: string) => boolean,
  ) {
    for (const block of all) {
      const { kind, member } = targetOf(block);
      const blocks = this.blocksOf(kind);
      blocks.all.push(block);
      if (!block.amends) blocks.definitions.push(block);
      addTo(block.amends ? blocks.amendmentsOf : blocks.definitionsOf, member, block);
    }
  }

  definitionsOf(kind: string, member?: string | null): readonly VariableAssignment[] {
    const definitionsOf = this._kinds.get(kind)?.definitionsOf;
    return [...(definitionsOf?.get(null) ?? []), ...((member && definitionsOf?.get(member)) || [])];
  }

  extendedBy(block: VariableAssignment): readonly VariableAssignment[] {
    const { kind, member } = targetOf(block);
    const definitions = this.definitionsOf(kind, member);
    if (!block.amends) return definitions;
    const { definitions: members, definitionsOf, amendmentsOf } = this.blocksOf(kind);
    const isKindDeclared = definitionsOf.get(null)?.some(isDeclared);
    return [...(isKindDeclared ? definitions : members), ...(amendmentsOf.get(member) ?? [])];
  }

  inheritingFrom(block: VariableAssignment): readonly VariableAssignment[] {
    const { kind, member } = targetOf(block);
    return block.amends && member === null ? this.blocksOf(kind).definitions : [];
  }

  reachedFrom(reads: InitialReads): ReadonlySet<VariableAssignment> {
    const reached = new Set<VariableAssignment>();
    const kinds = new Set<string>();
    const readers = [reads];
    for (let reader = readers.pop(); reader; reader = readers.pop()) {
      for (const { name } of reader.references) {
        if (kinds.has(name)) continue;
        kinds.add(name);
        for (const block of this._kinds.get(name)?.all ?? []) {
          reached.add(block);
          readers.push(initialReads(block));
        }
      }
    }
    return reached;
  }

  runsScript(declaration: VariableAssignment): boolean {
    const known = this._runsScript.get(declaration);
    if (known !== undefined) return known;
    const reads = initialReads(declaration);
    const runs =
      reads.runsStoryCode ||
      [...reads.calledLibraries].some(this._isScriptName) ||
      (reads.makesInstances && [...this.reachedFrom(reads)].some((block) => initialReads(block).statesInit));
    this._runsScript.set(declaration, runs);
    return runs;
  }

  private blocksOf(kind: string): KindBlocks {
    const blocks = this._kinds.get(kind) ?? {
      all: [],
      definitions: [],
      definitionsOf: new Map(),
      amendmentsOf: new Map(),
    };
    this._kinds.set(kind, blocks);
    return blocks;
  }
}
