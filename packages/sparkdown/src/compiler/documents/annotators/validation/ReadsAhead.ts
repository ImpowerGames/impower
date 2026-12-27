import type { ChangeDesc } from "@codemirror/state";
import type { LexedAhead } from "../../../typecheck/bridge/luauDocumentCache";
import { mapSpan, type Span } from "./SpansAcrossEdits";

export interface ReadAhead extends Span {
  readonly node: Span;
  readonly lexed?: LexedAhead | null;
}

const mapLexed = (lexed: LexedAhead, changes: ChangeDesc): LexedAhead => ({ ...lexed, ...mapSpan(lexed, changes) });

const sameLexed = (a: LexedAhead | null, b: LexedAhead | null): boolean =>
  a === b || (!!a && !!b && a.from === b.from && a.to === b.to && a.kind === b.kind && a.open === b.open);

export class ReadsAhead {
  known: readonly ReadAhead[] = [];
  changed: readonly Span[] = [];
  private walked: ReadAhead[] = [];
  private edited = false;

  begin(): void {
    this.walked = [];
  }

  add(read: ReadAhead): void {
    this.walked.push(read);
  }

  map(changes: ChangeDesc): void {
    this.edited = true;
    this.known = this.known.map((read) => ({
      ...mapSpan(read, changes),
      node: mapSpan(read.node, changes),
      lexed: read.lexed && mapLexed(read.lexed, changes),
    }));
  }

  settle(touched: (span: Span) => boolean, lexedAt: (offset: number) => LexedAhead | null): void {
    const kept = this.known.filter(({ node }) => !touched(node));
    this.changed = this.edited
      ? kept
          .filter((read) => touched(read) || (read.lexed !== undefined && !sameLexed(read.lexed, lexedAt(read.from))))
          .map(({ node }) => node)
      : [];
    this.edited = false;
    this.known = [...kept, ...this.walked];
  }
}
