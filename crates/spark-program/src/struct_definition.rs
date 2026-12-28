//! The struct definitions of a program: for each type its definitions, and for each definition its value.
//!
//! [`read`] gives them as one map of maps, in the order the section writes them, which is the order a JavaScript object keeps its keys. A value nests as deep as its definition does, and the reader keeps the lists and maps it is inside on a list of its own, so the size of the file is the only limit on the depth.

use alloc::vec::Vec;

use crate::data::{Builder, Data, KeyFault};
use crate::error::{Part, ProgramError};
use crate::reader::{Reader, WORD};

/// The definitions of a program that holds none.
pub(crate) fn none() -> Data {
    let mut built = Builder::default();
    built.open_map();
    built.close();
    built.finish()
}

/// Reads the section of struct definitions.
///
/// # Errors
///
/// [`ProgramError::ValueKind`] for a value of a kind the format does not define, [`ProgramError::MapKeyTwice`] or [`ProgramError::MapKeyOrder`] for a map that names a key twice or out of order, and what [`Reader`] returns for a field that is not in the format's shape.
pub(crate) fn read(mut section: Reader<'_>) -> Result<Data, ProgramError> {
    let mut built = Builder::default();
    built.open_map();
    for _ in 0..section.count(2 * WORD)? {
        key(&mut section, &mut built)?;
        built.open_map();
        for _ in 0..section.count(2 * WORD)? {
            key(&mut section, &mut built)?;
            value(&mut section, &mut built)?;
        }
        built.close();
    }
    built.close();
    section.finish()?;
    Ok(built.finish())
}

/// A list or a map that is being read.
struct Holder {
    left: usize,
    is_map: bool,
}

/// Reads one value with everything inside it.
fn value(section: &mut Reader<'_>, built: &mut Builder) -> Result<(), ProgramError> {
    let mut open: Vec<Holder> = Vec::new();
    loop {
        open.extend(scalar_or_holder(section, built)?);
        loop {
            let Some(holder) = open.last_mut() else {
                return Ok(());
            };
            if let Some(left) = holder.left.checked_sub(1) {
                holder.left = left;
                if holder.is_map {
                    key(section, built)?;
                }
                break;
            }
            built.close();
            open.pop();
        }
    }
}

/// Reads a scalar, or the start of a list or a map, which it gives.
fn scalar_or_holder(
    section: &mut Reader<'_>,
    built: &mut Builder,
) -> Result<Option<Holder>, ProgramError> {
    let at = section.position();
    match section.u32()? {
        0 => built.nil(),
        1 => built.bool(false),
        2 => built.bool(true),
        3 => built.number(section.f64()?),
        4 => built.text(section.text()?),
        5 => {
            let left = section.count(WORD)?;
            built.open_list();
            return Ok(Some(Holder {
                left,
                is_map: false,
            }));
        }
        6 => {
            let left = section.count(2 * WORD)?;
            built.open_map();
            return Ok(Some(Holder { left, is_map: true }));
        }
        kind => return Err(ProgramError::ValueKind { at, kind }),
    }
    Ok(None)
}

/// Reads the key of the open map's next value.
fn key(section: &mut Reader<'_>, built: &mut Builder) -> Result<(), ProgramError> {
    let at = section.position();
    let part = Part::StructDefinitions;
    built.key(section.text()?).map_err(|fault| match fault {
        KeyFault::Twice => ProgramError::MapKeyTwice { part, at },
        KeyFault::OutOfOrder => ProgramError::MapKeyOrder { part, at },
    })
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use crate::data::{Data, Datum};
    use crate::error::{Part, ProgramError};
    use crate::fixture::{text, words};
    use crate::reader::Reader;

    /// A section of one type, `character`, whose one definition, `raffles`, has the value `value`.
    fn one(value: &[u8]) -> Vec<u8> {
        let mut section = words(&[1]);
        section.extend(text(b"character"));
        section.extend(words(&[1]));
        section.extend(text(b"raffles"));
        section.extend(value);
        section
    }

    fn read(section: &[u8]) -> Result<Data, ProgramError> {
        super::read(Reader::new(section, Part::StructDefinitions))
    }

    #[test]
    fn a_definition_is_found_by_its_type_and_its_name() {
        let mut value = words(&[6, 2]);
        value.extend(text(b"name"));
        value.extend(words(&[4]));
        value.extend(text(b"Raffles"));
        value.extend(text(b"sizes"));
        value.extend(words(&[5, 2, 2, 3]));
        value.extend(1.5_f64.to_le_bytes());

        let definitions = read(&one(&value)).unwrap();

        let Datum::Map(types) = definitions.get() else {
            panic!("the types")
        };
        let Some(Datum::Map(named)) = types.get(b"character") else {
            panic!("the definitions of a type")
        };
        let Some(Datum::Map(raffles)) = named.get(b"raffles") else {
            panic!("a definition")
        };
        assert!(matches!(
            raffles.get(b"name"),
            Some(Datum::Text(b"Raffles"))
        ));
        let Some(Datum::List(mut sizes)) = raffles.get(b"sizes") else {
            panic!("a list")
        };
        assert!(matches!(sizes.next(), Some(Datum::Bool(true))));
        assert!(matches!(sizes.next(), Some(Datum::Number(1.5))));
    }

    #[test]
    fn a_section_of_no_type_holds_no_definition() {
        assert_eq!(read(&words(&[0])), Ok(super::none()));
    }

    #[test]
    fn a_value_of_a_kind_the_format_does_not_define_is_refused() {
        assert_eq!(
            read(&one(&words(&[7]))),
            Err(ProgramError::ValueKind { at: 36, kind: 7 })
        );
    }

    #[test]
    fn a_map_that_names_a_key_twice_or_out_of_order_is_refused_at_the_key() {
        let map = |keys: [&[u8]; 2]| {
            let mut value = words(&[6, 2]);
            for key in keys {
                value.extend(text(key));
                value.extend(words(&[0]));
            }
            read(&one(&value))
        };
        let part = Part::StructDefinitions;

        assert_eq!(
            map([b"a", b"a"]),
            Err(ProgramError::MapKeyTwice { part, at: 56 })
        );
        assert_eq!(
            map([b"a", b"1"]),
            Err(ProgramError::MapKeyOrder { part, at: 56 })
        );
    }

    #[test]
    fn a_value_nested_a_hundred_thousand_deep_is_read() {
        let mut value = [5, 1].repeat(100_000);
        value.push(0);

        assert!(read(&one(&words(&value))).is_ok());
    }
}
