import GRAMMAR from "../../../language/sparkdown.language-grammar.json";

export type NameKind = "layout" | "component" | "element" | "target" | "keyword";

export type DeclaredNameKind = Extract<NameKind, "layout" | "component">;

export const DECLARED_NAME_KINDS: readonly DeclaredNameKind[] = ["layout", "component"];

const wholeWord = (match: string): RegExp => new RegExp(`^(?:${match})$`, "u");

const BUILTIN_ELEMENT = wholeWord(GRAMMAR.repository.BuiltinComponentName.match);

const BODY_KEYWORD = wholeWord(GRAMMAR.repository.LuauSparkleEntryElementName.match);

export const TARGET_ELEMENTS: ReadonlySet<string> = new Set(["speakername", "speakerparen", "choice", "portrait", "backdrop"]);

export const isBuiltinElement = (name: string): boolean => BUILTIN_ELEMENT.test(name);

export const isBodyKeyword = (name: string): boolean => BODY_KEYWORD.test(name);

export const namesNoComponent = (name: string): boolean => isBuiltinElement(name) || isBodyKeyword(name);

export const ROOT_STYLE = "layouts";

export const namesRootStyle = (type: string, name: string): boolean => type === "style" && name === ROOT_STYLE;

const STYLED_BESIDES: ReadonlySet<string> = new Set(["cast"]);

export const takesStyle = (name: string, declares: (kind: DeclaredNameKind) => boolean): boolean =>
  name.startsWith("$") || STYLED_BESIDES.has(name) || DECLARED_NAME_KINDS.some(declares) || isBuiltinElement(name);

export const nameKindsOf = (name: string, declares: (kind: DeclaredNameKind) => boolean): NameKind[] => [
  ...DECLARED_NAME_KINDS.filter(declares),
  ...(isBuiltinElement(name) ? (["element"] as const) : []),
  ...(TARGET_ELEMENTS.has(name) ? (["target"] as const) : []),
  ...(isBodyKeyword(name) ? (["keyword"] as const) : []),
];

export const namesNoElement = (kinds: readonly NameKind[]): boolean => kinds.includes("layout") && !kinds.includes("component");

export const namesNoClass = (kinds: readonly NameKind[]): boolean => kinds.some((kind) => kind !== "keyword");
