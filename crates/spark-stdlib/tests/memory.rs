//! What a script reads when it grows a string or story text past what the machine holds: Luau's `not enough memory`, which `pcall` catches.
//!
//! The machine here is this test's own allocator, which refuses each allocation of more than [`MOST`] bytes while a story runs, or one of the large ones alone, as a real one refuses what it does not have. An allocation that the VM cannot do without would end the whole test process.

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
    Ending, History, LoadError, Placement, RunOptions, Save, SaveAtError, SaveHistory,
    SaveReadError, SnapshotId, SnapshotKind, Status, Stop, StoryPart, Vm, VmOptions,
    WriteSaveError,
};

/// The most bytes one allocation has while a story runs.
const MOST: usize = 1 << 20;

/// How often a script doubles what it holds, which is more often than the machine has room for.
const DOUBLINGS: usize = 24;

/// The fewest bytes of an allocation that [`while_one_is_refused`] counts.
const LARGE: usize = 1 << 16;

thread_local! {
    static IS_SCARCE: Cell<bool> = const { Cell::new(false) };
    /// How many large allocations are left before one is refused.
    static LEFT: Cell<Option<usize>> = const { Cell::new(None) };
}

/// An allocator that refuses what a small machine does not hold.
struct Scarce;

impl Scarce {
    fn refuses(size: usize) -> bool {
        if size >= LARGE
            && let Some(left) = LEFT.get()
        {
            LEFT.set(left.checked_sub(1));
            return left == 0;
        }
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

/// What `run` gives where the machine refuses one large allocation, the one after `passed` others.
fn while_one_is_refused<T>(passed: usize, run: impl FnOnce() -> T) -> T {
    LEFT.set(Some(passed));
    let done = run();
    LEFT.set(None);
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
fn story_text_that_there_is_no_memory_to_read_as_a_key_raises_the_same_error() {
    let text = [
        &repeated(b'x', 2 * LARGE)[..],
        &[
            Code::StoryText(b"y".to_vec()),
            s(),
            Code::Intrinsic(IntrinsicOp::Concat),
        ],
    ]
    .concat();
    let keyed = [&[Code::MakeTable { pairs: 0 }][..], &text, &[Code::Index]].concat();
    let refusals = |code: &[Code]| {
        let mut passed = 0;
        while while_one_is_refused(passed, || caught(code)) == refused() {
            passed += 1;
        }
        passed
    };

    assert!(refusals(&keyed) > refusals(&text));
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

/// A story that writes a line and shows two menus, one after the other, whose captions a machine that is short of memory cannot show.
fn story_of_menus() -> Packed {
    let mut menu = Vec::new();
    for _ in 0..3 {
        menu.extend([s(), Code::Out]);
    }
    menu.extend([
        Code::BeginString,
        Code::text("Only"),
        Code::EndString(CaptureForm::StoryText),
        Code::Choice {
            to: 11,
            form: vec![ChoiceMark::Start],
        },
        Code::Done,
        Code::text("Taken."),
        Code::Newline,
    ]);
    let line = [Code::text("Before."), Code::Newline];
    let begins = [&repeated(b'x', MOST / 2)[..], &line].concat();
    let mut story = Packed::new();
    story.scene(&[
        Statement::new(&begins),
        Statement::new(&menu),
        Statement::new(&menu),
    ]);
    story
}

fn options(history: History) -> RunOptions<'static> {
    let mut options = RunOptions::default();
    options.history = history;
    options
}

/// Runs the story over one line and to the menu after it.
fn to_a_menu(vm: &mut Vm<CorpusHost>, history: History) -> SnapshotId {
    vm.run(&options(history));
    let ran = vm.run(&options(history));
    assert!(matches!(ran.stop, Stop::Choices { .. }));
    vm.capture(SnapshotKind::Delta)
}

fn reached(vm: &mut Vm<CorpusHost>) {
    to_a_menu(vm, History::Record);
}

fn gone_back_to(vm: &mut Vm<CorpusHost>) {
    let menu = to_a_menu(vm, History::Record);
    vm.restore(menu, Placement::Translated).unwrap();
}

fn loaded(vm: &mut Vm<CorpusHost>) {
    let menu = to_a_menu(vm, History::Record);
    vm.load_snapshot(menu).unwrap();
}

fn loaded_and_gone_back_to(vm: &mut Vm<CorpusHost>) {
    loaded(vm);
    let loaded = vm.history()[0].snapshot;
    vm.restore(loaded, Placement::Translated).unwrap();
}

fn reached_without_a_record(vm: &mut Vm<CorpusHost>) {
    vm.run(&options(History::Record));
    let ran = vm.run(&options(History::Skip));
    assert!(matches!(ran.stop, Stop::Choices { .. }));
}

fn reached_without_a_record_after_a_choice(vm: &mut Vm<CorpusHost>) {
    to_a_menu(vm, History::Record);
    vm.choose(0).unwrap();
    to_a_menu(vm, History::Skip);
}

#[test]
fn a_menu_that_cannot_be_shown_again_stops_the_story_and_leaves_its_history_as_it_was() {
    let ways = [
        reached,
        gone_back_to,
        loaded,
        loaded_and_gone_back_to,
        reached_without_a_record,
        reached_without_a_record_after_a_choice,
    ];

    for (way, stand_at_a_menu) in ways.into_iter().enumerate() {
        for history in [History::Record, History::Skip] {
            let mut vm = vm(&story_of_menus());
            stand_at_a_menu(&mut vm);
            let menu = vm.capture(SnapshotKind::Delta);
            let records = vm.history();

            let ran = while_scarce(|| vm.run(&options(history)));

            assert!(matches!(
                ran.stop,
                Stop::Ended {
                    ending: Some(Ending::Error),
                    ..
                }
            ));
            let stopped = vm.capture_beat(SnapshotKind::Delta);
            assert_eq!(vm.history(), records, "{way}, {history:?}");
            let is_new = stopped != menu && records.iter().all(|each| each.snapshot != stopped);
            assert!(is_new, "{way}, {history:?}");
            vm.restore(menu, Placement::Translated).unwrap();
            assert_eq!(vm.standing().status, Status::Choosing);
            assert_eq!(vm.load_snapshot(stopped), Ok(()), "{way}, {history:?}");
            assert_eq!(vm.standing().status, Status::Stopped);
        }
    }
}

/// A story whose global `s` a call of `grow` gives a string of `size` bytes.
fn story_of_a_string(size: usize) -> Vm<CorpusHost> {
    let mut story = Packed::new();
    let grown = [&repeated(b'x', size)[..], &[Code::Nil, Code::Return]].concat();
    story.function(Function::named("grow").body(&grown));
    story.scene(&[Statement::new(&[Code::text("Before."), Code::Newline])]);
    let mut vm = vm(&story);
    vm.call("grow", &[]).unwrap();
    vm
}

/// The message of a save that the machine has no memory for.
const NO_ROOM: &str = "There is not enough memory to load the save.";

#[test]
fn a_save_longer_than_the_machine_holds_is_refused_and_leaves_the_story_as_it_stood() {
    let mut vm = story_of_a_string(2 * MOST);
    let standing = vm.standing();
    let snapshot = vm.capture(SnapshotKind::Delta);

    let written = while_scarce(|| vm.to_save(""));
    let written_at = while_scarce(|| vm.to_save_at(snapshot, "", SaveHistory::Beat));

    assert_eq!(written, Err(WriteSaveError::NoMemory));
    assert_eq!(written_at, Err(SaveAtError::NoMemory));
    let text = vm.to_save("").unwrap();
    let parsed = while_scarce(|| Save::parse(&text));
    assert!(
        matches!(parsed, Err(SaveReadError::Unreadable { message }) if message.contains("not enough memory"))
    );

    let save = Save::parse(&text).unwrap();
    let mut other = story_of_a_string(1);
    let (loaded, checked) = while_scarce(|| (other.load_save(&save), other.check_save(&save)));
    let no_room = LoadError::Unreadable {
        message: NO_ROOM.into(),
    };
    assert_eq!(loaded, Err(no_room.clone()));
    assert_eq!(checked, Err(no_room));
    assert_eq!(other.standing(), standing);
    assert_eq!(
        other.global("s").unwrap(),
        SurfaceValue::String(b"x"[..].into())
    );
    assert!(other.load_save(&save).is_ok());
}

#[test]
fn a_save_whose_table_is_larger_than_the_machine_holds_is_refused_and_leaves_the_story_as_it_stood()
{
    let mut vm = story_of_a_string(1);
    let entries: Vec<String> = (0..100_000)
        .map(|key| format!("\"k{key}\":{key}"))
        .collect();
    let table = format!("\"s\":{{\"objid\":900,\"obj\":{{{}}}}}", entries.join(","));
    let text = vm.to_save("").unwrap().replace("\"s\":\"^x\"", &table);
    let save = Save::parse(&text).unwrap();

    let loaded = while_scarce(|| vm.load_save(&save));

    let no_room = LoadError::Unreadable {
        message: NO_ROOM.into(),
    };
    assert_eq!(loaded, Err(no_room));
    assert_eq!(
        vm.global("s").unwrap(),
        SurfaceValue::String(b"x"[..].into())
    );
    assert!(vm.load_save(&save).is_ok());
    let snapshot = vm.capture(SnapshotKind::Delta);
    let written = while_scarce(|| vm.to_save_at(snapshot, "", SaveHistory::Beat));
    assert_eq!(written, Err(SaveAtError::NoMemory));
}

/// What stands in the place of a part of a save so that one list of it, or of what is made of it, is `length` long.
fn long_lists(length: usize) -> Vec<(&'static str, String)> {
    let many = |item: &str| vec![item; length].join(",");
    let numbered = |item: &dyn Fn(usize) -> String| {
        let items: Vec<String> = (0..length).map(item).collect();
        items.join(",")
    };
    let frame = r#"{"type":0,"start":0,"height":0,"temps":[{}]}"#;
    let place = r#"{"st":{"levels":[{"s":0,"at":0,"flow":"start"}]},"a":"start"}"#;
    let locals = numbered(&|place| format!(r#""x{place}":1"#));
    let captured = numbered(&|place| {
        format!(
            r#"{{"^var":"x{place}","ci":1,"cell":{},"si":0}}"#,
            place + 1
        )
    });
    let variables = numbered(&|place| format!(r#""{place}":{{"^var":"a","ci":0}}"#));
    let function = r#"{"is":"closure","obj":{"__closure_fn":{"^symsave":"{\"n\":\"start\"}"},"__closure_upvals":{"obj":{VARIABLES}},"__closure_user_arity":0}}"#;
    let function = function.replace("VARIABLES", &variables);
    let stacks = [
        many("1"),
        many(r#"{"obj":{}}"#),
        many(r#"{"^var":"x","ci":1}"#),
        many(r#"{"tuple":[1]}"#),
        many(r#"{"is":"userdata","obj":{}}"#),
        many(r##"{"^runs":"[{\"kind\":\"text\",\"text\":\"x\"}]"}"##),
        numbered(&|place| format!(r#""^text {place}""#)),
        numbered(&|place| format!(r#"{{"objid":{},"obj":{{}}}}"#, place + 100)),
        function,
    ];
    let stacks = stacks.map(|values| (r#""evalStack":[]"#, format!(r#""evalStack":[{values}]"#)));
    let mut long = Vec::from(stacks);
    long.extend([
        (
            r#""decisions":[]"#,
            format!(r#""decisions":[{}]"#, many(place)),
        ),
        (
            r#""output":[]"#,
            format!(r#""output":[{}]"#, many(r#""^x""#)),
        ),
        (r#""frames":["#, format!(r#""frames":[{},"#, many(frame))),
        (r#""temps":[{}"#, format!(r#""temps":[{{{locals}}}"#)),
        (
            r#""temps":[{}"#,
            format!(r#""upvalues":[{captured}],"temps":[{{{locals}}}"#),
        ),
        (r#""temps":["#, format!(r#""temps":[{},"#, many("{}"))),
        (
            r#""listings":["#,
            format!(r#""listings":[{},"#, many(r#"{"n":1,"windows":[]}"#)),
        ),
        (
            r#""parts":["#,
            format!(r#""parts":[{}"#, many(r#"{"k":"functions","l":[]}"#)),
        ),
        (
            r#""variablesState":{"#,
            format!(r#""gone":[{}],"variablesState":{{"#, many(r#""none""#)),
        ),
        (
            r#""variablesState":{"#,
            format!(
                r#""variablesState":{{{},"#,
                numbered(&|place| format!(r#""g{place}":1"#))
            ),
        ),
        (
            r#""variablesState":{"#,
            format!(
                r#""threads":[{}],"variablesState":{{"#,
                many(&format!(r#"{{"position":{place},"frames":[{frame}]}}"#))
            ),
        ),
        (
            r#""counts":[]"#,
            format!(r#""counts":[{}]"#, many(r#"[{"n":"start"},1,0]"#)),
        ),
        (
            r#""turnIdx""#,
            format!(
                r#""tables":[{}],"turnIdx""#,
                many(r#"{"objid":1,"obj":{}}"#)
            ),
        ),
    ]);
    long
}

#[test]
fn a_save_that_makes_any_one_list_longer_than_the_machine_holds_ends_nothing() {
    let mut vm = story_of_a_string(1);
    let text = vm.to_save("").unwrap();
    let mut refused = 0;
    for length in [1000, 3000, 4250, 6000, 12_000, 25_000, 100_000] {
        for (from, to) in long_lists(length) {
            let long = text.replacen(from, &to, 1);
            assert_ne!(long, text, "{from} is in no save: {text}");
            let save = Save::parse(&long).unwrap();

            let checked = while_scarce(|| vm.check_save(&save));
            let loaded = while_scarce(|| vm.load_save(&save));

            refused += usize::from(checked.is_err() && loaded.is_err());
            vm.reset(None);
        }
    }
    assert!(refused > 40, "{refused}");
}

#[test]
fn a_save_that_the_machine_has_no_memory_for_leaves_the_beat_history_as_it_was() {
    let grown = [&repeated(b'x', 2 * MOST)[..], &[Code::Nil, Code::Return]].concat();
    let mut story = Packed::new();
    story.function(Function::named("grow").body(&grown));
    let line = |words: &str| Statement::new(&[Code::text(words), Code::Newline]);
    story.scene(&[line("One."), line("Two.")]);
    for (runs, history) in [
        (0, History::Record),
        (1, History::Record),
        (1, History::Skip),
    ] {
        let mut vm = vm(&story);
        let mut options = RunOptions::default();
        options.history = history;
        for _ in 0..runs {
            vm.run(&options);
        }
        let before = vm.history();
        vm.call("grow", &[]).unwrap();

        let written = while_scarce(|| vm.to_save(""));

        assert_eq!(written, Err(WriteSaveError::NoMemory));
        assert_eq!(vm.history(), before);
        let needs = before
            .iter()
            .map(|record| vm.snapshot_needs(record.snapshot));
        assert!(needs.collect::<Option<Vec<_>>>().is_some());
        if let Some(newest) = before.last() {
            vm.restore(newest.snapshot, Placement::Exact).unwrap();
            assert!(vm.global("s").is_err());
            vm.call("grow", &[]).unwrap();
        }
        assert!(vm.to_save("").is_ok());
        assert_eq!(vm.history().len(), before.len());
    }
}

#[test]
fn a_load_that_ends_part_way_for_want_of_memory_leaves_an_untouched_story_untouched() {
    let text = story_of_a_string(2 * LARGE).to_save("").unwrap();
    let save = Save::parse(&text).unwrap();
    let mut story = Packed::new();
    let grown = [&repeated(b'x', 2 * LARGE)[..], &[Code::Nil, Code::Return]].concat();
    story.function(Function::named("grow").body(&grown));
    story.scene(&[Statement::new(&[Code::text("Before."), Code::Newline])]);
    let mut passed = 0;
    loop {
        let mut fresh = vm(&story);
        let standing = fresh.standing();
        assert!(standing.untouched);
        if while_one_is_refused(passed, || fresh.load_save(&save)).is_ok() {
            break;
        }
        assert_eq!(fresh.standing(), standing, "{passed}");
        assert!(fresh.history().is_empty());
        passed += 1;
    }
    assert!(passed > 3, "{passed}");
}
