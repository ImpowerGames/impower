//! `plural`: which form of a word a language uses for a number of things.
//!
//! Each language has a rule that puts a number in one of six categories, which carry the names Unicode's plural rules give them. The language is the one the script holds in `lang.current`, and English where it holds none there or one this module has no rule for.

use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
use spark_vm::value::Value;

use crate::arguments;

/// Holds the function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("plural.category", Builtin::new(category).uncounted());
}

/// `plural.category(count, ...)` returns the category of the number in the script's language, as `one` or `other`, or the number itself where it is one of the numbers after it, which are those a text has words of its own for.
fn category(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let count = arguments::number(context, 0)?;
    let own = (1..context.arguments()).map(|index| context.number(context.value(index)));
    if own.into_iter().any(|own| own == Some(count)) {
        context.push(Value::Number(count));
        return Ok(1);
    }
    let language = language(context)?;
    let language = context.bytes(language).unwrap_or(b"en");
    let category = context.string(category_of(count.abs(), language).as_bytes())?;
    context.push(category);
    Ok(1)
}

/// What the script holds as its language: the variable `lang.current`, or what the table `lang` holds under `current`.
fn language(context: &mut NativeContext<'_>) -> Result<Value, NativeFault> {
    let whole = context.variable("lang.current");
    if !whole.is_nil() {
        return Ok(whole);
    }
    let Value::Table(table) = context.variable("lang") else {
        return Ok(Value::Nil);
    };
    let current = context.string(b"current")?;
    Ok(context.raw_get(table, current))
}

/// The category that `language` puts `count` in, which is not below 0. The language is read up to its first `-` or `_`, so `en-GB` has the rule of `en`.
fn category_of(count: f64, language: &[u8]) -> &'static str {
    let is_mark = |byte: &u8| matches!(byte, b'-' | b'_');
    let language = language.split(is_mark).next().unwrap_or_default();
    let of_ten = count % 10.0;
    let of_hundred = count % 100.0;
    let letters: Option<&[u8; 2]> = language.try_into().ok();
    let letters = letters.map(|letters| letters.map(|letter| letter.to_ascii_lowercase()));
    match &letters.unwrap_or_default() {
        b"ja" | b"zh" | b"ko" | b"vi" | b"th" => "other",
        b"fr" | b"pt" if count == 0.0 || count == 1.0 => "one",
        b"ru" if of_ten == 1.0 && of_hundred != 11.0 => "one",
        b"ru" if (2.0..=4.0).contains(&of_ten) && !(12.0..=14.0).contains(&of_hundred) => "few",
        b"ru" => "many",
        b"ar" | b"cy" if count == 0.0 => "zero",
        b"ar" | b"cy" if count == 2.0 => "two",
        b"ar" if (3.0..=10.0).contains(&of_hundred) => "few",
        b"ar" if (11.0..=99.0).contains(&of_hundred) => "many",
        b"cy" if count == 3.0 => "few",
        b"cy" if count == 6.0 => "many",
        _ if count == 1.0 => "one",
        _ => "other",
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::Code;

    use super::category_of;
    use crate::fixture::{number, returned, text};

    #[test]
    fn each_language_puts_a_number_in_the_category_of_its_rule() {
        let of = |language: &str, counts: &[f64]| -> Vec<&'static str> {
            let counts = counts.iter();
            counts
                .map(|count| category_of(*count, language.as_bytes()))
                .collect()
        };

        assert_eq!(
            of("en", &[0.0, 1.0, 1.5, 2.0]),
            ["other", "one", "other", "other"]
        );
        assert_eq!(of("en-GB", &[1.0]), ["one"]);
        assert_eq!(of("tlh", &[1.0, 2.0]), ["one", "other"]);
        for language in ["fr", "PT_br"] {
            assert_eq!(of(language, &[0.0, 1.0, 2.0]), ["one", "one", "other"]);
        }
        assert_eq!(
            of("ru", &[1.0, 11.0, 21.0, 2.0, 12.0, 24.0, 5.0, 0.0]),
            ["one", "many", "one", "few", "many", "few", "many", "many"]
        );
        assert_eq!(of("ja", &[0.0, 1.0]), ["other", "other"]);
        assert_eq!(
            of("ar", &[0.0, 1.0, 2.0, 3.0, 110.0, 11.0, 199.0, 100.0]),
            ["zero", "one", "two", "few", "few", "many", "many", "other"]
        );
        assert_eq!(
            of("cy", &[0.0, 1.0, 2.0, 3.0, 4.0, 6.0]),
            ["zero", "one", "two", "few", "other", "many"]
        );
    }

    /// What `plural.category(given, 3)` returns once `before` has run.
    fn category(before: &[Code], given: i32) -> Vec<spark_vm::SurfaceValue> {
        let mut code = before.to_vec();
        code.extend([
            Code::Int(given),
            Code::Int(3),
            Code::call_std("plural.category", 2),
            Code::Return,
        ]);
        returned(&[], &code).unwrap()
    }

    #[test]
    fn the_language_is_the_script_s_and_a_number_with_words_of_its_own_is_given_back() {
        let french = [
            Code::str("current"),
            Code::str("fr"),
            Code::MakeTable { pairs: 1 },
            Code::global("lang"),
        ];

        assert_eq!(category(&[], 0), [text("other")]);
        assert_eq!(category(&french, 0), [text("one")]);
        assert_eq!(category(&french, 3), [number(3.0)]);
        assert_eq!(
            category(&[Code::str("fr"), Code::global("lang.current")], 0),
            [text("one")]
        );
    }
}
