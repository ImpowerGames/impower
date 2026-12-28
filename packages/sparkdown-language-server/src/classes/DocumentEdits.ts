import type { ReplacedText } from "../utils/replacedText";

export interface DocumentEdit {
  version: number;
  replaced: ReplacedText[];
}

export const KEPT_EDITS = 512;

export class DocumentEdits {
  private edits: DocumentEdit[] = [];

  constructor(public floor: number) {}

  add(version: number, replaced: ReplacedText[]): void {
    this.edits.push({ version, replaced });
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
