const name = "Hero";

export const TEMPLATE = `
define hero as character with
  name = "${name}"
end

style title {
  text-color = white
  font = "Segoe UI", Arial
}
`;

export const STRING = "define K as character with\n  name = \"Keeper\"\nend\n\nlayout hud {\n  column #child-gap=16 {\n    text \"Oil\"\n  }\n}\n";

export const PROSE = "style is a word, and this string holds no declaration.";

export const PLAIN = `no Sparkdown here`;

const spelling = "text_color";

export const SUBSTITUTED_KEY = `
style ink {
  ${spelling} = red_50
}
`;

export const SUBSTITUTED_VALUE = `
style ink {
  text-color = ${"red_50"}
}
`;
