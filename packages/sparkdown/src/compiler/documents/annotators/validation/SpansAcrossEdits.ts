import type { ChangeDesc } from "@codemirror/state";

export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface HeldSpan extends Span {
  readonly holder: Span;
}

export const spanKey = ({ from, to }: Span): string => `${from}:${to}`;

const spansOutside = (spans: readonly Span[], others: readonly Span[]): Span[] => {
  const keys = new Set(others.map(spanKey));
  return spans.filter((span) => !keys.has(spanKey(span)));
};

export const mapSpan = (span: Span, changes: ChangeDesc): Span => ({
  from: changes.mapPos(span.from, 1),
  to: changes.mapPos(span.to, 1),
});

export class SpansAcrossEdits {
  known: readonly HeldSpan[] = [];
  changed: readonly Span[] = [];

  map(changes: ChangeDesc): void {
    this.known = this.known.map((span) => ({ ...mapSpan(span, changes), holder: mapSpan(span.holder, changes) }));
  }

  settle(walked: readonly HeldSpan[], touched: (span: Span) => boolean): void {
    const before = this.known.filter((span) => touched(span.holder));
    this.changed = [...spansOutside(before, walked), ...spansOutside(walked, before)];
    this.known = [...this.known.filter((span) => !touched(span.holder)), ...walked];
  }
}
