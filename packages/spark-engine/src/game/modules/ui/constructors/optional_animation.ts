import { Create } from "../../../core/types/Create";
import { Optional } from "../../../core/types/Optional";
import { Animation } from "../types/Animation";
import { default_animation } from "./default_animation";
import { properties_style } from "./optional_style";

export const optional_animation: Create<Optional<Animation>> = (obj) => ({
  $type: "animation",
  $name: "$optional",
  ...obj,
  keyframes: obj?.keyframes ?? [{ ...properties_style(), offset: 0, easing: { $type: "ease" }, composite: "replace" }],
  timing: {
    ...default_animation().timing,
    end_delay: 0,
    iteration_start: 0,
    playback_rate: 1,
    ...obj?.timing,
  },
});
