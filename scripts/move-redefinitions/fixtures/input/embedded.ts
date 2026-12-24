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

export const ESCAPED = "store a = 1\nscreen textbox {\n  text \"Hi\"\n}\n";

export const PROSE = "a layout main of its own";
