import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ExternalDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import { Stitch } from "../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import type { SparkdownSyntaxNodeRef } from "../types/SparkdownSyntaxNodeRef";
import { topLevelStatements } from "../utils/declarationOnly";
import { documentText } from "../utils/documentString";
import { indexOfWord } from "../utils/indexOfWord";
import { nodeNameSet } from "../utils/nodeNameSet";
import {
  addToWeave,
  closestWeave,
  isClosedFunctionFlow,
  placedContent,
  refusedAtTopLevel,
} from "../utils/storyAssembly";
import { topLevelNodes } from "../utils/topLevelNodes";
import type { LoweredFlow, ScriptFacts, ScriptStory } from "../validators/contracts";
import { CompilationAnnotator, type CompiledBlock } from "./annotators/CompilationAnnotator";

const HEADERS = nodeNameSet(["Scene", "Branch", "LuauExternalDeclaration"]);
const FUNCTIONS = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionAttributes"]);
const EXPLICIT = nodeNameSet(["LuauSparkdownExplicitStatement", "LuauSparkdownExplicitBlockStatement"]);

interface StoryEntry {
  index: number;
  entry: FlowBase | ExternalDeclaration;
}

export class LoweredScript implements ScriptStory {
  protected _annotator?: CompilationAnnotator;
  protected _text?: Text;
  protected _nodes?: readonly SyntaxNode[];
  protected _declares?: ReadonlyMap<number, boolean>;
  protected _blocks = new Map<number, CompiledBlock | undefined>();

  constructor(
    protected readonly tree: Tree,
    readonly read: (from: number, to: number) => string,
    protected readonly facts: ScriptFacts,
  ) {}

  flowsAt(statementFrom: number): readonly LoweredFlow[] {
    const index = this.nodes.findIndex((node) => node.from === statementFrom);
    const block = this.placedBlock(index);
    if (!block) return [];
    const hoisted = (block.hoistedKnots ?? []).filter((obj) => obj instanceof FlowBase);
    return [...hoisted, ...this.storyFlows(index, block)].flatMap((flow) => {
      const placed = flow.isFunction || !(flow instanceof Knot) ? this.named(flow, statementFrom) : undefined;
      return placed ? [placed] : [];
    });
  }

  protected get nodes(): readonly SyntaxNode[] {
    return (this._nodes ??= topLevelNodes(this.tree));
  }

  protected get text(): Text {
    return (this._text ??= documentText(this.read(0, this.tree.length)));
  }

  protected get declares(): ReadonlyMap<number, boolean> {
    return (this._declares ??= topLevelStatements(this.nodes, this.read));
  }

  protected block(index: number): CompiledBlock | undefined {
    if (this._blocks.has(index)) return this._blocks.get(index);
    if (!this._annotator) {
      this._annotator = new CompilationAnnotator({ builtinTypeNames: this.facts.builtinTypes });
      this._annotator.update(this.tree, this.text, this.facts.uri);
    }
    const node = this.nodes[index];
    const lowered = node && this._annotator.enter([], node as unknown as SparkdownSyntaxNodeRef)[0]?.value.type;
    this._blocks.set(index, lowered);
    return lowered;
  }

  protected placedBlock(index: number): CompiledBlock | undefined {
    const block = this.block(index);
    return block && refusedAtTopLevel(this.declares.get(this.nodes[index]!.from), block.content) ? undefined : block;
  }

  protected storyFlows(index: number, block: CompiledBlock): FlowBase[] {
    const placed = block.content?.[0];
    if (placed instanceof Knot) return [placed];
    if (placed instanceof Stitch) {
      const owner = this.entryBefore(index, (entry) => !(entry instanceof Stitch));
      return owner?.entry instanceof Knot ? [] : [placed];
    }
    if (!(placed instanceof Weave)) return [];
    const flows = placedContent(placed, block.uuid).filter((obj) => obj instanceof FlowBase);
    if (flows.length === 0 || this.declares.get(this.nodes[index]!.from) === true) return flows;
    const before = this.entryBefore(index);
    if (before?.entry instanceof FlowBase) return [];
    const entries = this.weavesBefore(index, before);
    const open = closestWeave(entries);
    return !open || entries.includes(open) ? flows : [];
  }

  protected entryBefore(index: number, matches: (entry: StoryEntry["entry"]) => boolean = () => true): StoryEntry | undefined {
    for (let i = index - 1; i >= 0; i -= 1) {
      const entry = this.entryAt(i);
      if (entry && matches(entry)) return { index: i, entry };
    }
    return undefined;
  }

  protected entryAt(index: number): StoryEntry["entry"] | undefined {
    const node = this.nodes[index]!;
    const opens =
      HEADERS.has(node.name) ||
      (FUNCTIONS.has(node.name) && !node.getChild(`${node.name}_end`)) ||
      (EXPLICIT.has(node.name) && /\bfunction\b/.test(this.read(node.from, node.to)));
    const entry = opens ? this.placedBlock(index)?.content?.[0] : undefined;
    const open = entry instanceof ExternalDeclaration || (entry instanceof FlowBase && !isClosedFunctionFlow(entry));
    return open ? entry : undefined;
  }

  protected weavesBefore(index: number, before: StoryEntry | undefined): Weave[] {
    const weaves = before ? [new Weave([before.entry])] : [];
    for (let i = before ? before.index + 1 : 0; i < index; i += 1) {
      if (this.declares.has(this.nodes[i]!.from)) continue;
      const block = this.placedBlock(i);
      const placed = block?.content?.[0];
      if (!(placed instanceof Weave)) continue;
      const content = placedContent(placed, block!.uuid);
      const open = closestWeave(weaves);
      if (open) addToWeave(open, content);
      else weaves.push(new Weave(content));
    }
    return weaves;
  }

  protected named(flow: FlowBase, statementFrom: number): LoweredFlow | undefined {
    const name = flow.identifier?.name;
    const at = flow.debugMetadata;
    if (!name || !at) return undefined;
    const text = this.text;
    const firstLine = text.lineAt(statementFrom).number - 1;
    const line = text.line(firstLine + at.startLineNumber);
    const found = indexOfWord(line.text, name);
    if (found >= 0) return { name, from: line.from + found, to: line.from + found + name.length };
    return {
      name,
      from: line.from + at.startCharacterNumber - 1,
      to: text.line(firstLine + at.endLineNumber).from + at.endCharacterNumber - 1,
    };
  }
}
