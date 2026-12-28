//! Comparing the record a VM gave with the record a case expects, as `corpus/README.md` says under Comparing.
//!
//! Two records match when they hold the same fields and every field's value matches. [`first_difference`] walks the two together, depth first, and names the first field at which they differ by its path from the record. Every value is compared exactly: a number matches the same double only. A case marked `one-ulp` is compared exactly too, which fails some cases the tolerance would pass and passes none it would fail.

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

/// The first difference between the record a case expects and the record a VM gave, or `None` when they match.
#[must_use]
pub(crate) fn first_difference(expected: &Value, actual: &Value) -> Option<Difference> {
    differ(Some(expected), Some(actual), &mut String::new())
}

fn differ(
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
            return (expected != actual).then(|| different(field)).flatten();
        }
        (None, None) => {}
        (Some(_), None) | (None, Some(_)) => return different(field),
    }
    match (expected, actual) {
        (Value::Object(expected), Value::Object(actual)) => {
            keys(expected, actual).into_iter().find_map(|key| {
                let length = field.len();
                push_key(field, key);
                let difference = differ(expected.get(key), actual.get(key), field);
                field.truncate(length);
                difference
            })
        }
        (Value::Array(expected), Value::Array(actual)) => (0..expected.len().max(actual.len()))
            .find_map(|index| {
                let length = field.len();
                field.push_str(&format!("[{index}]"));
                let difference = differ(expected.get(index), actual.get(index), field);
                field.truncate(length);
                difference
            }),
        _ => (expected != actual).then(|| different(field)).flatten(),
    }
}

/// The double a value writes when it is a number, bare or as a `$number` object, by its bits, with every not-a-number as one.
fn number(value: &Value) -> Option<u64> {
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
    Some(if number.is_nan() {
        f64::NAN.to_bits()
    } else {
        number.to_bits()
    })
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

    use super::{Difference, first_difference};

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
}
