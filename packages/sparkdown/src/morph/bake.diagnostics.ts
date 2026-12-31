import { defineDiagnostics } from "../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "source-unreadable": {
    severity: "error",
    text: "The artwork could not be read as SVG, so it shows without the morph.",
  },
  "artwork-with-style-sheet": {
    severity: "error",
    text: "This artwork carries a style sheet (`{{style_sheet}}`), whose rules the bake does not read, so this variant shows without the morph. Inline `style` attributes and presentation attributes are read.",
  },
  "unreadable-artwork-style": {
    severity: "error",
    text: "`{{element}}` has a style the bake cannot read safely (`{{style}}`), so this variant shows without the morph. The bake reads inline styles in plain ASCII, without `all`, `var()`, comments, escapes, character references or strings, and opacity as a number or a percentage.",
  },
  "unreadable-layer-style": {
    severity: "error",
    text: "`{{element}}` in layer \"{{layer}}\" has a style the bake cannot read safely (`{{style}}`), so this variant shows without the morph. The bake reads inline styles in plain ASCII, without `all`, `var()`, comments, escapes, character references or strings, and opacity as a number or a percentage.",
  },
  "unreadable-artwork-transform": {
    severity: "error",
    text: "`{{element}}` has a `transform` attribute the bake cannot read safely (`{{transform}}`), so this variant shows without the morph. The bake reads the six transform functions with plain numbers, separated by space, tab, line breaks or a comma.",
  },
  "unreadable-layer-transform": {
    severity: "error",
    text: "`{{element}}` in layer \"{{layer}}\" has a `transform` attribute the bake cannot read safely (`{{transform}}`), so this variant shows without the morph. The bake reads the six transform functions with plain numbers, separated by space, tab, line breaks or a comma.",
  },
  "inactive-variant": {
    severity: "warning",
    text: "`{{morph}}` does not play on this variant.",
  },
  "variant-without-morph-state": {
    severity: "warning",
    text: "`{{morph}}` does not play on this variant: folder \"{{folder}}\" draws no {{states}}.",
  },
  "variant-without-morph-states": {
    severity: "warning",
    text: "`{{morph}}` does not play on this variant: {{folders}}.",
  },
  "layer-in-two-groups": {
    severity: "error",
    text: "Layer \"{{layer}}\" changes with both `{{group}}` and `{{group_other}}`; a drawing can belong to only one group the morph drives.",
  },
  "layer-in-groups-of-morphs": {
    severity: "error",
    text: "Layer \"{{layer}}\" changes with both `{{group}}` and `{{group_other}}`; a drawing can belong to only one group the morphs drive.",
  },
  "too-many-layer-states": {
    severity: "error",
    text: "Layer \"{{layer}}\" is conditioned on {{groups}}, whose {{combinations}} combinations of states are more than the bake checks. A drawing can belong to only one group the morph drives.",
  },
  "too-many-layer-states-of-morphs": {
    severity: "error",
    text: "Layer \"{{layer}}\" is conditioned on {{groups}}, whose {{combinations}} combinations of states are more than the bake checks. A drawing can belong to only one group the morphs drive.",
  },
  "layer-shown-by-joint-states": {
    severity: "error",
    text: "Layer \"{{layer}}\" depends on {{groups}} together: it shows when {{states}} meet, which no one group does alone. A drawing can belong to only one group the morph drives.",
  },
  "layer-shown-by-joint-states-of-morphs": {
    severity: "error",
    text: "Layer \"{{layer}}\" depends on {{groups}} together: it shows when {{states}} meet, which no one group does alone. A drawing can belong to only one group the morphs drive.",
  },
  "layer-hidden-by-joint-states": {
    severity: "error",
    text: "Layer \"{{layer}}\" depends on {{groups}} together: it hides when {{states}} meet, which no one group does alone. A drawing can belong to only one group the morph drives.",
  },
  "layer-hidden-by-joint-states-of-morphs": {
    severity: "error",
    text: "Layer \"{{layer}}\" depends on {{groups}} together: it hides when {{states}} meet, which no one group does alone. A drawing can belong to only one group the morphs drive.",
  },
  "target-missing": {
    severity: "warning",
    text: "Clip {{clip}} targets `{{label}}`, but this artwork has no layer with that label.",
  },
  "motion-of-clip-part": {
    severity: "warning",
    text: "A keyframe moves \"{{label}}\", which draws part of a clip's edges or targets. Apertures are cut where the artwork draws their edges and do not follow layer motion, so \"{{label}}\" holds still.",
  },
  "motion-of-reused-drawing": {
    severity: "warning",
    text: "A keyframe moves \"{{label}}\", but \"{{id}}\" inside it is drawn again by reference from outside it, and that copy cannot follow the layer's motion, so \"{{label}}\" holds still.",
  },
  "partner-missing": {
    severity: "warning",
    text: "\"{{label}}\" takes the drawing of {{partners}} where a pose draws none of its own, but a pose it moves to or from draws none of them either, so there it uses its fallback.",
  },
  "partner-missing-in-aperture": {
    severity: "warning",
    text: "\"{{label}}\" takes the drawing of {{partners}} where a pose draws none of its own, but a pose it moves to or from draws none of them either, so there it holds while the aperture moves.",
  },
  "paint-target-missing": {
    severity: "warning",
    text: "`paints` entry {{entry}} paints \"{{label}}\" at `{{state}}`, but that pose draws no \"{{label}}\", so nothing of it takes the entry's paint.",
  },
  "inexact-geometry-style": {
    severity: "warning",
    text: "Layer \"{{layer}}\" sets its geometry with style `{{style}}`, which this bake cannot read exactly, so it fades instead of moving.",
  },
  "inexact-geometry-attribute": {
    severity: "warning",
    text: "Layer \"{{layer}}\" sets its geometry with `{{attribute}}`, which this bake cannot read exactly, so it fades instead of moving.",
  },
  "unfollowed-layer-transform": {
    severity: "warning",
    text: "Layer \"{{layer}}\" has a transform this bake cannot follow, so it fades instead of moving.",
  },
  "spread-without-outline": {
    severity: "warning",
    text: "\"{{layer}}\" has no outline the bake reads exactly (text, an image, a reference, or a shape whose geometry it cannot read), so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-stroke": {
    severity: "warning",
    text: "\"{{layer}}\" paints a stroke, its own or a `paints` entry's, and `spread` grows or shrinks fills only, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-fixed-fill": {
    severity: "warning",
    text: "\"{{layer}}\" has a fill that cannot be grown: a pattern, a gradient whose stops differ in opacity, or paint the bake cannot read, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-polyline": {
    severity: "warning",
    text: "\"{{layer}}\" is a `polyline`, whose closing edge a stroke leaves out, so it cannot be grown evenly, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-masked-drawing": {
    severity: "warning",
    text: "\"{{layer}}\" has its own `mask`, and shrinking needs a mask of its own on the drawing, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-several-contours": {
    severity: "warning",
    text: "\"{{layer}}\" is more than one contour, and shrinking cuts along every contour's edge, even one with fill on both sides; draw each contour as a layer of its own to shrink it, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "spread-of-overlapping-contour": {
    severity: "warning",
    text: "\"{{layer}}\" has a contour that overlaps itself with fill on both sides, which shrinking would cut open, so `spread = \"{{spread}}px\"` does not apply and it keeps its own size between poses.",
  },
  "unmoved-spread": {
    severity: "warning",
    text: "\"{{label}}\" sets `spread = \"{{spread}}px\"`, but none of its drawings is drawn between poses or carried to a partner's pose, so it changes nothing.",
  },
  "unfollowed-clip-spread": {
    severity: "warning",
    text: "Clip {{clip}}'s opening is cut as a clip path in a target's coordinate space, so `spread = \"{{spread}}px\"` does not apply to it.",
  },
  "method-failed": {
    severity: "warning",
    text: "`{{method}}` could not morph \"{{label}}\" ({{failure}}: {{reason}}), so it uses its fallback.",
  },
  "missing-method": {
    severity: "error",
    text: "\"{{label}}\" morphs but has no `method`, so it uses its fallback.",
  },
  "pairing-count": {
    severity: "warning",
    text: "\"{{label}}\" has {{drawings_fewer}} drawings in one pose and {{drawings_more}} in the other; neither is a single drawing, so they cannot pair and each uses its fallback.",
  },
  "unscalable-drawing": {
    severity: "warning",
    text: "\"{{layer}}\" has no shape geometry to scale, so it fades.",
  },
  "undrawn-clip-edges": {
    severity: "error",
    text: "Clip {{clip}} accepts {{labels}} as edges, and this artwork draws none of them, so there is no aperture to cut.",
  },
  "unmoved-clip-edges": {
    severity: "error",
    text: "Clip {{clip}}'s edges ({{labels}}) never move in this variant, so there is no aperture to cut.",
  },
  "clip-self-dependent": {
    severity: "error",
    text: "Clip {{clip}}'s edge \"{{label}}\" is inside its own target \"{{target}}\"; an aperture cannot clip the edge that forms it.",
  },
  "edge-compound": {
    severity: "error",
    text: "Clip {{clip}}'s edge \"{{label}}\" is a compound drawing; an aperture edge must be one closed loop.",
  },
  "edge-not-bend": {
    severity: "error",
    text: "Clip {{clip}}'s edge \"{{label}}\" does not morph with `bend`; aperture edges need two tapered tips to meet.",
  },
  "edge-without-match": {
    severity: "error",
    text: "Clip {{clip}}'s edge \"{{label}}\" does not morph to a matching drawing, so it cannot bound an aperture.",
  },
  "edge-not-bend-at-rest": {
    severity: "error",
    text: "Clip {{clip}}'s edge \"{{label}}\" as the rest pose draws it does not morph with `bend`, so the rest's opening cannot be cut; aperture edges need two tapered tips to meet.",
  },
  "unreadable-clip-target-at-rest": {
    severity: "error",
    text: "Clip {{clip}}'s target \"{{label}}\" is drawn in the rest pose with geometry the bake cannot read, so whether the clip's edges surround it cannot be checked.",
  },
  "unsurrounded-clip-target-at-rest": {
    severity: "error",
    text: "Clip {{clip}}'s target \"{{label}}\" is drawn in the rest pose with a part none of the clip's edges surround, so the rest has no opening for it.",
  },
  "unmapped-clip-target": {
    severity: "error",
    text: "Clip {{clip}}'s target \"{{label}}\" sits in a coordinate space this bake cannot map an aperture into.",
  },
  "aperture-ambiguous": {
    severity: "error",
    text: "Clip {{clip}}: edges {{edges}} share tips; an aperture needs exactly two facing edges",
  },
  "aperture-ambiguous-at-rest": {
    severity: "error",
    text: "Clip {{clip}}, in the rest pose: edges {{edges}} share tips; an aperture needs exactly two facing edges",
  },
  "aperture-unpaired": {
    severity: "error",
    text: "Clip {{clip}}: edge \"{{edge}}\" ({{label}}) has no facing edge with adjacent tips",
  },
  "aperture-unpaired-at-rest": {
    severity: "error",
    text: "Clip {{clip}}, in the rest pose: edge \"{{edge}}\" ({{label}}) has no facing edge with adjacent tips",
  },
  "aperture-degenerate": {
    severity: "error",
    text: "Clip {{clip}}: edge \"{{edge}}\" ({{label}}) has coincident tips and no span",
  },
  "aperture-degenerate-at-rest": {
    severity: "error",
    text: "Clip {{clip}}, in the rest pose: edge \"{{edge}}\" ({{label}}) has coincident tips and no span",
  },
  "unmet-clip-edges": {
    severity: "error",
    text: "Clip {{clip}}'s edges do not meet at their tips, so they enclose no aperture.",
  },
  "unmet-clip-edges-at-rest": {
    severity: "error",
    text: "Clip {{clip}}'s edges in the rest pose do not meet at their tips, so they enclose no opening.",
  },
  "depth-of-other-group": {
    severity: "warning",
    text: "\"{{label}}\" changes with {{groups}}, not `{{group}}`, so `depth = \"{{depth}}\"` does not apply and it keeps its place in the rest pose.",
  },
  "depth-without-drawing": {
    severity: "warning",
    text: "`depth = \"{{depth}}\"` draws none of the moving shapes of \"{{label}}\", so they keep their place in the rest pose.",
  },
  "moved-reference": {
    severity: "error",
    text: "\"{{id}}\" is drawn again by reference, but the morph moves it on a copy the reference cannot follow, so this variant shows without the morph.",
  },
  "split-reference": {
    severity: "error",
    text: "\"{{id}}\" is drawn again by reference, but the morph would split it between parts, so this variant shows without the morph.",
  },
  "still-reference": {
    severity: "error",
    text: "\"{{id}}\" is drawn again by reference, but the morph would leave that copy standing still, so this variant shows without the morph.",
  },
  "resource-missing": {
    severity: "warning",
    text: "The artwork refers to `#{{id}}`, which it does not define.",
  },
});
