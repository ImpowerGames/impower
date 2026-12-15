import type {
  AuditionDefinitionParams,
  DefinitionAuditionOutcome,
  DefinitionFieldPoint,
  DefinitionPreviewPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { DefinitionSelectionResult } from "./DefinitionPreviewController";
import type { DefinitionInspector } from "./DefinitionInspector";

export interface DefinitionSelection {
  type?: string;
  result: DefinitionSelectionResult;
}

export class DefinitionInspectorSet {
  private selecting = 0;

  constructor(private readonly inspectors: ReadonlyMap<string, DefinitionInspector>) {}

  get(type: string) {
    return this.inspectors.get(type);
  }

  private get all() {
    return [...this.inspectors.values()];
  }

  private releaseOthers(type: string, retireBefore?: number, keep: readonly string[] = []) {
    for (const [other, inspector] of this.inspectors) {
      if (other === type || keep.includes(other)) continue;
      if (retireBefore != null) inspector.retireCommandsBefore(retireBefore);
      inspector.release();
    }
  }

  shown(type: string) {
    this.releaseOthers(type);
  }

  get explicitSelections() {
    return this.all.flatMap((inspector) => inspector.explicitSelections);
  }

  selectionAmong(points: readonly DefinitionPreviewPoint[]): { type: string; point: DefinitionPreviewPoint } | undefined {
    for (const [type, inspector] of this.inspectors) {
      const point = inspector.selection;
      if (point && points.includes(point)) return { type, point };
    }
    return undefined;
  }

  selectionOf(type: string) {
    return this.inspectors.get(type)?.selection;
  }

  async select(
    point: DefinitionPreviewPoint | undefined,
    explicit = false,
    admit?: (point: DefinitionPreviewPoint) => void,
    type?: string,
  ): Promise<DefinitionSelection> {
    if (explicit && point) {
      const inspector = type == null ? undefined : this.inspectors.get(type);
      if (!inspector || type == null) return { result: undefined };
      const result = await inspector.select(point, true, (admitted, sequence) => {
        ++this.selecting;
        this.releaseOthers(type, sequence);
        admit?.(admitted);
      });
      return { type, result };
    }
    if (!point) {
      this.clear();
      return { result: false };
    }
    const run = ++this.selecting;
    for (const inspector of this.all) {
      inspector.retireCommandsBefore(Number.POSITIVE_INFINITY);
      inspector.supersede();
    }
    const deferred: { type: string; result: DefinitionSelectionResult }[] = [];
    let asked = 0;
    for (const [claim, inspector] of this.inspectors) {
      if (asked++ && run !== this.selecting) return { type: claim, result: undefined };
      const result = await inspector.select(point, false, admit);
      if (result === undefined) return { type: claim, result };
      if (result === false) continue;
      if (typeof result === "object" && !result.showing) {
        deferred.push({ type: claim, result });
        continue;
      }
      if (run === this.selecting) this.releaseOthers(claim);
      return { type: claim, result };
    }
    if (!deferred.length) return { result: false };
    const chosen = deferred.find(({ type }) => this.inspectors.get(type)?.showing) ?? deferred[0]!;
    if (run === this.selecting) this.releaseOthers(chosen.type, undefined, deferred.map(({ type }) => type));
    return chosen;
  }

  async compiled(scripts: Readonly<Record<string, number>>, sources?: Readonly<Record<string, number>>) {
    await Promise.all(this.all.map((inspector) => inspector.compiled(scripts, sources)));
  }

  invalidate(uri?: string, changes?: readonly SparkdownDocumentContentChangeEvent[], version?: number) {
    return this.all.map((inspector) => inspector.invalidate(uri, changes, version)).some(Boolean);
  }

  move(point: DefinitionPreviewPoint, edited = false) {
    for (const inspector of this.all) inspector.move(point, edited);
  }

  remove(uri: string) {
    for (const inspector of this.all) inspector.remove(uri);
  }

  clear() {
    ++this.selecting;
    for (const inspector of this.all) inspector.clear();
  }

  setAudio(enabled: boolean) {
    for (const inspector of this.all) inspector.setAudio(enabled);
  }

  draftField({ type, ...field }: DefinitionFieldPoint & { value: number | null }) {
    this.inspectors.get(type)?.draftField(field);
  }

  auditionField({ type, ...params }: AuditionDefinitionParams): Promise<DefinitionAuditionOutcome> {
    return this.inspectors.get(type)?.auditionField(params) ?? Promise.resolve("rejected");
  }

  blur = () => {
    for (const inspector of this.all) inspector.blur();
  };

  focus = () => {
    const inspectors = this.all;
    const pending = inspectors.map((inspector) => inspector.commands.length > 0);
    inspectors.forEach((inspector, index) =>
      inspector.refocus(pending.some((has, other) => has && other !== index)));
  };
}
