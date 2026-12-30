//! Comparing the record a VM gave with the record a case expects, as `corpus/README.md` says under Comparing.
//!
//! Two records match when they hold the same fields and every field's value matches. [`first_difference`] walks the two together, depth first, and names the first field at which they differ by its path from the record. Every value is compared exactly, so a number matches the same double only, except that the story's own numbers in a case marked `one-ulp` match a neighbouring double too: those of a beat, of a call's and a global's values and of a printed line, bare or as the numerals of a text.

use core::cmp::Ordering;

use serde_json::{Map, Value};

/// The key of the object that writes a number JSON has no numeral for.
const NUMBER: &str = "$number";

/// The first field at which a VM's record differs from the expected one.
#[derive(Clone, Debug, PartialEq)]
pub struct Difference {
    /// The field's path from the record, such as `stop.beat.parts[0].text`.
    pub field: String,
    /// What the case expects there, or `None` when it expects no such field.
    pub expected: Option<Value>,
    /// What the VM gave there, or `None` when it gave no such field.
    pub actual: Option<Value>,
}

/// How closely a number has to match the one a case expects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tolerance {
    /// A number matches the same double alone.
    Exact,
    /// A number matches the same double and the two beside it, as two correct math libraries can differ.
    OneUlp,
}

/// The fields of a record that hold the story's own values, whose numbers a tolerance is for.
const STORY_FIELDS: [&str; 4] = ["parts", "display", "values", "value"];

/// The first difference between the record a case expects and the record a VM gave, or `None` when they match. `tolerance` is how closely the story's own numbers have to match, and every other number is compared exactly.
#[must_use]
pub(crate) fn first_difference(
    expected: &Value,
    actual: &Value,
    tolerance: Tolerance,
) -> Option<Difference> {
    let walk = Walk {
        within: Tolerance::Exact,
        story: tolerance,
        logged_line: false,
    };
    walk.differ(Some(expected), Some(actual), &mut String::new())
}

/// A place in the walk through two records.
#[derive(Clone, Copy, Debug)]
struct Walk {
    /// How closely the numbers here have to match.
    within: Tolerance,
    /// How closely they have to match in a field of the story's own.
    story: Tolerance,
    /// Whether the place is a line the script printed, or the list of them.
    logged_line: bool,
}

impl Walk {
    /// The place under the key `key` of the map at this one.
    fn at_key(self, key: &str) -> Self {
        let of_story = STORY_FIELDS.contains(&key) || (self.logged_line && key == "text");
        Self {
            within: if of_story { self.story } else { self.within },
            logged_line: key == "logged",
            ..self
        }
    }

    fn differ(
        self,
        expected: Option<&Value>,
        actual: Option<&Value>,
        field: &mut String,
    ) -> Option<Difference> {
        let different = |field: &String| {
            Some(Difference {
                field: field.clone(),
                expected: expected.cloned(),
                actual: actual.cloned(),
            })
        };
        let (Some(expected), Some(actual)) = (expected, actual) else {
            return different(field);
        };
        match (number(expected), number(actual)) {
            (Some(expected), Some(actual)) => {
                let same = match self.within {
                    Tolerance::Exact => expected.to_bits() == actual.to_bits(),
                    Tolerance::OneUlp => are_neighbours(expected, actual),
                };
                return (!same).then(|| different(field)).flatten();
            }
            (None, None) => {}
            (Some(_), None) | (None, Some(_)) => return different(field),
        }
        match (expected, actual) {
            (Value::Object(expected), Value::Object(actual)) => {
                keys(expected, actual).into_iter().find_map(|key| {
                    let length = field.len();
                    push_key(field, key);
                    let place = self.at_key(key);
                    let difference = place.differ(expected.get(key), actual.get(key), field);
                    field.truncate(length);
                    difference
                })
            }
            (Value::Array(expected), Value::Array(actual)) => (0..expected.len().max(actual.len()))
                .find_map(|index| {
                    let length = field.len();
                    field.push_str(&format!("[{index}]"));
                    let difference = self.differ(expected.get(index), actual.get(index), field);
                    field.truncate(length);
                    difference
                }),
            (Value::String(expected), Value::String(actual))
                if self.within == Tolerance::OneUlp =>
            {
                (!is_same_text(expected, actual))
                    .then(|| different(field))
                    .flatten()
            }
            _ => (expected != actual).then(|| different(field)).flatten(),
        }
    }
}

/// The place of `number` in the order of doubles, in which zero and negative zero are one.
fn ordinal(number: f64) -> i128 {
    let size = i128::from(number.to_bits() & !(1 << 63));
    if number.is_sign_negative() {
        -size
    } else {
        size
    }
}

/// Whether two numbers are one, or are finite with no double between them.
fn are_neighbours(expected: f64, actual: f64) -> bool {
    expected.to_bits() == actual.to_bits()
        || (expected.is_finite()
            && actual.is_finite()
            && (ordinal(expected) - ordinal(actual)).abs() <= 1)
}

/// Whether two texts are one apart from their numerals, and each numeral of one is the same text as the other's or reads as the double beside it.
fn is_same_text(expected: &str, actual: &str) -> bool {
    let (expected, actual) = (pieces(expected), pieces(actual));
    expected.len() == actual.len()
        && expected.iter().zip(&actual).all(|pieces| match pieces {
            (Piece::Text(expected), Piece::Text(actual)) => expected == actual,
            (Piece::Numeral(expected), Piece::Numeral(actual)) => {
                expected == actual || are_beside(expected, actual)
            }
            (Piece::Text(_), Piece::Numeral(_)) | (Piece::Numeral(_), Piece::Text(_)) => false,
        })
}

/// Whether two numerals read as finite doubles that are one apart.
fn are_beside(expected: &str, actual: &str) -> bool {
    let (Ok(expected), Ok(actual)) = (expected.parse::<f64>(), actual.parse::<f64>()) else {
        return false;
    };
    expected.is_finite() && actual.is_finite() && (ordinal(expected) - ordinal(actual)).abs() == 1
}

/// A stretch of a text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Piece<'text> {
    /// Characters that belong to no numeral.
    Text(&'text str),
    /// An optional minus sign, digits with an optional decimal point, and an optional exponent.
    Numeral(&'text str),
}

/// The numerals of `text` and what stands between them, in order.
fn pieces(text: &str) -> Vec<Piece<'_>> {
    let mut pieces = Vec::new();
    let mut between = 0;
    let mut at = 0;
    while at < text.len() {
        let length = numeral_length(text.as_bytes().get(at..).unwrap_or_default());
        let end = at.saturating_add(length.max(1));
        if length > 0 {
            pieces.push(Piece::Text(text.get(between..at).unwrap_or_default()));
            pieces.push(Piece::Numeral(text.get(at..end).unwrap_or_default()));
            between = end;
        }
        at = end;
    }
    pieces.push(Piece::Text(text.get(between..).unwrap_or_default()));
    pieces
}

/// How many bytes the numeral at the start of `text` takes, or 0 where none stands there.
fn numeral_length(text: &[u8]) -> usize {
    let byte = |at: usize| text.get(at).copied();
    let digits = |from: usize| {
        let rest = text.get(from..).unwrap_or_default();
        rest.iter().take_while(|byte| byte.is_ascii_digit()).count()
    };
    let sign = usize::from(byte(0) == Some(b'-'));
    let whole = digits(sign);
    let mut end = sign.saturating_add(whole);
    if byte(end) == Some(b'.') {
        let fraction = digits(end.saturating_add(1));
        if whole > 0 || fraction > 0 {
            end = end.saturating_add(1).saturating_add(fraction);
        }
    }
    if end == sign {
        return 0;
    }
    if matches!(byte(end), Some(b'e' | b'E')) {
        let signed = usize::from(matches!(byte(end.saturating_add(1)), Some(b'+' | b'-')));
        let from = end.saturating_add(1).saturating_add(signed);
        let exponent = digits(from);
        if exponent > 0 {
            end = from.saturating_add(exponent);
        }
    }
    end
}

/// The double a value writes when it is a number, bare or as a `$number` object, with every not-a-number as one.
fn number(value: &Value) -> Option<f64> {
    let number = match value {
        Value::Number(number) => number.as_f64(),
        Value::Object(object) if object.len() == 1 => {
            match object.get(NUMBER).and_then(Value::as_str) {
                Some("nan") => Some(f64::NAN),
                Some("inf") => Some(f64::INFINITY),
                Some("-inf") => Some(f64::NEG_INFINITY),
                Some("-0") => Some(-0.0),
                _ => None,
            }
        }
        Value::Null | Value::Bool(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => {
            None
        }
    }?;
    Some(if number.is_nan() { f64::NAN } else { number })
}

/// Every key either map holds, once, in the order of UTF-16 code units.
fn keys<'maps>(
    expected: &'maps Map<String, Value>,
    actual: &'maps Map<String, Value>,
) -> Vec<&'maps String> {
    let mut keys: Vec<&String> = expected
        .keys()
        .chain(actual.keys().filter(|key| !expected.contains_key(*key)))
        .collect();
    keys.sort_by(|a, b| utf16_order(a, b));
    keys
}

fn utf16_order(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// Adds a key to a path: after a dot when it is an ASCII identifier, and in brackets as a JSON string otherwise.
fn push_key(field: &mut String, key: &str) {
    let mut characters = key.chars();
    let begins = characters
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_' || first == '$');
    if begins
        && characters.all(|character| {
            character.is_ascii_alphanumeric() || character == '_' || character == '$'
        })
    {
        if !field.is_empty() {
            field.push('.');
        }
        field.push_str(key);
    } else {
        field.push_str(&format!("[{}]", Value::from(key)));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::Difference;
    use crate::Tolerance;

    fn first_difference(expected: &Value, actual: &Value) -> Option<Difference> {
        super::first_difference(expected, actual, Tolerance::Exact)
    }

    /// Whether `actual` matches `expected` under the `one-ulp` tolerance.
    fn is_near(expected: &Value, actual: &Value) -> bool {
        super::first_difference(expected, actual, Tolerance::OneUlp).is_none()
    }

    fn difference(
        field: &str,
        expected: Option<Value>,
        actual: Option<Value>,
    ) -> Option<Difference> {
        Some(Difference {
            field: field.to_owned(),
            expected,
            actual,
        })
    }

    #[test]
    fn records_with_the_same_fields_in_any_order_match() {
        let expected = json!({"op": "run", "stop": {"kind": "beat", "tags": []}, "draws": 0});
        let actual = json!({"draws": 0, "stop": {"tags": [], "kind": "beat"}, "op": "run"});

        assert_eq!(first_difference(&expected, &actual), None);
    }

    #[test]
    fn the_first_difference_is_named_by_its_path() {
        let expected =
            json!({"stop": {"beat": {"parts": [{"kind": "text", "text": "Hello world.\n"}]}}});
        let actual =
            json!({"stop": {"beat": {"parts": [{"kind": "text", "text": "Hello world."}]}}});

        assert_eq!(
            first_difference(&expected, &actual),
            difference(
                "stop.beat.parts[0].text",
                Some(json!("Hello world.\n")),
                Some(json!("Hello world."))
            )
        );
    }

    #[test]
    fn a_field_only_one_side_holds_is_a_difference_at_that_field() {
        assert_eq!(
            first_difference(&json!({"ok": true}), &json!({"ok": true, "logged": []})),
            difference("logged", None, Some(json!([])))
        );
        assert_eq!(
            first_difference(&json!({"a": [1, 2]}), &json!({"a": [1]})),
            difference("a[1]", Some(json!(2)), None)
        );
    }

    #[test]
    fn keys_are_visited_in_the_order_of_their_names() {
        let expected = json!({"b": 1, "a": 1});
        let actual = json!({"b": 2, "a": 2});

        assert_eq!(
            first_difference(&expected, &actual).map(|difference| difference.field),
            Some("a".to_owned())
        );
    }

    #[test]
    fn a_key_that_is_no_identifier_is_written_in_brackets() {
        assert_eq!(
            first_difference(&json!({"value": {"a.b": 1}}), &json!({"value": {"a.b": 2}}))
                .map(|difference| difference.field),
            Some(r#"value["a.b"]"#.to_owned())
        );
        assert_eq!(
            first_difference(&json!({"$$x": 1}), &json!({"$$x": 2}))
                .map(|difference| difference.field),
            Some("$$x".to_owned())
        );
    }

    #[test]
    fn a_number_matches_the_same_double_only() {
        let same = [
            (json!(1), json!(1.0)),
            (json!({"$number": "nan"}), json!({"$number": "nan"})),
            (json!({"$number": "-0"}), json!(-0.0)),
        ];
        for (expected, actual) in same {
            assert_eq!(
                first_difference(&json!({"value": expected}), &json!({"value": actual})),
                None
            );
        }
        let other = [
            (json!(0), json!({"$number": "-0"})),
            (json!(1), json!("1")),
            (json!({"$number": "inf"}), json!({"$number": "-inf"})),
        ];
        for (expected, actual) in other {
            let found = first_difference(
                &json!({"value": expected.clone()}),
                &json!({"value": actual.clone()}),
            );
            assert_eq!(found, difference("value", Some(expected), Some(actual)));
        }
    }

    #[test]
    fn a_number_of_the_story_s_matches_its_neighbours_under_the_tolerance_and_no_other_number_does()
    {
        let value = |number: Value| json!({ "value": number });
        let (sum, near, far) = (0.1 + 0.2, 0.3, 0.300_000_000_000_000_16);

        assert!(is_near(&value(json!(sum)), &value(json!(near))));
        assert!(is_near(&value(json!(-sum)), &value(json!(-near))));
        assert!(is_near(
            &value(json!({ "$number": "-0" })),
            &value(json!(0))
        ));
        assert!(!is_near(&value(json!(near)), &value(json!(far))));
        assert!(!is_near(
            &value(json!({ "$number": "inf" })),
            &value(json!(f64::MAX))
        ));
        assert!(!is_near(&value(json!(1)), &value(json!(-1))));
        assert!(!is_near(
            &json!({ "index": sum }),
            &json!({ "index": near })
        ));
        assert!(first_difference(&value(json!(sum)), &value(json!(near))).is_some());
    }

    #[test]
    fn a_text_of_the_story_s_matches_under_the_tolerance_apart_from_the_last_place_of_its_numerals()
    {
        let line = |text: &str| json!({ "logged": [{ "text": text, "address": "a.sd:1:1" }] });
        for (expected, actual, near) in [
            ("sin 0.8414709848078965.", "sin 0.8414709848078966.", true),
            ("sin 0.8414709848078965.", "cos 0.8414709848078965.", false),
            ("-1.5e-07 and .5", "-1.5e-07 and .5", true),
            ("x 0.5 y", "x 0.6 y", false),
            ("1 and 2", "1 and 2 and 3", false),
            ("chapter 1", "chapter 01", false),
            ("1", "1.0", false),
            ("1e999", "9e999", false),
            ("count -0", "count 0", false),
            ("count 5e-324", "count 0", true),
            ("e1-", "e1-", true),
        ] {
            assert_eq!(is_near(&line(expected), &line(actual)), near, "{expected}");
        }
        let beat = |text: &str| json!({ "beat": { "parts": [{ "text": text }] } });
        assert!(is_near(&beat("0.30000000000000004"), &beat("0.3")));
        let raised = |text: &str| json!({ "diagnostics": [{ "message": text }] });
        assert!(!is_near(&raised("0.30000000000000004"), &raised("0.3")));
        let placed = |at: &str| json!({ "logged": [{ "text": "1", "address": at }] });
        assert!(!is_near(&placed("0.30000000000000004"), &placed("0.3")));
    }
}
