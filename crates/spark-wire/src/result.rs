//! The wire form of what each operation of the VM returns.
//!
//! One operation's result crosses the boundary as one buffer, which each function here writes. Every number is little-endian, a kind is one byte, and a result is made of five shapes:
//!
//! | Shape | Written as |
//! | --- | --- |
//! | flag | one byte, 0 or 1 |
//! | bytes | a `u32` length, then that many bytes |
//! | list | a `u32` count, then each entry |
//! | optional value | a byte 0 for none, or a byte 1 and then the value |
//! | address | an `i64`, the address's number |
//!
//! A result is its fields in the order this table gives them:
//!
//! | Result | Fields |
//! | --- | --- |
//! | made | a flag: 1 and then the declared, or 0 and then the failure |
//! | failure | kind (0 malformed, 1 unknown function), message as bytes, and for an unknown function its name as bytes |
//! | program set | a flag: 1, then whether the declarations ran again as a flag and the declared, or 0 and then the failure, whose kind is 2 for an update of another program, then its message as bytes |
//! | declared | list of declaration diagnostics, list of conditions |
//! | standing | status (0 stopped, 1 ready, 2 paused, 3 choosing), untouched as a flag, at, previous and rests after as optional addresses, call depth as a `u32` |
//! | run | stop, standing, steps as a `u64`, list of diagnostics, list of conditions, list of the beat's addresses, draws and ambient reads as `u32`s, list of breaks, list of the executed addresses, and the places where each instruction of the story's own begins among those and among the diagnostics, as two lists of `u32`s |
//! | break | kind 0 for a breakpoint, then its address; or kind 1 for a watch, then its place among the watches as a `u32` |
//! | called | a flag: 1 and then the list of values, list of diagnostics, list of conditions, draws and ambient reads as `u32`s, or 0 and then the call's failure |
//! | call's failure | kind 0 for an unknown function and 1 for a paused story, each with nothing after; or kind 2 for an error the function raised, then list of diagnostics, list of conditions, draws and ambient reads as `u32`s |
//! | global | an optional value, which is none for a global the story does not hold |
//! | tracked call | a flag: 1 and then the list of values as value references, the reads, list of diagnostics, list of conditions, draws and ambient reads as `u32`s, or 0 and then the tracked failure |
//! | tracked text | a flag: 1 and then the text as bytes and what a tracked call has after its values, or 0 and then the tracked failure |
//! | tracked failure | kind 0 for an unknown function and 1 for a paused story, each with nothing after; kind 2 for an error the script raised, then the reads and what a call's failure has after its kind; or kind 3 for an argument whose id is stale, then its place as a `u32`, which is 0 for a text |
//! | reads and changes | a list of the globals' names as bytes, and a list of the tables, each the number of its id as a `u64` |
//! | assigned global | a flag: 1 with nothing after, or 0 and then kind 0 for an unknown global or 1 for a constant |
//! | written entry | a flag: 1 with nothing after, or 0 and then kind 0 for a stale table, 1 for a frozen one, 2 for a key that is NaN, 3 for a table that would be too large and 4 where there is no memory for the entry |
//! | threads | a list of threads, each its number as a `u32` and whether it is the one that runs as a flag |
//! | frames | an optional list of frames, which is none for a thread the story does not have, each its kind (0 function, 1 tunnel, 2 call), name and scope as bytes, and address as an optional address |
//! | variables | an optional list of variables, which is none for a frame the story does not have, each its name as bytes and its value as a value reference |
//! | function's name | optional bytes, which are none for a function with no name and for a stale id |
//! | assigned variable | a flag: 1 with nothing after, or 0 and then kind 0 for a frame the story does not have, 1 for an unknown variable, 2 for a constant and 3 for a local that is bound to a variable of another frame |
//! | value reference | kind 0 for nil, a boolean, a number or a string, then the value; kind 1 for story text, then its list of parts; kind 2 for a table and 3 for a function, then the number of its id as a `u64` |
//! | started | a flag: 1, then the declared and the skipped values, or 0 and then why the story was not placed: kind 0 for an unknown flow, then its name as bytes, or kind 1 for an unknown address, then the address |
//! | skipped values | a list, each its key as bytes and why (0 unknown key, 1 wrong type) |
//! | reseeded | a flag: 1 with nothing after, or 0 and then kind 0 for a story that was touched or 1 for one whose declarations used the random generator |
//! | save values | list of values, each its key as bytes and its value as a literal; list of frames; the last draw as a `u32`, the turn as an `i64`; and the list of the counts that were visited, each its key as bytes and the turn of its last visit as an `i64` |
//! | frame | the name of its flow as optional bytes, address as an optional address, list of scopes, each a list of locals that is their name as bytes and their value as an optional literal, list of the scopes' flows as bytes, and list of links, each the name as bytes, the frame and the scope as `u32`s |
//! | save values loaded | as a checked save |
//! | saved key | the key as optional bytes |
//! | define's name | a flag: 1, then the kind as optional bytes and the name as bytes, or 0 and then kind 0 for an unknown global, 1 for a stale table, 2 for a value on the way that is no table, then how many names led to a table as a `u32`, or 3 for a table that inherits from no definition |
//! | literal | a value of kind 0 to 4, or kind 5 for a table, then partial as a flag and a list of entries, each the key as an optional literal and the value as a literal |
//! | stack | a list of addresses |
//! | restored | a flag: 1 with nothing after, or 0 and then why the story did not go back: kind 0 for a snapshot that was let go, with nothing after, or kind 1 for one with no place in the program, then the flow it stood in as optional bytes |
//! | loaded snapshot | a flag: 1 with nothing after, or 0 and then kind 0 for a snapshot that was let go or 1 for one that cannot be loaded |
//! | needs | an optional list of snapshots, which is none for a snapshot that was let go |
//! | history | a list of records, each its snapshot, waited, rewind floor and decisions fixed as flags, and the decisions as a list of addresses |
//! | snapshot | the number of its id, as a `u64` |
//! | saved | a flag: 1 and then the save's text as bytes and a list of the watches that follow a captured variable of the save, each its place as a `u32`, then the number that the save gave the variable and the variable's lineage as `u64`s; or 0 and then kind 0 for a story in a beat whose start was not kept or 1 for want of memory |
//! | saved snapshot | a flag: 1 and then the save's text as bytes, or 0 and then kind 0 for a snapshot that was let go, 1 for one that cannot be restored or 2 for want of memory |
//! | parsed save | a flag: 1 and then the save's header, or 0 and then the save's failure |
//! | save's header | format as an `i64`, then engine, engine version and game version as bytes |
//! | save's failure | kind 0 for a text that is unreadable, then message as bytes; kind 1 for a newer format, then the format as an `i64` and message as bytes; or kind 2 for a save with no place in the program, then the flow its newest beat stood in as bytes and message as bytes |
//! | checked save | a flag: 1 with nothing after, or 0 and then the save's failure |
//! | loaded save | a flag: 1 and then the save's header, beat and beats as `u32`s, exact as a flag, list of warnings as bytes, chosen (0 none, 1 taken, 2 unplaced), the menu that was passed as an optional value, which is the menu and then the choice's index as a `u32`, and list of diagnostics; or 0 and then the save's failure |
//! | cursors | how many verdicts were taken as a `u32`, then a list of condition sites, each an address and how many were taken there as a `u32`, and a list of menu sites, each an optional address and how many |
//! | write summary | list of the globals' names as bytes, list of the tables' ids as `u64`s, captures as a `u32`, list of the visits' count ids as `u32`s, calls as a `u64`, random as a flag |
//! | stop | kind 0 for a beat, then the beat; kind 1 for choices, then the menu; kind 2 for a choice that a verdict took, then the menu and the choice's index as a `u32`; kind 3 for ended, then ending (0 none, 1 fin, 2 out, 3 error), last as an optional beat, address as an optional address, tunnel return as a flag; kind 4 for a step limit, 5 for a depth limit and 6 for a breakpoint or a watch, each with nothing after; kind 7 for a decision, then its site as an address, its value as an optional flag and the list of addresses of the choices raised; or kind 8 for a scene that was left, then the name of the scene the story stands in as bytes |
//! | menu | site as an optional address, which is none for a story that has executed nothing since it was placed, caption as an optional beat, list of choices |
//! | choice | address as an address, list of parts, list of tags as bytes. Its index is its place in the list |
//! | beat | list of parts, list of tags as bytes, list of values |
//! | part | kind 0 for text and 1 for raw text, then the text as bytes; kind 2 for a tag and 3 for a directive, then its fields as a value, which is a map |
//! | value | kind 0 for nil, 1 for false and 2 for true, each with nothing after; kind 3 for a number, then the eight bytes of its double, where every NaN is the one quiet NaN; kind 4 for a string, then its bytes; kind 5 for a list, then a list of values; kind 6 for a map, then a list of entries, each a key as bytes and a value |
//! | warnings before a printed line | list of diagnostics |
//! | diagnostic | severity (0 error, 1 warning), message as bytes, address as an optional address |
//! | declaration diagnostic | a diagnostic, then declaration as an address and global as a `u32` |
//! | condition | site as an address, value as a flag |
//!
//! A status, a stop's kind and an ending are numbered in the order `docs/engine/vm-surface.md` lists them, and a value's kind as the packed program numbers the kinds of a value.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::Address;
use spark_vm::refs::{Scalar, SetEntryError, ValueRef};
use spark_vm::{
    Beat, BeatRecord, Break, CallError, CallFrame, CallKind, Called, Choice, ChosenAgain,
    ConditionTaken, DecisionCursors, DeclarationDiagnostic, Declarations, Declared, DefineError,
    DefineName, Deps, Diagnostic, Ending, GlobalError, Literal, LoadSnapshotError, Loaded, Menu,
    ReseedError, RestoreError, RunResult, SaveAtError, SaveHeader, SaveValues, SavedFrame,
    SavedStory, SetGlobalError, SetVariableError, Severity, SkipReason, SkippedValue, SnapshotId,
    Standing, StartError, Started, Status, Stop, StoryPart, SurfaceValue, ThreadInfo, TrackedCall,
    TrackedCallError, TrackedError, TrackedText, TrackedTextError, Variable, WatchedCapture,
    WriteSaveError, WriteSummary,
};

use crate::failure::{ProgramFailure, SaveFailure, UpdateFailure};
use crate::writer::Writer;

/// The wire form of what making a VM returned: what its declarations raised, or why no VM was made.
#[must_use]
pub fn made(made: Result<&Declared, &ProgramFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(made.is_ok());
    match made {
        Ok(made) => write_declared(&mut writer, made),
        Err(failure) => write_failure(&mut writer, failure),
    }
    writer.finish()
}

/// The wire form of what giving a VM the next version of its program returned: whether its declarations ran again and what they raised, or why it keeps the program it has.
#[must_use]
pub fn program_set(set: Result<&(Declarations, Declared), &UpdateFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(set.is_ok());
    match set {
        Ok((declarations, declared)) => {
            writer.flag(*declarations == Declarations::Rerun);
            write_declared(&mut writer, declared);
        }
        Err(UpdateFailure::Program(failure)) => write_failure(&mut writer, failure),
        Err(UpdateFailure::WrongBase { message }) => {
            writer.u8(2);
            writer.bytes(message.as_bytes());
        }
    }
    writer.finish()
}

fn write_failure(writer: &mut Writer, failure: &ProgramFailure) {
    match failure {
        ProgramFailure::Malformed { message } => {
            writer.u8(0);
            writer.bytes(message.as_bytes());
        }
        ProgramFailure::UnknownFunction { name, message } => {
            writer.u8(1);
            writer.bytes(message.as_bytes());
            writer.bytes(name.as_bytes());
        }
    }
}

/// The wire form of what a program's declarations raised and decided.
#[must_use]
pub fn declared(declared: &Declared) -> Vec<u8> {
    let mut writer = Writer::default();
    write_declared(&mut writer, declared);
    writer.finish()
}

/// The wire form of where a story stands.
#[must_use]
pub fn standing(standing: &Standing) -> Vec<u8> {
    let mut writer = Writer::default();
    write_standing(&mut writer, standing);
    writer.finish()
}

/// The wire form of what a start returned: that it placed the story, or why it did not.
#[must_use]
pub fn started(started: &Result<Started, StartError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(started.is_ok());
    match started {
        Ok(started) => {
            write_declared(&mut writer, &started.declared);
            writer.list(&started.skipped, write_skipped);
        }
        Err(StartError::UnknownFlow { name }) => {
            writer.u8(0);
            writer.bytes(name.as_bytes());
        }
        Err(StartError::UnknownAddress { address }) => {
            writer.u8(1);
            writer.address(*address);
        }
    }
    writer.finish()
}

/// The wire form of the changes of a story's values that were not applied.
#[must_use]
pub fn skipped(skipped: &[SkippedValue]) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(skipped, write_skipped);
    writer.finish()
}

fn write_skipped(writer: &mut Writer, skipped: &SkippedValue) {
    writer.bytes(skipped.key.as_bytes());
    writer.u8(match skipped.reason {
        SkipReason::UnknownKey => 0,
        SkipReason::WrongType => 1,
    });
}

/// The wire form of what giving a story another seed returned: that it has the seed, or why it kept its own.
#[must_use]
pub fn reseeded(reseeded: Result<(), ReseedError>) -> Vec<u8> {
    done(reseeded.map_err(|error| match error {
        ReseedError::Touched => 0,
        ReseedError::Drawn => 1,
    }))
}

/// The wire form of the values of a story.
#[must_use]
pub fn save_values(values: &SaveValues) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(&values.values, |writer, held| {
        writer.bytes(held.key.as_bytes());
        write_literal(writer, &held.value);
    });
    writer.list(&values.frames, write_frame);
    writer.u32(values.draw);
    writer.i64(values.turn);
    let visited: Vec<_> = values.visited_at.iter().collect();
    writer.list(&visited, |writer, (key, turn)| {
        writer.bytes(key.as_bytes());
        writer.i64(**turn);
    });
    writer.finish()
}

fn write_frame(writer: &mut Writer, frame: &SavedFrame) {
    writer.option(frame.flow.as_ref(), |writer, flow| {
        writer.bytes(flow.as_bytes());
    });
    writer.option(frame.address, Writer::address);
    writer.list(&frame.scopes, |writer, scope| {
        writer.list(scope, |writer, local| {
            writer.bytes(local.name.as_bytes());
            writer.option(local.value.as_ref(), write_literal);
        });
    });
    writer.list(&frame.scope_flows, |writer, flow| {
        writer.bytes(flow.as_bytes());
    });
    writer.list(&frame.links, |writer, link| {
        writer.bytes(link.name.as_bytes());
        writer.count(link.frame);
        writer.count(link.scope);
    });
}

/// The wire form of the key that names a count by its saved form or by its place, or of a key that names none.
#[must_use]
pub fn saved_key(key: Option<&str>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(key, |writer, key| writer.bytes(key.as_bytes()));
    writer.finish()
}

/// The wire form of the names of a definition, or of why a table has none.
#[must_use]
pub fn define_name(define: &Result<DefineName, DefineError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(define.is_ok());
    match define {
        Ok(define) => {
            writer.option(define.kind.as_ref(), |writer, kind| writer.bytes(kind));
            writer.bytes(&define.name);
        }
        Err(DefineError::UnknownGlobal) => writer.u8(0),
        Err(DefineError::StaleTable) => writer.u8(1),
        Err(DefineError::NotTable { depth }) => {
            writer.u8(2);
            writer.count(*depth);
        }
        Err(DefineError::NotDefined) => writer.u8(3),
    }
    writer.finish()
}

fn write_literal(writer: &mut Writer, literal: &Literal) {
    match literal {
        Literal::Nil => writer.u8(0),
        Literal::Bool(false) => writer.u8(1),
        Literal::Bool(true) => writer.u8(2),
        Literal::Number(number) => {
            writer.u8(3);
            writer.f64(*number);
        }
        Literal::String(string) => {
            writer.u8(4);
            writer.bytes(string);
        }
        Literal::Table(table) => {
            writer.u8(5);
            writer.flag(table.partial);
            writer.list(&table.entries, |writer, entry| {
                writer.option(entry.key.as_ref(), write_literal);
                write_literal(writer, &entry.value);
            });
        }
    }
}

/// The wire form of the addresses that the frames of a story's call stack go on at.
#[must_use]
pub fn stack(stack: &[Address]) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(stack, |writer, address| writer.address(*address));
    writer.finish()
}

/// The wire form of what a restore returned: that the story went back to the snapshot, or why it did not.
#[must_use]
pub fn restored(restored: &Result<(), RestoreError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(restored.is_ok());
    match restored {
        Ok(()) => {}
        Err(RestoreError::StaleSnapshot) => writer.u8(0),
        Err(RestoreError::Unplaced { flow }) => {
            writer.u8(1);
            writer.option(flow.as_ref(), |writer, flow| writer.bytes(flow.as_bytes()));
        }
    }
    writer.finish()
}

/// The wire form of what loading a snapshot returned: that it was loaded, or why it was not.
#[must_use]
pub fn loaded_snapshot(loaded: Result<(), LoadSnapshotError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(loaded.is_ok());
    match loaded {
        Ok(()) => {}
        Err(LoadSnapshotError::StaleSnapshot) => writer.u8(0),
        Err(LoadSnapshotError::Unloadable) => writer.u8(1),
    }
    writer.finish()
}

/// The wire form of the snapshots that a snapshot needs, or of a snapshot that was let go.
#[must_use]
pub fn needs(needs: Option<&[SnapshotId]>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(needs, |writer, needs| writer.list(needs, write_snapshot));
    writer.finish()
}

/// The wire form of the beat history.
#[must_use]
pub fn history(history: &[BeatRecord]) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(history, |writer, record| {
        write_snapshot(writer, &record.snapshot);
        writer.flag(record.waited);
        writer.flag(record.rewind_floor);
        writer.flag(record.decisions_fixed);
        writer.list(&record.decisions, |writer, address| {
            writer.address(*address);
        });
    });
    writer.finish()
}

/// The wire form of what saving a story returned: the save's text and the watches that go with it, or why there is none.
#[must_use]
pub fn saved(saved: &Result<SavedStory, WriteSaveError>) -> Vec<u8> {
    let error = match saved {
        Ok(SavedStory { text, watched }) => match written_with(text, watched) {
            Some(written) => return written,
            None => WriteSaveError::NoMemory,
        },
        Err(error) => *error,
    };
    refused(match error {
        WriteSaveError::NoBeatStart => 0,
        WriteSaveError::NoMemory => 1,
    })
}

/// The wire form of what saving a snapshot returned: the save's text, or why there is none.
#[must_use]
pub fn saved_at(saved: &Result<String, SaveAtError>) -> Vec<u8> {
    let error = match saved {
        Ok(save) => match written(save) {
            Some(written) => return written,
            None => SaveAtError::NoMemory,
        },
        Err(error) => *error,
    };
    refused(match error {
        SaveAtError::StaleSnapshot => 0,
        SaveAtError::Unrestorable => 1,
        SaveAtError::NoMemory => 2,
    })
}

/// The flag and the text of a save, or `None` where there is no memory for a second copy of it.
fn written(save: &str) -> Option<Vec<u8>> {
    let mut writer = Writer::with_room(save.len().checked_add(5)?)?;
    writer.flag(true);
    writer.bytes(save.as_bytes());
    Some(writer.finish())
}

/// What [`written`] gives for a save, and after it the watches that `watched` says of.
fn written_with(save: &str, watched: &[WatchedCapture]) -> Option<Vec<u8>> {
    let watches = watched.len().checked_mul(20)?.checked_add(9)?;
    let mut writer = Writer::with_room(save.len().checked_add(watches)?)?;
    writer.flag(true);
    writer.bytes(save.as_bytes());
    writer.list(watched, |writer, captured| {
        writer.count(captured.watch);
        writer.u64(captured.saved_as);
        writer.u64(captured.lineage);
    });
    Some(writer.finish())
}

/// The flag of an operation that was declined, with why as `kind`.
fn refused(kind: u8) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(false);
    writer.u8(kind);
    writer.finish()
}

/// The wire form of what reading a save's header returned: the header, or why the text is no save this VM reads.
#[must_use]
pub fn parsed_save(parsed: Result<&SaveHeader, &SaveFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(parsed.is_ok());
    match parsed {
        Ok(header) => write_save_header(&mut writer, header),
        Err(failure) => write_save_failure(&mut writer, failure),
    }
    writer.finish()
}

/// The wire form of what checking a save returned: that it would be loaded, or why it would not.
#[must_use]
pub fn checked_save(checked: &Result<(), SaveFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(checked.is_ok());
    if let Err(failure) = checked {
        write_save_failure(&mut writer, failure);
    }
    writer.finish()
}

/// The wire form of what loading a save returned: what was loaded, or why nothing was.
#[must_use]
pub fn loaded_save(loaded: &Result<Loaded, SaveFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(loaded.is_ok());
    match loaded {
        Ok(loaded) => write_loaded(&mut writer, loaded),
        Err(failure) => write_save_failure(&mut writer, failure),
    }
    writer.finish()
}

fn write_loaded(writer: &mut Writer, loaded: &Loaded) {
    let report = &loaded.report;
    write_save_header(writer, &report.header);
    writer.count(report.beat);
    writer.count(report.beats);
    writer.flag(report.exact);
    writer.list(&report.warnings, |writer, warning| {
        writer.bytes(warning.as_bytes());
    });
    writer.u8(match report.chosen {
        None => 0,
        Some(ChosenAgain::Taken) => 1,
        Some(ChosenAgain::Unplaced) => 2,
    });
    writer.option(loaded.chose.as_ref(), |writer, taken| {
        write_menu(writer, &taken.menu);
        writer.count(taken.index);
    });
    writer.list(&loaded.diagnostics, write_diagnostic);
}

fn write_save_header(writer: &mut Writer, header: &SaveHeader) {
    writer.i64(header.format);
    writer.bytes(header.engine.as_bytes());
    writer.bytes(header.engine_version.as_bytes());
    writer.bytes(header.game_version.as_bytes());
}

fn write_save_failure(writer: &mut Writer, failure: &SaveFailure) {
    match failure {
        SaveFailure::Unreadable { message } => {
            writer.u8(0);
            writer.bytes(message.as_bytes());
        }
        SaveFailure::NewerFormat { format, message } => {
            writer.u8(1);
            writer.i64(*format);
            writer.bytes(message.as_bytes());
        }
        SaveFailure::Unplaced { flow, message } => {
            writer.u8(2);
            writer.bytes(flow.as_bytes());
            writer.bytes(message.as_bytes());
        }
    }
}

fn write_snapshot(writer: &mut Writer, snapshot: &SnapshotId) {
    writer.u64(snapshot.to_bits());
}

/// The wire form of what a run did.
#[must_use]
pub fn run(run: &RunResult) -> Vec<u8> {
    let mut writer = Writer::default();
    write_stop(&mut writer, &run.stop);
    write_standing(&mut writer, &run.standing);
    writer.u64(run.steps);
    writer.list(&run.diagnostics, write_diagnostic);
    writer.list(&run.conditions, write_condition);
    writer.list(&run.beat_addresses, |writer, address| {
        writer.address(*address);
    });
    writer.u32(run.draws);
    writer.u32(run.ambient_reads);
    writer.list(&run.breaks, |writer, hit| match hit {
        Break::Address(address) => {
            writer.u8(0);
            writer.address(*address);
        }
        Break::Write { watch } => {
            writer.u8(1);
            writer.count(*watch);
        }
    });
    writer.list(&run.executed, |writer, address| {
        writer.address(*address);
    });
    let starts = &run.instruction_starts;
    for places in [&starts.executed, &starts.diagnostics] {
        writer.list(places, |writer, place| writer.count(*place));
    }
    writer.finish()
}

/// The wire form of what a call from outside the VM returned, or of why it returned nothing.
#[must_use]
pub fn called(called: &Result<Called, CallError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(called.is_ok());
    match called {
        Ok(called) => {
            writer.list(&called.values, write_value);
            write_record(
                &mut writer,
                &called.diagnostics,
                &called.conditions,
                [called.draws, called.ambient_reads],
            );
        }
        Err(CallError::UnknownFunction) => writer.u8(0),
        Err(CallError::Paused) => writer.u8(1),
        Err(CallError::Raised {
            diagnostics,
            conditions,
            draws,
            ambient_reads,
        }) => {
            writer.u8(2);
            let counts = [*draws, *ambient_reads];
            write_record(&mut writer, diagnostics, conditions, counts);
        }
    }
    writer.finish()
}

/// The wire form of what a tracked call returned and read, or of why it returned nothing.
#[must_use]
pub fn tracked_call(called: &Result<TrackedCall, TrackedCallError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(called.is_ok());
    match called {
        Ok(called) => {
            writer.list(&called.values, write_reference);
            write_deps(&mut writer, &called.reads);
            let counts = [called.draws, called.ambient_reads];
            write_record(&mut writer, &called.diagnostics, &called.conditions, counts);
        }
        Err(TrackedCallError::UnknownFunction) => writer.u8(0),
        Err(TrackedCallError::Paused) => writer.u8(1),
        Err(TrackedCallError::Raised(raised)) => write_raised(&mut writer, raised),
        Err(TrackedCallError::StaleArgument { index }) => {
            writer.u8(3);
            writer.u32(u32::try_from(*index).unwrap_or(u32::MAX));
        }
    }
    writer.finish()
}

/// The wire form of a value as text with what writing it read, or of why there is no text.
#[must_use]
pub fn tracked_text(written: &Result<TrackedText, TrackedTextError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(written.is_ok());
    match written {
        Ok(written) => {
            writer.bytes(&written.text);
            write_deps(&mut writer, &written.reads);
            let counts = [written.draws, written.ambient_reads];
            write_record(
                &mut writer,
                &written.diagnostics,
                &written.conditions,
                counts,
            );
        }
        Err(TrackedTextError::Paused) => writer.u8(1),
        Err(TrackedTextError::Raised(raised)) => write_raised(&mut writer, raised),
        Err(TrackedTextError::StaleArgument) => {
            writer.u8(3);
            writer.u32(0);
        }
    }
    writer.finish()
}

fn write_raised(writer: &mut Writer, raised: &TrackedError) {
    writer.u8(2);
    write_deps(writer, &raised.reads);
    let counts = [raised.draws, raised.ambient_reads];
    write_record(writer, &raised.diagnostics, &raised.conditions, counts);
}

/// The wire form of the changed set.
#[must_use]
pub fn changes(changes: &Deps) -> Vec<u8> {
    let mut writer = Writer::default();
    write_deps(&mut writer, changes);
    writer.finish()
}

fn write_deps(writer: &mut Writer, deps: &Deps) {
    writer.list(&deps.globals, |writer, name| writer.bytes(name));
    writer.list(&deps.tables, |writer, table| writer.u64(table.to_bits()));
}

/// The wire form of what assigning a global returned: that it was assigned, or why it was not.
#[must_use]
pub fn assigned_global(assigned: Result<(), SetGlobalError>) -> Vec<u8> {
    done(assigned.map_err(|error| match error {
        SetGlobalError::UnknownGlobal => 0,
        SetGlobalError::Constant => 1,
    }))
}

/// The wire form of what writing an entry of a table returned: that it was written, or why it was not.
#[must_use]
pub fn written_entry(written: Result<(), SetEntryError>) -> Vec<u8> {
    done(written.map_err(|error| match error {
        SetEntryError::StaleTable => 0,
        SetEntryError::Frozen => 1,
        SetEntryError::NanKey => 2,
        SetEntryError::TooLarge => 3,
        SetEntryError::OutOfMemory => 4,
    }))
}

/// The wire form of an operation that answers whether it was done, and otherwise with a kind that has no fields.
fn done(done: Result<(), u8>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(done.is_ok());
    if let Err(kind) = done {
        writer.u8(kind);
    }
    writer.finish()
}

/// Writes what a call did beside returning: what it raised, the conditions it took, and how often it drew and read something outside the story.
fn write_record(
    writer: &mut Writer,
    diagnostics: &[Diagnostic],
    conditions: &[ConditionTaken],
    counts: [u32; 2],
) {
    writer.list(diagnostics, write_diagnostic);
    writer.list(conditions, write_condition);
    for count in counts {
        writer.u32(count);
    }
}

/// The wire form of a list of diagnostics, as a host is given the warnings that were raised before a line the script printed.
#[must_use]
pub fn diagnostics(diagnostics: &[Diagnostic]) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(diagnostics, write_diagnostic);
    writer.finish()
}

/// The wire form of what a global holds, or of a global the story does not hold.
#[must_use]
pub fn global(read: &Result<SurfaceValue, GlobalError>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(read.as_ref().ok(), write_value);
    writer.finish()
}

/// The wire form of a story's threads.
#[must_use]
pub fn threads(threads: &[ThreadInfo]) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(threads, |writer, thread| {
        writer.u32(thread.id);
        writer.flag(thread.current);
    });
    writer.finish()
}

/// The wire form of the frames of a thread, or of a thread the story does not have.
#[must_use]
pub fn frames(frames: Option<&[CallFrame]>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(frames, |writer, frames| {
        writer.list(frames, |writer, frame| {
            writer.u8(match frame.kind {
                CallKind::Function => 0,
                CallKind::Tunnel => 1,
                CallKind::Call => 2,
            });
            writer.bytes(frame.name.as_bytes());
            writer.bytes(frame.scope.as_bytes());
            writer.option(frame.address, Writer::address);
        });
    });
    writer.finish()
}

/// The wire form of the variables of a scope, or of a scope the story does not have.
#[must_use]
pub fn variables(variables: Option<&[Variable]>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(variables, |writer, variables| {
        writer.list(variables, |writer, variable| {
            writer.bytes(&variable.name);
            write_reference(writer, &variable.value);
        });
    });
    writer.finish()
}

/// The wire form of the name a function is shown by, or of a function that has none.
#[must_use]
pub fn function_name(name: Option<&str>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.option(name, |writer, name| writer.bytes(name.as_bytes()));
    writer.finish()
}

/// The wire form of what assigning a variable returned: that it was assigned, or why it was not.
#[must_use]
pub fn assigned_variable(assigned: Result<(), SetVariableError>) -> Vec<u8> {
    match assigned {
        Ok(()) => [1].into(),
        Err(error) => refused(match error {
            SetVariableError::NoSuchFrame => 0,
            SetVariableError::UnknownVariable => 1,
            SetVariableError::Constant => 2,
            SetVariableError::BoundElsewhere => 3,
        }),
    }
}

/// The wire form of how many verdicts a story took.
#[must_use]
pub fn cursors(cursors: &DecisionCursors) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.u32(cursors.taken);
    writer.list(&cursors.conditions, |writer, cursor| {
        writer.address(cursor.site);
        writer.u32(cursor.taken);
    });
    writer.list(&cursors.choices, |writer, cursor| {
        writer.option(cursor.site, Writer::address);
        writer.u32(cursor.taken);
    });
    writer.finish()
}

/// The wire form of what a story wrote.
#[must_use]
pub fn write_summary(summary: &WriteSummary) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.list(&summary.globals, |writer, name| writer.bytes(name));
    writer.list(&summary.tables, |writer, table| writer.u64(table.to_bits()));
    writer.u32(summary.captures);
    writer.list(&summary.visits, |writer, count| writer.u32(*count));
    writer.u64(summary.calls);
    writer.flag(summary.random);
    writer.finish()
}

fn write_declared(writer: &mut Writer, declared: &Declared) {
    writer.list(&declared.diagnostics, write_declaration_diagnostic);
    writer.list(&declared.conditions, write_condition);
}

fn write_standing(writer: &mut Writer, standing: &Standing) {
    writer.u8(match standing.status {
        Status::Stopped => 0,
        Status::Ready => 1,
        Status::Paused => 2,
        Status::Choosing => 3,
    });
    writer.flag(standing.untouched);
    writer.option(standing.at, Writer::address);
    writer.option(standing.previous, Writer::address);
    writer.option(standing.rests_after, Writer::address);
    writer.u32(standing.call_depth);
}

fn write_stop(writer: &mut Writer, stop: &Stop) {
    match stop {
        Stop::Beat { beat } => {
            writer.u8(0);
            write_beat(writer, beat);
        }
        Stop::Choices { menu } => {
            writer.u8(1);
            write_menu(writer, menu);
        }
        Stop::Chose { menu, index } => {
            writer.u8(2);
            write_menu(writer, menu);
            writer.u32(u32::try_from(*index).unwrap_or(u32::MAX));
        }
        Stop::Ended {
            ending,
            last,
            address,
            tunnel_return,
        } => {
            writer.u8(3);
            writer.u8(match ending {
                None => 0,
                Some(Ending::Fin) => 1,
                Some(Ending::Out) => 2,
                Some(Ending::Error) => 3,
            });
            writer.option(last.as_ref(), write_beat);
            writer.option(*address, Writer::address);
            writer.flag(*tunnel_return);
        }
        Stop::StepLimit => writer.u8(4),
        Stop::DepthLimit => writer.u8(5),
        Stop::Breakpoint => writer.u8(6),
        Stop::Decision {
            site,
            value,
            raised,
        } => {
            writer.u8(7);
            writer.address(*site);
            writer.option(*value, Writer::flag);
            writer.list(raised, |writer, address| writer.address(*address));
        }
        Stop::Left { scene } => {
            writer.u8(8);
            writer.bytes(scene.as_bytes());
        }
    }
}

fn write_menu(writer: &mut Writer, menu: &Menu) {
    writer.option(menu.site, Writer::address);
    writer.option(menu.caption.as_ref(), write_beat);
    writer.list(&menu.choices, write_choice);
}

fn write_choice(writer: &mut Writer, choice: &Choice) {
    writer.address(choice.address);
    writer.list(&choice.parts, write_part);
    writer.list(&choice.tags, |writer, tag| writer.bytes(tag));
}

fn write_beat(writer: &mut Writer, beat: &Beat) {
    writer.list(&beat.parts, write_part);
    writer.list(&beat.tags, |writer, tag| writer.bytes(tag));
    writer.list(&beat.display, write_value);
}

fn write_part(writer: &mut Writer, part: &StoryPart) {
    match part {
        StoryPart::Text { text } => {
            writer.u8(0);
            writer.bytes(text);
        }
        StoryPart::Raw { text } => {
            writer.u8(1);
            writer.bytes(text);
        }
        StoryPart::Tag { tag } => {
            writer.u8(2);
            write_value(writer, &tag.plain());
        }
        StoryPart::Directive { directive } => {
            writer.u8(3);
            write_value(writer, &directive.plain());
        }
    }
}

fn write_value(writer: &mut Writer, value: &SurfaceValue) {
    match value {
        SurfaceValue::Nil => writer.u8(0),
        SurfaceValue::Bool(false) => writer.u8(1),
        SurfaceValue::Bool(true) => writer.u8(2),
        SurfaceValue::Number(number) => {
            writer.u8(3);
            writer.f64(*number);
        }
        SurfaceValue::String(string) => {
            writer.u8(4);
            writer.bytes(string);
        }
        SurfaceValue::List(values) => {
            writer.u8(5);
            writer.list(values, write_value);
        }
        SurfaceValue::Map(entries) => {
            writer.u8(6);
            writer.list(entries, |writer, (key, value)| {
                writer.bytes(key);
                write_value(writer, value);
            });
        }
    }
}

fn write_reference(writer: &mut Writer, reference: &ValueRef) {
    match reference {
        ValueRef::Scalar(scalar) => {
            writer.u8(0);
            write_scalar(writer, scalar);
        }
        ValueRef::Text(parts) => {
            writer.u8(1);
            writer.list(parts, write_part);
        }
        ValueRef::Table(table) => {
            writer.u8(2);
            writer.u64(table.to_bits());
        }
        ValueRef::Function(function) => {
            writer.u8(3);
            writer.u64(function.to_bits());
        }
    }
}

fn write_scalar(writer: &mut Writer, scalar: &Scalar) {
    match scalar {
        Scalar::Nil => writer.u8(0),
        Scalar::Bool(false) => writer.u8(1),
        Scalar::Bool(true) => writer.u8(2),
        Scalar::Number(number) => {
            writer.u8(3);
            writer.f64(*number);
        }
        Scalar::String(string) => {
            writer.u8(4);
            writer.bytes(string);
        }
    }
}

fn write_diagnostic(writer: &mut Writer, diagnostic: &Diagnostic) {
    writer.u8(match diagnostic.severity {
        Severity::Error => 0,
        Severity::Warning => 1,
    });
    writer.bytes(diagnostic.message.as_bytes());
    writer.option(diagnostic.address, Writer::address);
}

fn write_declaration_diagnostic(writer: &mut Writer, diagnostic: &DeclarationDiagnostic) {
    write_diagnostic(writer, &diagnostic.diagnostic);
    writer.address(diagnostic.declaration);
    writer.u32(diagnostic.global);
}

fn write_condition(writer: &mut Writer, condition: &ConditionTaken) {
    writer.address(condition.site);
    writer.flag(condition.value);
}

#[cfg(test)]
mod tests {
    use alloc::borrow::ToOwned;
    use alloc::string::ToString;
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_program::{Address, ChunkId};
    use spark_vm::refs::{FunctionId, Scalar, SetEntryError, TableRefId, ValueRef};
    use spark_vm::{
        Beat, BeatRecord, CallError, Called, Choice, ChosenAgain, CompiledTag, ConditionTaken,
        DecisionCursors, DeclarationDiagnostic, Declarations, Declared, Diagnostic, Ending,
        GlobalError, LoadError, LoadReport, LoadSnapshotError, Loaded, Menu, MenuTaken,
        RestoreError, RunResult, SaveAtError, SaveHeader, SaveReadError, Severity, SiteCursor,
        SkipReason, SkippedValue, SnapshotId, Standing, StartError, Started, Status, Stop,
        StoryPart, SurfaceValue, Variable, WriteSaveError, WriteSummary,
    };
    use spark_vm::{
        Break, CallFrame, CallKind, InstructionStarts, SavedStory, SetVariableError, ThreadInfo,
        WatchedCapture,
    };
    use spark_vm::{
        Deps, SetGlobalError, TrackedCall, TrackedCallError, TrackedError, TrackedText,
        TrackedTextError,
    };

    use super::{
        assigned_global, assigned_variable, called, changes, checked_save, cursors, declared,
        define_name, diagnostics, frames, function_name, global, history, loaded_save,
        loaded_snapshot, made, needs, parsed_save, program_set, reseeded, restored, run,
        save_values, saved, saved_at, saved_key, skipped, stack, standing, started, threads,
        tracked_call, tracked_text, variables, write_summary, written_entry,
    };
    use crate::failure::{ProgramFailure, SaveFailure, UpdateFailure};
    use spark_vm::{
        DefineError, DefineName, FrameLink, Literal, LiteralEntry, LiteralTable, ReseedError,
        SaveValue, SaveValues, SavedFrame, SavedLocal,
    };

    const AT: [u8; 8] = [12, 0, 0x20, 0, 0, 0, 0, 0];

    fn at() -> Address {
        Address::new(ChunkId::new(1), 12)
    }

    fn ready() -> Standing {
        Standing {
            status: Status::Ready,
            untouched: false,
            at: Some(at()),
            previous: None,
            rests_after: None,
            call_depth: 1,
        }
    }

    fn ready_bytes() -> Vec<u8> {
        [&[1, 0, 1][..], &AT, &[0, 0, 1, 0, 0, 0]].concat()
    }

    #[test]
    fn a_standing_is_its_fields_in_order() {
        assert_eq!(standing(&ready()), ready_bytes());

        let stopped = Standing {
            status: Status::Stopped,
            untouched: true,
            at: None,
            previous: Some(at()),
            ..ready()
        };
        assert_eq!(
            standing(&stopped),
            [&[0, 1, 0, 1][..], &AT, &[0, 1, 0, 0, 0]].concat()
        );
    }

    #[test]
    fn the_values_of_a_story_are_its_keys_with_their_literals_its_frames_and_how_far_it_has_come() {
        let text = |text: &str| text.to_owned();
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
            partial: true,
        };
        let held = |key: &str, value| SaveValue {
            key: key.to_owned(),
            value,
        };
        let local = |name: &str, value| SavedLocal {
            name: name.to_owned(),
            value,
        };
        let link = FrameLink {
            name: text("x"),
            frame: 0,
            scope: 1,
        };
        let inside = SavedFrame {
            flow: Some(text("hi")),
            address: Some(at()),
            scopes: vec![
                vec![],
                vec![local("x", Some(Literal::Bool(false))), local("f", None)],
            ],
            scope_flows: vec![text("hi")],
            links: vec![link],
        };
        let nowhere = SavedFrame {
            flow: None,
            address: None,
            scopes: vec![],
            scope_flows: vec![],
            links: vec![],
        };
        let values = SaveValues {
            values: vec![
                held("seed", Literal::Nil),
                held("store:t", Literal::Table(table)),
            ],
            frames: vec![inside, nowhere],
            draw: 9,
            turn: -1,
            visited_at: [(text("visits:hi"), 2)].into(),
        };

        let expected = [
            &[2, 0, 0, 0, 4, 0, 0, 0][..],
            b"seed",
            &[0, 7, 0, 0, 0],
            b"store:t",
            &[5, 1, 2, 0, 0, 0, 0, 2, 1, 4, 1, 0, 0, 0, b'k'],
            &[3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
            &[2, 0, 0, 0, 1, 2, 0, 0, 0, b'h', b'i', 1],
            &AT,
            &[2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0],
            &[1, 0, 0, 0, b'x', 1, 1, 1, 0, 0, 0, b'f', 0],
            &[1, 0, 0, 0, 2, 0, 0, 0, b'h', b'i'],
            &[1, 0, 0, 0, 1, 0, 0, 0, b'x', 0, 0, 0, 0, 1, 0, 0, 0],
            &[0; 14],
            &[9, 0, 0, 0],
            &[0xff; 8],
            &[1, 0, 0, 0, 9, 0, 0, 0],
            b"visits:hi",
            &[2, 0, 0, 0, 0, 0, 0, 0],
        ];
        assert_eq!(save_values(&values), expected.concat());
    }

    #[test]
    fn a_reseed_a_skipped_value_a_saved_key_and_a_define_s_name_are_what_they_hold_or_why_there_is_none()
     {
        assert_eq!(reseeded(Ok(())), [1]);
        assert_eq!(reseeded(Err(ReseedError::Touched)), [0, 0]);
        assert_eq!(reseeded(Err(ReseedError::Drawn)), [0, 1]);
        let unknown = SkippedValue {
            key: "hi".to_owned(),
            reason: SkipReason::UnknownKey,
        };
        assert_eq!(skipped(&[unknown]), [1, 0, 0, 0, 2, 0, 0, 0, b'h', b'i', 0]);
        assert_eq!(saved_key(None), [0]);
        assert_eq!(saved_key(Some("hi")), [1, 2, 0, 0, 0, b'h', b'i']);

        let named = |kind: Option<&[u8]>| DefineName {
            kind: kind.map(Into::into),
            name: b"axe"[..].into(),
        };
        let axe = [3, 0, 0, 0, b'a', b'x', b'e'];
        assert_eq!(define_name(&Ok(named(None))), [&[1, 0][..], &axe].concat());
        assert_eq!(
            define_name(&Ok(named(Some(b"item")))),
            [&[1, 1, 4, 0, 0, 0][..], b"item", &axe].concat()
        );
        assert_eq!(define_name(&Err(DefineError::UnknownGlobal)), [0, 0]);
        assert_eq!(define_name(&Err(DefineError::StaleTable)), [0, 1]);
        let no_table = DefineError::NotTable { depth: 3 };
        assert_eq!(define_name(&Err(no_table)), [0, 2, 3, 0, 0, 0]);
        assert_eq!(define_name(&Err(DefineError::NotDefined)), [0, 3]);
    }

    #[test]
    fn a_start_is_the_flag_or_why_the_story_was_not_placed_and_a_stack_its_addresses() {
        let unknown_flow = StartError::UnknownFlow {
            name: "hi".to_owned(),
        };
        let unknown_address = StartError::UnknownAddress { address: at() };

        let placed = Started {
            skipped: vec![SkippedValue {
                key: "hi".to_owned(),
                reason: SkipReason::WrongType,
            }],
            ..Started::default()
        };
        let none = [0; 4];
        assert_eq!(
            started(&Ok(placed)),
            [
                &[1][..],
                &none,
                &none,
                &[1, 0, 0, 0, 2, 0, 0, 0, b'h', b'i', 1]
            ]
            .concat()
        );
        assert_eq!(started(&Err(unknown_flow)), [0, 0, 2, 0, 0, 0, b'h', b'i']);
        assert_eq!(started(&Err(unknown_address)), [&[0, 1][..], &AT].concat());
        assert_eq!(stack(&[]), [0, 0, 0, 0]);
        assert_eq!(stack(&[at(), at()]), [&[2, 0, 0, 0][..], &AT, &AT].concat());
    }

    #[test]
    fn a_restore_and_a_load_of_a_snapshot_are_the_flag_or_why_the_story_did_not_go_back() {
        let unplaced = |flow| Err(RestoreError::Unplaced { flow });

        assert_eq!(restored(&Ok(())), [1]);
        assert_eq!(restored(&Err(RestoreError::StaleSnapshot)), [0, 0]);
        assert_eq!(restored(&unplaced(None)), [0, 1, 0]);
        let side = [&[0, 1, 1, 4, 0, 0, 0][..], b"side"].concat();
        assert_eq!(restored(&unplaced(Some("side".to_owned()))), side);

        assert_eq!(loaded_snapshot(Ok(())), [1]);
        let stale = LoadSnapshotError::StaleSnapshot;
        assert_eq!(loaded_snapshot(Err(stale)), [0, 0]);
        let unloadable = LoadSnapshotError::Unloadable;
        assert_eq!(loaded_snapshot(Err(unloadable)), [0, 1]);
    }

    #[test]
    fn the_snapshots_one_needs_are_a_list_of_ids_or_none_and_the_history_its_records() {
        const ID: [u8; 8] = [9, 0, 0, 0, 1, 0, 0, 0];
        let snapshot = SnapshotId::from_bits((1 << 32) + 9).unwrap();
        let record = BeatRecord {
            snapshot,
            waited: true,
            rewind_floor: false,
            decisions_fixed: true,
            decisions: vec![at()],
        };

        assert_eq!(needs(None), [0]);
        let one = [&[1, 1, 0, 0, 0][..], &ID].concat();
        assert_eq!(needs(Some(&[snapshot])), one);
        assert_eq!(history(&[]), [0; 4]);
        let written = [&[1, 0, 0, 0][..], &ID, &[1, 0, 1, 1, 0, 0, 0], &AT].concat();
        assert_eq!(history(&[record]), written);
    }

    /// `text` as bytes are written.
    fn text(text: &str) -> Vec<u8> {
        let length = u32::try_from(text.len()).unwrap();
        [&length.to_le_bytes()[..], text.as_bytes()].concat()
    }

    fn header() -> SaveHeader {
        SaveHeader {
            format: 3,
            engine: "program".to_owned(),
            engine_version: "2".to_owned(),
            game_version: "1.0".to_owned(),
        }
    }

    fn header_bytes() -> Vec<u8> {
        let format = [3, 0, 0, 0, 0, 0, 0, 0];
        [&format[..], &text("program"), &text("2"), &text("1.0")].concat()
    }

    #[test]
    fn a_save_is_the_flag_and_its_text_or_why_none_was_written() {
        let save = [&[1][..], &text("{}")].concat();

        let story = |watched| SavedStory {
            text: "{}".to_owned(),
            watched,
        };
        let captured = WatchedCapture {
            watch: 2,
            saved_as: 3,
            lineage: 4,
        };
        let watched = [
            &[1, 0, 0, 0, 2, 0, 0, 0][..],
            &[3, 0, 0, 0, 0, 0, 0, 0],
            &[4, 0, 0, 0, 0, 0, 0, 0],
        ]
        .concat();
        assert_eq!(saved(&Ok(story(Vec::new()))), [&save[..], &[0; 4]].concat());
        assert_eq!(
            saved(&Ok(story(vec![captured]))),
            [save.clone(), watched].concat()
        );
        assert_eq!(saved(&Err(WriteSaveError::NoBeatStart)), [0, 0]);
        assert_eq!(saved(&Err(WriteSaveError::NoMemory)), [0, 1]);
        assert_eq!(saved_at(&Ok("{}".to_owned())), save);
        assert_eq!(saved_at(&Err(SaveAtError::StaleSnapshot)), [0, 0]);
        assert_eq!(saved_at(&Err(SaveAtError::Unrestorable)), [0, 1]);
        assert_eq!(saved_at(&Err(SaveAtError::NoMemory)), [0, 2]);
    }

    #[test]
    fn a_read_save_is_the_flag_and_its_header_or_why_it_was_refused() {
        let unread = SaveReadError::Unreadable {
            message: "No.".to_owned(),
        };
        let newer = SaveReadError::NewerFormat { format: 4 };
        let newer_message = newer.to_string();
        let unplaced = LoadError::Unplaced {
            flow: "side".to_owned(),
        };
        let unplaced_message = unplaced.to_string();
        let unread = SaveFailure::from(unread);
        let newer = SaveFailure::from(newer);
        let unplaced = SaveFailure::from(unplaced);

        assert_eq!(
            parsed_save(Ok(&header())),
            [&[1][..], &header_bytes()].concat()
        );
        let refused = [&[0, 0][..], &text("No.")].concat();
        assert_eq!(parsed_save(Err(&unread)), refused);
        let refused = [&[0, 1, 4, 0, 0, 0, 0, 0, 0, 0][..], &text(&newer_message)].concat();
        assert_eq!(parsed_save(Err(&newer)), refused);
        let refused = [&[0, 2][..], &text("side"), &text(&unplaced_message)].concat();
        assert_eq!(checked_save(&Err(unplaced.clone())), refused);
        assert_eq!(loaded_save(&Err(unplaced)), refused);
        assert_eq!(checked_save(&Ok(())), [1]);
    }

    #[test]
    fn a_loaded_save_is_its_report_the_menu_it_passed_and_what_was_raised() {
        let report = LoadReport {
            header: header(),
            beat: 1,
            beats: 2,
            exact: true,
            warnings: vec!["Hm.".to_owned()],
            chosen: None,
        };
        let loaded = Loaded {
            report: report.clone(),
            chose: None,
            diagnostics: Vec::new(),
        };
        let counts = [1, 0, 0, 0, 2, 0, 0, 0, 1, 1, 0, 0, 0];
        let start = [&[1][..], &header_bytes(), &counts, &text("Hm.")].concat();

        let written = [&start[..], &[0, 0], &[0; 4]].concat();
        assert_eq!(loaded_save(&Ok(loaded)), written);

        let choice = Choice {
            address: at(),
            parts: Vec::new(),
            tags: Vec::new(),
        };
        let menu = Menu {
            site: Some(at()),
            caption: None,
            choices: vec![choice],
        };
        let warning = Diagnostic {
            severity: Severity::Warning,
            message: "Mind.".to_owned(),
            address: None,
        };
        let taken = |chosen| Loaded {
            report: LoadReport {
                chosen: Some(chosen),
                ..report.clone()
            },
            chose: Some(MenuTaken {
                menu: menu.clone(),
                index: 0,
            }),
            diagnostics: vec![warning.clone()],
        };
        let menu = [&[1, 1][..], &AT, &[0, 1, 0, 0, 0], &AT, &[0; 8], &[0; 4]].concat();
        let raised = [&[1, 0, 0, 0, 1][..], &text("Mind."), &[0]].concat();
        for (chosen, kind) in [(ChosenAgain::Taken, 1), (ChosenAgain::Unplaced, 2)] {
            let written = [&start[..], &[kind], &menu, &raised].concat();
            assert_eq!(loaded_save(&Ok(taken(chosen))), written);
        }
    }

    #[test]
    fn a_made_vm_is_the_flag_and_what_its_declarations_raised() {
        let nothing = Declared::default();

        assert_eq!(made(Ok(&nothing)), [1, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(declared(&nothing), [0, 0, 0, 0, 0, 0, 0, 0]);
    }

    #[test]
    fn what_the_declarations_raised_and_decided_is_written_entry_by_entry() {
        let diagnostic = Diagnostic {
            severity: Severity::Error,
            message: "No.".to_owned(),
            address: Some(at()),
        };
        let raised = Declared {
            diagnostics: vec![DeclarationDiagnostic {
                diagnostic,
                declaration: at(),
                global: 2,
            }],
            conditions: vec![ConditionTaken {
                site: at(),
                value: true,
            }],
        };

        let diagnostics = [
            &[1, 0, 0, 0, 0, 3, 0, 0, 0, b'N', b'o', b'.', 1][..],
            &AT,
            &AT,
            &[2, 0, 0, 0],
        ]
        .concat();
        let conditions = [&[1, 0, 0, 0][..], &AT, &[1]].concat();
        assert_eq!(declared(&raised), [diagnostics, conditions].concat());
    }

    #[test]
    fn a_failure_is_its_kind_and_what_the_kind_holds() {
        let malformed = ProgramFailure::Malformed {
            message: "Bad.".to_owned(),
        };
        let unknown = ProgramFailure::UnknownFunction {
            name: "f".to_owned(),
            message: "No f.".to_owned(),
        };

        assert_eq!(
            made(Err(&malformed)),
            [0, 0, 4, 0, 0, 0, b'B', b'a', b'd', b'.']
        );
        assert_eq!(
            made(Err(&unknown)),
            [
                0, 1, 5, 0, 0, 0, b'N', b'o', b' ', b'f', b'.', 1, 0, 0, 0, b'f'
            ]
        );
    }

    #[test]
    fn a_program_that_was_set_is_whether_the_declarations_ran_again_and_one_that_was_not_is_why() {
        let nothing = Declared::default();
        let wrong_base = UpdateFailure::WrongBase {
            message: "No.".to_owned(),
        };
        let malformed = UpdateFailure::Program(ProgramFailure::Malformed {
            message: "Bad.".to_owned(),
        });

        let set = |declarations| program_set(Ok(&(declarations, nothing.clone())));
        assert_eq!(set(Declarations::Carried), [1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(set(Declarations::Rerun), [1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(
            program_set(Err(&wrong_base)),
            [0, 2, 3, 0, 0, 0, b'N', b'o', b'.']
        );
        assert_eq!(
            program_set(Err(&malformed)),
            [0, 0, 4, 0, 0, 0, b'B', b'a', b'd', b'.']
        );
        let unknown = UpdateFailure::Program(ProgramFailure::UnknownFunction {
            name: "odd".to_owned(),
            message: "None.".to_owned(),
        });
        let expected = [&[0, 1, 5, 0, 0, 0][..], b"None.", &[3, 0, 0, 0], b"odd"];
        assert_eq!(program_set(Err(&unknown)), expected.concat());
    }

    #[test]
    fn a_run_that_finished_a_line_is_the_beat_and_the_rest_of_the_result() {
        let text = SurfaceValue::List(vec![SurfaceValue::String(b"Hi."[..].into())]);
        let beat = Beat {
            parts: vec![StoryPart::Text {
                text: b"Hi.\n"[..].into(),
            }],
            tags: vec![b"t"[..].into()],
            display: vec![SurfaceValue::Map(vec![(b"text"[..].into(), text)])],
        };
        let result = RunResult {
            stop: Stop::Beat { beat },
            standing: ready(),
            steps: 7,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 2,
            ambient_reads: 3,
        };

        let parts = [1, 0, 0, 0, 0, 4, 0, 0, 0, b'H', b'i', b'.', b'\n'];
        let tags = [1, 0, 0, 0, 1, 0, 0, 0, b't'];
        let display = [
            &[1, 0, 0, 0, 6, 1, 0, 0, 0, 4, 0, 0, 0][..],
            b"text",
            &[5, 1, 0, 0, 0, 4, 3, 0, 0, 0],
            b"Hi.",
        ]
        .concat();
        let rest = [
            &[7, 0, 0, 0, 0, 0, 0, 0][..],
            &[0; 12],
            &[2, 0, 0, 0, 3, 0, 0, 0],
            &[0; 16],
        ]
        .concat();
        assert_eq!(
            run(&result),
            [&[0][..], &parts, &tags, &display, &ready_bytes(), &rest].concat()
        );
    }

    #[test]
    fn a_part_of_each_kind_is_its_kind_and_what_the_kind_holds() {
        let tag = CompiledTag::Closing {
            name: b"b"[..].into(),
        };
        let string = |text: &[u8]| SurfaceValue::String(text.into());
        let load = SurfaceValue::Map(vec![
            (b"kind"[..].into(), string(b"load")),
            (b"assets"[..].into(), SurfaceValue::List(Vec::new())),
            (b"clauses"[..].into(), SurfaceValue::Map(Vec::new())),
        ]);
        let directive = StoryPart::read(&SurfaceValue::Map(vec![
            (b"kind"[..].into(), string(b"directive")),
            (b"directive"[..].into(), load),
        ]));
        let beat = Beat {
            parts: vec![
                StoryPart::Raw {
                    text: b"r"[..].into(),
                },
                StoryPart::Tag { tag: Arc::new(tag) },
                directive.unwrap(),
            ],
            tags: Vec::new(),
            display: Vec::new(),
        };
        let result = RunResult {
            stop: Stop::Beat { beat },
            standing: ready(),
            steps: 0,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        };

        let parts = [
            &[3, 0, 0, 0, 1, 1, 0, 0, 0, b'r'][..],
            &[2, 6, 2, 0, 0, 0, 4, 0, 0, 0],
            b"name",
            &[4, 1, 0, 0, 0, b'b', 6, 0, 0, 0],
            b"closes",
            &[2, 3, 6, 3, 0, 0, 0, 4, 0, 0, 0],
            b"kind",
            &[4, 4, 0, 0, 0],
            b"load",
            &[6, 0, 0, 0],
            b"assets",
            &[5, 0, 0, 0, 0, 7, 0, 0, 0],
            b"clauses",
            &[6, 0, 0, 0, 0],
        ]
        .concat();
        assert_eq!(
            run(&result),
            [&[0][..], &parts, &[0; 8], &ready_bytes(), &[0; 44]].concat()
        );
    }

    #[test]
    fn a_value_of_each_kind_is_its_kind_and_what_the_kind_holds() {
        let values = vec![
            SurfaceValue::Nil,
            SurfaceValue::Bool(false),
            SurfaceValue::Bool(true),
            SurfaceValue::Number(1.5),
            SurfaceValue::Number(-0.0),
            SurfaceValue::Number(f64::NAN),
        ];
        let beat = Beat {
            parts: Vec::new(),
            tags: Vec::new(),
            display: vec![SurfaceValue::List(values)],
        };
        let result = RunResult {
            stop: Stop::Beat { beat },
            standing: ready(),
            steps: 0,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        };

        let display = [
            &[1, 0, 0, 0, 5, 6, 0, 0, 0, 0, 1, 2][..],
            &[3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
            &[3, 0, 0, 0, 0, 0, 0, 0, 0x80],
            &[3, 0, 0, 0, 0, 0, 0, 0xf8, 0x7f],
        ]
        .concat();
        assert_eq!(
            run(&result),
            [&[0][..], &[0; 8], &display, &ready_bytes(), &[0; 44]].concat()
        );
    }

    #[test]
    fn a_run_that_an_error_ended_holds_its_last_beat_its_diagnostic_and_its_condition() {
        let last = Beat {
            parts: vec![StoryPart::Text {
                text: b"Hi."[..].into(),
            }],
            tags: Vec::new(),
            display: Vec::new(),
        };
        let result = RunResult {
            stop: Stop::Ended {
                ending: Some(Ending::Error),
                last: Some(last),
                address: None,
                tunnel_return: true,
            },
            standing: ready(),
            steps: 9,
            diagnostics: vec![
                Diagnostic {
                    severity: Severity::Warning,
                    message: "Hm.".to_owned(),
                    address: None,
                },
                Diagnostic {
                    severity: Severity::Error,
                    message: "No.".to_owned(),
                    address: Some(at()),
                },
            ],
            conditions: vec![ConditionTaken {
                site: at(),
                value: false,
            }],
            beat_addresses: vec![at()],
            draws: 0,
            ambient_reads: 0,
            breaks: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
        };

        let last = [
            1, 1, 0, 0, 0, 0, 3, 0, 0, 0, b'H', b'i', b'.', 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        let diagnostics = [
            &[2, 0, 0, 0, 1, 3, 0, 0, 0, b'H', b'm', b'.', 0][..],
            &[0, 3, 0, 0, 0, b'N', b'o', b'.', 1],
            &AT,
        ]
        .concat();
        let conditions = [&[1, 0, 0, 0][..], &AT, &[0]].concat();
        let addresses = [&[1, 0, 0, 0][..], &AT].concat();
        assert_eq!(
            run(&result),
            [
                &[3, 3][..],
                &last,
                &[0, 1],
                &ready_bytes(),
                &[9, 0, 0, 0, 0, 0, 0, 0],
                &diagnostics,
                &conditions,
                &addresses,
                &[0; 24]
            ]
            .concat()
        );
    }

    #[test]
    fn a_run_that_ended_the_story_says_how_and_where() {
        let ended = |ending, address| RunResult {
            stop: Stop::Ended {
                ending,
                last: None,
                address,
                tunnel_return: false,
            },
            standing: ready(),
            steps: 1,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        };
        let rest = [&ready_bytes()[..], &[1, 0, 0, 0, 0, 0, 0, 0], &[0; 36]].concat();

        assert_eq!(
            run(&ended(Some(Ending::Out), Some(at()))),
            [&[3, 2, 0, 1][..], &AT, &[0], &rest].concat()
        );
        assert_eq!(
            run(&ended(Some(Ending::Error), None)),
            [&[3, 3, 0, 0, 0][..], &rest].concat()
        );
        assert_eq!(
            run(&ended(None, None)),
            [&[3, 0, 0, 0, 0][..], &rest].concat()
        );
    }

    #[test]
    fn a_call_is_what_it_returned_or_why_it_returned_nothing_and_what_it_raised() {
        let raised = |severity| Diagnostic {
            severity,
            message: "No.".to_owned(),
            address: None,
        };
        let returned = Called {
            values: vec![SurfaceValue::Bool(true)],
            diagnostics: vec![raised(Severity::Warning)],
            conditions: Vec::new(),
            draws: 1,
            ambient_reads: 2,
        };
        let failed = CallError::Raised {
            diagnostics: vec![raised(Severity::Error)],
            conditions: Vec::new(),
            draws: 1,
            ambient_reads: 2,
        };
        let record = |severity: u8| {
            [
                &[1, 0, 0, 0, severity, 3, 0, 0, 0, b'N', b'o', b'.', 0][..],
                &[0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0],
            ]
            .concat()
        };

        assert_eq!(
            called(&Ok(returned)),
            [&[1, 1, 0, 0, 0, 2][..], &record(1)].concat()
        );
        assert_eq!(called(&Err(failed)), [&[0, 2][..], &record(0)].concat());
        assert_eq!(called(&Err(CallError::UnknownFunction)), [0, 0]);
        assert_eq!(called(&Err(CallError::Paused)), [0, 1]);
    }

    #[test]
    fn a_tracked_call_is_a_call_s_answer_with_references_and_what_it_read() {
        let table = TableRefId::from_bits(7).unwrap();
        let reads = Deps {
            globals: vec![b"hp"[..].into()],
            tables: vec![table],
        };
        let raised = TrackedError {
            reads: reads.clone(),
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            draws: 1,
            ambient_reads: 2,
        };
        let returned = TrackedCall {
            values: vec![ValueRef::Table(table)],
            reads: reads.clone(),
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            draws: 1,
            ambient_reads: 2,
        };
        let written = TrackedText {
            text: b"hi"[..].into(),
            reads: reads.clone(),
            draws: 1,
            ambient_reads: 2,
            ..TrackedText::default()
        };
        let id = [7, 0, 0, 0, 0, 0, 0, 0];
        let read = [&[1, 0, 0, 0, 2, 0, 0, 0, b'h', b'p', 1, 0, 0, 0][..], &id].concat();
        let rest = [&read[..], &[0; 8], &[1, 0, 0, 0, 2, 0, 0, 0]].concat();

        assert_eq!(changes(&reads), read);
        assert_eq!(
            tracked_call(&Ok(returned)),
            [&[1, 1, 0, 0, 0, 2][..], &id, &rest].concat()
        );
        assert_eq!(
            tracked_text(&Ok(written)),
            [&[1, 2, 0, 0, 0, b'h', b'i'][..], &rest].concat()
        );
        let failed = [&[0, 2][..], &rest].concat();
        assert_eq!(
            tracked_call(&Err(TrackedCallError::Raised(raised.clone()))),
            failed
        );
        assert_eq!(tracked_text(&Err(TrackedTextError::Raised(raised))), failed);
        assert_eq!(
            tracked_call(&Err(TrackedCallError::UnknownFunction)),
            [0, 0]
        );
        assert_eq!(tracked_call(&Err(TrackedCallError::Paused)), [0, 1]);
        assert_eq!(tracked_text(&Err(TrackedTextError::Paused)), [0, 1]);
        assert_eq!(
            tracked_call(&Err(TrackedCallError::StaleArgument { index: 2 })),
            [0, 3, 2, 0, 0, 0]
        );
        assert_eq!(
            tracked_text(&Err(TrackedTextError::StaleArgument)),
            [0, 3, 0, 0, 0, 0]
        );
    }

    #[test]
    fn a_write_from_outside_is_done_or_the_kind_of_what_refused_it() {
        assert_eq!(assigned_global(Ok(())), [1]);
        assert_eq!(assigned_global(Err(SetGlobalError::UnknownGlobal)), [0, 0]);
        assert_eq!(assigned_global(Err(SetGlobalError::Constant)), [0, 1]);
        assert_eq!(written_entry(Ok(())), [1]);
        let refused = [
            SetEntryError::StaleTable,
            SetEntryError::Frozen,
            SetEntryError::NanKey,
            SetEntryError::TooLarge,
            SetEntryError::OutOfMemory,
        ];
        for (error, kind) in refused.into_iter().zip(0..) {
            assert_eq!(written_entry(Err(error)), [0, kind]);
        }
    }

    #[test]
    fn a_global_is_its_value_or_none() {
        assert_eq!(global(&Ok(SurfaceValue::Nil)), [1, 0]);
        assert_eq!(global(&Err(GlobalError::UnknownGlobal)), [0]);
    }

    #[test]
    fn a_run_that_shows_a_menu_is_its_site_its_caption_and_its_choices() {
        let words = |text: &[u8]| StoryPart::Text { text: text.into() };
        let shown = |site, caption| RunResult {
            stop: Stop::Choices {
                menu: Menu {
                    site,
                    caption,
                    choices: vec![
                        Choice {
                            address: at(),
                            parts: vec![words(b"Go")],
                            tags: vec![b"t"[..].into()],
                        },
                        Choice {
                            address: at(),
                            parts: Vec::new(),
                            tags: Vec::new(),
                        },
                    ],
                },
            },
            standing: Standing {
                status: Status::Choosing,
                ..ready()
            },
            steps: 0,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        };
        let caption = Beat {
            parts: vec![words(b"?")],
            tags: Vec::new(),
            display: Vec::new(),
        };

        let caption_bytes = [1, 1, 0, 0, 0, 0, 1, 0, 0, 0, b'?', 0, 0, 0, 0, 0, 0, 0, 0];
        let choices = [
            &[2, 0, 0, 0][..],
            &AT,
            &[1, 0, 0, 0, 0, 2, 0, 0, 0, b'G', b'o'],
            &[1, 0, 0, 0, 1, 0, 0, 0, b't'],
            &AT,
            &[0; 8],
        ]
        .concat();
        let rest = [&[3, 0, 1][..], &AT, &[0, 0, 1, 0, 0, 0], &[0; 44]].concat();
        assert_eq!(
            run(&shown(Some(at()), Some(caption))),
            [&[1, 1][..], &AT, &caption_bytes, &choices, &rest].concat()
        );
        assert_eq!(
            run(&shown(None, None)),
            [&[1, 0, 0][..], &choices, &rest].concat()
        );
        let mut taken = shown(None, None);
        if let Stop::Choices { menu } = taken.stop {
            taken.stop = Stop::Chose { menu, index: 1 };
        }
        assert_eq!(
            run(&taken),
            [&[2, 0, 0][..], &choices, &[1, 0, 0, 0], &rest].concat()
        );
    }

    #[test]
    fn a_run_that_a_limit_stopped_is_the_limit_s_kind_and_a_paused_standing() {
        let paused = Standing {
            status: Status::Paused,
            ..ready()
        };
        let stopped_by = |stop| RunResult {
            stop,
            standing: paused,
            steps: 5,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            executed: Vec::new(),
            instruction_starts: InstructionStarts::default(),
            breaks: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        };
        let paused_bytes = [&[2, 0, 1][..], &AT, &[0, 0, 1, 0, 0, 0]].concat();
        let rest = [&paused_bytes[..], &[5, 0, 0, 0, 0, 0, 0, 0], &[0; 36]].concat();

        assert_eq!(standing(&paused), paused_bytes);
        assert_eq!(
            run(&stopped_by(Stop::StepLimit)),
            [&[4][..], &rest].concat()
        );
        assert_eq!(
            run(&stopped_by(Stop::DepthLimit)),
            [&[5][..], &rest].concat()
        );
        let decision = |value, raised: &[Address]| Stop::Decision {
            site: at(),
            value,
            raised: raised.to_vec(),
        };
        assert_eq!(
            run(&stopped_by(decision(Some(true), &[at()]))),
            [&[7][..], &AT, &[1, 1, 1, 0, 0, 0], &AT, &rest].concat()
        );
        assert_eq!(
            run(&stopped_by(decision(None, &[]))),
            [&[7][..], &AT, &[0, 0, 0, 0, 0], &rest].concat()
        );
        let scene = "shop".to_owned();
        assert_eq!(
            run(&stopped_by(Stop::Left { scene })),
            [&[8, 4, 0, 0, 0][..], b"shop", &rest].concat()
        );
    }

    #[test]
    fn the_cursors_are_how_many_verdicts_were_taken_in_all_and_at_each_site() {
        let taken = DecisionCursors {
            taken: 5,
            conditions: vec![SiteCursor {
                site: at(),
                taken: 2,
            }],
            choices: vec![
                SiteCursor {
                    site: None,
                    taken: 1,
                },
                SiteCursor {
                    site: Some(at()),
                    taken: 2,
                },
            ],
        };

        let written = [
            &[5, 0, 0, 0, 1, 0, 0, 0][..],
            &AT,
            &[2, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 1],
            &AT,
            &[2, 0, 0, 0],
        ];
        assert_eq!(cursors(&taken), written.concat());
        assert_eq!(cursors(&DecisionCursors::default()), [0; 12]);
    }

    #[test]
    fn a_write_summary_is_its_fields_in_order() {
        let summary = WriteSummary {
            globals: vec![b"gold"[..].into()],
            tables: vec![TableRefId::from_bits(7).unwrap()],
            captures: 3,
            visits: vec![2, 0],
            calls: 9,
            random: true,
        };

        let written = [
            &[1, 0, 0, 0, 4, 0, 0, 0][..],
            b"gold",
            &[1, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0],
            &[3, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0],
            &[9, 0, 0, 0, 0, 0, 0, 0, 1],
        ];
        assert_eq!(write_summary(&summary), written.concat());
        assert_eq!(write_summary(&WriteSummary::default()), [0; 25]);
    }

    #[test]
    fn the_variables_are_a_list_of_names_and_references_each_by_its_kind() {
        let variable = |name: &[u8], value| Variable {
            name: name.into(),
            value,
        };
        let part = StoryPart::Text {
            text: b"hi"[..].into(),
        };
        let held = [
            variable(b"a", ValueRef::Scalar(Scalar::Number(1.0))),
            variable(b"b", ValueRef::Scalar(Scalar::String(b"x"[..].into()))),
            variable(b"c", ValueRef::Text(vec![part])),
            variable(b"d", ValueRef::Table(TableRefId::from_bits(7).unwrap())),
            variable(b"e", ValueRef::Function(FunctionId::from_bits(9).unwrap())),
            variable(b"f", ValueRef::Scalar(Scalar::Nil)),
            variable(b"g", ValueRef::Scalar(Scalar::Bool(true))),
        ];

        let written = [
            &[7, 0, 0, 0][..],
            &[1, 0, 0, 0, b'a', 0, 3, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f],
            &[1, 0, 0, 0, b'b', 0, 4, 1, 0, 0, 0, b'x'],
            &[1, 0, 0, 0, b'c', 1, 1, 0, 0, 0, 0, 2, 0, 0, 0, b'h', b'i'],
            &[1, 0, 0, 0, b'd', 2, 7, 0, 0, 0, 0, 0, 0, 0],
            &[1, 0, 0, 0, b'e', 3, 9, 0, 0, 0, 0, 0, 0, 0],
            &[1, 0, 0, 0, b'f', 0, 0],
            &[1, 0, 0, 0, b'g', 0, 2],
        ];
        let written = [&[1][..], &written.concat()].concat();
        assert_eq!(variables(Some(&held)), written);
        assert_eq!(variables(Some(&[])), [1, 0, 0, 0, 0]);
        assert_eq!(variables(None), [0]);
    }

    #[test]
    fn a_thread_is_its_number_and_a_frame_its_kind_its_names_and_its_place() {
        let thread = |id, current| ThreadInfo { id, current };
        let frame = |kind, address| CallFrame {
            kind,
            name: "f".to_owned(),
            scope: "a.f".to_owned(),
            address,
        };
        let held = [
            frame(CallKind::Tunnel, None),
            frame(CallKind::Function, Some(at())),
            frame(CallKind::Call, None),
        ];
        let names = [&text("f")[..], &text("a.f")].concat();

        assert_eq!(
            threads(&[thread(0, false), thread(3, true)]),
            [2, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 1]
        );
        assert_eq!(
            frames(Some(&held)),
            [
                &[1, 3, 0, 0, 0, 1][..],
                &names,
                &[0, 0],
                &names,
                &[1],
                &AT,
                &[2],
                &names,
                &[0],
            ]
            .concat()
        );
        assert_eq!(frames(None), [0]);
        assert_eq!(function_name(Some("f")), [&[1][..], &text("f")].concat());
        assert_eq!(function_name(None), [0]);
    }

    #[test]
    fn an_assigned_variable_is_the_flag_or_why_it_was_not_assigned() {
        assert_eq!(assigned_variable(Ok(())), [1]);
        let failures = [
            SetVariableError::NoSuchFrame,
            SetVariableError::UnknownVariable,
            SetVariableError::Constant,
            SetVariableError::BoundElsewhere,
        ];
        for (kind, failure) in (0..).zip(failures) {
            assert_eq!(assigned_variable(Err(failure)), [0, kind]);
        }
    }

    #[test]
    fn a_run_that_hit_something_says_what_and_where_its_instructions_begin() {
        let hit = RunResult {
            stop: Stop::Breakpoint,
            standing: ready(),
            steps: 1,
            diagnostics: Vec::new(),
            conditions: Vec::new(),
            beat_addresses: Vec::new(),
            draws: 0,
            ambient_reads: 0,
            breaks: vec![Break::Address(at()), Break::Write { watch: 2 }],
            executed: vec![at()],
            instruction_starts: InstructionStarts {
                executed: vec![0],
                diagnostics: vec![1],
            },
        };

        let breaks = [&[2, 0, 0, 0, 0][..], &AT, &[1, 2, 0, 0, 0]].concat();
        let executed = [&[1, 0, 0, 0][..], &AT].concat();
        let starts = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
        assert_eq!(
            run(&hit),
            [
                &[6][..],
                &ready_bytes(),
                &[1, 0, 0, 0, 0, 0, 0, 0],
                &[0; 20],
                &breaks,
                &executed,
                &starts,
            ]
            .concat()
        );
    }

    #[test]
    fn the_warnings_before_a_printed_line_are_a_list_of_diagnostics() {
        let warning = Diagnostic {
            severity: Severity::Warning,
            message: "Mind.".to_owned(),
            address: Some(at()),
        };

        assert_eq!(diagnostics(&[]), [0; 4]);
        assert_eq!(
            diagnostics(&[warning]),
            [&[1, 0, 0, 0, 1, 5, 0, 0, 0][..], b"Mind.", &[1], &AT].concat()
        );
    }
}
