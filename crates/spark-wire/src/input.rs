//! The wire form of what a caller gives an operation of the VM: its options and its arguments.
//!
//! What one call is given crosses the boundary as buffers, each of which one function here reads. A buffer is written in the shapes that [`crate::result`] lists, one field after another:
//!
//! | Input | Fields |
//! | --- | --- |
//! | VM options | process escapes as a flag, collapse whitespace as a flag, rewind beats and save history as optional `u32`s |
//! | run options | steps and callback steps as optional `u64`s, call depth as an optional `u32`, record beat addresses as a flag, tunnel at base (0 an error, 1 the end), history (0 recorded, 1 skipped), beats (0 stopped at, 1 passed), decisions (0 taken, 1 paused at), the name of the scene to stay within as optional bytes, which are UTF-8, record executed as a flag, the breakpoints as a list of addresses, and watches (0 ignored, 1 checked) |
//! | watches | a list, each its scope as optional bytes and its name as bytes, which are UTF-8 |
//! | watched captures | a list, each the watch's place as a `u32`, then the number that the save gave the variable and the variable's lineage as `u64`s |
//! | variables' scope | kind 0 for the globals, with nothing after; or kind 1 for a frame, then its thread's number and its place as `u32`s |
//! | variable's value | the variables' scope, the variable's name as bytes, which are UTF-8, and the value as a literal |
//! | verdicts | a list, each kind 0 for one on a condition, then its site as an address and its value as a flag; or kind 1 for one on a menu, then its site as an optional address and the address of the choice |
//! | start target | kind 0 for the beginning, with nothing after; kind 1 for a flow, then its name as bytes, which are UTF-8, and its arguments as a list of literals; or kind 2 for an address, then the address and its arguments as an optional list of literals |
//! | start preset | the seed as an `i64`, save values, the last draw as an optional `u32`, the turn as an optional `i64`, and a list of the counts with a turn of their own, each its key as bytes and the index of the turn as an `i64` |
//! | save values | a list, each its key as bytes, which are UTF-8, and its value as a literal |
//! | values | a list of values |
//! | arguments | a list of arguments |
//! | argument | kind 0 for a value, then the value; kind 1 for story text, then its parts as a list of values, each the map that a part is as plain data; kind 2 for a table and 3 for a function, then the number of its id as a `u64` |
//! | changes | a list of the globals' names as bytes, and a list of the tables, each the number of its id as a `u64` |
//! | entry | the key, which is a value that is a number or a string, and the value as a literal |
//! | literal | a value of kind 0 to 4, or kind 5 for a table, then partial as a flag and a list of entries, each the key as an optional literal and the value as a literal |
//!
//! The id of a snapshot, of a table and of a function is each given as a number by itself, which [`snapshot`], [`table`] and [`function`] read, and how much of the beat history a save of a snapshot holds as a byte by itself, which [`save_history`] reads. The number of an id that no VM gives, as 0, names nothing, so it is read as an id that is stale. Options of no bytes are the defaults, a `u32` of a VM's options that is not given is the default, no bytes are no values, no verdicts and no watches, a scope of no bytes is that of the globals, and a target of no bytes is the beginning. The bytes come from outside the VM, so a buffer that is not in this form is refused with [`InputError`] and never read in part.

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::Address;
use spark_vm::refs::{Argument, EntryKey, FunctionId, TableRefId};
use spark_vm::{
    Beats, Decisions, Deps, History, Literal, LiteralEntry, LiteralTable, RunOptions, SaveHistory,
    SaveValue, SnapshotId, StartPreset, StartTarget, StoryPart, SurfaceValue, TunnelAtBase,
    VariableScope, Verdict, VmOptions, Watch, WatchCheck, WatchedCapture,
};

/// How many lists, maps and tables inside each other a value is read from. The VM copies one in no deeper than 64, so it leaves out what stands past that depth in a value read here.
const MOST_NESTED: usize = 128;

/// Why the bytes a call was given were refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InputError;

impl fmt::Display for InputError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("The bytes are not what this call takes, in the VM's wire form.")
    }
}

impl core::error::Error for InputError {}

/// What a caller asks of a run, which holds what a [`RunOptions`] borrows.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RunInput {
    options: RunOptions<'static>,
    within: Option<String>,
    breakpoints: Vec<Address>,
}

impl RunInput {
    /// The options, as [`Vm::run`](spark_vm::Vm::run) takes them.
    #[must_use]
    pub fn options(&self) -> RunOptions<'_> {
        let mut options: RunOptions<'_> = self.options;
        options.within = self.within.as_deref();
        options.breakpoints = &self.breakpoints;
        options
    }
}

/// Where a caller starts a story, which holds what a [`StartTarget`] borrows.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum StartInput {
    /// The program's beginning.
    #[default]
    Beginning,
    /// A scene, a branch, a function or a label.
    Flow {
        /// Its qualified name.
        name: String,
        /// The arguments it is entered with.
        arguments: Vec<Literal>,
    },
    /// An instruction.
    Address {
        /// Its address.
        address: Address,
        /// The values of the parameters of the flow it stands in, where the caller gives them.
        arguments: Option<Vec<Literal>>,
    },
}

impl StartInput {
    /// The target, as [`Vm::start`](spark_vm::Vm::start) takes it.
    #[must_use]
    pub fn target(&self) -> StartTarget<'_> {
        match self {
            Self::Beginning => StartTarget::Beginning,
            Self::Flow { name, arguments } => StartTarget::Flow { name, arguments },
            Self::Address { address, arguments } => StartTarget::Address {
                address: *address,
                arguments: arguments.as_deref(),
            },
        }
    }
}

/// The options of a VM that `bytes` write.
///
/// ```
/// use spark_wire::input;
///
/// let options = input::vm_options(&[1, 0, 0, 1, 4, 0, 0, 0])?;
/// assert!(options.process_escapes && !options.collapse_whitespace);
/// assert_eq!((options.rewind_beats, options.save_history), (128, 4));
/// assert_eq!(input::vm_options(&[])?, spark_vm::VmOptions::default());
/// # Ok::<(), input::InputError>(())
/// ```
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form.
pub fn vm_options(bytes: &[u8]) -> Result<VmOptions, InputError> {
    let mut options = VmOptions::default();
    read(bytes, |reader| {
        options.process_escapes = reader.flag()?;
        options.collapse_whitespace = reader.flag()?;
        if let Some(beats) = reader.option(Reader::u32)? {
            options.rewind_beats = beats;
        }
        if let Some(beats) = reader.option(Reader::u32)? {
            options.save_history = beats;
        }
        Some(())
    })?;
    Ok(options)
}

/// The options of a run that `bytes` write.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, and when the name of the scene is not UTF-8.
pub fn run_options(bytes: &[u8]) -> Result<RunInput, InputError> {
    let mut options = RunOptions::default();
    let mut within = None;
    let mut breakpoints = Vec::new();
    read(bytes, |reader| {
        options.steps = reader.option(Reader::u64)?;
        options.callback_steps = reader.option(Reader::u64)?;
        options.call_depth = reader.option(Reader::u32)?;
        options.record_beat_addresses = reader.flag()?;
        options.tunnel_at_base = if reader.flag()? {
            TunnelAtBase::End
        } else {
            TunnelAtBase::Error
        };
        options.history = if reader.flag()? {
            History::Skip
        } else {
            History::Record
        };
        options.beats = if reader.flag()? {
            Beats::Pass
        } else {
            Beats::Stop
        };
        options.decisions = if reader.flag()? {
            Decisions::Pause
        } else {
            Decisions::Take
        };
        within = reader.option(Reader::text)?;
        options.record_executed = reader.flag()?;
        breakpoints = reader.list(Reader::address)?;
        options.watches = if reader.flag()? {
            WatchCheck::Check
        } else {
            WatchCheck::Ignore
        };
        Some(())
    })?;
    Ok(RunInput {
        options,
        within,
        breakpoints,
    })
}

/// The watches that `bytes` write, as [`Vm::set_watches`](spark_vm::Vm::set_watches) takes them.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, and when a name is not UTF-8.
pub fn watches(bytes: &[u8]) -> Result<Vec<Watch>, InputError> {
    let mut watches = Vec::new();
    read(bytes, |reader| {
        watches = reader.list(|reader| {
            Some(Watch {
                scope: reader.option(Reader::text)?,
                name: reader.text()?,
            })
        })?;
        Some(())
    })?;
    Ok(watches)
}

/// What `bytes` write of the watches that go with a save, as [`Vm::load_save`](spark_vm::Vm::load_save) takes it.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form.
pub fn watched_captures(bytes: &[u8]) -> Result<Vec<WatchedCapture>, InputError> {
    let mut captures = Vec::new();
    read(bytes, |reader| {
        captures = reader.list(|reader| {
            Some(WatchedCapture {
                watch: reader.u32()? as usize,
                saved_as: reader.u64()?,
                lineage: reader.u64()?,
            })
        })?;
        Some(())
    })?;
    Ok(captures)
}

/// The scope that `bytes` write, whose variables are asked for.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form.
pub fn variable_scope(bytes: &[u8]) -> Result<VariableScope, InputError> {
    let mut scope = VariableScope::Globals;
    read(bytes, |reader| {
        scope = reader.scope()?;
        Some(())
    })?;
    Ok(scope)
}

/// The scope, the name and the value that `bytes` write, for a variable that is assigned.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when the name is not UTF-8, and when the value nests more than 128 tables inside each other.
pub fn variable(bytes: &[u8]) -> Result<(VariableScope, String, Literal), InputError> {
    let mut variable = None;
    read(bytes, |reader| {
        let scope = reader.scope()?;
        variable = Some((scope, reader.text()?, reader.literal(MOST_NESTED)?));
        Some(())
    })?;
    variable.ok_or(InputError)
}

/// The verdicts that `bytes` write, as a story is given them to decide by.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, and when an address is none a program can hold.
pub fn verdicts(bytes: &[u8]) -> Result<Vec<Verdict>, InputError> {
    let mut verdicts = Vec::new();
    read(bytes, |reader| {
        verdicts = reader.list(|reader| {
            Some(match reader.u8()? {
                0 => Verdict::Condition {
                    site: reader.address()?,
                    value: reader.flag()?,
                },
                1 => Verdict::Choice {
                    site: reader.option(Reader::address)?,
                    choice: reader.address()?,
                },
                _ => return None,
            })
        })?;
        Some(())
    })?;
    Ok(verdicts)
}

/// The snapshot whose id crossed the boundary as `number`, or `None` for a number that is no id, which names no snapshot any more than the id of one that was let go does.
///
/// ```
/// use spark_wire::input;
///
/// assert_eq!(input::snapshot(3.0).map(|snapshot| snapshot.to_bits()), Some(3));
/// assert_eq!([0.0, -1.0, 1.5, f64::NAN].map(input::snapshot), [None; 4]);
/// ```
#[must_use]
pub fn snapshot(number: f64) -> Option<SnapshotId> {
    let bits = number as u64;
    let is_whole = bits as f64 == number;
    SnapshotId::from_bits(bits).filter(|_| is_whole)
}

/// How much of the beat history a save of a snapshot holds, where `kind` is 0 for the beat alone, 1 for the history up to it and 2 for the beat without the choices made after the snapshot.
///
/// ```
/// use spark_vm::SaveHistory;
/// use spark_wire::input;
///
/// assert_eq!(input::save_history(1)?, SaveHistory::History);
/// assert_eq!(input::save_history(3), Err(input::InputError));
/// # Ok::<(), input::InputError>(())
/// ```
///
/// # Errors
///
/// [`InputError`] for any other number.
pub const fn save_history(kind: u8) -> Result<SaveHistory, InputError> {
    match kind {
        0 => Ok(SaveHistory::Beat),
        1 => Ok(SaveHistory::History),
        2 => Ok(SaveHistory::Reached),
        _ => Err(InputError),
    }
}

/// The number of an id that no VM gives, since a VM's slots run out of memory long before the last of them.
const NEVER_GIVEN: u64 = (1 << 52) - 1;

/// The table whose id crossed the boundary as `number`, or `None` for a number that is no id.
#[must_use]
pub fn table(number: f64) -> Option<TableRefId> {
    let bits = number as u64;
    let is_whole = bits as f64 == number;
    TableRefId::from_bits(bits).filter(|_| is_whole)
}

/// The function whose id crossed the boundary as `number`, or `None` for a number that is no id.
#[must_use]
pub fn function(number: f64) -> Option<FunctionId> {
    let bits = number as u64;
    let is_whole = bits as f64 == number;
    FunctionId::from_bits(bits).filter(|_| is_whole)
}

/// The arguments that `bytes` write, as a tracked call takes them.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when a value nests more than 128 lists and maps inside each other, and when a map among the parts of story text is no part.
pub fn arguments(bytes: &[u8]) -> Result<Vec<Argument>, InputError> {
    let mut arguments = Vec::new();
    read(bytes, |reader| {
        arguments = reader.list(Reader::argument)?;
        Some(())
    })?;
    Ok(arguments)
}

/// The changed set that `bytes` write. A table whose number is no id is left out, as one whose id is stale is.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form.
pub fn changes(bytes: &[u8]) -> Result<Deps, InputError> {
    let mut changes = Deps::default();
    read(bytes, |reader| {
        changes.globals = reader.list(Reader::bytes)?;
        let tables = reader.list(Reader::u64)?.into_iter();
        changes.tables = tables.filter_map(TableRefId::from_bits).collect();
        Some(())
    })?;
    Ok(changes)
}

/// The key and the value that `bytes` write, for an entry of a table.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when the key is neither a number nor a string, and when the value nests more than 128 tables inside each other.
pub fn entry(bytes: &[u8]) -> Result<(EntryKey, Literal), InputError> {
    let mut entry = None;
    read(bytes, |reader| {
        let key = match reader.value(0)? {
            SurfaceValue::Number(number) => EntryKey::Number(number),
            SurfaceValue::String(string) => EntryKey::String(string),
            SurfaceValue::Nil
            | SurfaceValue::Bool(_)
            | SurfaceValue::List(_)
            | SurfaceValue::Map(_) => return None,
        };
        entry = Some((key, reader.literal(MOST_NESTED)?));
        Some(())
    })?;
    entry.ok_or(InputError)
}

/// Where the start that `bytes` write places a story.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when a name is not UTF-8 or an address is none a program can hold, and when an argument nests more than 128 tables inside each other.
pub fn start_target(bytes: &[u8]) -> Result<StartInput, InputError> {
    let mut target = StartInput::default();
    read(bytes, |reader| {
        target = match reader.u8()? {
            0 => StartInput::Beginning,
            1 => StartInput::Flow {
                name: reader.text()?,
                arguments: reader.literals()?,
            },
            2 => StartInput::Address {
                address: reader.address()?,
                arguments: reader.option(Reader::literals)?,
            },
            _ => return None,
        };
        Some(())
    })?;
    Ok(target)
}

/// What the start that `bytes` write gives a story before it places it.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when a key is not UTF-8, and when a value nests more than 128 tables inside each other.
pub fn start_preset(bytes: &[u8]) -> Result<StartPreset, InputError> {
    let mut preset = StartPreset::default();
    read(bytes, |reader| {
        preset = StartPreset {
            seed: reader.i64()?,
            values: reader.list(Reader::save_value)?,
            draw: reader.option(Reader::u32)?,
            turn: reader.option(Reader::i64)?,
            visited_at: reader
                .list(|reader| Some((reader.text()?, reader.i64()?)))?
                .into_iter()
                .collect(),
        };
        Some(())
    })?;
    Ok(preset)
}

/// The changes of a story's values that `bytes` write.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, when a key is not UTF-8, and when a value nests more than 128 tables inside each other.
pub fn save_values(bytes: &[u8]) -> Result<Vec<SaveValue>, InputError> {
    let mut values = Vec::new();
    read(bytes, |reader| {
        values = reader.list(Reader::save_value)?;
        Some(())
    })?;
    Ok(values)
}

/// The values that `bytes` write, as a call from outside the VM takes its arguments.
///
/// # Errors
///
/// [`InputError`] when the bytes are not in the wire form, and when a value nests more than 128 lists and maps inside each other.
pub fn values(bytes: &[u8]) -> Result<Vec<SurfaceValue>, InputError> {
    let mut values = Vec::new();
    read(bytes, |reader| {
        values = reader.list(|reader| reader.value(MOST_NESTED))?;
        Some(())
    })?;
    Ok(values)
}

/// Reads all of `bytes` with `fields`, unless there are none.
fn read(
    bytes: &[u8],
    fields: impl FnOnce(&mut Reader<'_>) -> Option<()>,
) -> Result<(), InputError> {
    if bytes.is_empty() {
        return Ok(());
    }
    let mut reader = Reader { bytes };
    fields(&mut reader)
        .filter(|()| reader.bytes.is_empty())
        .ok_or(InputError)
}

/// The bytes of a buffer that are still to be read. Each read gives `None` where the bytes left are not what it reads.
struct Reader<'bytes> {
    bytes: &'bytes [u8],
}

impl Reader<'_> {
    fn take<const SIZE: usize>(&mut self) -> Option<[u8; SIZE]> {
        let (taken, left) = self.bytes.split_first_chunk::<SIZE>()?;
        self.bytes = left;
        Some(*taken)
    }

    fn u8(&mut self) -> Option<u8> {
        self.take().map(u8::from_le_bytes)
    }

    fn flag(&mut self) -> Option<bool> {
        match self.u8()? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    fn u32(&mut self) -> Option<u32> {
        self.take().map(u32::from_le_bytes)
    }

    fn u64(&mut self) -> Option<u64> {
        self.take().map(u64::from_le_bytes)
    }

    fn i64(&mut self) -> Option<i64> {
        self.take().map(i64::from_le_bytes)
    }

    fn address(&mut self) -> Option<Address> {
        Address::from_number(self.i64()?)
    }

    fn save_value(&mut self) -> Option<SaveValue> {
        Some(SaveValue {
            key: self.text()?,
            value: self.literal(MOST_NESTED)?,
        })
    }

    fn bytes(&mut self) -> Option<Box<[u8]>> {
        let length = self.u32()?;
        let (taken, left) = self.bytes.split_at_checked(length as usize)?;
        self.bytes = left;
        Some(taken.into())
    }

    fn text(&mut self) -> Option<String> {
        String::from_utf8(self.bytes()?.into()).ok()
    }

    fn scope(&mut self) -> Option<VariableScope> {
        Some(match self.u8()? {
            0 => VariableScope::Globals,
            1 => VariableScope::Frame {
                thread: self.u32()?,
                frame: self.u32()? as usize,
            },
            _ => return None,
        })
    }

    fn option<T>(&mut self, some: impl FnOnce(&mut Self) -> Option<T>) -> Option<Option<T>> {
        if self.flag()? {
            some(self).map(Some)
        } else {
            Some(None)
        }
    }

    /// Reads a list, whose every entry takes a byte or more: a count past the bytes that are left is refused before anything is read.
    fn list<T>(&mut self, mut entry: impl FnMut(&mut Self) -> Option<T>) -> Option<Vec<T>> {
        let count = self.u32()? as usize;
        if count > self.bytes.len() {
            return None;
        }
        (0..count).map(|_| entry(self)).collect()
    }

    fn argument(&mut self) -> Option<Argument> {
        Some(match self.u8()? {
            0 => Argument::Value(self.value(MOST_NESTED)?),
            1 => {
                let parts = self.list(|reader| StoryPart::read(&reader.value(MOST_NESTED)?));
                Argument::Text(parts?)
            }
            2 => {
                let table = TableRefId::from_bits(self.u64()?);
                Argument::Table(table.or(TableRefId::from_bits(NEVER_GIVEN))?)
            }
            3 => {
                let function = FunctionId::from_bits(self.u64()?);
                Argument::Function(function.or(FunctionId::from_bits(NEVER_GIVEN))?)
            }
            _ => return None,
        })
    }

    fn literals(&mut self) -> Option<Vec<Literal>> {
        self.list(|reader| reader.literal(MOST_NESTED))
    }

    /// Reads a literal in which `depth` more tables may nest.
    fn literal(&mut self, depth: usize) -> Option<Literal> {
        Some(match self.u8()? {
            0 => Literal::Nil,
            1 => Literal::Bool(false),
            2 => Literal::Bool(true),
            3 => Literal::Number(f64::from_bits(self.u64()?)),
            4 => Literal::String(self.bytes()?),
            5 => {
                let inside = depth.checked_sub(1)?;
                let partial = self.flag()?;
                let entries = self.list(|reader| {
                    let key = reader.option(|reader| reader.literal(inside))?;
                    let value = reader.literal(inside)?;
                    Some(LiteralEntry { key, value })
                })?;
                Literal::Table(LiteralTable { entries, partial })
            }
            _ => return None,
        })
    }

    /// Reads a value in which `depth` more lists and maps may nest.
    fn value(&mut self, depth: usize) -> Option<SurfaceValue> {
        Some(match self.u8()? {
            0 => SurfaceValue::Nil,
            1 => SurfaceValue::Bool(false),
            2 => SurfaceValue::Bool(true),
            3 => SurfaceValue::Number(f64::from_bits(self.u64()?)),
            4 => SurfaceValue::String(self.bytes()?),
            5 => {
                let inside = depth.checked_sub(1)?;
                SurfaceValue::List(self.list(|reader| reader.value(inside))?)
            }
            6 => {
                let inside = depth.checked_sub(1)?;
                SurfaceValue::Map(
                    self.list(|reader| Some((reader.bytes()?, reader.value(inside)?)))?,
                )
            }
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use alloc::borrow::ToOwned;
    use alloc::vec;

    use spark_program::{Address, ChunkId};
    use spark_vm::refs::{Argument, EntryKey, FunctionId, TableRefId};
    use spark_vm::{
        Beats, Decisions, History, Literal, LiteralEntry, LiteralTable, RunOptions, SaveValue,
        StartPreset, StoryPart, SurfaceValue, TunnelAtBase, VariableScope, Verdict, VmOptions,
        Watch, WatchCheck, WatchedCapture,
    };

    use super::{
        InputError, MOST_NESTED, NEVER_GIVEN, RunInput, StartInput, arguments, changes, entry,
        function, run_options, save_values, start_preset, start_target, table, values, variable,
        variable_scope, verdicts, vm_options, watched_captures, watches,
    };

    #[test]
    fn a_run_s_options_are_its_fields_in_order() {
        let mut every = RunOptions::default();
        every.steps = Some(9);
        every.callback_steps = Some(0);
        every.call_depth = Some(2);
        every.record_beat_addresses = true;
        every.tunnel_at_base = TunnelAtBase::End;
        every.history = History::Skip;
        every.beats = Beats::Pass;
        every.decisions = Decisions::Pause;
        every.within = Some("hi");
        let bytes = [
            &[1, 9, 0, 0, 0, 0, 0, 0, 0][..],
            &[1, 0, 0, 0, 0, 0, 0, 0, 0],
            &[1, 2, 0, 0, 0],
            &[1, 1, 1, 1, 1],
            &[1, 2, 0, 0, 0, b'h', b'i'],
            &[1, 1, 0, 0, 0, 12, 0, 0x20, 0, 0, 0, 0, 0, 1],
        ]
        .concat();
        every.record_executed = true;
        let breakpoints = [Address::new(ChunkId::new(1), 12)];
        every.breakpoints = &breakpoints;
        every.watches = WatchCheck::Check;

        assert_eq!(run_options(&bytes).unwrap().options(), every);
        assert_eq!(run_options(&[0; 15]), Ok(RunInput::default()));
        assert_eq!(run_options(&[]), Ok(RunInput::default()));
        assert_eq!(RunInput::default().options(), RunOptions::default());
    }

    #[test]
    fn a_watch_is_its_scope_and_its_name_and_a_watched_capture_three_numbers() {
        let watch = |scope: Option<&str>, name: &str| Watch {
            scope: scope.map(Into::into),
            name: name.into(),
        };
        let bytes = [
            &[2, 0, 0, 0, 0, 1, 0, 0, 0, b'g'][..],
            &[1, 1, 0, 0, 0, b'f', 1, 0, 0, 0, b'n'],
        ]
        .concat();
        assert_eq!(
            watches(&bytes),
            Ok(vec![watch(None, "g"), watch(Some("f"), "n")])
        );
        assert_eq!(watches(&[]), Ok(vec![]));
        assert_eq!(watches(&[1, 0, 0, 0, 0, 1, 0, 0, 0, 0xff]), Err(InputError));

        let bytes = [
            &[1, 0, 0, 0, 2, 0, 0, 0][..],
            &[3, 0, 0, 0, 0, 0, 0, 0],
            &[4, 0, 0, 0, 0, 0, 0, 0],
        ]
        .concat();
        let captured = WatchedCapture {
            watch: 2,
            saved_as: 3,
            lineage: 4,
        };
        assert_eq!(watched_captures(&bytes), Ok(vec![captured]));
        assert_eq!(watched_captures(&bytes[..23]), Err(InputError));
    }

    #[test]
    fn a_variable_is_its_scope_its_name_and_its_value() {
        let frame = VariableScope::Frame {
            thread: 1,
            frame: 2,
        };
        let in_frame = [1, 1, 0, 0, 0, 2, 0, 0, 0];
        assert_eq!(variable_scope(&[0]), Ok(VariableScope::Globals));
        assert_eq!(variable_scope(&[]), Ok(VariableScope::Globals));
        assert_eq!(variable_scope(&in_frame), Ok(frame));
        assert_eq!(variable_scope(&[2]), Err(InputError));

        let bytes = [&in_frame[..], &[1, 0, 0, 0, b'n', 2]].concat();
        let assigned = (frame, "n".into(), Literal::Bool(true));
        assert_eq!(variable(&bytes), Ok(assigned));
        assert_eq!(variable(&[]), Err(InputError));
        assert_eq!(function(9.0), FunctionId::from_bits(9));
        assert_eq!(function(f64::NAN), None);
    }

    #[test]
    fn verdicts_are_a_list_of_sites_with_what_is_decided_there() {
        let at = |offset| Address::new(ChunkId::new(1), offset);
        let bytes = [
            &[3, 0, 0, 0, 0, 12, 0, 0x20, 0, 0, 0, 0, 0, 1][..],
            &[1, 0, 2, 0, 0x20, 0, 0, 0, 0, 0],
            &[1, 1, 12, 0, 0x20, 0, 0, 0, 0, 0, 2, 0, 0x20, 0, 0, 0, 0, 0],
        ]
        .concat();
        let choice = |site| Verdict::Choice {
            site,
            choice: at(2),
        };
        let condition = Verdict::Condition {
            site: at(12),
            value: true,
        };

        let expected = vec![condition, choice(None), choice(Some(at(12)))];
        assert_eq!(verdicts(&bytes), Ok(expected));
        assert_eq!(verdicts(&[]), Ok(vec![]));
        for bytes in [
            &bytes[..bytes.len() - 1],
            &[1, 0, 0, 0, 2],
            &[
                1, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 1,
            ],
        ] {
            assert_eq!(verdicts(bytes), Err(InputError), "{bytes:?}");
        }
    }

    #[test]
    fn a_vm_s_options_are_its_two_flags_and_how_many_beats_it_keeps() {
        let mut kept = VmOptions::default();
        kept.process_escapes = false;
        kept.rewind_beats = 2;
        kept.save_history = 0;

        assert_eq!(vm_options(&[0, 1, 1, 2, 0, 0, 0, 1, 0, 0, 0, 0]), Ok(kept));
        assert_eq!(vm_options(&[1, 1, 0, 0]), Ok(VmOptions::default()));
        assert_eq!(vm_options(&[]), Ok(VmOptions::default()));
    }

    #[test]
    fn a_start_preset_is_its_seed_its_values_and_how_far_the_run_had_come() {
        let value = [&[4, 0, 0, 0][..], b"seed", &[2]].concat();
        let five = [5, 0, 0, 0, 0, 0, 0, 0];
        let bytes = [
            &[0xff; 8][..],
            &[1, 0, 0, 0],
            &value,
            &[1, 9, 0, 0, 0, 1],
            &five,
            &[1, 0, 0, 0, 2, 0, 0, 0, b'h', b'i'],
            &five,
        ]
        .concat();
        let changed = || {
            vec![SaveValue {
                key: "seed".to_owned(),
                value: Literal::Bool(true),
            }]
        };
        let preset = StartPreset {
            seed: -1,
            values: changed(),
            draw: Some(9),
            turn: Some(5),
            visited_at: [("hi".to_owned(), 5)].into(),
        };

        assert_eq!(start_preset(&bytes), Ok(preset));
        assert_eq!(start_preset(&bytes[1..]), Err(InputError));
        assert_eq!(start_preset(&[]), Ok(StartPreset::default()));
        let changes = [&[1, 0, 0, 0][..], &value].concat();
        assert_eq!(save_values(&changes), Ok(changed()));
        let no_text = [1, 0, 0, 0, 1, 0, 0, 0, 0xff, 2];
        assert_eq!(save_values(&no_text), Err(InputError));
    }

    #[test]
    fn a_start_target_is_its_kind_and_what_the_kind_holds() {
        let flow = [
            &[1, 2, 0, 0, 0, b'h', b'i'][..],
            &[2, 0, 0, 0, 0],
            &[5, 0, 2, 0, 0, 0, 0, 2],
            &[1, 4, 1, 0, 0, 0, b'k', 3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
        ]
        .concat();
        let table = LiteralTable {
            entries: vec![
                LiteralEntry {
                    key: None,
                    value: Literal::Bool(true),
                },
                LiteralEntry {
                    key: Some(Literal::String(b"k"[..].into())),
                    value: Literal::Number(1.5),
                },
            ],
            partial: false,
        };
        let address = [2, 12, 0, 0x20, 0, 0, 0, 0, 0];
        let at = |arguments| StartInput::Address {
            address: Address::new(ChunkId::new(1), 12),
            arguments,
        };

        assert_eq!(start_target(&[]), Ok(StartInput::Beginning));
        assert_eq!(start_target(&[0]), Ok(StartInput::Beginning));
        assert_eq!(
            start_target(&flow),
            Ok(StartInput::Flow {
                name: "hi".into(),
                arguments: vec![Literal::Nil, Literal::Table(table)],
            })
        );
        assert_eq!(start_target(&[&address[..], &[0]].concat()), Ok(at(None)));
        assert_eq!(
            start_target(&[&address[..], &[1, 1, 0, 0, 0, 1]].concat()),
            Ok(at(Some(vec![Literal::Bool(false)])))
        );
    }

    #[test]
    fn values_are_a_list_of_each_value_s_kind_and_what_the_kind_holds() {
        let bytes = [
            &[4, 0, 0, 0, 0, 2][..],
            &[3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
            &[6, 1, 0, 0, 0, 1, 0, 0, 0, b'k'],
            &[5, 1, 0, 0, 0, 4, 2, 0, 0, 0, b'h', b'i'],
        ]
        .concat();

        let text = SurfaceValue::String(b"hi"[..].into());
        let list = SurfaceValue::List(vec![text]);
        assert_eq!(
            values(&bytes),
            Ok(vec![
                SurfaceValue::Nil,
                SurfaceValue::Bool(true),
                SurfaceValue::Number(1.5),
                SurfaceValue::Map(vec![(b"k"[..].into(), list)]),
            ])
        );
        assert_eq!(values(&[]), Ok(vec![]));
    }

    #[test]
    fn bytes_that_are_cut_short_or_go_on_or_hold_no_flag_are_refused() {
        for bytes in [
            &[1][..],
            &[1, 1, 0],
            &[1, 1, 0, 0, 0],
            &[2, 1, 0, 0],
            &[0, 7, 0, 0],
        ] {
            assert_eq!(vm_options(bytes), Err(InputError), "{bytes:?}");
        }
        for bytes in [
            &[0][..],
            &[1, 9],
            &[0; 10],
            &[0, 0, 2, 0, 0, 0, 0, 0, 0],
            &[0, 0, 0, 0, 2, 0, 0, 0, 0],
            &[0, 0, 0, 0, 0, 2, 0, 0, 0],
            &[0, 0, 0, 0, 0, 0, 2, 0, 0],
            &[0, 0, 0, 0, 0, 0, 0, 2, 0],
            &[0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0xff],
        ] {
            assert_eq!(run_options(bytes), Err(InputError), "{bytes:?}");
        }
        for bytes in [
            &[0, 0][..],
            &[1, 1, 0, 0, 0, 0xff, 0, 0, 0, 0],
            &[2, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0],
            &[3],
        ] {
            assert_eq!(start_target(bytes), Err(InputError), "{bytes:?}");
        }
        for bytes in [
            &[1, 0, 0, 0][..],
            &[0xff, 0xff, 0xff, 0xff],
            &[1, 0, 0, 0, 7],
            &[1, 0, 0, 0, 4, 9, 0, 0, 0, b'a'],
        ] {
            assert_eq!(values(bytes), Err(InputError), "{bytes:?}");
        }
    }

    #[test]
    fn an_argument_is_a_value_or_story_text_or_the_number_of_an_id() {
        let part = [
            &[6, 2, 0, 0, 0][..],
            &[4, 0, 0, 0, b'k', b'i', b'n', b'd', 4, 3, 0, 0, 0],
            b"raw",
            &[4, 0, 0, 0, b't', b'e', b'x', b't', 4, 1, 0, 0, 0, b'x'],
        ];
        let written = [
            &[5, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0][..],
            &part.concat(),
            &[2, 7, 0, 0, 0, 0, 0, 0, 0],
            &[3, 9, 0, 0, 0, 0, 0, 0, 0],
            &[2, 0, 0, 0, 0, 0, 0, 0, 0],
        ];
        let part = StoryPart::Raw {
            text: b"x"[..].into(),
        };

        assert_eq!(
            arguments(&written.concat()),
            Ok(vec![
                Argument::Value(SurfaceValue::Bool(true)),
                Argument::Text(vec![part]),
                Argument::Table(TableRefId::from_bits(7).unwrap()),
                Argument::Function(FunctionId::from_bits(9).unwrap()),
                Argument::Table(TableRefId::from_bits(NEVER_GIVEN).unwrap()),
            ])
        );
        for bytes in [
            &[1, 0, 0, 0, 4][..],
            &[1, 0, 0, 0, 1, 1, 0, 0, 0, 2],
            &[1, 0, 0, 0, 2, 7],
        ] {
            assert_eq!(arguments(bytes), Err(InputError), "{bytes:?}");
        }
    }

    #[test]
    fn a_changed_set_is_names_and_ids_and_an_entry_a_key_and_a_literal() {
        let set = [
            &[1, 0, 0, 0, 2, 0, 0, 0, b'h', b'p', 2, 0, 0, 0][..],
            &[7, 0, 0, 0, 0, 0, 0, 0],
            &[0; 8],
        ];
        let read = changes(&set.concat()).unwrap();
        assert_eq!(read.globals, [b"hp"[..].into()]);
        assert_eq!(read.tables, [TableRefId::from_bits(7).unwrap()]);
        assert_eq!(changes(&[1, 0, 0, 0]), Err(InputError));

        let key = EntryKey::String(b"k"[..].into());
        assert_eq!(
            entry(&[4, 1, 0, 0, 0, b'k', 2]),
            Ok((key, Literal::Bool(true)))
        );
        let number = [&[3][..], &1.5_f64.to_le_bytes(), &[0]].concat();
        assert_eq!(entry(&number), Ok((EntryKey::Number(1.5), Literal::Nil)));
        for bytes in [
            &[][..],
            &[2, 0],
            &[4, 1, 0, 0, 0, b'k'],
            &[5, 0, 0, 0, 0, 0],
        ] {
            assert_eq!(entry(bytes), Err(InputError), "{bytes:?}");
        }
        assert_eq!(table(7.0), TableRefId::from_bits(7));
        assert_eq!([0.0, -1.0, 1.5, f64::NAN].map(table), [None; 4]);
    }

    #[test]
    fn a_value_that_nests_too_deep_is_refused() {
        let nested = |depth: usize| {
            let mut bytes = vec![1, 0, 0, 0];
            for _ in 0..depth {
                bytes.extend([5, 1, 0, 0, 0]);
            }
            bytes.push(0);
            values(&bytes)
        };

        assert!(nested(MOST_NESTED).is_ok());
        assert_eq!(nested(MOST_NESTED + 1), Err(InputError));
        assert_eq!(nested(100_000), Err(InputError));
    }
}
