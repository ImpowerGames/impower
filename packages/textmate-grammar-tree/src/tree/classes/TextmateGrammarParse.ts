import {
  type Input,
  NodeSet,
  NodeType,
  type PartialParse,
  Tree,
  TreeBuffer,
  TreeFragment,
} from "@lezer/common";
import { Compiler, type CompilerJournal } from "../../compiler/classes/Compiler";
import { FlatBufferCursor } from "../../compiler/classes/FlatBufferCursor";
import { type Packet } from "../../compiler/classes/Packet";
import { type IReusedRecords } from "../../compiler/types/IReusedRecords";
import { runRecords } from "../../compiler/utils/runRecords";
import { NodeID } from "../../core/enums/NodeID";
import { Grammar } from "../../grammar/classes/Grammar";
import { ResumableTokenizer } from "../../grammar/classes/ResumableTokenizer";
import { cachedCompilerProp } from "../props/cachedCompilerProp";
import { recordTextAfter } from "../utils/textAfter";
import { TextmateParseRegion } from "./TextmateParseRegion";

export class TextmateGrammarParse implements PartialParse {
  declare grammar: Grammar;

  declare nodeSet: NodeSet;

  declare protected region: TextmateParseRegion;

  declare protected compiler: Compiler;

  declare protected journal?: CompilerJournal;

  declare protected tokenizer: ResumableTokenizer;

  declare parsedPos: number;

  declare stoppedAt: number | null;

  declare performance?: number;

  protected consecutiveEmptyMatchCount = 0;

  constructor(
    grammar: Grammar,
    nodeSet: NodeSet,
    input: Input,
    fragments: readonly TreeFragment[],
    ranges: { from: number; to: number }[],
    lookaheadStart?: (input: Input, pos: number) => number,
  ) {

    this.grammar = grammar;
    this.nodeSet = nodeSet;
    this.stoppedAt = null;

    const newest = fragments.find(
      (f) => f.tree.prop(cachedCompilerProp)?.grammar === grammar,
    )?.tree;

    this.region = new TextmateParseRegion(
      input,
      ranges,
      fragments.filter((f) => f.tree === newest),
    );

    const cachedCompiler = newest?.prop(cachedCompilerProp);
    if (
      cachedCompiler &&
      this.region.edit &&
      this.returnToEpochOf(newest!, cachedCompiler)
    ) {
      this.journal = cachedCompiler.beginParseJournal();
      const restartFrom = cachedCompiler.reuse(
        this.region.edit.from,
        this.region.edit.to,
        this.region.edit.offset,
        this.region.edit.keepsEnd,
        lookaheadStart && ((pos) => lookaheadStart(input, pos)),
      );
      if (restartFrom != null) {
        this.region.from = restartFrom;
        this.region.noteReadTo(this.region.edit.from);
        if (restartFrom >= this.region.to) {
          this.region.noteEndKept();
        }
        this.compiler = cachedCompiler;
      }
    }

    this.parsedPos = this.region.from;

    if (!this.compiler) {
      this.compiler = new Compiler(grammar);
    }

    const resume = this.compiler.resumeState;
    this.compiler.resumeState = undefined;
    const base =
      resume && resume.openedAtAbs.length > 0
        ? Math.min(resume.openedAtAbs[0]!, this.region.from)
        : this.region.from;
    const anchor = this.findLineStart(base);

    this.tokenizer = new ResumableTokenizer(
      grammar,
      (pos: number) => this.region.next(pos),
      anchor,
    );
    if (resume) {
      this.tokenizer.restore(resume, this.region.from);
    } else if (this.region.from > anchor) {
      this.tokenizer.skip(this.region.from - anchor);
    }
    this.tokenizer.emitSplitSignals = true;
  }

  protected returnToEpochOf(tree: Tree, compiler: Compiler): boolean {
    const epoch = (tree as { __compilerEpoch?: number }).__compilerEpoch;
    if (epoch === undefined || epoch === compiler.reuseEpoch) {
      return true;
    }
    if (!compiler.canRollBackTo(epoch)) {
      return false;
    }
    compiler.rollback();
    return true;
  }

  get done() {
    return this.parsedPos >= this.region.to && this.canRest;
  }

  protected get canRest() {
    return !this.tokenizer.hasOpenFrames || this.stoppedInOpenBlock;
  }

  protected get stoppedInOpenBlock() {
    const pos = this.parsedPos;
    return (
      this.stoppedAt != null &&
      pos > this.stoppedAt &&
      pos < this.region.input.length &&
      this.region.input.read(pos - 1, pos) === "\n"
    );
  }

  stopAt(pos: number) {
    this.region.to = pos;
    this.stoppedAt = pos;
  }

  advance(): Tree | null {
    if (
      this.stoppedAt &&
      this.parsedPos >= this.stoppedAt &&
      this.canRest
    ) {
      return this.finish();
    }

    this.nextChunk();

    const reused = this.tryToReuseAhead();
    if (reused) {
      this.compiler.ahead = undefined;
    }

    this.compiler.step();

    if (this.done) {
      return this.finish();
    }

    return null;
  }

  protected finish(): Tree {
    if (this.journal) {
      this.journal.finished = true;
    }
    const leavesBlockOpen = this.tokenizer.hasOpenFrames;
    this.flushPendingIntoCompiler();
    if (leavesBlockOpen) {
      this.compiler.markUnfinished();
    }

    const nodeSet = this.nodeSet;
    const topID = NodeID.top;

    const start = this.region.original.from;
    const to = Math.min(this.region.original.length, this.parsedPos);
    const length = to - start;

    this.compiler.settleReparsedFrom();
    const result = this.compiler.finish(length);

    if (result) {
      const buffer = result.cursor;
      const maxBufferLength = result.maxBufferLength;
      const reused = result.reused.map((b) =>
        "buffer" in b
          ? (b.tree ??= new TreeBuffer(b.buffer, b.length, nodeSet))
          : this.reusedTree(b, maxBufferLength),
      ) as unknown as readonly Tree[];
      const tree = Tree.build({
        topID,
        buffer,
        nodeSet,
        reused,
        start,
        length,
        maxBufferLength,
      });
      // workaround(@lezer/common): Tree offers no public way to attach a NodeProp after construction, so the private props field is written directly (seen with @lezer/common 1.5.2)
      const props = Object.create(null);
      props[(cachedCompilerProp as any).id] = this.compiler;
      (tree as any).props = props;
      (tree as any).__compilerEpoch = this.compiler.reuseEpoch;
      recordTextAfter(tree, this.region.input, to, this.region.readTo);

      return tree;
    }
    const topNode = this.compiler.grammar.nodes[topID];
    const topNodeType = topNode?.props["nodeType"];
    return new Tree(topNodeType, [], [], length);
  }

  protected reusedTree(run: IReusedRecords, maxBufferLength: number): Tree {
    if (!run.tree || run.maxBufferLength !== maxBufferLength) {
      const { records, reused } = runRecords(run, maxBufferLength);
      const built = Tree.build({
        topID: NodeID.none,
        buffer: new FlatBufferCursor(records, records.length),
        nodeSet: this.nodeSet,
        reused: reused as unknown as readonly Tree[],
        start: 0,
        length: run.length,
        maxBufferLength,
      });
      run.tree = new Tree(NodeType.none, built.children, built.positions, run.length);
      run.maxBufferLength = maxBufferLength;
      run.previous = undefined;
    }
    return run.tree;
  }

  protected findLineStart(pos: number): number {
    let from = pos;
    while (from > 0) {
      const start = Math.max(0, from - 1024);
      const text = this.region.input.read(start, from);
      const idx = text.lastIndexOf("\n");
      if (idx >= 0) {
        return start + idx + 1;
      }
      from = start;
    }
    return 0;
  }

  protected flushPendingIntoCompiler() {
    const pending = this.tokenizer.flushPending();
    if (pending) {
      this.compiler.add(pending);
    }
  }

  protected advanceTokenizerTo(absolutePos: number) {
    const delta = absolutePos - this.tokenizer.absolutePos;
    if (delta > 0) {
      this.tokenizer.skip(delta);
    }
  }

  protected appendAhead(ahead: Packet) {
    this.compiler.append(ahead);
    this.region.noteEndKept();
  }

  protected lastStepFrom = -1;

  protected aheadFitsRegion(): boolean {
    const last = this.compiler.ahead?.last;
    if (!last) {
      return true;
    }
    if (last.to > this.region.original.to) {
      return false;
    }
    return (
      !last.unfinished ||
      (last.to >= this.region.to && last.to < this.region.input.length)
    );
  }

  protected tryPureSplice(): boolean {
    const ahead = this.compiler.ahead;
    if (!ahead?.first || !this.region.contiguous) {
      return false;
    }
    if (!this.tokenizer.flushableNow || this.tokenizer.done) {
      return false;
    }
    const pos = this.parsedPos;
    if (pos === this.lastStepFrom) {
      return false;
    }
    if (pos > ahead.first.from) {
      const splitAhead = ahead.findAheadSplitPoint(pos - 1);
      if (!splitAhead.chunk || splitAhead.index == null) {
        return false;
      }
      this.compiler.ahead = ahead.split(splitAhead.index).right;
    }
    const first = this.compiler.ahead!.first;
    if (
      !first ||
      first.from !== pos ||
      !first.startsPure ||
      !this.aheadFitsRegion() ||
      pos === 0 ||
      this.region.input.read(pos - 1, pos) !== "\n"
    ) {
      return false;
    }
    this.flushPendingIntoCompiler();
    this.appendAhead(this.compiler.ahead!);
    this.compiler.ahead = undefined;
    this.advanceTokenizerTo(this.compiler.packet.last!.to);
    this.parsedPos = this.compiler.packet.last!.to;
    return true;
  }

  protected tryImpureSplice(): boolean {
    let ahead = this.compiler.ahead;
    if (!ahead?.first || !this.region.contiguous) {
      return false;
    }
    if (this.parsedPos > ahead.first.from) {
      const next = ahead.findAheadSplitPoint(this.parsedPos - 1);
      if (!next.chunk || next.index == null) {
        this.compiler.ahead = undefined;
        return false;
      }
      if (next.index > 0) {
        ahead = ahead.split(next.index).right;
        this.compiler.ahead = ahead;
      }
    }
    const first = ahead.first;
    if (!first) {
      return false;
    }
    if ((ahead.last?.to ?? 0) < this.region.to || !this.aheadFitsRegion()) {
      return false;
    }
    if (!this.tokenizer.hasOpenFrames || this.tokenizer.done) {
      return false;
    }
    if (
      first.startsPure ||
      !first.spliceSafe ||
      !first.resume ||
      !first.entrySeeds
    ) {
      return false;
    }
    if (this.parsedPos !== first.from) {
      return false;
    }
    if (!this.tokenizer.atFreshPosition) {
      return false;
    }
    if (!this.tokenizer.matchesResume(first.resume)) {
      return false;
    }

    this.flushPendingIntoCompiler();
    const arriving = this.compiler.packet.last;
    const seeds = first.entrySeeds;
    const seedLen = seeds.ids.length;
    if (!arriving || arriving.stack.length !== seedLen) {
      return false;
    }
    const deltas: number[] = [];
    const trueAbs: number[] = [];
    for (let i = 0; i < seedLen; i++) {
      if (arriving.stack.id(i) !== seeds.ids[i]) {
        return false;
      }
      deltas.push(arriving.stack.childCount(i) - seeds.children[i]!);
      trueAbs.push(arriving.from + arriving.stack.position(i));
    }

    const frameOpenPositions = this.tokenizer.frameOpenPositions();
    const frameGroupSizes = this.tokenizer.frameGroupSizes();
    this.compiler.packet.clearScheduledSplit();
    const startIndex = this.compiler.packet.chunks.length;
    this.appendAhead(ahead);
    this.compiler.spliceFixup(
      startIndex,
      deltas,
      trueAbs,
      frameOpenPositions,
      frameGroupSizes,
    );
    this.compiler.ahead = undefined;
    this.parsedPos = this.compiler.packet.last!.to;
    this.tokenizer.finishAfterSplice();
    return true;
  }

  protected nextChunk() {
    while (
      this.parsedPos < this.region.to ||
      (!this.canRest && !this.tokenizer.done)
    ) {
      if (this.tryImpureSplice() || this.tryPureSplice()) {
        return true;
      }

      const pos = this.parsedPos;
      this.lastStepFrom = pos;

      const step = this.tokenizer.step();
      let matchLength = step.length;

      if (step.splitAt) {
        this.compiler.packet.scheduleSplit(
          step.splitAt.at,
          step.splitAt.resume,
        );
      }

      if (matchLength === 0) {
        this.consecutiveEmptyMatchCount += 1;
      } else {
        this.consecutiveEmptyMatchCount = 0;
      }
      if (this.consecutiveEmptyMatchCount > 100 && this.tokenizer.flushableNow) {
        matchLength += 1;
        this.tokenizer.skip(1);
        console.warn(
          `Possible infinite loop at pos=${pos}!`,
          JSON.stringify(this.region.input.read(Math.max(0, pos - 100), pos)),
        );
      }

      this.parsedPos = this.region.compensate(pos, matchLength);

      if (this.tokenizer.emittedAtThisLineStart) {
        this.compiler.packet.holdPureSplitAt(this.parsedPos);
      }

      let addedChunk = false;

      for (let idx = 0; idx < step.tokens.length; idx++) {
        const t = step.tokens[idx]!;

        if (!this.region.contiguous) {
          const from = this.region.compensate(pos, t[1] - pos);
          const end = this.region.compensate(pos, t[2] - pos);
          t[1] = from;
          t[2] = end;
        }

        if (this.compiler.add(t)) {
          addedChunk = true;
        }
      }

      if (addedChunk) {
        return true;
      }

      if (step.done) {
        break;
      }
    }

    return false;
  }

  protected tryToReuseAhead() {
    if (this.compiler.ahead) {
      if (!this.tokenizer.flushableNow) {
        return false;
      }
      if (this.compiler.ahead.first) {
        if (
          this.parsedPos === this.compiler.ahead.first.from &&
          this.compiler.ahead.first.startsPure &&
          this.aheadFitsRegion()
        ) {
          this.flushPendingIntoCompiler();
          this.appendAhead(this.compiler.ahead);
          this.advanceTokenizerTo(this.compiler.packet.last!.to);
          this.parsedPos = this.compiler.packet.last!.to;
          return true;
        } else if (this.parsedPos > this.compiler.ahead.first.from) {
          const splitAhead = this.compiler.ahead.findAheadSplitPoint(
            this.parsedPos,
          );
          if (splitAhead.chunk && splitAhead.index != null) {
            const aheadSplitBuffer = this.compiler.ahead.split(
              splitAhead.index,
            );
            this.compiler.ahead = aheadSplitBuffer.right;
            if (
              this.parsedPos === this.compiler.ahead.first?.from &&
              this.compiler.ahead.first.startsPure &&
              this.aheadFitsRegion()
            ) {
              this.flushPendingIntoCompiler();
              this.appendAhead(this.compiler.ahead);
              this.advanceTokenizerTo(this.compiler.packet.last!.to);
              this.parsedPos = this.compiler.packet.last!.to;
              return true;
            }
          }
        }
      }
    }
    return false;
  }
}
