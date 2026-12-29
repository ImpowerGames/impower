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
//! | declared | list of declaration diagnostics, list of conditions |
//! | standing | status (0 stopped, 1 ready, 2 paused), untouched as a flag, at, previous and rests after as optional addresses, call depth as a `u32` |
//! | run | stop, standing, steps as a `u64`, list of diagnostics, list of conditions, draws and ambient reads as `u32`s |
//! | stop | kind 0 for a beat, then the beat; kind 3 for ended, then ending (0 none, 2 out, 3 error), last as an optional beat, address as an optional address, tunnel return as a flag; or kind 4 for a step limit and 5 for a depth limit, each with nothing after |
//! | beat | list of parts, list of tags as bytes, list of values |
//! | part | kind 0 for text, then the text as bytes |
//! | value | kind 0 for nil, 1 for false and 2 for true, each with nothing after; kind 3 for a number, then the eight bytes of its double, where every NaN is the one quiet NaN; kind 4 for a string, then its bytes; kind 5 for a list, then a list of values; kind 6 for a map, then a list of entries, each a key as bytes and a value |
//! | diagnostic | severity (0 error), message as bytes, address as an optional address |
//! | declaration diagnostic | a diagnostic, then declaration as an address and global as a `u32` |
//! | condition | site as an address, value as a flag |
//!
//! A status, a stop's kind and an ending are numbered in the order `docs/engine/vm-surface.md` lists them, and a value's kind as the packed program numbers the kinds of a value.

use alloc::vec::Vec;

use spark_vm::{
    Beat, ConditionTaken, DeclarationDiagnostic, Declared, Diagnostic, Ending, RunResult, Severity,
    Standing, Status, Stop, StoryPart, SurfaceValue,
};

use crate::failure::ProgramFailure;
use crate::writer::Writer;

/// The wire form of what making a VM returned: what its declarations raised, or why no VM was made.
#[must_use]
pub fn made(made: Result<&Declared, &ProgramFailure>) -> Vec<u8> {
    let mut writer = Writer::default();
    writer.flag(made.is_ok());
    match made {
        Ok(made) => write_declared(&mut writer, made),
        Err(ProgramFailure::Malformed { message }) => {
            writer.u8(0);
            writer.bytes(message.as_bytes());
        }
        Err(ProgramFailure::UnknownFunction { name, message }) => {
            writer.u8(1);
            writer.bytes(message.as_bytes());
            writer.bytes(name.as_bytes());
        }
    }
    writer.finish()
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

/// The wire form of what a run did.
#[must_use]
pub fn run(run: &RunResult) -> Vec<u8> {
    let mut writer = Writer::default();
    write_stop(&mut writer, &run.stop);
    write_standing(&mut writer, &run.standing);
    writer.u64(run.steps);
    writer.list(&run.diagnostics, write_diagnostic);
    writer.list(&run.conditions, write_condition);
    writer.u32(run.draws);
    writer.u32(run.ambient_reads);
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
        Stop::Ended {
            ending,
            last,
            address,
            tunnel_return,
        } => {
            writer.u8(3);
            writer.u8(match ending {
                None => 0,
                Some(Ending::Out) => 2,
                Some(Ending::Error) => 3,
            });
            writer.option(last.as_ref(), write_beat);
            writer.option(*address, Writer::address);
            writer.flag(*tunnel_return);
        }
        Stop::StepLimit => writer.u8(4),
        Stop::DepthLimit => writer.u8(5),
    }
}

fn write_beat(writer: &mut Writer, beat: &Beat) {
    writer.list(&beat.parts, |writer, part| {
        let StoryPart::Text { text } = part;
        writer.u8(0);
        writer.bytes(text);
    });
    writer.list(&beat.tags, |writer, tag| writer.bytes(tag));
    writer.list(&beat.display, write_value);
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

fn write_diagnostic(writer: &mut Writer, diagnostic: &Diagnostic) {
    writer.u8(match diagnostic.severity {
        Severity::Error => 0,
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
    use alloc::vec;
    use alloc::vec::Vec;

    use spark_program::{Address, ChunkId};
    use spark_vm::{
        Beat, ConditionTaken, DeclarationDiagnostic, Declared, Diagnostic, Ending, RunResult,
        Severity, Standing, Status, Stop, StoryPart, SurfaceValue,
    };

    use super::{declared, made, run, standing};
    use crate::failure::ProgramFailure;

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
            &[0; 8],
            &[2, 0, 0, 0, 3, 0, 0, 0],
        ]
        .concat();
        assert_eq!(
            run(&result),
            [&[0][..], &parts, &tags, &display, &ready_bytes(), &rest].concat()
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
            [&[0][..], &[0; 8], &display, &ready_bytes(), &[0; 24]].concat()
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
            diagnostics: vec![Diagnostic {
                severity: Severity::Error,
                message: "No.".to_owned(),
                address: Some(at()),
            }],
            conditions: vec![ConditionTaken {
                site: at(),
                value: false,
            }],
            draws: 0,
            ambient_reads: 0,
        };

        let last = [
            1, 1, 0, 0, 0, 0, 3, 0, 0, 0, b'H', b'i', b'.', 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        let diagnostics = [&[1, 0, 0, 0, 0, 3, 0, 0, 0, b'N', b'o', b'.', 1][..], &AT].concat();
        let conditions = [&[1, 0, 0, 0][..], &AT, &[0]].concat();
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
                &[0; 8]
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
            draws: 0,
            ambient_reads: 0,
        };
        let rest = [&ready_bytes()[..], &[1, 0, 0, 0, 0, 0, 0, 0], &[0; 16]].concat();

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
            draws: 0,
            ambient_reads: 0,
        };
        let paused_bytes = [&[2, 0, 1][..], &AT, &[0, 0, 1, 0, 0, 0]].concat();
        let rest = [&paused_bytes[..], &[5, 0, 0, 0, 0, 0, 0, 0], &[0; 16]].concat();

        assert_eq!(standing(&paused), paused_bytes);
        assert_eq!(
            run(&stopped_by(Stop::StepLimit)),
            [&[4][..], &rest].concat()
        );
        assert_eq!(
            run(&stopped_by(Stop::DepthLimit)),
            [&[5][..], &rest].concat()
        );
    }
}
