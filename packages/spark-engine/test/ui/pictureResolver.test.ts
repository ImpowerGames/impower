import { describe, expect, test, vi } from "vitest";
import { pictureFileName, PictureResolver, type UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import { ThemeSettings } from "../../src/game/modules/ui/media/ThemeSettings";
import * as settings from "../../src/game/modules/ui/media/ThemeSettings";
import * as uiModule from "../../src/game/modules/ui/classes/UIModule";

const image = (name: string) => ({ $type: "image", $name: name, src: `/${name}.png` });

function resolverOf(context: Record<string, unknown>) {
  const noteSources = vi.fn();
  const pictures = new PictureResolver({
    context: () => context as unknown as UIContext,
    morphs: () => undefined,
    noteSources,
  });
  return { pictures, noteSources };
}

describe("PictureResolver", () => {
  test("keeps a look only while the outermost pass that asked for it runs", () => {
    const { pictures } = resolverOf({ image: { sky: image("sky") } });
    const first = pictures.pictureLook("", "sky");
    expect(pictures.pictureLook("", "sky")).not.toBe(first);
    pictures.withPictureLooks(() => {
      const kept = pictures.pictureLook("", "sky");
      pictures.withPictureLooks(() => expect(pictures.pictureLook("", "sky")).toBe(kept));
      expect(pictures.pictureLook("", "sky")).toBe(kept);
    });
    expect(() =>
      pictures.withPictureLooks(() => {
        throw new Error("stopped");
      }),
    ).toThrow("stopped");
    expect(pictures.pictureLook("", "sky")).not.toBe(pictures.pictureLook("", "sky"));
  });

  test("names the files of a picture, and tells its host which it read", () => {
    const { pictures, noteSources } = resolverOf({ image: { sky: image("sky") } });
    expect(pictures.getImageSrcsByName("sky")).toEqual(["/sky.png"]);
    expect(pictures.getImageSrcsFromValue({ $name: "none" })).toBeNull();
    expect(pictures.getImageSrcsFromValue(3)).toBeUndefined();
    expect(noteSources.mock.calls).toEqual([
      ["sky", ["/sky.png"]],
      ["none", null],
    ]);
  });

  test.each([
    ["sky", 'url("/sky.png")'],
    ["teal", "linear-gradient(teal)"],
    ['"red, blue"', "linear-gradient(red, blue)"],
    ['"url(a.png)"', "url(a.png)"],
    ["none", "none"],
  ])("writes %s as a CSS background", (value, css) => {
    const { pictures } = resolverOf({ image: { sky: image("sky") } });
    expect(pictures.getBackgroundImageFromValue(value)).toBe(css);
  });

  test("reads a framing's percentages, and nothing for the middle at full size", () => {
    const { pictures } = resolverOf({ framing: { left: { x: "25%", zoom: 2 }, center: { x: "50%", y: "50%", zoom: 1 } } });
    expect(pictures.getFraming("left")).toEqual({ x: 0.25, y: 0.5, zoom: 2 });
    expect(pictures.getFraming("center")).toBeUndefined();
    expect(pictures.getFraming("missing")).toBeUndefined();
  });

  test("a travel is timed by its clause, and lands at once when the line is instant", () => {
    const { pictures } = resolverOf({ ease: { soft: { method: "cubic-bezier", parameters: [0, 0, 1, 1] } } });
    expect(pictures.getTravelTiming({ after: 0.5, over: 2 }, false)).toEqual({ delay: "0.5s", duration: "2s", easing: "ease" });
    expect(pictures.getTravelTiming({ over: 2, ease: "soft" }, true)).toEqual({
      delay: "0s",
      duration: "0s",
      easing: "cubic-bezier(0,0,1,1)",
    });
  });

  test("the theme names every authored picture, colour, ease, animation and font", () => {
    const { pictures } = resolverOf({
      image: { $default: image("x"), sky: image("sky") },
      color: { ink: { value: "#123" }, blank: { value: "" } },
      ease: { soft: { method: "cubic-bezier", parameters: [0, 0, 1, 1] } },
      animation: { pulse: { timing: { duration: 2, easing: "soft", iterations: Infinity, fill: "auto" } } },
      font: { "My Font": {}, Named: { font_family: "Real" } },
    });
    expect(pictures.themeVariables()).toEqual({
      "--theme-image-sky": 'url("/sky.png")',
      "--theme-color-ink": "#123",
      "--theme-ease-soft": "cubic-bezier(0,0,1,1)",
      "--theme-animation-pulse": "2s cubic-bezier(0,0,1,1) 0s infinite normal none running pulse",
      "--theme-font-My Font": "My\\ Font",
      "--theme-font-Named": "Real",
    });
  });
});

describe("ThemeSettings", () => {
  test("falls back without a word when nothing is set", () => {
    const warn = vi.fn();
    expect(new ThemeSettings({ settings: () => undefined, warn }).read()).toEqual({
      scale_with_screen_size: true,
      reference_resolution: { width: 1920, height: 1080 },
      screen_match_mode: "match",
      match: 1,
      color_scheme: "system",
    });
    expect(warn).not.toHaveBeenCalled();
  });

  test("words the theme message once the project has breakpoints", () => {
    const now: { settings?: Record<string, unknown> } = {};
    const theme = new ThemeSettings({ settings: () => now.settings, warn: () => {} });
    expect(theme.message({ "--a": "1" })).toBeUndefined();
    now.settings = { breakpoints: { sm: 400 }, match: 0.5 };
    expect(theme.message({ "--a": "1", "--b": "2" })!.params).toEqual({
      breakpoints: { sm: 400 },
      ...theme.read(),
      match: 0.5,
      variables: ["--a", "--b"],
    });
  });

  test("warns once for each setting it cannot use", () => {
    const warn = vi.fn();
    const theme = new ThemeSettings({
      settings: () => ({
        scale_with_screen_size: "yes",
        reference_resolution: { width: -1, height: 720 },
        screen_match_mode: "stretch",
        match: 3,
        color_scheme: "blue",
      }),
      warn,
    });
    theme.read();
    expect(theme.read()).toMatchObject({ reference_resolution: { width: 1920, height: 720 }, match: 1 });
    expect(warn.mock.calls.flat()).toEqual([
      settings.INVALID_SCALE_WITH_SCREEN_SIZE_MESSAGE,
      settings.INVALID_REFERENCE_RESOLUTION_MESSAGE,
      settings.UNKNOWN_SCREEN_MATCH_MODE_MESSAGE,
      settings.INVALID_SCREEN_MATCH_MESSAGE,
      settings.UNKNOWN_COLOR_SCHEME_MESSAGE,
    ]);
    expect(uiModule.UNKNOWN_COLOR_SCHEME_MESSAGE).toBe(settings.UNKNOWN_COLOR_SCHEME_MESSAGE);
  });
});

test.each(["20 face.happy#2.png", "20 face.happy?2.png", "20 face.happy%41.png"])(
  "names the layer file %s exactly, from a plain or an encoded URI (#2708)",
  (name) => {
    expect(pictureFileName({ src: "/x.png", uri: `file://local/assets/ava/${name}` })).toBe(name);
    expect(pictureFileName({ src: "/x.png", uri: `file:///c%3A/p/${encodeURIComponent(name)}` })).toBe(name);
  },
);
