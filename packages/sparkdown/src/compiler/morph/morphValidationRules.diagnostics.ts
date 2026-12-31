import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "misplaced-timing-field": {
    severity: "error",
    text: "`{{field}}` belongs in `timing { … }`.",
  },
  "misplaced-policy-field": {
    severity: "error",
    text: "`{{field}}` belongs at the morph root or under a label in `layers { … }`.",
  },
  "misplaced-layer-field": {
    severity: "error",
    text: "`{{field}}` belongs under a label in `layers { … }`.",
  },
  "misplaced-container-field": {
    severity: "error",
    text: "`{{field}}` belongs in a keyframe container such as `eyes { … }`.",
  },
  "misplaced-clip-field": {
    severity: "error",
    text: "`{{field}}` belongs in a `clips { … }` entry.",
  },
  "misplaced-paint-field": {
    severity: "error",
    text: "`{{field}}` belongs in a `paints { … }` entry.",
  },
  "misplaced-targets-field": {
    severity: "error",
    text: "`{{field}}` belongs in a `clips { … }` or `paints { … }` entry.",
  },
  "misplaced-root-field": {
    severity: "error",
    text: "`{{field}}` belongs at the morph root.",
  },
  "misplaced-when-field": {
    severity: "error",
    text: "`{{field}}` belongs at the morph root or in a `paints { … }` entry.",
  },
  "misplaced-replay-field": {
    severity: "error",
    text: "`{{field}}` belongs in `replay { … }`.",
  },
  "misplaced-spread-field": {
    severity: "error",
    text: "`{{field}}` belongs at the morph root, under a label in `layers { … }` or in a `clips { … }` entry.",
  },
  "misplaced-offset-field": {
    severity: "error",
    text: "`{{field}}` belongs directly in a keyframe.",
  },
  "unknown-morph-field": {
    severity: "error",
    text: "Unknown morph field `{{field}}`.",
  },
  "unknown-morph-value": {
    severity: "error",
    text: "`{{value}}` is not a `{{field}}`. Use {{choices}}.",
  },
  "invalid-depth": {
    severity: "error",
    text: "`{{value}}` is not a `depth`. Use `\"rest\"` or a state the keyframes name, written with its group, such as `\"eyes.closed\"`.",
  },
  "depth-without-group": {
    severity: "error",
    text: "`depth` names a state with its group. Write {{depths}}.",
  },
  "depth-of-undriven-group": {
    severity: "error",
    text: "`depth = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`. Use `\"rest\"` or {{states}}.",
  },
  "depth-of-undriven-group-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited: `depth = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`. Use `\"rest\"` or {{states}}.",
  },
  "depth-in-stateless-morph": {
    severity: "error",
    text: "`depth = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`.",
  },
  "depth-in-stateless-morph-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited: `depth = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`.",
  },
  "depth-of-unshown-state": {
    severity: "error",
    text: "This morph never shows `\"{{value}}\"`, so `depth` cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`. Use `\"rest\"` or {{states}}.",
  },
  "depth-of-unshown-state-inherited": {
    severity: "error",
    text: "`{{field}}`, inherited: This morph never shows `\"{{value}}\"`, so `depth` cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`. Use `\"rest\"` or {{states}}.",
  },
  "empty-partner": {
    severity: "error",
    text: "`partner` needs at least one label, such as `partner = \"eyelash_left\"` or `partner { \"eyeball_shadow_left\", \"eyelash_left\" }`.",
  },
  "invalid-partner": {
    severity: "error",
    text: "`partner` names a label or a list of labels, such as `partner = \"eyelash_left\"` or `partner { \"eyeball_shadow_left\", \"eyelash_left\" }`.",
  },
  "partner-of-aperture-edge": {
    severity: "error",
    text: "`{{label}}` forms an aperture in `clips`, so it cannot take a partner: an aperture edge pairs by its own label.",
  },
  "partner-of-aperture-edge-inherited": {
    severity: "error",
    text: "`layers.{{label}}.partner`, inherited: `{{label}}` forms an aperture in `clips`, so it cannot take a partner: an aperture edge pairs by its own label.",
  },
  "paint-state-without-group": {
    severity: "error",
    text: "A `paints` entry's `state` names a state with its group. Write {{states}}.",
  },
  "invalid-paint-state": {
    severity: "error",
    text: "`{{value}}` is not a pose: write a state with its group, such as `state = \"eyes.closed\"`.",
  },
  "paint-of-undriven-group": {
    severity: "error",
    text: "`state = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`. Use {{states}}.",
  },
  "paint-of-undriven-group-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: `state = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`. Use {{states}}.",
  },
  "paint-of-undriven-group-in-still-morph": {
    severity: "error",
    text: "`state = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`.",
  },
  "paint-of-undriven-group-in-still-morph-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: `state = \"{{value}}\"` names the `{{group}}` group, but this morph does not drive `{{group}}`.",
  },
  "paint-of-unshown-state": {
    severity: "error",
    text: "This morph never shows `\"{{value}}\"`, so a `paints` entry cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`. Use {{states}}.",
  },
  "paint-of-unshown-state-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: This morph never shows `\"{{value}}\"`, so a `paints` entry cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`. Use {{states}}.",
  },
  "paint-of-unshown-state-in-still-morph": {
    severity: "error",
    text: "This morph never shows `\"{{value}}\"`, so a `paints` entry cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`.",
  },
  "paint-of-unshown-state-in-still-morph-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: This morph never shows `\"{{value}}\"`, so a `paints` entry cannot name it: no keyframe sets `{{group}}` to `\"{{state}}\"`.",
  },
  "paint-of-first-state": {
    severity: "error",
    text: "`\"{{value}}\"` is the state this morph starts from, so a `paints` entry cannot name it. Use {{states}}.",
  },
  "paint-of-first-state-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: `\"{{value}}\"` is the state this morph starts from, so a `paints` entry cannot name it. Use {{states}}.",
  },
  "paint-of-first-state-in-still-morph": {
    severity: "error",
    text: "`\"{{value}}\"` is the state this morph starts from, so a `paints` entry cannot name it.",
  },
  "paint-of-first-state-in-still-morph-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: `\"{{value}}\"` is the state this morph starts from, so a `paints` entry cannot name it.",
  },
  "invalid-paint-condition": {
    severity: "error",
    text: "`when` names a state with its group, such as `when = \"mask.on\"`.",
  },
  "paint-condition-on-driven-group": {
    severity: "error",
    text: "`when = \"{{value}}\"` names the `{{group}}` group, which this morph drives. `when` names a state of a group the morph does not drive, such as `\"mask.on\"`.",
  },
  "paint-condition-on-driven-group-inherited": {
    severity: "error",
    text: "`paints` (entry {{entry}}), inherited: `when = \"{{value}}\"` names the `{{group}}` group, which this morph drives. `when` names a state of a group the morph does not drive, such as `\"mask.on\"`.",
  },
  "invalid-paint-colour": {
    severity: "error",
    text: "`{{value}}` is not a `{{field}}` colour. Write hex, `rgb()`, `rgba()`, `hsl()`, `hsla()` or a named colour, such as `{{field}} = \"#c9c9c9\"`.",
  },
  "invalid-paint-span": {
    severity: "error",
    text: "`span` is a percentage from `\"0%\"` to `\"100%\"` or a number from 0 to 1, such as `span = \"40%\"`.",
  },
  "invalid-paint-opacity": {
    severity: "error",
    text: "A `paints` entry's `opacity` is a number from 0 to 1 or a percentage from `\"0%\"` to `\"100%\"`, such as `opacity = 0`.",
  },
  "paint-without-state": {
    severity: "error",
    text: "This `paints` entry needs a `state`: the pose its colour belongs to, written with its group, such as `state = \"eyes.closed\"`.",
  },
  "paint-without-look": {
    severity: "error",
    text: "This `paints` entry needs a `fill` or `stroke` colour or an `opacity`, such as `fill = \"#c9c9c9\"` or `opacity = 0`.",
  },
  "invalid-keyframe-offset": {
    severity: "error",
    text: "A keyframe `offset` is a number from 0 to 1.",
  },
  "stateless-change-container": {
    severity: "error",
    text: "`{{container}} { … }` gives `{{group}}` no state. Write `{{container}} { state = … }`.",
  },
  "bare-state-in-change-container": {
    severity: "error",
    text: "`{{container}} { … }` gives `{{group}}` no state. Write `{{container}} { state = \"{{state}}\" }`.",
  },
  "rest-of-undriven-group": {
    severity: "error",
    text: "`rest` gives `{{group}}` a state, but no keyframe sets `{{group}}`'s `state`, so this morph does not drive it. It drives {{groups}}.",
  },
  "rest-of-undriven-group-inherited": {
    severity: "error",
    text: "`rest.{{group}}`, inherited: `rest` gives `{{group}}` a state, but no keyframe sets `{{group}}`'s `state`, so this morph does not drive it. It drives {{groups}}.",
  },
  "rest-in-stateless-morph": {
    severity: "error",
    text: "`rest` gives `{{group}}` a state, but no keyframe sets `{{group}}`'s `state`, so this morph does not drive it.",
  },
  "rest-in-stateless-morph-inherited": {
    severity: "error",
    text: "`rest.{{group}}`, inherited: `rest` gives `{{group}}` a state, but no keyframe sets `{{group}}`'s `state`, so this morph does not drive it.",
  },
  "invalid-rest": {
    severity: "error",
    text: "`rest` holds group containers with a `state` each, written like a keyframe's: `rest { mouth { state = \"teeth\" } }`.",
  },
  "bare-state-in-rest": {
    severity: "error",
    text: "`rest` is a block, not a value: write `{{rest}}`.",
  },
  "bare-value-in-rest": {
    severity: "error",
    text: "`{{container}} = …` is not a pose. `rest` holds group containers with a `state` each, written like a keyframe's: `rest { mouth { state = \"teeth\" } }`.",
  },
  "bare-group-state-in-rest": {
    severity: "error",
    text: "`{{container}} = …` is not a pose. Write `{{rest}}`.",
  },
  "movement-in-rest": {
    severity: "error",
    text: "`{{property}}` does not belong in `rest`: a moved layer rests where it is drawn. `rest` holds group states only, such as `rest { mouth { state = \"teeth\" } }`.",
  },
  "stateless-rest-container": {
    severity: "error",
    text: "`{{container}} { … }` in `rest` needs a `state`, such as `{{container}} { state = … }`.",
  },
  "invalid-pose-state": {
    severity: "error",
    text: "`state` names an attribute state, such as `\"closed\"` or `\"eyes.closed\"`.",
  },
  "invalid-condition": {
    severity: "error",
    text: "`{{field}}` names states with their groups: one state, such as `{{field}} = \"{{example}}\"`, or a block of several, such as `{{field}} { \"eyes.closed\", \"mask.on\" }`.",
  },
  "condition-without-group": {
    severity: "error",
    text: "`{{field}}` names a state with its group. Write {{conditions}}.",
  },
  "invalid-condition-state": {
    severity: "error",
    text: "`{{value}}` is not a state with its group: one state, such as `{{field}} = \"{{example}}\"`, or a block of several, such as `{{field}} { \"eyes.closed\", \"mask.on\" }`.",
  },
  "timing-value-in-other-unit": {
    severity: "error",
    text: "Timing values are numbers of seconds.",
  },
  "timing-value-in-other-unit-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: Timing values are numbers of seconds.",
  },
  "timing-value-as-text": {
    severity: "error",
    text: "Timing values are numbers of seconds: write `{{field}} = {{seconds}}`.",
  },
  "timing-value-as-text-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: Timing values are numbers of seconds: write `{{field}} = {{seconds}}`.",
  },
  "non-positive-time-as-text": {
    severity: "error",
    text: "Timing values are numbers of seconds. `{{field}}` must be greater than 0.",
  },
  "negative-time-as-text": {
    severity: "error",
    text: "Timing values are numbers of seconds. `{{field}}` must not be negative.",
  },
  "negative-time-as-text-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: Timing values are numbers of seconds. `{{field}}` must not be negative.",
  },
  "invalid-time": {
    severity: "error",
    text: "`{{field}}` is a number of seconds.",
  },
  "invalid-time-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: `{{field}}` is a number of seconds.",
  },
  "non-positive-time": {
    severity: "error",
    text: "`{{field}}` must be greater than 0.",
  },
  "negative-time": {
    severity: "error",
    text: "`{{field}}` must not be negative.",
  },
  "negative-time-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: `{{field}}` must not be negative.",
  },
  "invalid-replay-position": {
    severity: "error",
    text: "`{{field}}` is a percentage from `\"0%\"` to `\"100%\"` or a number from 0 to 1, such as `{{field}} = \"{{example}}\"`.",
  },
  "invalid-replay-position-inherited": {
    severity: "error",
    text: "`replay.{{field}}`, inherited: `{{field}}` is a percentage from `\"0%\"` to `\"100%\"` or a number from 0 to 1, such as `{{field}} = \"{{example}}\"`.",
  },
  "invalid-replay-count": {
    severity: "error",
    text: "`count` is the most replays this range makes in one play: a whole number from 1 to {{count_max}}.",
  },
  "invalid-replay-count-inherited": {
    severity: "error",
    text: "`replay.count`, inherited: `count` is the most replays this range makes in one play: a whole number from 1 to {{count_max}}.",
  },
  "invalid-replay": {
    severity: "error",
    text: "`replay` is a block of fields: `replay { from = \"0%\", to = \"66.667%\", chance = \"50%\" }`.",
  },
  "mixed-replay": {
    severity: "error",
    text: "`replay` holds one range's fields, such as `replay { from = \"0%\", to = \"66.667%\", chance = \"50%\" }`, or `{ … }` entries, one range each, not both.",
  },
  "invalid-replay-item": {
    severity: "error",
    text: "Each item in `replay` is a range's field, such as `chance = \"50%\"`, or a `{ … }` entry holding one range's fields.",
  },
  "replay-from-end": {
    severity: "error",
    text: "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `from` is `{{from}}`, the end of the play.",
  },
  "replay-from-end-inherited": {
    severity: "error",
    text: "`replay`, inherited: `replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `from` is `{{from}}`, the end of the play.",
  },
  "replay-to-start": {
    severity: "error",
    text: "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `to` is `{{to}}`, the start of the play.",
  },
  "replay-to-start-inherited": {
    severity: "error",
    text: "`replay`, inherited: `replay` turns back at `to` and resumes from `from`, so `from` must be below `to`, and `to` is `{{to}}`, the start of the play.",
  },
  "reversed-replay": {
    severity: "error",
    text: "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`: `from` is `{{from}}` and `to` is `{{to}}`.",
  },
  "reversed-replay-inherited": {
    severity: "error",
    text: "`replay`, inherited: `replay` turns back at `to` and resumes from `from`, so `from` must be below `to`: `from` is `{{from}}` and `to` is `{{to}}`.",
  },
  "unpaired-replay-delay": {
    severity: "error",
    text: "`{{field}}` needs `{{field_missing}}`: the pause before a replay is drawn between the two.",
  },
  "unpaired-replay-delay-inherited": {
    severity: "error",
    text: "`replay`, inherited: `{{field}}` needs `{{field_missing}}`: the pause before a replay is drawn between the two.",
  },
  "reversed-replay-delay": {
    severity: "error",
    text: "`delay_max` ({{delay_max}}) must be at least `delay_min` ({{delay_min}}).",
  },
  "reversed-replay-delay-inherited": {
    severity: "error",
    text: "`replay`, inherited: `delay_max` ({{delay_max}}) must be at least `delay_min` ({{delay_min}}).",
  },
  "invalid-frame-rate": {
    severity: "error",
    text: "`frame_rate` is a number of frames a second greater than 0, such as `frame_rate = {{frame_rate}}`.",
  },
  "invalid-iterations": {
    severity: "error",
    text: "`iterations` is a whole number of plays (0 or more), or `\"infinite\"`.",
  },
  "invalid-easing": {
    severity: "error",
    text: "`easing` is a timing function, such as `\"ease-out\"` or `\"steps(3)\"`.",
  },
});
