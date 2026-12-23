import type { PreviewLineResult } from "@impower/spark-editor-protocol/src/protocols/textDocument/PreviewLineMessage";
import type { PublishDiagnosticsParams } from "@impower/spark-editor-protocol/src/protocols/textDocument/PublishDiagnosticsMessage";
import { effect } from "@preact/signals";
import workspace, { type ShownBeatDescription } from "./WorkspaceStore";

export interface PreviewLineSources {
  caret: () => { uri: string; line: number } | undefined;
  shownBeatDescription: () => ShownBeatDescription;
  getPreviewLine: (uri: string, line: number) => Promise<PreviewLineResult>;
  onPublishedDiagnostics: (
    listener: (params: PublishDiagnosticsParams) => void,
  ) => () => void;
}

export default class WorkspacePreviewLine {
  protected readonly _sources: PreviewLineSources;

  protected readonly _disposers: (() => void)[];

  protected _caret: { uri: string; line: number } | undefined;

  protected _shown: ShownBeatDescription = null;
  protected _fallback?: PreviewLineResult;

  protected _request = 0;

  constructor(sources: PreviewLineSources) {
    this._sources = sources;
    this._disposers = [
      sources.onPublishedDiagnostics(({ uri }) => {
        if (uri === this._caret?.uri) {
          void this.refresh();
        }
      }),
      effect(() => {
        const caret = sources.caret();
        const shown = sources.shownBeatDescription();
        if (
          caret?.uri !== this._caret?.uri ||
          caret?.line !== this._caret?.line
        ) {
          this._caret = caret;
          this._shown = shown;
          this._fallback = undefined;
          void this.refresh();
        } else if (shown !== this._shown) {
          this._shown = shown;
          this.publish();
        }
      }),
    ];
  }

  async refresh() {
    const caret = this._caret;
    const request = ++this._request;
    this.publish();
    if (!caret) return;
    try {
      const preview = await this._sources.getPreviewLine(caret.uri, caret.line);
      if (request !== this._request) {
        return;
      }
      this._fallback = preview;
      this.publish();
    } catch (err) {
      console.error(err);
    }
  }

  private publish() {
    const preview = this._fallback?.kind === "synth" ? this._fallback : this._shown ?? this._fallback;
    workspace.previewLine.value = this._caret && preview ? { ...this._caret, preview } : null;
  }

  dispose() {
    this._request++;
    this._disposers.forEach((dispose) => dispose());
  }
}
