export const FLAG_TAGS: Readonly<Record<string, string>> = {
  b: "bold",
  i: "italic",
  u: "underline",
  s: "strikethrough",
  uppercase: "uppercase",
  allcaps: "uppercase",
  lowercase: "lowercase",
  smallcaps: "smallcaps",
  nobr: "nobr",
  sub: "sub",
  sup: "sup",
};

export const VALUE_TAGS: Readonly<Record<string, (value: string) => Record<string, string>>> = {
  color: (v) => ({ "text-color": v }),
  mark: (v) => ({ "background-color": v }),
  size: (v) => ({ "text-size": v }),
  align: (v) => ({ "text-align": v }),
  alpha: (v) => ({ opacity: alphaToOpacity(v) }),
  "font-weight": (v) => ({ "text-weight": v }),
  "line-height": (v) => ({ "text-leading": v }),
  cspace: (v) => ({ "text-tracking": v }),
  voffset: (v) => ({ "vertical-align": v }),
  indent: (v) => ({ "padding-left": v }),
};

function alphaToOpacity(value: string): string {
  const hex = value.startsWith("#") ? value.slice(1) : value;
  const n = Number.parseInt(hex, 16);
  if (Number.isNaN(n)) {
    return value;
  }
  return String(Math.max(0, Math.min(1, n / 255)));
}

export function tagClass(name: string): string | undefined {
  return Object.hasOwn(FLAG_TAGS, name) ? FLAG_TAGS[name] : undefined;
}

export function tagLook(name: string, argument = ""): Record<string, string> {
  if (name === "alpha") {
    return { filter: `opacity(${alphaToOpacity(argument)})` };
  }
  const value = Object.hasOwn(VALUE_TAGS, name) ? VALUE_TAGS[name] : undefined;
  return value ? value(argument) : {};
}
