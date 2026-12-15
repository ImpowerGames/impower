import type { SyntaxNode } from "@lezer/common";

export interface SyntaxNodeLike {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly parent: SyntaxNodeLike | null;
  readonly firstChild: SyntaxNodeLike | null;
  readonly lastChild: SyntaxNodeLike | null;
  readonly nextSibling: SyntaxNodeLike | null;
  readonly prevSibling: SyntaxNodeLike | null;
}

export interface LinkedNode extends SyntaxNodeLike {
  readonly parent: LinkedNode | null;
  readonly firstChild: LinkedNode | null;
  readonly lastChild: LinkedNode | null;
  readonly nextSibling: LinkedNode | null;
  readonly prevSibling: LinkedNode | null;
}

export type NodeOf<N> = N extends SyntaxNode ? SyntaxNode : N;
