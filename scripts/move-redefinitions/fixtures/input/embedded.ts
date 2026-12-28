const width = 3;

export const PLAIN = `layout main {
  text "Hi"
}
`;

export const FILLED = `store a = ${width}
define style.button {
  opacity = ${width}
}
${PLAIN}`;

export const ESCAPED = "store a = 1\nlayout textbox {\n  text \"Hi\"\n}\n";

export const PROSE = "a layout main of its own";

export const JOINED = [
  "define config {",
  "  volume = 1",
  "}",
  "",
  "define config.ui {",
  "  match = 1",
  "}",
].join("\n");

export const CUT = "define config {";

export const MARKED = `layout hud {\n  text "\u{1F600} \x41"\n}\nlayout main {\n}\n`;

export const RAW = String.raw`layout main { text "a\n" }`;

export const NESTED = `${[width].map((each) => `layout main { text "${each}" }`).join("\n")}`;
