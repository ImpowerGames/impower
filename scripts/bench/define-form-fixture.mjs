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
