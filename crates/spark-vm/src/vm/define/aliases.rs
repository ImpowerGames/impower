//! The names that a property of a style can be written by, each with the one name that Sparkle calls the property.
//!
//! [`property_name`] says whether two spellings set one property: a name of CSS, a short one and Sparkle's own lead to the same name. The names are those of `packages/sparkle-style-transformer/src/constants`, which a test holds this list to.

use alloc::string::String;

/// Each other name of a property, in order, with Sparkle's name.
const ALIASES: [(&str, &str); 128] = [
    ("a", "anchor"),
    ("a-b", "anchor-bottom"),
    ("a-l", "anchor-left"),
    ("a-r", "anchor-right"),
    ("a-t", "anchor-top"),
    ("align", "self-align"),
    ("align-items", "child-align"),
    ("align-self", "self-align"),
    ("anchor-name", "anchor-id"),
    ("anchor-scope", "anchor-bounds"),
    ("animation-fill-mode", "animation-fill"),
    ("animation-iteration-count", "animation-iterations"),
    ("animation-timing-function", "animation-easing"),
    ("aspect-ratio", "aspect"),
    ("b-color", "border-color"),
    ("b-color-b", "border-color-bottom"),
    ("b-color-l", "border-color-left"),
    ("b-color-r", "border-color-right"),
    ("b-color-t", "border-color-top"),
    ("b-style", "border-style"),
    ("b-style-b", "border-style-bottom"),
    ("b-style-l", "border-style-left"),
    ("b-style-r", "border-style-right"),
    ("b-style-t", "border-style-top"),
    ("b-width", "border-width"),
    ("b-width-b", "border-width-bottom"),
    ("b-width-l", "border-width-left"),
    ("b-width-r", "border-width-right"),
    ("b-width-t", "border-width-top"),
    ("background-position", "background-align"),
    ("background-size", "background-fit"),
    ("bg-align", "background-align"),
    ("bg-color", "background-color"),
    ("bg-fit", "background-fit"),
    ("bg-image", "background-image"),
    ("bg-repeat", "background-repeat"),
    ("border-bottom-color", "border-color-bottom"),
    ("border-bottom-left-radius", "corner-bottom-left"),
    ("border-bottom-right-radius", "corner-bottom-right"),
    ("border-bottom-style", "border-style-bottom"),
    ("border-bottom-width", "border-width-bottom"),
    ("border-left-color", "border-color-left"),
    ("border-left-style", "border-style-left"),
    ("border-left-width", "border-width-left"),
    ("border-radius", "corner"),
    ("border-right-color", "border-color-right"),
    ("border-right-style", "border-style-right"),
    ("border-right-width", "border-width-right"),
    ("border-top-color", "border-color-top"),
    ("border-top-left-radius", "corner-top-left"),
    ("border-top-right-radius", "corner-top-right"),
    ("border-top-style", "border-style-top"),
    ("border-top-width", "border-width-top"),
    ("bottom", "anchor-bottom"),
    ("box-shadow", "shadow"),
    ("c", "corner"),
    ("c-bl", "corner-bottom-left"),
    ("c-br", "corner-bottom-right"),
    ("c-tl", "corner-top-left"),
    ("c-tr", "corner-top-right"),
    ("clip-path", "clip"),
    ("color", "text-color"),
    ("delay", "animation-delay"),
    ("display", "displayed"),
    ("duration", "animation-duration"),
    ("easing", "animation-easing"),
    ("flex-direction", "child-arrangement"),
    ("flex-grow", "grow"),
    ("flex-shrink", "shrink"),
    ("flex-wrap", "child-overflow"),
    ("font-family", "text-font"),
    ("font-size", "text-size"),
    ("font-style", "text-style"),
    ("font-weight", "text-weight"),
    ("gap", "child-gap"),
    ("grid-template-columns", "child-columns"),
    ("h", "height"),
    ("h-max", "height-max"),
    ("h-min", "height-min"),
    ("i", "anchor"),
    ("i-b", "anchor-bottom"),
    ("i-l", "anchor-left"),
    ("i-r", "anchor-right"),
    ("i-t", "anchor-top"),
    ("inset", "anchor"),
    ("inset-area", "anchor-placement"),
    ("iterations", "animation-iterations"),
    ("justify-content", "child-justify"),
    ("left", "anchor-left"),
    ("letter-spacing", "text-tracking"),
    ("line-height", "text-leading"),
    ("list-style-type", "list-mark"),
    ("m", "margin"),
    ("m-b", "margin-bottom"),
    ("m-l", "margin-left"),
    ("m-r", "margin-right"),
    ("m-t", "margin-top"),
    ("max-height", "height-max"),
    ("max-width", "width-max"),
    ("min-height", "height-min"),
    ("min-width", "width-min"),
    ("mix-blend-mode", "blend"),
    ("o-color", "outline-color"),
    ("o-style", "outline-style"),
    ("o-width", "outline-width"),
    ("p", "padding"),
    ("p-b", "padding-bottom"),
    ("p-l", "padding-left"),
    ("p-r", "padding-right"),
    ("p-t", "padding-top"),
    ("pointer-events", "interactable"),
    ("position-anchor", "anchor-to"),
    ("position-area", "anchor-placement"),
    ("position-try", "anchor-try"),
    ("position-try-fallbacks", "anchor-try-fallbacks"),
    ("position-try-order", "anchor-try-order"),
    ("position-visibility", "anchor-visibility"),
    ("right", "anchor-right"),
    ("text-transform", "text-case"),
    ("top", "anchor-top"),
    ("transform-origin", "pivot"),
    ("transition-timing-function", "transition-easing"),
    ("user-select", "selectable"),
    ("visibility", "visible"),
    ("w", "width"),
    ("w-max", "width-max"),
    ("w-min", "width-min"),
    ("white-space", "text-whitespace"),
];

/// The name that Sparkle calls the property `key` by. A name with capital letters or underscores is read as the one with hyphens in their place, and a name that is no other name of a property is its own. One that begins with two hyphens is a variable and stands as it is.
pub(super) fn property_name(key: &str) -> String {
    let name = hyphenated(key);
    let alias = ALIASES.binary_search_by(|(alias, _)| (*alias).cmp(name.as_str()));
    let alias = alias.ok().and_then(|place| ALIASES.get(place));
    alias.map_or(name, |(_, own)| (*own).into())
}

/// `key` as CSS writes a property.
fn hyphenated(key: &str) -> String {
    if key.starts_with("--") {
        return key.into();
    }
    if key.starts_with("__") {
        return key.replace('_', "-");
    }
    let mut name = String::with_capacity(key.len());
    let mut after_lower = false;
    for letter in key.chars() {
        if after_lower && letter.is_uppercase() {
            name.push('-');
        }
        after_lower = letter.is_lowercase();
        if letter == '_' {
            name.push('-');
        } else {
            name.extend(letter.to_lowercase());
        }
    }
    if name.starts_with("webkit-") {
        name.insert(0, '-');
    }
    name
}

#[cfg(test)]
mod tests {
    use alloc::collections::BTreeMap;

    use super::{ALIASES, property_name};

    const STYLE_ALIASES: &str = include_str!(
        "../../../../../packages/sparkle-style-transformer/src/constants/STYLE_ALIASES.ts"
    );
    const CSS_ALIASES: &str = include_str!(
        "../../../../../packages/sparkle-style-transformer/src/constants/CSS_ALIASES.ts"
    );

    #[test]
    fn the_aliases_are_those_of_the_style_transformer() {
        let mut listed = BTreeMap::new();
        for file in [STYLE_ALIASES, CSS_ALIASES] {
            for line in file.lines() {
                let entry = line.trim().strip_suffix(',');
                if let Some((alias, name)) = entry.and_then(|entry| entry.split_once(": ")) {
                    listed.insert(alias.trim_matches('"'), name.trim_matches('"'));
                }
            }
        }

        assert_eq!(
            ALIASES.to_vec(),
            listed.into_iter().collect::<alloc::vec::Vec<_>>()
        );
    }

    #[test]
    fn every_spelling_of_a_property_has_one_name() {
        for key in [
            "background-color",
            "backgroundColor",
            "background_color",
            "bg-color",
        ] {
            assert_eq!(property_name(key), "background-color");
        }
        assert_eq!(property_name("WebkitMask"), "-webkit-mask");
        assert_eq!(property_name("--my_color"), "--my_color");
        assert_eq!(property_name("__my_color"), "--my-color");
        assert_eq!(property_name("color"), "text-color");
    }
}
