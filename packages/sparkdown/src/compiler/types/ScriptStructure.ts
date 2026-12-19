export interface ScriptLoop {
  header: number;
  end: number;
  repeat: boolean;
}

export interface ScriptBody {
  start: number;
  end: number;
}

export interface ScriptStructure {
  loops: readonly ScriptLoop[];
  bodies: readonly ScriptBody[];
}
