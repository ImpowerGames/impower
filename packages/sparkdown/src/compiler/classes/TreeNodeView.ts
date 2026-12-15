import type { SyntaxNode } from "@lezer/common";
import { luauPositionOffset, readLuauBlock, statementsBeforeError } from "../typecheck/readLuauAst";
import type { LuauStatementSpan, NodeView } from "../validators/contracts";

type ReadText = (from: number, to: number) => string;

export class TreeNodeView implements NodeView {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  protected _parent?: NodeView | null;

  constructor(
    protected readonly syntax: SyntaxNode,
    protected readonly base: number,
    protected readonly read: ReadText,
    protected readonly depth: number,
    protected readonly linked: boolean,
    parent?: NodeView | null,
  ) {
    this.name = syntax.name;
    this.from = syntax.from - base;
    this.to = syntax.to - base;
    if (parent !== undefined) this._parent = parent;
  }

  static within(node: SyntaxNode, statement: SyntaxNode, depth: number, read: ReadText): TreeNodeView {
    return new TreeNodeView(node, statement.from, read, depth, false);
  }

  static script(top: SyntaxNode, read: ReadText): TreeNodeView[] {
    const statements: TreeNodeView[] = [];
    for (let node = top.firstChild; node; node = node.nextSibling) {
      statements.push(new TreeNodeView(node, 0, read, 0, true, null));
    }
    return statements;
  }

  get parent(): NodeView | null {
    if (this._parent === undefined) {
      const above = this.depth > 0 ? this.syntax.parent : null;
      this._parent = above ? new TreeNodeView(above, this.base, this.read, this.depth - 1, this.linked) : null;
    }
    return this._parent;
  }

  get firstChild(): NodeView | null {
    const child = this.syntax.firstChild;
    return child ? new TreeNodeView(child, this.base, this.read, this.depth + 1, this.linked, this) : null;
  }

  get lastChild(): NodeView | null {
    const child = this.syntax.lastChild;
    return child ? new TreeNodeView(child, this.base, this.read, this.depth + 1, this.linked, this) : null;
  }

  get nextSibling(): NodeView | null {
    return this.sibling(this.depth > 0 || this.linked ? this.syntax.nextSibling : null);
  }

  get prevSibling(): NodeView | null {
    return this.sibling(this.depth > 0 || this.linked ? this.syntax.prevSibling : null);
  }

  children(): readonly NodeView[] {
    const children: NodeView[] = [];
    for (let child = this.syntax.firstChild; child; child = child.nextSibling) {
      children.push(new TreeNodeView(child, this.base, this.read, this.depth + 1, this.linked, this));
    }
    return children;
  }

  text(): string {
    return this.read(this.syntax.from, this.syntax.to);
  }

  luauStatements(): readonly LuauStatementSpan[] {
    let top = this.syntax;
    for (let above = top.parent; above; above = above.parent) top = above;
    const text = this.read(0, top.to);
    const offsetOf = (position: Parameters<typeof luauPositionOffset>[0]) => luauPositionOffset(position, text);
    const { statements, errors } = readLuauBlock([this.syntax], text);
    return statementsBeforeError(this.syntax, statements, errors, offsetOf).map(({ statement }) => ({
      statement,
      from: offsetOf(statement.location.begin) - this.base,
      to: Math.min(offsetOf(statement.location.end), this.syntax.to) - this.base,
    }));
  }

  protected sibling(node: SyntaxNode | null): NodeView | null {
    if (!node) return null;
    return new TreeNodeView(node, this.base, this.read, this.depth, this.linked, this.depth > 0 ? this._parent : null);
  }
}
