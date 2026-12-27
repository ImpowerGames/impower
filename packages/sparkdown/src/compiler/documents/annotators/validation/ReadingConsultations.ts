import type { ChangeDesc } from "@codemirror/state";
import type { LoweredReadingError } from "./luauScanContext";
import { mapSpan, type Span } from "./SpansAcrossEdits";

export interface LoweredReading {
  readonly body: Span;
  readonly errors: readonly LoweredReadingError[];
}

export interface Consultation {
  readonly node: Span;
  readonly reading: LoweredReading;
}

const sameErrors = (a: readonly LoweredReadingError[], b: readonly LoweredReadingError[]): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every((error, i) => error.message === b[i]!.message && error.from === b[i]!.from && error.to === b[i]!.to));

export class ReadingConsultations {
  known: readonly Consultation[] = [];
  changed: readonly Span[] = [];
  private walked: Consultation[] = [];

  begin(): void {
    this.walked = [];
  }

  add(node: Span, reading: LoweredReading): void {
    const last = this.walked.at(-1);
    if (last?.reading === reading && last.node.from === node.from && last.node.to === node.to) return;
    this.walked.push({ node: { from: node.from, to: node.to }, reading });
  }

  map(changes: ChangeDesc): void {
    const mapped = new Map<LoweredReading, LoweredReading>();
    const mapReading = (reading: LoweredReading): LoweredReading => {
      let moved = mapped.get(reading);
      if (!moved) {
        moved = {
          body: mapSpan(reading.body, changes),
          errors: reading.errors.map((error) => ({ ...error, ...mapSpan(error, changes) })),
        };
        mapped.set(reading, moved);
      }
      return moved;
    };
    this.known = this.known.map(({ node, reading }) => ({ node: mapSpan(node, changes), reading: mapReading(reading) }));
  }

  settle(touched: (span: Span) => boolean, readingAt: (offset: number) => LoweredReading | undefined): void {
    const kept: Consultation[] = [];
    const changed: Span[] = [];
    for (const consultation of this.known) {
      const { node, reading } = consultation;
      if (touched(node)) continue;
      if (!touched(reading.body)) {
        kept.push(consultation);
        continue;
      }
      const now = readingAt(node.from);
      if (now && sameErrors(now.errors, reading.errors)) kept.push({ node, reading: now });
      else changed.push({ from: node.from, to: node.from });
    }
    this.changed = changed;
    this.known = [...kept, ...this.walked];
  }
}
