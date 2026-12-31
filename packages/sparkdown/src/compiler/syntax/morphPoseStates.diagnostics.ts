import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "nested-pose-state": {
    severity: "error",
    text: "`{{state}}` is not a state: a state is one name, written alone or after its group once, such as `state = \"closed\"` or `state = \"{{group}}.closed\"`.",
  },
  "nested-pose-state-in-inherited-rest": {
    severity: "error",
    text: "`rest.{{group}}.state`, inherited from `{{parent}}`: `{{state}}` is not a state: a state is one name, written alone or after its group once, such as `state = \"closed\"` or `state = \"{{group}}.closed\"`.",
  },
  "nested-pose-state-in-inherited-keyframe": {
    severity: "error",
    text: "`keyframes` (keyframe {{keyframe}}), inherited from `{{parent}}`: `{{state}}` is not a state: a state is one name, written alone or after its group once, such as `state = \"closed\"` or `state = \"{{group}}.closed\"`.",
  },
  "pose-state-of-other-group": {
    severity: "error",
    text: "`{{state}}` names a state of the `{{group_named}}` group, but this container poses `{{group}}`. Write `state = \"{{name}}\"` or `state = \"{{group}}.{{name}}\"`, or move it into a `{{container}} { … }` container.",
  },
  "pose-state-of-other-group-in-inherited-rest": {
    severity: "error",
    text: "`rest.{{group}}.state`, inherited from `{{parent}}`: `{{state}}` names a state of the `{{group_named}}` group, but this container poses `{{group}}`. Write `state = \"{{name}}\"` or `state = \"{{group}}.{{name}}\"`, or move it into a `{{container}} { … }` container.",
  },
  "pose-state-of-other-group-in-inherited-keyframe": {
    severity: "error",
    text: "`keyframes` (keyframe {{keyframe}}), inherited from `{{parent}}`: `{{state}}` names a state of the `{{group_named}}` group, but this container poses `{{group}}`. Write `state = \"{{name}}\"` or `state = \"{{group}}.{{name}}\"`, or move it into a `{{container}} { … }` container.",
  },
});
