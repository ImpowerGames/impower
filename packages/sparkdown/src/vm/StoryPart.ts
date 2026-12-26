export type ClauseValue = string | number | true;

export interface CompiledTag {
  readonly name: string;
  readonly closes?: true;
  readonly argument?: string;
  readonly level?: number;
  readonly value?: number;
  readonly className?: string;
  readonly look?: Readonly<Record<string, string>>;
}

export interface CompiledWith {
  readonly name: string;
  readonly clauses: Readonly<Record<string, ClauseValue>>;
}

export type DirectiveKind = "image" | "layout" | "load" | "cutscene" | "audio" | "text";

export interface CompiledDirective {
  readonly kind: DirectiveKind;
  readonly control?: string;
  readonly target?: string;
  readonly to?: readonly string[];
  readonly assets: readonly string[];
  readonly clauses: Readonly<Record<string, ClauseValue>>;
  readonly with?: readonly CompiledWith[];
  readonly text?: StoryText;
  readonly inline?: true;
}

export type StoryPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "raw"; readonly text: string }
  | { readonly kind: "tag"; readonly tag: CompiledTag }
  | { readonly kind: "directive"; readonly directive: CompiledDirective };

export type StoryText = readonly StoryPart[];

export interface StoryCue {
  readonly name: StoryText;
  readonly speaker?: string;
  readonly parenthetical?: StoryText;
  readonly variant?: string;
}
