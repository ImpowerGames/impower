const width = 3;

export const PLAIN = `replace layout main {
  text "Hi"
}
`;

export const FILLED = `store a = ${width}
override style.button {
  opacity = ${width}
}
${PLAIN}`;

export const ESCAPED = "store a = 1\nreplace screen textbox {\n  text \"Hi\"\n}\n";

export const PROSE = "a layout main of its own";
