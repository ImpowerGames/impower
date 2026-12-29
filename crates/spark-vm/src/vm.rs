//! The VM that owns a story's state and runs its program.
//!
//! A [`Vm`] is made of a program, a library and a host, and everything else it holds is its own: no two VMs share state, and none is kept outside a VM. Making a VM links its program, which resolves each string and each library function the program names once, so the instructions look nothing up by name while they run. Between two instructions and at the end of a run, everything the story uses is in one of its roots, and those are the places where it lets its heap collect. A VM moves to another thread whenever its host does, which this module holds at compile time.

mod call;
mod choice;
mod flow;
mod output;
mod step;

use alloc::boxed::Box;
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{
    Address, CallResult, DoneForm, Instruction, LastValue, Program, StrForm, StringIndex, TableForm,
};

use crate::error::{DeclarationDiagnostic, LinkError};
use crate::heap::{Heap, Marker, StringId, TextId, Trace};
use crate::host::Host;
use crate::native::{BuiltinId, Library};
use crate::refs::Refs;
use crate::value::{StoryPart, Value};

pub use flow::{Standing, Status};
pub use output::Beat;
pub use step::{ConditionTaken, Ending, RunResult, Stop};

use flow::Position;
use output::Line;

/// A story VM over one program, which reaches its environment through the host `H`.
///
/// A VM plays its story from where it stands: each [`Vm::run`] goes on to the next finished line or to the story's end.
///
/// ```
/// use std::sync::Arc;
///
/// use spark_corpus::{Case, CorpusHost};
/// use spark_program::Program;
/// use spark_vm::{Ending, Status, Stop, Vm};
///
/// let case = Case::read("smoke", "scenes-without-explicit-done-auto-terminate-cleanly")?;
/// let program = Arc::new(Program::from_bytes(&case.program)?);
/// let (mut vm, declared) = Vm::new(program, Arc::new(spark_stdlib::library()), CorpusHost)?;
/// assert!(declared.diagnostics.is_empty());
/// assert_eq!(vm.standing().status, Status::Ready);
///
/// let Stop::Beat { beat } = vm.run().stop else { panic!("the story's one line") };
/// assert_eq!(beat.parts.len(), 1);
///
/// let Stop::Ended { ending, .. } = vm.run().stop else { panic!("the story's end") };
/// assert_eq!(ending, Some(Ending::Out));
/// assert_eq!(vm.standing().status, Status::Stopped);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[derive(Debug)]
pub struct Vm<H> {
    host: H,
    story: Story,
}

/// What a program's declarations raised and decided when they ran.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Declared {
    /// The diagnostics the declarations raised, in order.
    pub diagnostics: Vec<DeclarationDiagnostic>,
    /// Each decision condition the declarations evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
}

/// What a VM holds for its program: where the story stands, its stack, its objects and the line it is writing.
#[derive(Debug)]
pub(crate) struct Story {
    program: Arc<Program>,
    library: Arc<Library>,
    links: Box<[Link]>,
    pub(crate) heap: Heap,
    pub(crate) refs: Refs,
    pub(crate) stack: Vec<Value>,
    pub(crate) line: Line,
    position: Option<Position>,
    previous: Option<Address>,
    untouched: bool,
    executed: u64,
}

/// What linking resolved for one string of a program's string table.
#[derive(Clone, Copy, Debug)]
struct Link {
    string: StringId,
    text: Option<TextId>,
    builtin: Option<BuiltinId>,
}

impl<H: Host> Vm<H> {
    /// Makes a VM that plays `program`, calls the functions of `library` and reaches its environment through `host`.
    ///
    /// The story stands at its beginning, ready and untouched, and a run plays it from there. A program that has no beginning leaves it stopped.
    ///
    /// # Errors
    ///
    /// [`LinkError::UnknownFunction`] when the program calls a function that `library` does not hold, [`LinkError::Instruction`] when it holds an instruction this VM does not run yet, and [`LinkError::Declarations`] when it runs declarations, which this VM does not run yet.
    pub fn new(
        program: Arc<Program>,
        library: Arc<Library>,
        host: H,
    ) -> Result<(Self, Declared), LinkError> {
        let declarations = program.initialization().len();
        if declarations > 0 {
            return Err(LinkError::Declarations {
                count: declarations,
            });
        }
        let mut heap = Heap::default();
        let links = link(&program, &library, &mut heap)?;
        let mut story = Story {
            program,
            library,
            links,
            heap,
            refs: Refs::new(),
            stack: Vec::new(),
            line: Line::default(),
            position: None,
            previous: None,
            untouched: true,
            executed: 0,
        };
        story.place_at_beginning();
        Ok((Self { host, story }, Declared::default()))
    }

    /// The host the VM reaches its environment through, for a caller that keeps something of its own in it.
    pub const fn host_mut(&mut self) -> &mut H {
        &mut self.host
    }
}

impl Story {
    /// The string that linking gave a string of the program, as the value an instruction pushes in `form`.
    fn linked(&self, string: StringIndex, form: StrForm) -> Option<Value> {
        let link = self.links.get(string.get())?;
        match form {
            StrForm::String => Some(Value::String(link.string)),
            StrForm::StoryText => link.text.map(Value::Text),
        }
    }

    /// The library function that linking found for a name of the program.
    fn builtin(&self, name: StringIndex) -> Option<BuiltinId> {
        self.links.get(name.get())?.builtin
    }

    /// Frees what the story no longer reaches, once its heap has allocated enough to ask for it. The story stands between two instructions or at the end of a run, where everything it uses is in one of its roots.
    fn collect_when_wanted(&mut self) {
        if self.heap.wants_collection() {
            let roots = Roots {
                links: &self.links,
                refs: &self.refs,
                stack: &self.stack,
                line: &self.line,
            };
            self.heap.collect(&roots);
            self.refs.forget_freed(&self.heap);
        }
    }
}

/// What a story holds outside its heap: the strings and story texts of its program, what code outside the VM holds, its stack and the line it is writing.
struct Roots<'story> {
    links: &'story [Link],
    refs: &'story Refs,
    stack: &'story [Value],
    line: &'story Line,
}

impl Trace for Roots<'_> {
    fn trace(&self, marker: &mut Marker<'_>) {
        for link in self.links {
            marker.string(link.string);
            if let Some(text) = link.text {
                marker.text(text);
            }
        }
        self.refs.trace(marker);
        self.stack.trace(marker);
        self.line.trace(marker);
    }
}

/// Resolves what the instructions of `program` name: every string as a string of `heap`, every string an instruction pushes as story text as that story text, and every function an instruction calls as its place in `library`.
#[expect(
    clippy::too_many_lines,
    reason = "the match lists every instruction, those this VM does not run among them"
)]
fn link(program: &Program, library: &Library, heap: &mut Heap) -> Result<Box<[Link]>, LinkError> {
    let strings = program.strings().iter();
    let mut links: Vec<Link> = strings
        .map(|string| Link {
            string: heap.intern(string),
            text: None,
            builtin: None,
        })
        .collect();
    let code = program.chunks().flat_map(|chunk| {
        let addresses = (0..).map(|index| chunk.address(index));
        addresses.zip(chunk.code())
    });
    for (address, instruction) in code {
        match *instruction {
            Instruction::Str {
                string,
                form: StrForm::StoryText,
            } => {
                if let Some(link) = links
                    .get_mut(string.get())
                    .filter(|link| link.text.is_none())
                {
                    let text = heap.string(link.string).unwrap_or_default();
                    let parts = if text.is_empty() {
                        Vec::new()
                    } else {
                        Vec::from([StoryPart::Text { text: text.into() }])
                    };
                    link.text = Some(heap.new_text(parts));
                }
            }
            Instruction::CallStd {
                name,
                result: CallResult::Discard,
                ..
            } => {
                if let Some(link) = links.get_mut(name.get()) {
                    let name = heap.string(link.string).unwrap_or_default();
                    let unknown = || LinkError::UnknownFunction {
                        name: String::from_utf8_lossy(name).into_owned(),
                    };
                    link.builtin = Some(library.find(name).ok_or_else(unknown)?);
                }
            }
            Instruction::LineStart(_)
            | Instruction::Str {
                form: StrForm::String,
                ..
            }
            | Instruction::MakeTable {
                last: LastValue::One,
                form: TableForm::Plain,
                ..
            }
            | Instruction::Done(DoneForm::Always) => {}
            Instruction::Text(_)
            | Instruction::Newline
            | Instruction::Out
            | Instruction::BeginTag
            | Instruction::EndTag
            | Instruction::Tag(_)
            | Instruction::BeginString
            | Instruction::EndString(_)
            | Instruction::Run(_)
            | Instruction::Int(_)
            | Instruction::Num(_)
            | Instruction::Const(_)
            | Instruction::Sym(_)
            | Instruction::VarPtr { .. }
            | Instruction::MakeTable { .. }
            | Instruction::MakeClosure { .. }
            | Instruction::Dup
            | Instruction::Pop
            | Instruction::Pack(_)
            | Instruction::Unpack(_)
            | Instruction::DeclareValue(_)
            | Instruction::GuardValue { .. }
            | Instruction::Index
            | Instruction::StoreIndex
            | Instruction::GetVar(_)
            | Instruction::SetVar { .. }
            | Instruction::GetCount(_)
            | Instruction::CountOf(_)
            | Instruction::VisitIndex(_)
            | Instruction::ShuffleIndex(_)
            | Instruction::Visit(_)
            | Instruction::BeginScope
            | Instruction::EndScope
            | Instruction::Intrinsic(_)
            | Instruction::Native { .. }
            | Instruction::CallStd { .. }
            | Instruction::Jump { .. }
            | Instruction::JumpIfFalse { .. }
            | Instruction::JumpIfKeep { .. }
            | Instruction::JumpSym { .. }
            | Instruction::JumpVar(_)
            | Instruction::Call { .. }
            | Instruction::CallVar { .. }
            | Instruction::Tunnel { .. }
            | Instruction::TunnelVar(_)
            | Instruction::CallValue { .. }
            | Instruction::CallMethod { .. }
            | Instruction::Return
            | Instruction::TunnelReturn
            | Instruction::Thread { .. }
            | Instruction::EnterBlock(_)
            | Instruction::Leave(_)
            | Instruction::Choice { .. }
            | Instruction::Done(DoneForm::WhenChoicesWait)
            | Instruction::End => return Err(LinkError::Instruction { address }),
        }
    }
    Ok(links.into_boxed_slice())
}

#[expect(
    dead_code,
    reason = "the function is a check the compiler makes of every host type, and nothing calls it"
)]
const fn moves_with_its_host<H: Host + Send>() {
    const fn assert_send<T: Send>() {}
    assert_send::<Vm<H>>();
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;

    use spark_program::{Address, Program};

    use super::{Ending, Stop, Vm};
    use crate::heap::{Heap, Table};
    use crate::host::{Host, LogLevel};
    use crate::native::{Library, NativeContext, NativeFunction};
    use crate::value::Value;

    #[derive(Debug)]
    struct Silent;

    impl Host for Silent {
        fn log(&mut self, _level: LogLevel, _text: &str) {}

        fn unix_time(&mut self) -> f64 {
            0.0
        }

        fn clock(&mut self) -> f64 {
            0.0
        }

        fn local_offset(&mut self, _unix_time: f64) -> i32 {
            0
        }

        fn progress(&mut self, _at: Option<Address>) {}
    }

    fn display(context: &mut NativeContext<'_>) {
        if let Some(table) = context.table(0) {
            context.show(table);
        }
        context.end_line();
    }

    fn shows_and_leaves_the_line_open(context: &mut NativeContext<'_>) {
        if let Some(table) = context.table(0) {
            context.show(table);
        }
    }

    fn plain_line() -> Vm<Silent> {
        plain_line_shown_by(display)
    }

    fn plain_line_shown_by(display: NativeFunction) -> Vm<Silent> {
        let program = spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap();
        let mut library = Library::new();
        library.define("display", display);
        let program = Arc::new(Program::from_bytes(&program).unwrap());
        Vm::new(program, Arc::new(library), Silent).unwrap().0
    }

    fn allocate_until_a_collection_is_wanted(heap: &mut Heap) {
        while !heap.wants_collection() {
            heap.new_table(Table::with_capacity(4096, 0).unwrap());
        }
    }

    #[test]
    fn a_story_played_over_and_over_holds_no_more_than_it_reaches() {
        let mut vm = plain_line();
        let first = vm.run().stop;
        let linked = vm.story.heap.counts();

        for _ in 0..2000 {
            vm.run();
            vm.start();
            assert_eq!(vm.run().stop, first);
        }

        let held = vm.story.heap.counts();
        assert!(held.tables < 400, "{held:?}");
        assert_eq!((held.strings, held.texts), (linked.strings, linked.texts));
    }

    #[test]
    fn what_was_handed_out_is_kept_until_the_story_next_runs() {
        let mut vm = plain_line();
        let story = &mut vm.story;
        let handed = story.heap.new_table(Table::with_capacity(4096, 0).unwrap());
        story.refs.ref_of(&story.heap, Value::Table(handed));
        while !story.heap.wants_collection() {
            story.heap.new_table(Table::with_capacity(4096, 0).unwrap());
        }

        story.collect_when_wanted();
        assert!(story.heap.table(handed).is_some());
        assert!(story.heap.counts().tables < 3);

        while !story.heap.wants_collection() {
            story.heap.new_table(Table::with_capacity(4096, 0).unwrap());
        }
        vm.run();

        assert!(vm.story.heap.table(handed).is_none());
    }

    #[test]
    fn a_run_that_stops_at_its_first_step_still_looks_for_a_collection() {
        let mut vm = plain_line();
        vm.run();
        let story = &mut vm.story;
        let handed = story.heap.new_table(Table::with_capacity(4096, 0).unwrap());
        story.refs.ref_of(&story.heap, Value::Table(handed));
        allocate_until_a_collection_is_wanted(&mut story.heap);

        let ended = vm.run().stop;

        let out = Some(Ending::Out);
        assert!(matches!(ended, Stop::Ended { ending, .. } if ending == out));
        assert!(vm.story.heap.table(handed).is_none());
        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    #[test]
    fn a_run_of_a_story_that_has_stopped_still_looks_for_a_collection() {
        let mut vm = plain_line();
        vm.run();
        vm.run();
        allocate_until_a_collection_is_wanted(&mut vm.story.heap);

        let stopped = vm.run().stop;

        assert!(matches!(stopped, Stop::Ended { ending: None, .. }));
        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    #[test]
    fn a_line_that_a_run_handed_out_keeps_none_of_its_tables() {
        let mut vm = plain_line();
        let line = vm.run().stop;
        assert!(matches!(line, Stop::Beat { .. }));
        assert_eq!(vm.story.heap.counts().tables, 1);

        allocate_until_a_collection_is_wanted(&mut vm.story.heap);
        vm.story.collect_when_wanted();

        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    #[test]
    fn a_story_that_an_error_ended_holds_nothing_on_its_stack() {
        let plain_line = spark_corpus::program(
            "smoke",
            "scenes-without-explicit-done-auto-terminate-cleanly",
        )
        .unwrap();
        let faulting = spark_corpus::faulting(&plain_line).unwrap();
        let mut library = Library::new();
        library.define("display", display);
        let program = Arc::new(Program::from_bytes(&faulting).unwrap());
        let mut vm = Vm::new(program, Arc::new(library), Silent).unwrap().0;

        let ended = vm.run().stop;

        let error = Some(Ending::Error);
        assert!(matches!(ended, Stop::Ended { ending, .. } if ending == error));
        assert!(vm.story.stack.is_empty());
    }

    #[test]
    fn the_line_a_story_ended_in_keeps_none_of_its_tables() {
        let mut vm = plain_line_shown_by(shows_and_leaves_the_line_open);
        let ended = vm.run().stop;
        assert!(matches!(ended, Stop::Ended { last: Some(_), .. }));
        assert_eq!(vm.story.heap.counts().tables, 1);

        allocate_until_a_collection_is_wanted(&mut vm.story.heap);
        vm.story.collect_when_wanted();

        assert_eq!(vm.story.heap.counts().tables, 0);
    }
}
