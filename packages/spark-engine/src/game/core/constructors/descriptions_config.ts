import type { AssetsConfig } from "../../modules/assets/types/AssetsBuiltins";
import type { InterpreterConfig } from "../../modules/interpreter/types/InterpreterBuiltins";
import type { MovieConfig, UIConfig } from "../../modules/ui/types/UIBuiltins";

type SettingDescription<T> = T extends unknown[] | string | number | boolean
  ? { "": string }
  : string extends keyof T
    ? { "": string; [key: string]: string | { "": string } }
    : { "": string } & SettingDescriptions<T>;

type SettingDescriptions<T> = { [K in keyof T]-?: SettingDescription<NonNullable<T[K]>> };

const ui: SettingDescriptions<UIConfig> = {
  styles_element_name: { "": "Name of the element the game puts its styles in." },
  layouts_element_name: { "": "Name of the element the game puts every layout in." },
  layouts_initial: { "": "Layouts that are open when a run or a preview starts, besides `stage`, `main` and `curtain`. Each one opens on its own, so a layout that shows inside another cannot be named here. `textbox` keeps the text box up from the start." },
  breakpoints: {
    "": "Widths, in the same pixels as the styles, that `@screen_size(name)` blocks compare with. A block applies up to the width with its name.",
    xs: { "": "Widest a layout can be for `@screen_size(xs)` to apply." },
    sm: { "": "Widest a layout can be for `@screen_size(sm)` to apply." },
    md: { "": "Widest a layout can be for `@screen_size(md)` to apply." },
    lg: { "": "Widest a layout can be for `@screen_size(lg)` to apply." },
    xl: { "": "Widest a layout can be for `@screen_size(xl)` to apply." },
  },
  scale_with_screen_size: {
    "": "Whether the whole UI is scaled to the screen, measured against `reference_resolution`. `false` keeps `1px` at one CSS pixel.",
  },
  reference_resolution: {
    "": "Size of the canvas that `px` sizes are written for. `width` and `height` are both positive numbers.",
    width: { "": "Width of the canvas that `px` sizes are written for." },
    height: { "": "Height of the canvas that `px` sizes are written for." },
  },
  screen_match_mode: {
    "": 'How the scale is chosen when the screen has another shape than `reference_resolution`: `"match"` blends width and height by `match`, `"expand"` fits the whole canvas inside the screen, and `"shrink"` covers the screen with it.',
  },
  match: {
    "": 'Used when `screen_match_mode` is `"match"`, from `0` to `1`. `0` scales by width alone, `1` by height alone, and `0.5` by both equally.',
  },
  color_scheme: {
    "": 'Color scheme the game uses: `"light"`, `"dark"`, or `"system"` to follow the reader\'s device.',
  },
  ending_transition: { "": "Transition the `ending` layout opens with when the story ends with `fin`." },
};

const interpreter: SettingDescriptions<InterpreterConfig> = {
  directives: {
    "": 'Marks for the kinds of story line. The kind whose mark is `""` names the element that text with no target of its own is written to.',
    title: { "": "Mark for a title line." },
    heading: { "": "Mark for a heading line." },
    transitional: { "": "Mark for a transitional line." },
    action: { "": 'Mark for an action line. `""` makes `action` the element that text with no target of its own is written to.' },
  },
  fallbacks: {
    "": "Names used where a line does not give one.",
    layer: { "": "Layer an image is shown on when its line names none." },
    channel: { "": "Channel a sound plays on when its line names none." },
    text: { "": "Element and typewriter a bare `(text)` in story text uses, as if it were `(write NAME text)`." },
    text_cue: { "": "Element and typewriter the parenthetical of a speaker cue uses, as in `NAME (text):`." },
  },
};

const typecheck: SettingDescriptions<{ mode: string }> = {
  mode: {
    "": 'How strictly the project\'s Luau is type checked: `"nonstrict"` warns about what is certainly wrong, `"strict"` also warns about every mismatch in code it infers the types of, and `"nocheck"` checks nothing. A script\'s own `typecheck` front matter takes the place of this for that script.',
  },
};

const movie: SettingDescriptions<MovieConfig> = {
  stop_music: {
    "": "Whether a `[[play NAME]]` cutscene stops the `music` channel as it starts. The music stays stopped after the cutscene ends.",
  },
};

const assets: SettingDescriptions<AssetsConfig> = {
  predict_distance: {
    "": "Beats ahead of the current one whose assets keep loading, in play and in the editor's preview. `0` means the rest of the current scene.",
  },
  predict_cache_size: {
    "": "Megabytes that files loaded and pictures drawn ahead of time may take up together. What is on screen, playing, or brought in by `load` does not count. A nearer line's come before a further line's, and a line's files before its drawings. The in-between frames of a movement come last for every line but the nearest one. Beyond it, files no line ahead uses are dropped first, and then the files and drawings of the lines furthest ahead. The nearest line ahead that loads something always has room. `0` means never drop any.",
  },
  load_cache_size: {
    "": "Megabytes `load` may keep loaded across the scenes still running. A scene beyond it keeps what fits and loads the rest as it is reached. `0` means no limit.",
  },
  trim_layers: {
    "": "Whether each layer file of a layered picture is cut to the box of its painted pixels as it loads. Pictures look the same either way.",
  },
  load_distance: { "": "Beats of a scene a `load` waits for. `0` means the whole scene." },
  beat_timeout: {
    "": "Seconds a line may wait for its pictures and sounds before displaying anyway. A checkpoint restore and an opening layout wait under the same limit. `0` means never time out.",
  },
  load_timeout: { "": "Seconds a `load` may wait before giving up and continuing. `0` means never give up." },
  loading_min: { "": "Fewest seconds the `loading` layout stays up once a `load` opened it." },
  loading_transition: {
    "": "Transition that opens and closes the `loading` layout when the `load` names none with `using`.",
  },
};

export const descriptions_config = () => ({
  "$description:ui": ui,
  "$description:interpreter": interpreter,
  "$description:typecheck": typecheck,
  "$description:movie": movie,
  "$description:assets": assets,
});
