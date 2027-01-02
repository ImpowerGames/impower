//! Writing a story to save text and loading it back.
//!
//! A save is JSON text, and this module and those below it are the only ones that know its layout. "The save format" and "What the Rust VM writes" in `docs/engine/binary-program.md` give it. The rest of the VM hands over a story as its values and takes one back the same way: a [`Moment`](crate::vm::Moment) is a story as one snapshot holds it, and a [`LoadedMoment`](crate::vm::LoadedMoment) one that was read.
//!
//! The layout is that of the TypeScript VM (`packages/sparkdown/src/ts-vm/ProgramSave.ts`), so a save that either VM writes loads in the other. That VM holds a function with captured variables, an iterator and a userdata as tables with fields of their own names, a whole number apart from any other, and every key of a table as text. [`write`](mod@write) puts the VM's values into those shapes and [`read`](mod@read) takes them out again. What the shapes cannot say, as whether a key is a number or a string, the Rust VM writes in members of its own names, which the other passes over, and the member [`WRITTEN_BY`] says that they are there.
//!
//! - `json` reads and writes the text.
//! - `form` writes a place of the program as a place in its source, and `placing` finds where the call stacks of a beat go on.
//! - `positions` names one instruction or one statement of the program for a caller.
//! - `anchors` says where each object stands that the program's declarations made.
//! - `definitions` says what a table is to the story's definitions, and `linking` makes it that again.
//! - `write` writes a story, and `read` reads one.

mod anchors;
mod definitions;
mod form;
mod json;
mod linking;
mod placing;
mod positions;
mod read;
mod write;

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::{Program, SymbolId};

use crate::heap::{Heap, NoMemory, room_for};
use crate::num::{number_text, read_number};
use crate::value::Value;
use crate::vm::{Placer, Source};

use json::{Document, Json, JsonError, Writer};

pub(crate) use anchors::Anchors;
pub(crate) use definitions::stored_names_of;
pub(crate) use read::{Plan, ReadError, Reader, ToRead, names_shared_tables};
pub(crate) use write::{ToWrite, write_save};

/// The version of the save format.
const FORMAT: i64 = 3;

/// What a save names as the engine that wrote it, whichever VM did.
const ENGINE: &str = "program";

/// The version of the engine that a save written here names.
const ENGINE_VERSION: &str = "2";

/// The member of a save that says which VM wrote it, where that is this one. A save of the TypeScript VM has none.
const WRITTEN_BY: &str = "vm";

/// What that member holds.
const RUST_VM: &str = "rust";

/// The name of a key that is a string begins with this where the string could be read as another key.
const STRING_MARK: &[u8] = b"\"";

/// What a save says of itself before anything in it is placed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SaveHeader {
    /// The version of the save format.
    pub format: i64,
    /// The engine that wrote the save.
    pub engine: String,
    /// That engine's version.
    pub engine_version: String,
    /// The game's own version, as [`Vm::to_save`](crate::Vm::to_save) was given it.
    pub game_version: String,
}

/// Why a text was not read as a save.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SaveReadError {
    /// The text is no save this VM reads.
    Unreadable {
        /// Why, as a sentence a player can be shown.
        message: String,
    },
    /// The save is of a format that a later version of the engine writes.
    NewerFormat {
        /// The version of the format.
        format: i64,
    },
}

impl SaveReadError {
    /// The error of a text that is no save, for the reason `message` gives.
    fn unreadable(message: &str) -> Self {
        Self::Unreadable {
            message: message.into(),
        }
    }
}

impl fmt::Display for SaveReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable { message } => f.write_str(message),
            Self::NewerFormat { format } => write!(
                f,
                "The save is of format version {format}, newer than this engine reads ({FORMAT})."
            ),
        }
    }
}

impl core::error::Error for SaveReadError {}

/// A save that was read and is of a format this VM knows, to be loaded by [`Vm::load_save`](crate::Vm::load_save).
#[derive(Clone, Debug)]
pub struct Save {
    header: SaveHeader,
    document: Document,
}

impl Save {
    /// Reads the save that `text` is, and places nothing of it.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Save, SaveReadError, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("smoke", "scenes-without-explicit-done-auto-terminate-cleanly")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let save = Save::parse(&vm.to_save("1.2.0")?)?;
    /// assert_eq!((save.header().format, &*save.header().game_version), (3, "1.2.0"));
    ///
    /// assert!(matches!(Save::parse("no save"), Err(SaveReadError::Unreadable { .. })));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`SaveReadError::Unreadable`] for a text that is no save, for a save of an earlier format and where there is no memory for what the text holds, and [`SaveReadError::NewerFormat`] for a save of a later one.
    pub fn parse(text: &str) -> Result<Self, SaveReadError> {
        let document = Document::read(text.as_bytes()).map_err(|error| {
            SaveReadError::unreadable(match error {
                JsonError::Malformed => "The save is not readable text.",
                JsonError::NoMemory => "There is not enough memory to read the save.",
            })
        })?;
        let header = header_of(document.root())?;
        Ok(Self { header, document })
    }

    /// What the save says of itself.
    #[must_use]
    pub const fn header(&self) -> &SaveHeader {
        &self.header
    }
}

/// How many times as long as a save that was read the longest list is that loading it makes. The heap lists each table with more than a table of the save takes, and a list that is full doubles.
const GROWTH: usize = 3;

/// How many times a source of a save is held to one of the program at the most while the save's places are looked for. Only bodies of thousands of equal lines come near it.
const MATCHES: usize = 1 << 22;

/// The items of the list that the member `name` of `holder` is.
fn items_of<'save>(holder: Json<'save>, name: &str) -> impl Iterator<Item = Json<'save>> + 'save {
    holder.member(name).into_iter().flat_map(Json::items)
}

/// What the places that `save` names refer to.
///
/// # Errors
///
/// [`ReadError::Unreadable`] for a save that does not say it, and where there is no memory for the largest list that anything it says can grow.
pub(crate) fn source_of(save: &Save) -> Result<Source, ReadError> {
    room_for(save.document.size().saturating_mul(GROWTH))?;
    let source = form::read_source(save.document.root());
    source.ok_or(ReadError::Unreadable(read::DAMAGED))
}

/// The member of the saved form of a count that holds the count.
const COUNT: &[u8] = b"c";

/// The saved form of the count of `symbol`, a symbol of `program`, by which [`placed_count`] finds it again in a later version of the program. It is the text that the TypeScript VM gives.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the text.
pub(crate) fn count_form(program: &Program, symbol: SymbolId) -> Result<String, NoMemory> {
    let mut json = Writer::default();
    let mut forms = form::FormWriter::new(program);
    json.open_map()?;
    json.name(b"forms")?;
    json.open_map()?;
    json.name(COUNT)?;
    forms.symbol(&mut json, symbol)?;
    json.close_map()?;
    forms.finish(&mut json)?;
    json.close_map()?;
    json.finish()
}

/// The symbol of `program` whose count the saved form `text` names, or `None` where the program has no place for the form and for a text that is none.
pub(crate) fn placed_count(program: &Program, text: &str) -> Option<SymbolId> {
    let document = Document::read(text.as_bytes()).ok()?;
    room_for(document.size()).ok()?;
    let form = document.root();
    let source = form::read_source(form)?;
    let count = form.member("forms")?.member("c")?;
    let symbol = form::read_symbol(count)?;
    Placer::new(program, &source, MATCHES).symbol(&symbol)
}

/// Adds `value` to `values`, which grow with the save, so that a want of memory is an error.
fn add<T>(values: &mut Vec<T>, value: T) -> Result<(), NoMemory> {
    values.try_reserve(1).map_err(|_| NoMemory)?;
    values.push(value);
    Ok(())
}

/// Every one of `values`, which are as many as the save or the story holds.
fn gathered<T>(values: impl IntoIterator<Item = T>) -> Result<Vec<T>, NoMemory> {
    let mut all = Vec::new();
    for value in values {
        add(&mut all, value)?;
    }
    Ok(all)
}

/// The header of the save `save`.
fn header_of(save: Json<'_>) -> Result<SaveHeader, SaveReadError> {
    let engine = save.member("engine").and_then(Json::text);
    if engine != Some(ENGINE.as_bytes()) {
        return Err(SaveReadError::unreadable(
            "The save was not written by the program engine.",
        ));
    }
    let format = save.member("format").and_then(Json::whole);
    let Some(format) = format.filter(|format| *format >= 1) else {
        return Err(SaveReadError::unreadable(
            "The save names no format version.",
        ));
    };
    if format > FORMAT {
        return Err(SaveReadError::NewerFormat { format });
    }
    if format < FORMAT {
        return Err(SaveReadError::Unreadable {
            message: alloc::format!(
                "The save is of format version {format}, which this engine does not read."
            ),
        });
    }
    let version = |name: &str| {
        let Some(version) = save.member(name) else {
            return Some(String::new());
        };
        if let Some(number) = version.number() {
            return Some(number_text(number));
        }
        let version = version.text()?;
        Some(String::from_utf8_lossy(version).into_owned())
    };
    let versions = version("engineVersion").zip(version("gameVersion"));
    let (engine_version, game_version) = versions.ok_or_else(|| {
        SaveReadError::unreadable("The save names its versions in a form this VM does not read.")
    })?;
    Ok(SaveHeader {
        format,
        engine: ENGINE.into(),
        engine_version,
        game_version,
    })
}

/// The text a number, a boolean or a string is as a key of the TypeScript VM's, or `None` for a key of any other kind.
fn key_text(heap: &Heap, key: Value) -> Option<Vec<u8>> {
    match key {
        Value::Number(number) => Some(number_text(number).into_bytes()),
        Value::Bool(boolean) => Some(if boolean {
            b"true".to_vec()
        } else {
            b"false".to_vec()
        }),
        Value::String(string) => heap.string(string).map(<[u8]>::to_vec),
        Value::Nil
        | Value::Void
        | Value::Text(_)
        | Value::Table(_)
        | Value::Closure(_)
        | Value::Tuple(_)
        | Value::Symbol(_)
        | Value::Builtin(_)
        | Value::Iterator(_)
        | Value::Tag(_)
        | Value::Userdata(_)
        | Value::VarPtr(_) => None,
    }
}

/// The number or the boolean that a member named `name` is the entry of, or `None` where the member is the entry of a string.
fn unspelled(name: &[u8]) -> Option<Value> {
    match name {
        b"true" => Some(Value::Bool(true)),
        b"false" => Some(Value::Bool(false)),
        _ => {
            let number = read_number(name).filter(|number| !number.is_nan())?;
            (number_text(number).as_bytes() == name).then_some(Value::Number(number))
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::ToString;

    use super::{Save, SaveReadError};

    fn refused(text: &str) -> SaveReadError {
        Save::parse(text).unwrap_err()
    }

    #[test]
    fn a_text_that_is_no_save_is_refused_with_what_a_player_can_be_told() {
        let texts = [
            ("", "The save is not readable text."),
            ("[]", "The save was not written by the program engine."),
            (
                r#"{"engine":"other","format":3}"#,
                "The save was not written by the program engine.",
            ),
            (
                r#"{"engine":"program"}"#,
                "The save names no format version.",
            ),
            (
                r#"{"engine":"program","format":0}"#,
                "The save names no format version.",
            ),
            (
                r#"{"engine":"program","format":2.5}"#,
                "The save names no format version.",
            ),
            (
                r#"{"engine":"program","format":2}"#,
                "The save is of format version 2, which this engine does not read.",
            ),
            (
                r#"{"engine":"program","format":3,"gameVersion":{}}"#,
                "The save names its versions in a form this VM does not read.",
            ),
        ];
        for (text, message) in texts {
            assert_eq!(refused(text).to_string(), message, "{text}");
        }
        let newer = refused(r#"{"engine":"program","format":4}"#);
        assert_eq!(newer, SaveReadError::NewerFormat { format: 4 });
        assert_eq!(
            newer.to_string(),
            "The save is of format version 4, newer than this engine reads (3)."
        );
    }

    #[test]
    fn a_header_says_the_versions_as_text() {
        let save = Save::parse(r#"{"engine":"program","format":3,"engineVersion":2}"#).unwrap();

        assert_eq!(save.header().engine_version, "2");
        assert_eq!(save.header().game_version, "");
    }
}
