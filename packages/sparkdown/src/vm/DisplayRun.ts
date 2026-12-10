export type ClauseValue = string | number | true;

export interface CompiledTag {
  readonly name: string;
  readonly closes?: true;
  readonly argument?: string;
  readonly level?: number;
  readonly value?: number;
  readonly look?: Readonly<Record<string, string>>;
}

export interface CarriedWith {
  readonly name: string;
  readonly clauses: Readonly<Record<string, ClauseValue>>;
}

export type DirectiveKind = "image" | "layout" | "load" | "cutscene" | "audio";

export interface CarriedDirective {
  readonly kind: DirectiveKind;
  readonly control?: string;
  readonly target?: string;
  readonly assets: readonly string[];
  readonly clauses: Readonly<Record<string, ClauseValue>>;
  readonly with?: readonly CarriedWith[];
}

export type DisplayRun =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "raw"; readonly text: string }
  | { readonly kind: "value"; readonly text: string }
  | { readonly kind: "tag"; readonly tag: CompiledTag }
  | { readonly kind: "directive"; readonly directive: CarriedDirective };

export interface DisplayCue {
  readonly name: readonly DisplayRun[];
  readonly speaker?: string;
  readonly parenthetical?: readonly DisplayRun[];
  readonly variant?: string;
}
