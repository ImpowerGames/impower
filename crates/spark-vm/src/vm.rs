//! The VM that owns a story's state and runs its program.
//!
//! A [`Vm`] is made of a program, a library and a host, and everything else it holds is its own: no two VMs share state, and none is kept outside a VM. Making a VM links its program, which resolves each string and each library function the program names once, so the instructions look nothing up by name while they run. A VM moves to another thread whenever its host does, which this module holds at compile time.

mod call;
mod choice;
mod flow;
mod output;
mod step;

use alloc::boxed::Box;
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Address, Instruction, Program, StrForm, StringIndex};

use crate::error::{DeclarationDiagnostic, LinkError};
use crate::heap::{Heap, StringId, TextId};
use crate::host::Host;
use crate::native::{BuiltinId, Library};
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
    /// [`LinkError::UnknownFunction`] when the program calls a function that `library` does not hold.
    pub fn new(
        program: Arc<Program>,
        library: Arc<Library>,
        host: H,
    ) -> Result<(Self, Declared), LinkError> {
        let mut heap = Heap::default();
        let links = link(&program, &library, &mut heap)?;
        let mut story = Story {
            program,
            library,
            links,
            heap,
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
}

/// Resolves what the instructions of `program` name: every string as a string of `heap`, every string an instruction pushes as story text as that story text, and every function an instruction calls as its place in `library`.
fn link(program: &Program, library: &Library, heap: &mut Heap) -> Result<Box<[Link]>, LinkError> {
    let strings = program.strings().iter();
    let mut links: Vec<Link> = strings
        .map(|string| Link {
            string: heap.intern(string),
            text: None,
            builtin: None,
        })
        .collect();
    for instruction in program.chunks().flat_map(|chunk| chunk.code()) {
        match *instruction {
            Instruction::Str {
                string,
                form: StrForm::StoryText,
            } => {
                if let Some(link) = links
                    .get_mut(string.get())
                    .filter(|link| link.text.is_none())
                {
                    let text = heap.string(link.string);
                    let parts = if text.is_empty() {
                        Vec::new()
                    } else {
                        Vec::from([StoryPart::Text { text: text.into() }])
                    };
                    link.text = Some(heap.text(parts));
                }
            }
            Instruction::CallStd { name, .. } => {
                if let Some(link) = links.get_mut(name.get()) {
                    let name = heap.string(link.string);
                    let unknown = || LinkError::UnknownFunction {
                        name: String::from_utf8_lossy(name).into_owned(),
                    };
                    link.builtin = Some(library.find(name).ok_or_else(unknown)?);
                }
            }
            Instruction::LineStart
            | Instruction::Str {
                form: StrForm::String,
                ..
            }
            | Instruction::MakeTable { .. }
            | Instruction::Done => {}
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
