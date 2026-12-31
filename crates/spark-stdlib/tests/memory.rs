//! What a script reads when it grows a string or story text past what the machine holds: Luau's `not enough memory`, which `pcall` catches.
//!
//! The machine here is this test's own allocator, which refuses each allocation of more than [`MOST`] bytes while a story runs, as a real one refuses what it does not have. An allocation that the VM cannot do without would end the whole test process.

#![cfg(test)]

extern crate alloc;

use alloc::sync::Arc;
use core::alloc::{GlobalAlloc, Layout};
use core::cell::Cell;
use core::ptr;
use std::alloc::System;

use spark_corpus::{ChoiceMark, Code, CorpusHost, Function, Packed, Statement};
use spark_program::{CaptureForm, IntrinsicOp, Program};
use spark_vm::value::SurfaceValue;
use spark_vm::{
    Ending, History, Placement, RunOptions, SnapshotKind, Status, Stop, StoryPart, Vm, VmOptions,
};

/// The most bytes one allocation has while a story runs.
const MOST: usize = 1 << 20;

/// How often a script doubles what it holds, which is more often than the machine has room for.
const DOUBLINGS: usize = 24;

thread_local! {
    static IS_SCARCE: Cell<bool> = const { Cell::new(false) };
}

/// An allocator that refuses what a small machine does not hold.
struct Scarce;

impl Scarce {
    fn refuses(size: usize) -> bool {
        size > MOST && IS_SCARCE.get()
    }
}

// SAFETY: each block comes from `System` and goes back to it with the layout it was given for, and a refusal is the null pointer that the trait lets an allocator answer with.
unsafe impl GlobalAlloc for Scarce {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if Self::refuses(layout.size()) {
            return ptr::null_mut();
        }
        // SAFETY: the caller holds `layout` to what `GlobalAlloc::alloc` asks of it.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        // SAFETY: the caller gives back a block that `alloc` or `realloc` above took from `System` for `layout`.
        unsafe { System.dealloc(block, layout) }
    }

    unsafe fn realloc(&self, block: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        if Self::refuses(size) {
            return ptr::null_mut();
        }
        // SAFETY: the block is one of `System`'s for `layout`, and the caller holds `size` to what `GlobalAlloc::realloc` asks of it.
        unsafe { System.realloc(block, layout, size) }
    }
}

#[global_allocator]
static MACHINE: Scarce = Scarce;

/// What `run` gives while the machine is short of memory.
fn while_scarce<T>(run: impl FnOnce() -> T) -> T {
    IS_SCARCE.set(true);
    let done = run();
    IS_SCARCE.set(false);
    done
}

fn vm(story: &Packed) -> Vm<CorpusHost> {
    let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
    let library = Arc::new(spark_stdlib::library());
    let made = Vm::new(program, library, CorpusHost::new(), VmOptions::default());
    made.unwrap().0
}

/// The code that gives `s` the value `first`, and then again and again the value that `again` pushes.
fn growth(first: Code, again: &[Code]) -> Vec<Code> {
    let mut code = vec![first, Code::set("s")];
    for _ in 0..DOUBLINGS {
        code.extend_from_slice(again);
        code.push(Code::set("s"));
    }
    code
}

/// The code that gives `s` a string of `count` times the byte `byte`.
fn repeated(byte: u8, count: usize) -> Vec<Code> {
    vec![
        Code::Str(vec![byte]),
        Code::Int(i32::try_from(count).unwrap()),
        Code::call_std("string.rep", 2),
        Code::set("s"),
    ]
}

/// What `pcall` returns for a function that runs `code`.
fn caught(code: &[Code]) -> Vec<SurfaceValue> {
    let mut story = Packed::new();
    story.function(Function::named("grows").body(&[code, &[Code::Nil, Code::Return]].concat()));
    story.function(Function::named("main").body(&[
        Code::get("grows"),
        Code::call_std("pcall", 1),
        Code::Return,
    ]));
    let mut vm = vm(&story);
    while_scarce(|| vm.call("main", &[])).unwrap().values
}

fn refused() -> Vec<SurfaceValue> {
    let message = SurfaceValue::String(b"not enough memory"[..].into());
    vec![SurfaceValue::Bool(false), message]
}

fn s() -> Code {
    Code::get("s")
}

#[test]
fn joining_strings_past_what_the_machine_holds_raises_an_error_that_a_script_catches() {
    let joined = [s(), s(), Code::Intrinsic(IntrinsicOp::Concat)];

    assert_eq!(caught(&growth(Code::str("x"), &joined)), refused());
}

#[test]
fn joining_story_text_past_what_the_machine_holds_raises_the_same_error() {
    let joined = [s(), s(), Code::Intrinsic(IntrinsicOp::Concat)];

    let grown = growth(Code::StoryText(b"x".to_vec()), &joined);
    assert_eq!(caught(&grown), refused());
}

#[test]
fn a_string_or_story_text_that_values_are_written_into_raises_the_same_error() {
    for form in [CaptureForm::String, CaptureForm::StoryText] {
        let written = [
            Code::BeginString,
            s(),
            Code::Out,
            s(),
            Code::Out,
            Code::EndString(form),
        ];

        assert_eq!(caught(&growth(Code::str("x"), &written)), refused());
    }
}

#[test]
fn a_library_function_that_makes_a_string_raises_the_same_error() {
    let repeated = [s(), Code::Int(2), Code::call_std("string.rep", 2)];
    let listed = [
        Code::Int(1),
        s(),
        Code::Int(2),
        s(),
        Code::MakeTable { pairs: 2 },
        Code::call_std("table.concat", 1),
    ];
    let formatted = [
        Code::str("%s%s"),
        s(),
        s(),
        Code::call_std("string.format", 3),
    ];

    for again in [&repeated[..], &listed, &formatted] {
        assert_eq!(caught(&growth(Code::str("x"), again)), refused());
    }
}

#[test]
fn story_text_that_writes_a_string_longer_than_it_is_raises_the_same_error() {
    let backslash = 92;
    let escaped = repeated(backslash, MOST / 4 * 3);
    let joined = [
        Code::StoryText(b"x".to_vec()),
        s(),
        Code::Intrinsic(IntrinsicOp::Concat),
        Code::Pop,
    ];
    let displayed = [
        Code::str("text"),
        s(),
        Code::MakeTable { pairs: 1 },
        Code::run_std("display", 1),
    ];

    for shows in [&joined[..], &displayed] {
        assert_eq!(caught(&[&escaped[..], shows].concat()), refused());
    }
}

#[test]
fn a_printed_line_or_a_warning_that_reads_longer_than_it_is_raises_the_same_error() {
    for name in ["print", "warn"] {
        let says = [s(), Code::run_std(name, 1)];

        let code = [&repeated(0xff, MOST / 2)[..], &says].concat();
        assert_eq!(caught(&code), refused(), "{name}");
    }
}

#[test]
fn a_display_that_is_refused_leaves_the_line_as_it_was() {
    let backslash = 92;
    let long = MOST / 4 * 3;
    let tagged = [Code::Int(1), Code::str("tag"), Code::MakeTable { pairs: 1 }];
    let mut code = repeated(backslash, long);
    code.extend([Code::get("display"), Code::str("text"), s()]);
    code.push(Code::str("tags"));
    code.extend(tagged);
    code.extend([
        Code::MakeTable { pairs: 2 },
        Code::call_std("pcall", 2),
        Code::Pop,
        Code::text("Hi."),
        Code::Newline,
        Code::Done,
    ]);
    let mut story = Packed::new();
    story.scene(&[Statement::new(&code)]);
    let mut vm = vm(&story);

    let ran = while_scarce(|| vm.run(&RunOptions::default()));

    let Stop::Beat { beat } = ran.stop else {
        panic!("{ran:?}");
    };
    let text = b"Hi.\n"[..].into();
    assert_eq!(beat.parts, [StoryPart::Text { text }]);
    assert!(beat.tags.is_empty() && beat.display.is_empty());
}

#[test]
fn a_line_that_shows_more_than_the_machine_holds_ends_the_story_with_the_error() {
    let mut code = repeated(b'x', MOST / 2);
    for _ in 0..3 {
        code.extend([s(), Code::Out]);
    }
    code.extend([Code::Newline, Code::Done]);
    let mut story = Packed::new();
    story.scene(&[Statement::new(&code)]);
    let mut vm = vm(&story);

    let ran = while_scarce(|| vm.run(&RunOptions::default()));

    let messages: Vec<&str> = ran.diagnostics.iter().map(|each| &*each.message).collect();
    assert_eq!(messages, ["not enough memory"]);
    assert!(matches!(
        ran.stop,
        Stop::Ended {
            ending: Some(Ending::Error),
            last: None,
            ..
        }
    ));
    assert!(matches!(
        vm.run(&RunOptions::default()).stop,
        Stop::Ended { ending: None, .. }
    ));
}

#[test]
fn a_menu_that_cannot_be_shown_again_leaves_the_snapshot_the_story_was_at() {
    let mut code = repeated(b'x', MOST / 2);
    for _ in 0..3 {
        code.extend([s(), Code::Out]);
    }
    code.extend([
        Code::BeginString,
        Code::text("Only"),
        Code::EndString(CaptureForm::StoryText),
        Code::Choice {
            to: 15,
            form: vec![ChoiceMark::Start],
        },
        Code::Done,
        Code::Newline,
        Code::Done,
    ]);
    let mut story = Packed::new();
    story.scene(&[Statement::new(&code)]);

    for history in [History::Record, History::Skip] {
        for goes_back in [false, true] {
            let mut options = RunOptions::default();
            options.history = history;
            let mut vm = vm(&story);
            assert!(matches!(vm.run(&options).stop, Stop::Choices { .. }));
            let menu = vm.capture(SnapshotKind::Delta);
            let begins = vm.capture_beat(SnapshotKind::Delta);
            if goes_back {
                vm.restore(menu, Placement::Translated).unwrap();
            }

            let ran = while_scarce(|| vm.run(&options));

            assert!(matches!(
                ran.stop,
                Stop::Ended {
                    ending: Some(Ending::Error),
                    ..
                }
            ));
            let stopped = vm.capture_beat(SnapshotKind::Delta);
            assert!(stopped != menu && stopped != begins);
            let is_recorded = vm.history().iter().any(|each| each.snapshot == stopped);
            assert_eq!(is_recorded, history == History::Record);
            vm.restore(menu, Placement::Translated).unwrap();
            assert_eq!(vm.standing().status, Status::Choosing);
            vm.restore(stopped, Placement::Translated).unwrap();
            assert_eq!(vm.standing().status, Status::Stopped);
        }
    }
}
