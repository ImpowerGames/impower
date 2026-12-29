import type { ChangeRoutePinsParams } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import type { RoutePin } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import {
  changedRoutePins,
  type RoutePinsByScript,
} from "@impower/spark-editor-protocol/src/utils/changedRoutePins";
import * as vscode from "vscode";
import { documentLines } from "../utils/documentLines";
import {
  allRoutePins,
  mapPlayedChoiceMarks,
  mapRoutePinMarks,
  routePinMarks,
  routePinsOfMarks,
  type RoutePinMark,
} from "../utils/routePins";

export interface RouteChoices {
  pins: RoutePin[];
  played: RoutePin[];
}

type RouteChoiceKind = keyof RouteChoices;

type RouteChoicesByScript = Record<RouteChoiceKind, RoutePinsByScript>;

const KINDS: readonly RouteChoiceKind[] = ["pins", "played"];

const STATE_KEYS: Record<RouteChoiceKind, string> = {
  pins: "sparkdown.gamePreview.routePins",
  played: "sparkdown.gamePreview.playedChoices",
};

const MAP_MARKS: Record<RouteChoiceKind, typeof mapRoutePinMarks> = {
  pins: mapRoutePinMarks,
  played: mapPlayedChoiceMarks,
};

export class SparkdownRoutePinsManager {
  private static _instance: SparkdownRoutePinsManager;
  static get instance(): SparkdownRoutePinsManager {
    if (!this._instance) {
      this._instance = new SparkdownRoutePinsManager();
    }
    return this._instance;
  }

  protected _workspaceState?: vscode.Memento;

  protected _marksOfOpenDocuments = new Map<
    string,
    Record<RouteChoiceKind, RoutePinMark[]>
  >();

  protected _onDidChangeChoices = new vscode.EventEmitter<RouteChoices>();
  readonly onDidChangeChoices = this._onDidChangeChoices.event;

  activate(context: vscode.ExtensionContext) {
    this._workspaceState = context.workspaceState;
    for (const document of vscode.workspace.textDocuments) {
      this.markOpenDocument(document);
    }
    context.subscriptions.push(
      this._onDidChangeChoices,
      vscode.workspace.onDidOpenTextDocument((document) =>
        this.markOpenDocument(document),
      ),
      vscode.workspace.onDidCloseTextDocument((document) =>
        this._marksOfOpenDocuments.delete(document.uri.toString()),
      ),
    );
  }

  protected kept(kind: RouteChoiceKind): RoutePinsByScript {
    return (
      this._workspaceState?.get<RoutePinsByScript>(STATE_KEYS[kind]) ?? {}
    );
  }

  protected get byScript(): RouteChoicesByScript {
    return { pins: this.kept("pins"), played: this.kept("played") };
  }

  get choices(): RouteChoices {
    const { pins, played } = this.byScript;
    return { pins: allRoutePins(pins), played: allRoutePins(played) };
  }

  async change(change: ChangeRoutePinsParams): Promise<RouteChoices> {
    const kept = this.byScript;
    const byScript: RouteChoicesByScript = {
      pins: changedRoutePins(kept.pins, change),
      played: changedRoutePins(kept.played, change.played ?? {}),
    };
    const saved = this.store(byScript);
    for (const document of vscode.workspace.textDocuments) {
      this.markOpenDocument(document, byScript);
    }
    await saved;
    return this.choices;
  }

  protected async store(byScript: Partial<RouteChoicesByScript>) {
    const state = this._workspaceState;
    if (!state) {
      throw new Error(
        "Pins and played choices are not kept before the extension activates",
      );
    }
    await Promise.all(
      KINDS.filter((kind) => byScript[kind]).map((kind) =>
        state.update(STATE_KEYS[kind], byScript[kind]),
      ),
    );
    this._onDidChangeChoices.fire(this.choices);
  }

  protected markOpenDocument(
    document: vscode.TextDocument,
    byScript = this.byScript,
  ) {
    const uri = document.uri.toString();
    const pins = byScript.pins[uri] ?? [];
    const played = byScript.played[uri] ?? [];
    if (pins.length === 0 && played.length === 0) {
      this._marksOfOpenDocuments.delete(uri);
      return;
    }
    const lines = documentLines(document);
    this._marksOfOpenDocuments.set(uri, {
      pins: routePinMarks(lines, pins),
      played: routePinMarks(lines, played),
    });
  }

  moveThroughEdit(change: vscode.TextDocumentChangeEvent) {
    const uri = change.document.uri.toString();
    const marks = this._marksOfOpenDocuments.get(uri);
    if (!marks || change.contentChanges.length === 0) {
      return;
    }
    const lines = documentLines(change.document);
    const moved: Partial<RouteChoicesByScript> = {};
    for (const kind of KINDS) {
      marks[kind] = MAP_MARKS[kind](marks[kind], change.contentChanges, lines);
      const choices = routePinsOfMarks(marks[kind], lines);
      const kept = this.kept(kind);
      if (JSON.stringify(choices) === JSON.stringify(kept[uri] ?? [])) {
        continue;
      }
      const { [uri]: _before, ...others } = kept;
      moved[kind] =
        choices.length > 0 ? { ...others, [uri]: choices } : others;
    }
    if (moved.pins || moved.played) {
      this.store(moved).catch(console.error);
    }
  }
}
