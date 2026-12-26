import type { AnalysisMode, AnalysisUnitContext, AnalysisUpdate } from "./contract";
import { encodeUnitAst } from "./encodeUnitAst";

export const MODE_NUMBERS: Readonly<Record<AnalysisMode, number>> = { nocheck: 0, nonstrict: 1, strict: 2 };

interface RetainedUnit {
  version: number;
  source: string;
  mode: AnalysisMode;
  prelude: string;
  onlyDefinitions: boolean;
  ast: Uint8Array;
}

type NameLines = readonly [values: string, onlyTypes: string];

interface UnitWire {
  units: { name: string; source: string; ast: Uint8Array }[];
  unitContexts: { name: string; mode: number; prelude: string; onlyDefinitions: boolean }[];
  removeUnits: string[];
  programNames?: NameLines;
  definitionShapes?: [type: string, shape: string][];
}

export interface CapturedUnits {
  units: (RetainedUnit & { name: string })[];
  contexts: AnalysisUnitContext[];
  removals: string[];
  programNames?: NameLines;
  definitionShapes?: [type: string, shape: string][];
}

const contextWire = (name: string, unit: RetainedUnit) => ({ name, mode: MODE_NUMBERS[unit.mode], prelude: unit.prelude, onlyDefinitions: unit.onlyDefinitions });

function requireName(name: string): void {
  if (!name || name.includes("\0") || name.length > 4096) throw Error("Invalid unit name");
}
function requireProgramName(name: string): string {
  requireName(name);
  if (name.includes("\n")) throw Error("Invalid program name");
  return name;
}
const nameLines = (names: readonly string[]): string => [...new Set(names.map(requireProgramName))].sort().join("\n");
function requireShape(shape: string): string {
  if (shape.includes("\0")) throw Error("Invalid definition shape");
  return shape;
}
function requireMode(mode: AnalysisMode): void {
  if (!Object.hasOwn(MODE_NUMBERS, mode)) throw Error("Unsupported analysis mode");
}

export function captureUnits(update: AnalysisUpdate): CapturedUnits {
  return {
    units: (update.units ?? []).map(({ name, version, source, mode, prelude, onlyDefinitions, root, firstLine, story }) => ({
      name,
      version,
      source,
      mode,
      prelude: prelude ?? "",
      onlyDefinitions: onlyDefinitions ?? false,
      ast: encodeUnitAst(root, firstLine, story),
    })),
    contexts: (update.unitContexts ?? []).map((context) => ({ ...context })),
    removals: [...(update.removeUnits ?? [])],
    ...(update.programNames ? { programNames: [nameLines(update.programNames.values), nameLines(update.programNames.onlyTypes)] } : {}),
    ...(update.definitionShapes ? { definitionShapes: Object.entries(update.definitionShapes).map(([type, shape]) => [requireProgramName(type), requireShape(shape)]) } : {}),
  };
}

export class UnitInputs {
  constructor(
    private readonly units: ReadonlyMap<string, RetainedUnit> = new Map(),
    private readonly programNames: NameLines = ["", ""],
    private readonly definitionShapes: ReadonlyMap<string, string> = new Map(),
  ) {}

  get bytes(): number {
    let total = this.programNames[0].length + this.programNames[1].length;
    for (const unit of this.units.values()) total += unit.ast.length;
    for (const shape of this.definitionShapes.values()) total += shape.length;
    return total;
  }

  versionOf(name: string): number | undefined {
    return this.units.get(name)?.version;
  }

  apply(captured: CapturedUnits): UnitInputs {
    const units = new Map(this.units);
    for (const name of captured.removals) {
      requireName(name);
      units.delete(name);
    }
    for (const { name, ...unit } of captured.units) {
      requireName(name);
      requireName(unit.source);
      requireMode(unit.mode);
      const previous = units.get(name);
      if (!Number.isSafeInteger(unit.version) || unit.version < 0 || (previous && unit.version <= previous.version))
        throw Error("Unit versions must increase");
      units.set(name, unit);
    }
    for (const { name, mode, prelude, onlyDefinitions } of captured.contexts) {
      const unit = units.get(name);
      if (!unit) throw Error(`Unknown analysis unit: ${name}`);
      requireMode(mode);
      units.set(name, { ...unit, mode, prelude: prelude ?? "", onlyDefinitions: onlyDefinitions ?? false });
    }
    for (const [name, unit] of units) {
      if (!unit.prelude) continue;
      const prelude = units.get(unit.prelude);
      if (!prelude) throw Error(`Missing prelude of analysis unit: ${name}`);
      if (prelude.prelude) throw Error(`The prelude of an analysis unit has a prelude of its own: ${name}`);
    }
    const shapes = new Map(this.definitionShapes);
    for (const [type, shape] of captured.definitionShapes ?? []) {
      if (shape) shapes.set(type, shape);
      else shapes.delete(type);
    }
    return new UnitInputs(units, captured.programNames ?? this.programNames, shapes);
  }

  wire(captured: CapturedUnits): UnitWire {
    const contexts = new Set([...captured.units, ...captured.contexts].map(({ name }) => name));
    return {
      units: captured.units.map(({ name, source, ast }) => ({ name, source, ast })),
      unitContexts: [...contexts].map((name) => contextWire(name, this.units.get(name)!)),
      removeUnits: captured.removals,
      ...(captured.programNames === undefined ? {} : { programNames: captured.programNames }),
      ...(captured.definitionShapes ? { definitionShapes: captured.definitionShapes } : {}),
    };
  }

  wireAll(): UnitWire {
    return {
      units: [...this.units].map(([name, { source, ast }]) => ({ name, source, ast })),
      unitContexts: [...this.units].map(([name, unit]) => contextWire(name, unit)),
      removeUnits: [],
      programNames: this.programNames,
      definitionShapes: [...this.definitionShapes],
    };
  }
}
