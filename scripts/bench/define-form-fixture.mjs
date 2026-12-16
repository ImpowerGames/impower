export const DEFINE_FORMS = ["keyword", "brace"];

const style = (form, i) =>
  form === "brace"
    ? [
        `define style.card_${i} {`,
        `  image = "hero_${i}"`,
        '  background_color = "red"',
        '  width = "50%"',
        "  (@hover) {",
        `    image = "hero_${i}_smile"`,
        "    opacity = 0.5",
        "  }",
        "}",
      ]
    : [
        `style card_${i} {`,
        `  image = hero_${i}`,
        "  background_color = red",
        "  width = 50%",
        "  @hover {",
        `    image = hero_${i}_smile`,
        "    opacity = 0.5",
        "  }",
        "}",
      ];

const character = (form, i) =>
  form === "brace"
    ? [`define character.speaker_${i} {`, `  name = "Speaker ${i}"`, '  color = "blue"', "}"]
    : [`define speaker_${i} as character with`, `  name = "Speaker ${i}"`, '  color = "blue"', "end"];

const animation = (form, i) => {
  const at = (position) => (form === "brace" ? `(${position})` : position);
  const body = [
    "  keyframes {",
    `    ${at("from")} {`,
    "      opacity = 0",
    "    }",
    `    ${at("to")} {`,
    "      opacity = 1",
    "    }",
    "  }",
  ];
  return form === "brace" ? [`define animation.pulse_${i} {`, ...body, "}"] : [`animation pulse_${i} {`, ...body, "}"];
};

export function defineFormScript(form, count) {
  if (!DEFINE_FORMS.includes(form)) throw new Error(`form is one of ${DEFINE_FORMS.join(", ")}: ${JSON.stringify(form)}`);
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    lines.push(...style(form, i), "", ...character(form, i), "", ...animation(form, i), "");
  }
  lines.push("scene start", "  Hello.", "end", "");
  return lines.join("\n");
}

const scene = (i) => [i === 0 ? "scene start" : `scene part_${i}`, `  Line ${i} of the story.`, "  Another line.", "end"];

const KEYSTROKE_KEY = "background_color = ";

export function defineKeystrokeScript(form, styles, scenes) {
  if (!DEFINE_FORMS.includes(form)) throw new Error(`form is one of ${DEFINE_FORMS.join(", ")}: ${JSON.stringify(form)}`);
  const lines = [];
  const edits = [];
  for (let i = 0; i < styles; i += 1) {
    const block = style(form, i);
    const at = block.findIndex((line) => line.includes(KEYSTROKE_KEY));
    const line = block[at];
    const valueFrom = line.indexOf(KEYSTROKE_KEY) + KEYSTROKE_KEY.length + (form === "brace" ? 1 : 0);
    edits.push({ line: lines.length + at, character: valueFrom + 1 });
    lines.push(...block, "");
  }
  for (let i = 0; i < scenes; i += 1) lines.push(...scene(i), "");
  return { text: lines.join("\n"), edits };
}
