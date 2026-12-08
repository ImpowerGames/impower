import type { ComponentNode, ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types/SparkleNode";
import { chooseTemplate, type TemplateLabelOf } from "@impower/sparkdown/src/compiler/utils/layoutStreams";
import type { Instructions } from "../../../core/types/Instructions";
import { SPEAKER_TARGETS } from "../../../core/classes/presenters/InteractiveFictionPresenter";

export const streamKey = (layout: string, index: number) => `${layout}/${index}`;

export function lineLabelled(
  template: ElementNode,
  labels: { variant?: string; speaker?: string },
): ElementNode {
  const { variant: _variant, speaker: _speaker, ...props } = template.props;
  for (const key of ["variant", "speaker"] as const) {
    const value = labels[key];
    if (value) {
      props[key] = { kind: "literal", value };
    }
  }
  return { ...template, props };
}

export function streamTemplate(
  node: StreamNode,
  instructions: Instructions,
  labelOf?: TemplateLabelOf,
  components?: Readonly<Record<string, ComponentNode | undefined>>,
): number {
  const lines = Object.keys(instructions.text ?? {}).filter(
    (target) => !target.startsWith("choice ") && !SPEAKER_TARGETS.includes(target),
  );
  const speaker = instructions.speaker?.character || undefined;
  return chooseTemplate(
    node,
    lines,
    {
      ...(instructions.variant ? { variant: instructions.variant } : {}),
      ...(speaker ? { speaker } : {}),
    },
    { ...(labelOf ? { labelOf } : {}), ...(components ? { components } : {}) },
  );
}
