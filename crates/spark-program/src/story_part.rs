//! The tags and directives of a line, as the pools of a program hold them.
//!
//! The compiler writes each as the JSON text of an object with fields it knows, in one order. [`tag`] and [`directive`] read such a text into [`Data`] and hold it to that shape, so whoever reads a pool finds every field where it belongs and with a value of its type. A directive's text is parts of a line, which may be directives with a text of their own, and they are held to the same shapes however deep they go.

use alloc::vec::Vec;

use crate::data::{Data, Datum, Entries};
use crate::json;

/// The kinds of directive the compiler writes.
const DIRECTIVE_KINDS: [&[u8]; 6] = [b"image", b"layout", b"load", b"cutscene", b"audio", b"text"];

/// Reads a tag from its JSON text, or gives `None` for a text that is not the one the compiler writes of a tag.
pub(crate) fn tag(text: &[u8]) -> Option<Data> {
    let data = json::read(text)?;
    is_tag(data.get()).then_some(data)
}

/// Reads a directive from its JSON text, or gives `None` for a text that is not the one the compiler writes of a directive.
pub(crate) fn directive(text: &[u8]) -> Option<Data> {
    let data = json::read(text)?;
    is_directive(data.get()).then_some(data)
}

/// The fields of an object, each taken in the order the compiler writes them.
struct Fields<'data> {
    entries: Entries<'data>,
}

impl<'data> Fields<'data> {
    /// The fields of `value`, or `None` when it is no object.
    fn of(value: Datum<'data>) -> Option<Self> {
        value.map().map(|entries| Self { entries })
    }

    /// Takes the field `name` when it comes next.
    fn take(&mut self, name: &[u8]) -> Option<Datum<'data>> {
        let mut after = self.entries;
        let (_, value) = after.next().filter(|(key, _)| *key == name)?;
        self.entries = after;
        Some(value)
    }

    /// Takes the field `name` when it comes next, and says whether `holds` is true of it, as it is of a field that is absent.
    fn optional(&mut self, name: &[u8], holds: fn(Datum<'data>) -> bool) -> bool {
        self.take(name).is_none_or(holds)
    }

    /// Takes the field `name`, and says whether it is there and `holds` is true of it.
    fn required(&mut self, name: &[u8], holds: fn(Datum<'data>) -> bool) -> bool {
        self.take(name).is_some_and(holds)
    }

    /// Whether every field is taken.
    fn are_taken(mut self) -> bool {
        self.entries.next().is_none()
    }
}

const fn is_text(value: Datum<'_>) -> bool {
    matches!(value, Datum::Text(_))
}

const fn is_number(value: Datum<'_>) -> bool {
    matches!(value, Datum::Number(_))
}

const fn is_true(value: Datum<'_>) -> bool {
    matches!(value, Datum::Bool(true))
}

fn are_texts(value: Datum<'_>) -> bool {
    value.list().is_some_and(|mut values| values.all(is_text))
}

/// Whether a value is an object whose values are all texts, as a tag's look is.
fn is_look(value: Datum<'_>) -> bool {
    let entries = value.map();
    entries.is_some_and(|mut entries| entries.all(|(_, value)| is_text(value)))
}

/// Whether a value is an object of clauses, each a text, a number or true.
fn are_clauses(value: Datum<'_>) -> bool {
    let is_clause = |value| is_text(value) || is_number(value) || is_true(value);
    let entries = value.map();
    entries.is_some_and(|mut entries| entries.all(|(_, value)| is_clause(value)))
}

/// Whether a value is a list of named groups of clauses, at least one.
fn are_groups(value: Datum<'_>) -> bool {
    let is_group = |value| {
        Fields::of(value).is_some_and(|mut fields| {
            fields.required(b"name", is_text)
                && fields.required(b"clauses", are_clauses)
                && fields.are_taken()
        })
    };
    let groups = value.list();
    groups.is_some_and(|mut groups| groups.next().is_some_and(is_group) && groups.all(is_group))
}

fn is_tag(value: Datum<'_>) -> bool {
    Fields::of(value).is_some_and(|mut fields| {
        if !fields.required(b"name", is_text) {
            return false;
        }
        if let Some(closes) = fields.take(b"closes") {
            return is_true(closes) && fields.are_taken();
        }
        fields.optional(b"argument", is_text)
            && fields.optional(b"level", is_number)
            && fields.optional(b"value", is_number)
            && fields.optional(b"className", is_text)
            && fields.optional(b"look", is_look)
            && fields.are_taken()
    })
}

fn is_directive(value: Datum<'_>) -> bool {
    let mut pending = Vec::from([value]);
    while let Some(directive) = pending.pop() {
        let Some(text) = text_of_directive(directive) else {
            return false;
        };
        for part in text {
            match directive_of_part(part) {
                Some(Some(inner)) => pending.push(inner),
                Some(None) => {}
                None => return false,
            }
        }
    }
    true
}

/// The parts of a directive's text, none where it has no text, or `None` when a field of it is not a directive's.
fn text_of_directive(value: Datum<'_>) -> Option<Vec<Datum<'_>>> {
    let mut fields = Fields::of(value)?;
    let is_kind = |kind: Datum<'_>| {
        kind.text()
            .is_some_and(|kind| DIRECTIVE_KINDS.contains(&kind))
    };
    let named = fields.required(b"kind", is_kind)
        && fields.optional(b"control", is_text)
        && fields.optional(b"target", is_text)
        && fields.optional(b"to", are_texts)
        && fields.required(b"assets", are_texts)
        && fields.required(b"clauses", are_clauses)
        && fields.optional(b"with", are_groups);
    let text = match fields.take(b"text") {
        None => Some(Vec::new()),
        Some(parts) => parts.list().map(Iterator::collect),
    };
    let whole = named && fields.optional(b"inline", is_true) && fields.are_taken();
    text.filter(|_| whole)
}

/// The directive that a part of a line is, `Some(None)` for a part of another kind, or `None` when it is no part.
fn directive_of_part(value: Datum<'_>) -> Option<Option<Datum<'_>>> {
    let mut fields = Fields::of(value)?;
    let directive = match fields.take(b"kind")?.text()? {
        b"text" | b"raw" => fields.required(b"text", is_text).then_some(None),
        b"tag" => fields.required(b"tag", is_tag).then_some(None),
        b"directive" => fields.take(b"directive").map(Some),
        _ => None,
    };
    directive.filter(|_| fields.are_taken())
}

#[cfg(test)]
mod tests {
    use alloc::string::String;

    use super::{directive, tag};

    #[test]
    fn a_tag_has_a_name_and_either_closes_or_says_how_it_looks() {
        for text in [
            r#"{"name":"b"}"#,
            r#"{"name":"b","closes":true}"#,
            r#"{"name":"size","argument":"2","level":1,"value":2.5,"className":"big","look":{"color":"red"}}"#,
        ] {
            assert!(tag(text.as_bytes()).is_some(), "{text}");
        }
        for text in [
            r#"{"closes":true}"#,
            r#"{"name":1}"#,
            r#"{"name":"b","closes":false}"#,
            r#"{"name":"b","closes":true,"level":1}"#,
            r#"{"name":"b","value":1,"level":1}"#,
            r#"{"name":"b","look":[]}"#,
            r#"{"name":"b","look":{"color":1}}"#,
            r#"{"name":"b","other":1}"#,
            r#"["b"]"#,
        ] {
            assert!(tag(text.as_bytes()).is_none(), "{text}");
        }
    }

    #[test]
    fn a_directive_has_its_kind_its_assets_and_its_clauses() {
        for text in [
            r#"{"kind":"image","assets":[],"clauses":{}}"#,
            r#"{"kind":"image","control":"show","target":"backdrop","to":["a"],"assets":["b","c"],"clauses":{"over":1,"loop":true,"ease":"in"},"with":[{"name":"fade","clauses":{}}]}"#,
            r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"text","text":"a"},{"kind":"tag","tag":{"name":"b"}},{"kind":"directive","directive":{"kind":"load","assets":[],"clauses":{}}}],"inline":true}"#,
        ] {
            assert!(directive(text.as_bytes()).is_some(), "{text}");
        }
        for text in [
            r#"{"kind":"video","assets":[],"clauses":{}}"#,
            r#"{"kind":"image","clauses":{}}"#,
            r#"{"kind":"image","assets":[1],"clauses":{}}"#,
            r#"{"kind":"image","assets":[],"clauses":{"loop":false}}"#,
            r#"{"kind":"image","assets":[],"clauses":{},"with":[]}"#,
            r#"{"kind":"image","assets":[],"clauses":{},"with":[{"name":"fade"}]}"#,
            r#"{"kind":"image","assets":[],"clauses":{},"inline":false}"#,
            r#"{"kind":"text","assets":[],"clauses":{},"text":"a"}"#,
            r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"text"}]}"#,
            r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"other"}]}"#,
            r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"directive","directive":{"kind":"load"}}]}"#,
        ] {
            assert!(directive(text.as_bytes()).is_none(), "{text}");
        }
    }

    #[test]
    fn directives_nested_thousands_deep_are_held_to_their_shape() {
        let nested = |innermost: &str| {
            let mut text = String::new();
            for _ in 0..20_000 {
                text.push_str(r#"{"kind":"text","assets":[],"clauses":{},"text":[{"kind":"directive","directive":"#);
            }
            text.push_str(innermost);
            for _ in 0..20_000 {
                text.push_str("}]}");
            }
            directive(text.as_bytes()).is_some()
        };

        assert!(nested(r#"{"kind":"load","assets":[],"clauses":{}}"#));
        assert!(!nested(r#"{"kind":"load","assets":[]}"#));
    }
}
