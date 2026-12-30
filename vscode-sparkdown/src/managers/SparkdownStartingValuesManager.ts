import type { ChangeStartingValuesParams } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeStartingValuesMessage";
import {
  forgetPlayedScene,
  forgetPlayedValues,
  movePlayedPlaceLines,
  playedPlaceLinesOf,
  playedValuesFrom,
  recordPlayedValues,
  type PlayedValues,
} from "@impower/sparkdown/src/program/playedValues";
import {
  changeStartingValues,
  movePlaceLines,
  placeLinesOf,
  startingValuesFrom,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import * as vscode from "vscode";
import { documentLines } from "../utils/documentLines";
import { mapLineSpan, type LineSpan } from "../utils/routePins";

const STARTING_VALUES_STATE_KEY = "sparkdown.gamePreview.startingValues";
const PLAYED_VALUES_STATE_KEY = "sparkdown.gamePreview.playedValues";

export interface KeptStartingValues {
  values: StartingValues;
  played: PlayedValues;
}

interface PlaceLineMark {
  line: number;
  span: LineSpan;
}

export class SparkdownStartingValuesManager {
  private static _instance: SparkdownStartingValuesManager;
  static get instance(): SparkdownStartingValuesManager {
    if (!this._instance) {
      this._instance = new SparkdownStartingValuesManager();
    }
    return this._instance;
  }

  protected _workspaceState?: vscode.Memento;

  protected _marksOfOpenDocuments = new Map<string, PlaceLineMark[]>();

  protected _onDidChangeValues = new vscode.EventEmitter<KeptStartingValues>();
  readonly onDidChangeValues = this._onDidChangeValues.event;

  activate(context: vscode.ExtensionContext) {
    this._workspaceState = context.workspaceState;
    for (const document of vscode.workspace.textDocuments) {
      this.markOpenDocument(document);
    }
    context.subscriptions.push(
      this._onDidChangeValues,
      vscode.workspace.onDidOpenTextDocument((document) =>
        this.markOpenDocument(document),
      ),
      vscode.workspace.onDidCloseTextDocument((document) =>
        this._marksOfOpenDocuments.delete(document.uri.toString()),
      ),
    );
  }

  get values(): StartingValues {
    return startingValuesFrom(
      this._workspaceState?.get(STARTING_VALUES_STATE_KEY),
    );
  }

  get played(): PlayedValues {
    return playedValuesFrom(this._workspaceState?.get(PLAYED_VALUES_STATE_KEY));
  }

  async change({
    start,
    changes,
    forget,
    forgetAll,
  }: ChangeStartingValuesParams) {
    const played = this.played;
    await this.keep({
      values: changeStartingValues(this.values, start, changes),
      played: forgetAll
        ? forgetPlayedScene(played, start)
        : forgetPlayedValues(played, start, forget ?? []),
    });
  }

  async recordPlayed(run: PlayedValues) {
    await this.keep({
      values: this.values,
      played: recordPlayedValues(this.played, run),
    });
  }

  protected async keep(kept: KeptStartingValues) {
    const saved = this.store(kept);
    for (const document of vscode.workspace.textDocuments) {
      this.markOpenDocument(document, kept);
    }
    await saved;
  }

  protected async store({ values, played }: KeptStartingValues) {
    const state = this._workspaceState;
    if (!state) {
      throw new Error(
        "Starting values are not kept before the extension activates",
      );
    }
    await Promise.all([
      state.update(STARTING_VALUES_STATE_KEY, values),
      state.update(PLAYED_VALUES_STATE_KEY, played),
    ]);
    this._onDidChangeValues.fire({ values: this.values, played: this.played });
  }

  protected markOpenDocument(
    document: vscode.TextDocument,
    { values, played }: KeptStartingValues = this,
  ) {
    const uri = document.uri.toString();
    const lines = documentLines(document);
    const marks = [
      ...new Set([
        ...placeLinesOf(values, uri),
        ...playedPlaceLinesOf(played, uri),
      ]),
    ]
      .filter((line) => line < lines.lineCount)
      .map((line) => ({ line, span: lines.lineSpan(line) }));
    if (marks.length > 0) {
      this._marksOfOpenDocuments.set(uri, marks);
    } else {
      this._marksOfOpenDocuments.delete(uri);
    }
  }

  moveThroughEdit(change: vscode.TextDocumentChangeEvent) {
    const uri = change.document.uri.toString();
    const marks = this._marksOfOpenDocuments.get(uri);
    if (!marks || change.contentChanges.length === 0) {
      return;
    }
    const lines = documentLines(change.document);
    const moves = new Map<number, number | null>();
    const moved: PlaceLineMark[] = [];
    for (const mark of marks) {
      const span = mapLineSpan(mark.span, change.contentChanges, lines);
      const line = span ? lines.lineAt(span.lineStart) : null;
      moves.set(mark.line, line);
      if (span && line !== null) {
        moved.push({ line, span });
      }
    }
    this._marksOfOpenDocuments.set(uri, moved);
    const { values, played } = this;
    const next = {
      values: movePlaceLines(values, uri, moves),
      played: movePlayedPlaceLines(played, uri, moves),
    };
    if (next.values !== values || next.played !== played) {
      this.store(next).catch(console.error);
    }
  }
}
