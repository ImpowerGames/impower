import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";

export interface DocumentEdit {
  version: number;
  changes: SparkdownDocumentContentChangeEvent[];
}

export const KEPT_EDITS = 512;

export class DocumentEdits {
  private edits: DocumentEdit[] = [];

  constructor(public floor: number) {}

  add(version: number, changes: SparkdownDocumentContentChangeEvent[]): void {
    this.edits.push({ version, changes });
    if (this.edits.length > KEPT_EDITS) this.floor = this.edits.shift()!.version;
  }

  since(version: number): DocumentEdit[] {
    return this.edits.filter((edit) => edit.version > version);
  }

  dropThrough(version: number): void {
    this.edits = this.since(version);
    this.floor = version;
  }
}
