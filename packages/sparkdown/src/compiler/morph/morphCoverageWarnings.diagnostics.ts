import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "group-in-no-image": {
    severity: "warning",
    text: "No image has a `{{group}}` attribute group.",
  },
  "group-in-no-image-inherited": {
    severity: "warning",
    text: "`{{field}}`, inherited: No image has a `{{group}}` attribute group.",
  },
  "group-in-no-image-inherited-from-morph": {
    severity: "warning",
    text: "`{{field}}`, inherited from `{{parent}}`: No image has a `{{group}}` attribute group.",
  },
  "state-in-no-image": {
    severity: "warning",
    text: "No image's `{{group}}` group has a `{{state}}` state.",
  },
  "state-in-no-image-inherited": {
    severity: "warning",
    text: "`{{field}}`, inherited: No image's `{{group}}` group has a `{{state}}` state.",
  },
  "state-in-no-image-inherited-from-morph": {
    severity: "warning",
    text: "`{{field}}`, inherited from `{{parent}}`: No image's `{{group}}` group has a `{{state}}` state.",
  },
  "condition-in-no-image": {
    severity: "warning",
    text: "No image `{{morph}}` could play on has a `{{group}}` attribute group.",
  },
  "condition-in-no-image-inherited": {
    severity: "warning",
    text: "`{{field}}`, inherited: No image `{{morph}}` could play on has a `{{group}}` attribute group.",
  },
  "condition-in-no-image-inherited-from-morph": {
    severity: "warning",
    text: "`{{field}}`, inherited from `{{parent}}`: No image `{{morph}}` could play on has a `{{group}}` attribute group.",
  },
  "layer-in-no-image": {
    severity: "warning",
    text: "No image the morph applies to has a layer labelled `{{label}}`.",
  },
  "layer-in-no-image-inherited": {
    severity: "warning",
    text: "`{{field}}`, inherited: No image the morph applies to has a layer labelled `{{label}}`.",
  },
  "layer-in-no-image-inherited-from-morph": {
    severity: "warning",
    text: "`{{field}}`, inherited from `{{parent}}`: No image the morph applies to has a layer labelled `{{label}}`.",
  },
  "image-without-morph-group": {
    severity: "warning",
    text: "`{{morph}}` does not apply to image `{{image}}`: it has no {{groups}} group. A morph applies only to images with every group it drives.",
    note: "Artwork for `{{image}}`",
  },
  "image-without-morph-state": {
    severity: "warning",
    text: "`{{morph}}` does not apply to image `{{image}}`: its `{{group}}` group has no `{{state}}` state.",
    note: "Artwork for `{{image}}`",
  },
  "image-without-change-morph-state": {
    severity: "warning",
    text: "`{{morph}}` cannot move `{{group}}` on image `{{image}}`: its `{{group}}` group has no `{{state}}` state.",
    note: "Artwork for `{{image}}`",
  },
  "look-without-morph-state": {
    severity: "warning",
    text: "`{{morph}}` does not apply to `{{look}}`: folder \"{{folder}}\" draws no {{states}}.",
    note: "Artwork for `{{image}}`",
  },
  "look-without-morph-states": {
    severity: "warning",
    text: "`{{morph}}` does not apply to `{{look}}`: {{folders}}.",
    note: "Artwork for `{{image}}`",
  },
  "look-without-change-morph-state": {
    severity: "warning",
    text: "`{{morph}}` cannot move `{{group}}` on `{{look}}`: folder \"{{folder}}\" draws no {{states}}.",
    note: "Artwork for `{{image}}`",
  },
  "look-without-change-morph-states": {
    severity: "warning",
    text: "`{{morph}}` cannot move {{groups}} on `{{look}}`: {{folders}}.",
    note: "Artwork for `{{image}}`",
  },
  "competing-speech-morphs": {
    severity: "warning",
    text: "{{morphs}} play on `{{image}}` and drive the same group, and none is marked `default = true`: nothing plays there unless a directive picks one with a `morph` clause. Mark exactly one of them `default = true`.",
  },
  "competing-speech-morphs-on-images": {
    severity: "warning",
    text: "{{morphs}} play on `{{image}}` (and {{images_more}} more) and drive the same group, and none is marked `default = true`: nothing plays there unless a directive picks one with a `morph` clause. Mark exactly one of them `default = true`.",
  },
  "competing-default-speech-morphs": {
    severity: "warning",
    text: "{{morphs}} play on `{{image}}` and drive the same group, and {{morphs_marked}} are all marked `default = true`: nothing plays there unless a directive picks one with a `morph` clause. Mark exactly one of them `default = true`.",
  },
  "competing-default-speech-morphs-on-images": {
    severity: "warning",
    text: "{{morphs}} play on `{{image}}` (and {{images_more}} more) and drive the same group, and {{morphs_marked}} are all marked `default = true`: nothing plays there unless a directive picks one with a `morph` clause. Mark exactly one of them `default = true`.",
  },
});
