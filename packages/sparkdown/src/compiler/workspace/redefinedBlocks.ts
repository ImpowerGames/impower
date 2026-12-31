import { getContextEntry } from "../syntax/contextEntries";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import { namesLibraryFunction } from "../syntax/definitionTargets";
import type { DefinitionTarget, RedefinedBlockLookup } from "../types/definitionTypes";

type Context = Record<string, Record<string, unknown>>;

interface PlacedBlock {
  readonly uri: string;
  readonly from: number;
  readonly block: CompiledBlock;
}

interface Definition {
  readonly at: PlacedBlock;
  readonly isRead: boolean;
}

const keyOf = ({ type, name }: DefinitionTarget): string => `${type}\u0000${name}`;

function definedIn({ definition, context, amendment }: CompiledBlock): DefinitionTarget | undefined {
  if (amendment) return undefined;
  if (definition) return definition;
  for (const [type, structs] of Object.entries(context ?? {})) {
    for (const name of Object.keys(structs)) return { type, name };
  }
  return undefined;
}

export class RedefinedBlocks implements RedefinedBlockLookup {
  protected readonly _placed = new Map<string, Set<number>>();

  constructor(blocks: Iterable<PlacedBlock>, builtins: Context | undefined) {
    const first = new Map<string, Definition>();
    for (const at of blocks) {
      const target = definedIn(at.block);
      if (!target || namesLibraryFunction(target)) continue;
      const key = keyOf(target);
      const isRead = at.block.definition !== undefined;
      const earlier = first.get(key);
      if (getContextEntry(builtins, target.type, target.name) !== undefined || earlier?.isRead || (earlier && !isRead)) {
        this.add(at);
        continue;
      }
      if (earlier) this.add(earlier.at);
      first.set(key, { at, isRead });
    }
  }

  protected add({ uri, from }: PlacedBlock): void {
    const placed = this._placed.get(uri) ?? new Set<number>();
    this._placed.set(uri, placed.add(from));
  }

  has(uri: string, from: number): boolean {
    return !!this._placed.get(uri)?.has(from);
  }
}
