const name = "Hero";

export const TEMPLATE = `
define character.hero {
  name = "${name}"
}

define style.title {
  text_color = "white"
  font = "\\"Segoe UI\\", Arial"
}
`;

export const STRING = "define character.K {\n  name = \"Keeper\"\n}\n\nlayout hud {\n  column #child_gap=16 {\n    text \"Oil\"\n  }\n}\n";

export const PROSE = "style is a word, and this string holds no declaration.";

export const PLAIN = `no Sparkdown here`;

const spelling = "text_color";

export const SUBSTITUTED_KEY = `
define style.ink {
  ${spelling} = "red_50"
}
`;

export const SUBSTITUTED_VALUE = `
style ink {
  text-color = ${"red_50"}
}
`;
