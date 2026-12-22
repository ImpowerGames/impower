const name = "hud";
const body = '  text "Hi"';
const indent = "  ";

export const PLAIN = `screen menu {
  slot
}

view home in menu {
  text "Hi"
}
`;

export const NAMED = `view ${name} {
  ${body}
}
`;

export const INDENTED = `scene start
end

${indent}view hud {
  text "${name}"
}
`;

export const ONE_LINE = "store hp = 1\n\nscreen menu {\n  slot\n}\n\nview hud in menu {\n  text \"Hi\"\n}\n";

export const ESCAPED = `view hud {\n  text "\u{1F600} \x41"\n}\nview other {\n}\n`;

export const LINES = ["view hud {", '  text "Hi"', "}", "", "screen menu {", "  slot", "}"].join("\n");

export const RAW = String.raw`view hud { text "a\n" }`;

export const NESTED = `${[name].map((each) => `view ${each} { text "Hi" }`).join("\n")}`;

export const HEADER = "layout hud in menu";

export type Reason = "layout close" | "screen open";

export const TRANSITION = "layout 0.3s";

export const PROSE = "layout changes leave the text alone";
