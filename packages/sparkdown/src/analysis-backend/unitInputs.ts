import type { AnalysisMode, AnalysisUnitContext, AnalysisUpdate } from "./contract";
import { encodeUnitAst } from "./encodeUnitAst";

export const MODE_NUMBERS: Readonly<Record<AnalysisMode, number>> = { nocheck: 0, nonstrict: 1, strict: 2 };

interface RetainedUnit {
  version: number;
  source: string;
  mode: AnalysisMode;
  prelude: string;
  ast: Uint8Array;
}

interface UnitWire {
  units: { name: string; source: string; ast: Uint8Array }[];
  unitContexts: { name: string; mode: number; prelude: string }[];
  removeUnits: string[];
  programNames?: string;
}

export interface CapturedUnits {
  units: (RetainedUnit & { name: string })[];
  contexts: AnalysisUnitContext[];
  removals: string[];
  programNames?: string;
}

const contextWire = (name: string, unit: RetainedUnit) => ({ name, mode: MODE_NUMBERS[unit.mode], prelude: unit.prelude });

function requireName(name: string): void {
  if (!name || name.includes("\0") || name.length > 4096) throw Error("Invalid unit name");
}
function requireProgramName(name: string): string {
  requireName(name);
  if (name.includes("\n")) throw Error("Invalid program name");
  return name;
}
function requireMode(mode: AnalysisMode): void {
  if (!Object.hasOwn(MODE_NUMBERS, mode)) throw Error("Unsupported analysis mode");
}

export function captureUnits(update: AnalysisUpdate): CapturedUnits {
  return {
    units: (update.units ?? []).map(({ name, version, source, mode, prelude, root }) => ({
      name,
      version,
      source,
      mode,
      prelude: prelude ?? "",
      ast: encodeUnitAst(root),
    })),
    contexts: (update.unitContexts ?? []).map((context) => ({ ...context })),
    removals: [...(update.removeUnits ?? [])],
    ...(update.programNames ? { programNames: [...new Set(update.programNames.map(requireProgramName))].sort().join("\n") } : {}),
  };
}

export class UnitInputs {
  constructor(
    private readonly units: ReadonlyMap<string, RetainedUnit> = new Map(),
    private readonly programNames = "",
  ) {}

  get bytes(): number {
    let total = this.programNames.length;
    for (const unit of this.units.values()) total += unit.ast.length;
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
    for (const { name, mode, prelude } of captured.contexts) {
      const unit = units.get(name);
      if (!unit) throw Error(`Unknown analysis unit: ${name}`);
      requireMode(mode);
      units.set(name, { ...unit, mode, prelude: prelude ?? "" });
    }
    for (const [name, unit] of units) {
      if (!unit.prelude) continue;
      const prelude = units.get(unit.prelude);
      if (!prelude) throw Error(`Missing prelude of analysis unit: ${name}`);
      if (prelude.prelude) throw Error(`The prelude of an analysis unit has a prelude of its own: ${name}`);
    }
    return new UnitInputs(units, captured.programNames ?? this.programNames);
  }

  wire(captured: CapturedUnits): UnitWire {
    const contexts = new Set([...captured.units, ...captured.contexts].map(({ name }) => name));
    return {
      units: captured.units.map(({ name, source, ast }) => ({ name, source, ast })),
      unitContexts: [...contexts].map((name) => contextWire(name, this.units.get(name)!)),
      removeUnits: captured.removals,
      ...(captured.programNames === undefined ? {} : { programNames: captured.programNames }),
    };
  }

  wireAll(): UnitWire {
    return {
      units: [...this.units].map(([name, { source, ast }]) => ({ name, source, ast })),
      unitContexts: [...this.units].map(([name, unit]) => contextWire(name, unit)),
      removeUnits: [],
      programNames: this.programNames,
    };
  }
}
