import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { ExternalDeclaration } from "../../inkjs/compiler/Parser/ParsedHierarchy/Declaration/ExternalDeclaration";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Stitch } from "../../inkjs/compiler/Parser/ParsedHierarchy/Stitch";
import { Weave } from "../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import type { SparkdownSyntaxNodeRef } from "../types/SparkdownSyntaxNodeRef";
import { topLevelStatements } from "../utils/declarationOnly";
import { documentText } from "../utils/documentString";
import { indexOfWord } from "../utils/indexOfWord";
import {
  addToWeave,
  closestWeave,
  isClosedFunctionFlow,
  lastStoryEntry,
  placedContent,
  refusedAtTopLevel,
} from "../utils/storyAssembly";
import { topLevelNodes } from "../utils/topLevelNodes";
import type { LoweredFlow, ScriptFacts, StoryFlows } from "../validators/contracts";
import { CompilationAnnotator, type CompiledBlock } from "./annotators/CompilationAnnotator";

export class LoweredScript implements StoryFlows {
  protected _annotator?: CompilationAnnotator;
  protected _text?: Text;
  protected _nodes?: readonly SyntaxNode[];
  protected _declares?: ReadonlyMap<number, boolean>;
  protected _blocks = new Map<number, CompiledBlock | undefined>();

  constructor(
    protected readonly tree: Tree,
    protected readonly read: (from: number, to: number) => string,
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
    if (placed instanceof Stitch) return lastStoryEntry(this.entriesBefore(index)) instanceof Knot ? [] : [placed];
    if (!(placed instanceof Weave)) return [];
    const flows = placedContent(placed, block.uuid).filter((obj) => obj instanceof FlowBase);
    if (flows.length === 0 || this.declares.get(this.nodes[index]!.from) === true) return flows;
    const entries = this.entriesBefore(index);
    if (lastStoryEntry(entries) instanceof FlowBase) return [];
    const open = closestWeave(entries);
    return !open || entries.includes(open) ? flows : [];
  }

  protected entriesBefore(index: number): ParsedObject[] {
    let start = index - 1;
    for (; start > 0; start -= 1) {
      const flow = this.placedBlock(start)?.content?.[0];
      if (flow instanceof Knot && !isClosedFunctionFlow(flow)) break;
    }
    const entries: ParsedObject[] = [];
    for (let i = Math.max(0, start); i < index; i += 1) {
      const block = this.placedBlock(i);
      const flow = block?.content?.[0];
      const last = lastStoryEntry(entries);
      if (flow instanceof Knot || (flow instanceof Stitch && !(last instanceof Knot))) {
        entries.push(flow);
      } else if (flow instanceof ExternalDeclaration) {
        entries.push(new Weave([flow]));
      } else if (flow instanceof Weave && !(last instanceof FlowBase) && this.declares.get(this.nodes[i]!.from) !== true) {
        const content = placedContent(flow, block!.uuid);
        const open = closestWeave(entries);
        if (open) addToWeave(open, content);
        else entries.push(new Weave(content));
      }
    }
    return entries;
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
