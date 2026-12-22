const name = "hud";
const body = '  text "Hi"';
const indent = "  ";

export const PLAIN = `screen menu {
  slot
}

layout home in menu {
  text "Hi"
}
`;

export const NAMED = `layout ${name} {
  ${body}
}
`;

export const INDENTED = `scene start
end

${indent}layout hud {
  text "${name}"
}
`;

export const ONE_LINE = "store hp = 1\n\nscreen menu {\n  slot\n}\n\nlayout hud in menu {\n  text \"Hi\"\n}\n";

export const ESCAPED = `layout hud {\n  text "\u{1F600} \x41"\n}\nlayout other {\n}\n`;

export const LINES = ["layout hud {", '  text "Hi"', "}", "", "screen menu {", "  slot", "}"].join("\n");

export const RAW = String.raw`layout hud { text "a\n" }`;

export const NESTED = `${[name].map((each) => `layout ${each} { text "Hi" }`).join("\n")}`;

export const HEADER = "layout hud in menu";

export type Reason = "layout close" | "screen open";

export const TRANSITION = "layout 0.3s";

export const PROSE = "layout changes leave the text alone";
