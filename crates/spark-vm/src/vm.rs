//! The VM that owns a story's state and runs its program.
//!
//! A [`Vm`] is made of a program, a library and a host, and everything else it holds is its own: no two VMs share state, and none is kept outside a VM. Making a VM links its program, which resolves each string, each function and each global the program names once, so the instructions look nothing up by name while they run, and then runs the program's declarations, which give the globals their first values. Between two instructions and at the end of a run, everything the story uses is in one of its roots, and those are the places where it lets its heap collect. A VM moves to another thread whenever its host does, which this module holds at compile time.

mod access;
mod alternator;
mod call;
mod capture;
mod choice;
mod count;
mod decision;
mod declare;
mod define;
mod digest;
mod divert;
mod flow;
mod frame;
mod globals;
mod inspect;
mod land;
mod level;
mod library;
mod link;
mod meta;
mod observe;
mod operate;
mod output;
mod piece;
mod place;
mod placement;
mod random;
mod save_values;
mod saving;
mod start;
mod step;
mod text;
mod thread;
mod track;
mod translate;
mod update;
mod values;
mod watch;
mod work;
mod writes;

use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Address, Program, SequenceId};

use crate::error::{DeclarationDiagnostic, Diagnostic, GlobalError, LinkError};
use crate::heap::{Heap, Marker, StringId, TextId, Trace, Tracking};
use crate::host::Host;
use crate::native::{Library, VmAbort};
use crate::reactive::Tracker;
use crate::refs::Refs;
use crate::save::Anchors;
use crate::search::Script;
use crate::snapshot::{BeatHistory, Snapshots};
use crate::story_part::{Escapes, Space};
use crate::value::{SurfaceValue, Value};

pub use call::Called;
pub use choice::{Choice, ChooseError, Menu};
pub use define::{Amending, Clearing, Define, DefineError, DefineName, DefinitionName};
pub use flow::{Ending, Standing, Status};
pub use output::{Beat, LineEnd};
pub use save_values::{
    FrameLink, ReseedError, SaveValue, SaveValues, SavedFrame, SavedLocal, SkipReason,
    SkippedValue, StartPreset, Started,
};
pub use saving::{
    ChosenAgain, LoadError, LoadReport, Loaded, MenuTaken, SaveAtError, SavedStory, WriteSaveError,
};
pub use start::{StartError, StartTarget};
pub use step::{ConditionTaken, RunOptions, RunResult, Stop, TunnelAtBase};
pub use update::Declarations;
pub use values::HostField;
pub use work::{Meter, Strings};

pub(crate) use call::Caller;
pub(crate) use capture::Place as StandingPlace;
pub(crate) use choice::{Choices, Offer};
pub(crate) use count::Visits;
pub(crate) use flow::Position;
pub(crate) use frame::{Answer, Captured as CapturedLocal, FrameKind, Frames, LocalSlot};
pub(crate) use globals::Access;
pub(crate) use land::flow_symbol;
pub(crate) use output::{Carried, Joining, Line};
pub(crate) use piece::{Piece, TextKind};
pub(crate) use placement::{
    Anchor, BodyOf, Bound, ChoiceCode, Form, Forms, Head, Level, Listing, Offset, Owners, PartKind,
    PartList, PartRef, Placer, Print, Role, Source, SymbolForm, Window, choices_of, prints_of,
};
pub(crate) use random::Random;
pub(crate) use saving::{
    LoadedFrame, LoadedGlobal, LoadedLocal, LoadedMoment, LoadedOffer, LoadedStanding,
    LoadedThread, LoadedValues, Moment,
};
pub(crate) use thread::Threads;
pub(crate) use translate::{Binding, binding_of};
pub(crate) use update::Lost;

use call::{Catch, Waited};
use capture::{Base, Captured};
use count::Counts;
use declare::{Declaring, Initial};
use define::Definitions;
use digest::KnownDigests;
use flow::Ended;
use globals::Globals;
use land::in_function;
use level::Callee;
use library::LibraryTables;
use link::Linked;
use meta::Metanames;
use observe::Observed;
use output::Reading;
use place::Marked;
use save_values::{CountKeys, LoadedFrames, Stores};
use start::Beginning;
use text::Identities;
use watch::Watches;
use writes::Writes;

/// A story VM over one program, which reaches its environment through the host `H`.
///
/// A VM plays its story from where it stands: each [`Vm::run`] goes on to the next finished line or to the story's end.
///
/// ```
/// use std::sync::Arc;
///
/// use spark_corpus::{Case, CorpusHost};
/// use spark_program::Program;
/// use spark_vm::{Ending, RunOptions, Status, Stop, Vm, VmOptions};
///
/// let case = Case::read("smoke", "scenes-without-explicit-done-auto-terminate-cleanly")?;
/// let program = Arc::new(Program::from_bytes(&case.program)?);
/// let library = Arc::new(spark_stdlib::library());
/// let (mut vm, declared) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
/// assert!(declared.diagnostics.is_empty());
/// assert_eq!(vm.standing().status, Status::Ready);
///
/// let options = RunOptions::default();
/// let Stop::Beat { beat } = vm.run(&options).stop else { panic!("the story's one line") };
/// assert_eq!(beat.parts.len(), 1);
///
/// let Stop::Ended { ending, .. } = vm.run(&options).stop else { panic!("the story's end") };
/// assert_eq!(ending, Some(Ending::Out));
/// assert_eq!(vm.standing().status, Status::Stopped);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[derive(Debug)]
pub struct Vm<H> {
    host: H,
    story: Story,
}

/// How many beats of a story a VM keeps, and what it does with the story's text, for as long as the VM lives.
///
/// ```
/// use spark_vm::VmOptions;
///
/// let mut options = VmOptions::default();
/// assert_eq!((options.rewind_beats, options.save_history), (128, 16));
/// assert!(options.process_escapes && options.collapse_whitespace);
///
/// options.collapse_whitespace = false;
/// ```
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct VmOptions {
    /// How many records the beat history keeps, the newest ones. One below 1 is taken as 1.
    pub rewind_beats: u32,
    /// How many of the newest records a save holds. One below 1 is taken as 1, since a save holds at least the beat it is of.
    pub save_history: u32,
    /// Whether a backslash escape in a line's text is replaced by the character it stands for.
    pub process_escapes: bool,
    /// Whether a run of spaces and tabs in a line is collapsed into one space, and dropped at the start and the end of the line.
    pub collapse_whitespace: bool,
}

impl Default for VmOptions {
    /// The history keeps 128 records and a save 16, and the text has its escapes read and its space collapsed.
    fn default() -> Self {
        Self {
            rewind_beats: 128,
            save_history: 16,
            process_escapes: true,
            collapse_whitespace: true,
        }
    }
}

impl VmOptions {
    /// How a beat reads its line.
    const fn reading(self) -> Reading {
        Reading {
            escapes: if self.process_escapes {
                Escapes::Read
            } else {
                Escapes::Kept
            },
            space: if self.collapse_whitespace {
                Space::Collapsed
            } else {
                Space::Kept
            },
        }
    }
}

/// What a program's declarations raised and decided when they ran.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Declared {
    /// The diagnostics the declarations raised: the warnings in order, and then the errors in order.
    pub diagnostics: Vec<DeclarationDiagnostic>,
    /// Each decision condition the declarations evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
}

/// What a VM holds for its program: where the story stands, its threads and its call stack, the choices it raised, its counts, its globals, its objects, the line it is writing, and the snapshots and the beats it can go back to.
#[derive(Debug)]
pub(crate) struct Story {
    program: Arc<Program>,
    library: Arc<Library>,
    linked: Arc<Linked>,
    strings: Vec<StringId>,
    texts: Vec<Option<TextId>>,
    methods: Vec<Option<StringId>>,
    marked: Vec<Option<Marked>>,
    metanames: Metanames,
    pub(crate) heap: Heap,
    pub(crate) refs: Refs,
    pub(crate) stack: Vec<Value>,
    pub(crate) line: Line,
    reading: Reading,
    beat_addresses: Option<Vec<Address>>,
    warnings: Vec<Diagnostic>,
    unlogged: Vec<Diagnostic>,
    pub(crate) random: Random,
    library_tables: Option<LibraryTables>,
    identities: Identities,
    ambient_reads: u32,
    frames: Frames,
    threads: Threads,
    choices: Choices,
    pub(crate) globals: Globals,
    counts: Counts,
    beginning: Option<Beginning>,
    position: Option<Position>,
    previous: Option<Address>,
    /// The sequence of the instruction that the thread which runs executed last, or `None` where the story has executed none since it was placed. It stays through the end of a run, a call and an error that the story handled.
    last_sequence: Option<SequenceId>,
    executing: Option<Position>,
    running: Option<Address>,
    abort: Option<VmAbort>,
    aborted: Option<Address>,
    untouched: bool,
    paused: bool,
    ended: Option<Ended>,
    tunnel_at_base: TunnelAtBase,
    executed: u64,
    calls: u64,
    callback_limit: Option<u64>,
    callback_left: Option<u64>,
    waiting: Vec<Waited>,
    callees: Vec<Callee>,
    catches: Vec<Catch>,
    handling: bool,
    conditions: Vec<ConditionTaken>,
    declaring: Option<Declaring>,
    definitions: Definitions,
    /// What the story keeps for a caller that shows values. It is no part of a snapshot, since it says what happened to the story and not what the story holds.
    pub(crate) tracker: Tracker,
    snapshots: Snapshots<Captured>,
    history: BeatHistory,
    /// The snapshot the story was last captured as or went back to, which the next delta is taken over.
    base: Option<Base>,
    /// How many times the VM was given the next version of its program.
    version: u64,
    /// What the declarations left when they last ran.
    initial: Initial,
    /// What the declarations made of what the story holds, and where it stands.
    anchors: Arc<Anchors>,
    /// The symbols that values name and no program of the VM's holds any longer.
    lost: Lost,
    /// The stores that the declarations left, by their keys, once a caller has asked for one.
    stores: Option<Arc<Stores>>,
    /// The counts of the program by their keys, once a caller has asked for one.
    count_keys: Option<Arc<CountKeys>>,
    /// The frames of the save whose values alone were loaded, until the story is next placed or given another state.
    loaded: Option<LoadedFrames>,
    /// How many of the newest records a save holds.
    save_history: usize,
    /// The verdicts a caller gave, which are no part of the story: a snapshot holds none, and a reset keeps them.
    script: Script,
    /// What the story wrote, while its writes are tracked. It is the caller's record of the story and no part of it, so no snapshot holds it.
    writes: Option<Writes>,
    /// The variables a caller watches, which are no part of the story: no snapshot holds them, and a reset keeps them.
    watches: Watches,
    /// What the run that is going on says of its instructions, where it was asked. It lasts as long as the run, and nothing captures the story in the middle of one.
    observed: Option<Observed>,
    /// What the keyframes that a digest was asked over came to, which follows from them.
    digests: KnownDigests,
}

impl<H: Host> Vm<H> {
    /// Makes a VM that plays `program` as `options` say, calls the functions of `library` and reaches its environment through `host`, and runs the program's declarations.
    ///
    /// The story stands at its beginning, ready and untouched, and a run plays it from there. A program that has no beginning leaves it stopped. What the declarations raised is no error of the VM's making: it comes back beside the VM.
    ///
    /// # Errors
    ///
    /// [`LinkError::UnknownFunction`] when the program calls a function that `library` does not hold, and [`LinkError::Instruction`] when it holds an instruction this VM does not run yet.
    pub fn new(
        program: Arc<Program>,
        library: Arc<Library>,
        host: H,
        options: VmOptions,
    ) -> Result<(Self, Declared), LinkError> {
        let linked = Arc::new(link::link(&program, &library)?);
        let story = Story::new(program, library, linked, options);
        Ok(Self::of(story, host))
    }

    /// Makes another VM over the program and the library this one holds, as [`Vm::new`] would from the same two, without linking them again. The two share nothing else: each has its own story and its own options, and an id of one names nothing in the other.
    pub fn sibling(&self, host: H, options: VmOptions) -> (Self, Declared) {
        let story = &self.story;
        let story = Story::new(
            Arc::clone(&story.program),
            Arc::clone(&story.library),
            Arc::clone(&story.linked),
            options,
        );
        Self::of(story, host)
    }

    /// The VM that plays `story` from its beginning, once its declarations have run. The story's random generator takes its seed from the host's time.
    fn of(mut story: Story, mut host: H) -> (Self, Declared) {
        let time = story.seed_afresh(&mut host);
        story.begin_lineages(time);
        let declared = story.run_declarations(&mut host);
        story.place_at_beginning();
        story.untouched = true;
        (Self { host, story }, declared)
    }

    /// Makes the story anew, as [`Vm::new`] made it: the declarations run again, and the story stands at its beginning, ready and untouched, with no visit counted and no turn begun, and its random generator begins from `seed`, or from a seed taken from the host's time where it is given none. What the story held is gone, and an id of a table or a function that was handed out names nothing any longer. The changed set is empty, and changes stay tracked where they were. The beat history is empty, and a snapshot that was captured stays, for as long as its caller does not release it. The verdicts a caller gave stay too, and the declarations take those that wait for them, but writes are no longer tracked.
    pub fn reset(&mut self, seed: Option<i64>) -> Declared {
        let story = &mut self.story;
        story.begin_operation();
        story.abandon();
        story.loaded = None;
        story.forget_beats();
        story.watches.leave_story();
        story.track_writes(Tracking::Off);
        story.globals = Globals::new(story.linked.globals(), &mut story.heap);
        story.counts = Counts::new(story.program.counted());
        story.refs.begin_story();
        match seed {
            Some(seed) => story.random = Random::new(seed),
            None => {
                story.seed_afresh(&mut self.host);
            }
        }
        let declared = story.run_declarations(&mut self.host);
        story.forget_changes();
        story.place_at_beginning();
        story.untouched = true;
        declared
    }

    /// The program the VM plays.
    #[must_use]
    pub const fn program(&self) -> &Arc<Program> {
        &self.story.program
    }

    /// The host the VM reaches its environment through, for a caller that keeps something of its own in it.
    pub const fn host_mut(&mut self) -> &mut H {
        &mut self.host
    }

    /// A copy of what the global `name` holds.
    ///
    /// # Errors
    ///
    /// [`GlobalError::UnknownGlobal`] when the story holds no global of that name: one that no declaration and no assignment gave a value.
    pub fn global(&self, name: &str) -> Result<SurfaceValue, GlobalError> {
        let story = &self.story;
        let name = story.heap.find(name.as_bytes());
        let slot = name.and_then(|name| story.globals.slot_of(name));
        let held = slot.and_then(|slot| story.globals.get(slot, &story.heap));
        let held = held.ok_or(GlobalError::UnknownGlobal)?;
        Ok(story.heap.copy_out(held))
    }
}

impl Story {
    /// The story of `program` as linking resolved it, which is kept and whose text is read as `options` say, with a heap of its own that holds the program's strings, and nothing run yet.
    fn new(
        program: Arc<Program>,
        library: Arc<Library>,
        linked: Arc<Linked>,
        options: VmOptions,
    ) -> Self {
        let mut heap = Heap::default();
        let counts = Counts::new(program.counted());
        let beginning = Self::beginning_of(&program);
        let mut story = Self {
            metanames: Metanames::new(&mut heap),
            globals: Globals::new(linked.globals(), &mut heap),
            program,
            library,
            linked,
            strings: Vec::new(),
            texts: Vec::new(),
            methods: Vec::new(),
            marked: Vec::new(),
            heap,
            refs: Refs::new(),
            stack: Vec::new(),
            line: Line::default(),
            reading: options.reading(),
            beat_addresses: None,
            warnings: Vec::new(),
            unlogged: Vec::new(),
            random: Random::default(),
            library_tables: None,
            identities: Identities::default(),
            ambient_reads: 0,
            frames: Frames::default(),
            threads: Threads::default(),
            choices: Choices::default(),
            counts,
            beginning,
            position: None,
            previous: None,
            last_sequence: None,
            executing: None,
            running: None,
            abort: None,
            aborted: None,
            untouched: true,
            paused: false,
            ended: None,
            tunnel_at_base: TunnelAtBase::default(),
            executed: 0,
            calls: 0,
            callback_limit: None,
            callback_left: None,
            waiting: Vec::new(),
            callees: Vec::new(),
            catches: Vec::new(),
            handling: false,
            conditions: Vec::new(),
            declaring: None,
            definitions: Definitions::default(),
            tracker: Tracker::default(),
            snapshots: Snapshots::default(),
            history: BeatHistory::new(options.rewind_beats),
            base: None,
            version: 0,
            initial: Initial::default(),
            anchors: Arc::default(),
            lost: Lost::default(),
            stores: None,
            count_keys: None,
            loaded: None,
            save_history: options.save_history.max(1) as usize,
            script: Script::default(),
            writes: None,
            watches: Watches::default(),
            observed: None,
            digests: KnownDigests::default(),
        };
        story.intern_strings();
        story
    }

    /// Gives the story the random generator of one that is given no seed, which takes it from the host's time, and gives that time.
    fn seed_afresh(&mut self, host: &mut dyn Host) -> f64 {
        let time = host.unix_time();
        self.random = Random::new(Random::fresh_seed(time));
        time
    }

    /// Tells the lineages of the variables of this VM, which was made at `time`, from those of any other.
    fn begin_lineages(&mut self, time: f64) {
        self.watches
            .begin(time, self.strings.as_ptr().addr() as u64);
    }

    /// Begins an operation that runs the script: the story is no longer untouched, what was handed out before is no longer kept for its caller, no condition, no warning and no address is listed yet and no ambient read and no draw counted, a tunnel's return with no tunnel open is an error, the story has not ended, and no instruction is executing and no library function or protected call running.
    fn begin_operation(&mut self) {
        self.untouched = false;
        self.refs.begin_run();
        self.conditions.clear();
        self.warnings.clear();
        self.unlogged.clear();
        self.random.begin_count();
        self.beat_addresses = None;
        self.ambient_reads = 0;
        self.tunnel_at_base = TunnelAtBase::Error;
        self.ended = None;
        self.executing = None;
        self.running = None;
        self.abort = None;
        self.aborted = None;
        self.callees.clear();
        self.catches.clear();
        self.handling = false;
    }

    /// Whether the statement at `position` is inside a function: in a function's own body, or in a block of one.
    fn in_function(&self, position: Position) -> bool {
        in_function(&self.program, position.sequence())
    }

    /// Frees what the story no longer reaches, once its heap has allocated enough to ask for it. The story stands between two instructions or at the end of a run, where everything it uses is in one of its roots.
    fn collect_when_wanted(&mut self) {
        if self.heap.wants_collection() {
            let roots = Roots {
                strings: &self.strings,
                texts: &self.texts,
                methods: &self.methods,
                marked: &self.marked,
                metanames: &self.metanames,
                refs: &self.refs,
                stack: &self.stack,
                callees: &self.callees,
                catches: &self.catches,
                line: &self.line,
                frames: &self.frames,
                threads: &self.threads,
                choices: &self.choices,
                globals: &self.globals,
                definitions: &self.definitions,
                initial: &self.initial,
                anchors: &self.anchors,
                tracker: &self.tracker,
                library: self.library_tables.as_ref(),
                snapshots: &self.snapshots,
                loaded: self.loaded.as_ref(),
            };
            self.heap.collect(&roots);
            self.refs.forget_freed(&self.heap);
            self.lost.forget_freed(&self.heap);
            self.identities.forget_freed(&self.heap);
            self.watches.forget_freed(&self.heap);
        }
    }
}

/// What a story holds outside its heap: the strings and story texts of its program, the names of the built-in methods it calls, the names its marked names mean, the names it asks metatables by, what code outside the VM holds, its stack, the values that were called to reach the library functions that are running, the handlers of the protected calls that are, the line it is writing, the local variables of its call frames, of those of the threads that wait and of those of the choices that were raised, its globals, what it notes for a caller that shows values, the tables it reads the library through, what its snapshots captured, what its declarations left and the frames of a save whose values were loaded.
struct Roots<'story> {
    strings: &'story [StringId],
    texts: &'story [Option<TextId>],
    methods: &'story [Option<StringId>],
    marked: &'story [Option<Marked>],
    metanames: &'story Metanames,
    refs: &'story Refs,
    stack: &'story [Value],
    callees: &'story [Callee],
    catches: &'story [Catch],
    line: &'story Line,
    frames: &'story Frames,
    threads: &'story Threads,
    choices: &'story Choices,
    globals: &'story Globals,
    definitions: &'story Definitions,
    initial: &'story Initial,
    anchors: &'story Anchors,
    tracker: &'story Tracker,
    library: Option<&'story LibraryTables>,
    snapshots: &'story Snapshots<Captured>,
    loaded: Option<&'story LoadedFrames>,
}

impl Trace for Roots<'_> {
    fn trace(&self, marker: &mut Marker<'_>) {
        for string in self.strings {
            marker.string(*string);
        }
        for text in self.texts.iter().flatten() {
            marker.text(*text);
        }
        for method in self.methods.iter().flatten() {
            marker.string(*method);
        }
        for marked in self.marked.iter().flatten() {
            marker.string(marked.name);
        }
        self.metanames.trace(marker);
        self.refs.trace(marker);
        self.stack.trace(marker);
        for callee in self.callees {
            marker.value(callee.value);
        }
        for handler in self.catches.iter().filter_map(|catch| catch.handler) {
            marker.value(handler);
        }
        self.line.trace(marker);
        self.frames.trace(marker);
        self.threads.trace(marker);
        self.choices.trace(marker);
        self.globals.trace(marker);
        self.definitions.trace(marker);
        self.initial.trace(marker);
        self.anchors.trace(marker);
        self.tracker.trace(marker);
        if let Some(tables) = self.library {
            tables.trace(marker);
        }
        self.snapshots.trace(marker);
        if let Some(loaded) = self.loaded {
            loaded.trace(marker);
        }
    }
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
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::{Address, IntrinsicOp, Program};

    use super::{Ending, LineEnd, RunOptions, StartTarget, Stop, Vm, VmOptions};
    use crate::error::{Diagnostic, GlobalError, LinkError};
    use crate::fixture;
    use crate::heap::{Heap, Table};
    use crate::host::{Host, LogLevel};
    use crate::native::{Builtin, Library, NativeContext, NativeFault, NativeFunction};
    use crate::value::{SurfaceValue, Value};

    /// The opcode of `VarPtr`, and the flag of a reference to a variable kept in a root slot, which this VM does not run.
    const VAR_PTR: u8 = 35;
    const ROOT_SLOT: u8 = 1;

    #[derive(Debug)]
    struct Silent;

    impl Host for Silent {
        fn log(
            &mut self,
            _level: LogLevel,
            _text: &str,
            _at: Option<Address>,
            _warned_before: &[Diagnostic],
        ) {
        }

        fn unix_time(&mut self) -> f64 {
            0.0
        }

        fn clock(&mut self) -> f64 {
            0.0
        }

        fn local_offset(&mut self, _unix_time: f64) -> i32 {
            0
        }

        fn toggle_console(&mut self, _: crate::Console) {}

        fn progress(&mut self, _at: Option<Address>) {}
    }

    fn display(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.show(table)?;
        }
        context.end_line(LineEnd::Written);
        Ok(0)
    }

    fn shows_and_leaves_the_line_open(
        context: &mut NativeContext<'_>,
    ) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.show(table)?;
        }
        Ok(0)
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
        library.define("display", Builtin::new(display));
        let program = Arc::new(Program::from_bytes(&program).unwrap());
        let options = VmOptions::default();
        Vm::new(program, Arc::new(library), Silent, options)
            .unwrap()
            .0
    }

    fn run(vm: &mut Vm<Silent>) -> Stop {
        vm.run(&RunOptions::default()).stop
    }

    fn allocate_until_a_collection_is_wanted(heap: &mut Heap) {
        while !heap.wants_collection() {
            heap.new_table(Table::with_capacity(4096, 0).unwrap());
        }
    }

    #[test]
    fn a_story_played_over_and_over_holds_no_more_than_it_reaches() {
        let mut vm = plain_line();
        let first = run(&mut vm);
        let linked = vm.story.heap.counts();

        for _ in 0..2000 {
            run(&mut vm);
            vm.start(&StartTarget::Beginning, None).unwrap();
            assert_eq!(run(&mut vm), first);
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
        run(&mut vm);

        assert!(vm.story.heap.table(handed).is_none());
    }

    #[test]
    fn a_run_that_stops_at_its_first_step_still_looks_for_a_collection() {
        let mut vm = plain_line();
        run(&mut vm);
        let story = &mut vm.story;
        let handed = story.heap.new_table(Table::with_capacity(4096, 0).unwrap());
        story.refs.ref_of(&story.heap, Value::Table(handed));
        allocate_until_a_collection_is_wanted(&mut story.heap);

        let ended = run(&mut vm);

        let out = Some(Ending::Out);
        assert!(matches!(ended, Stop::Ended { ending, .. } if ending == out));
        assert!(vm.story.heap.table(handed).is_none());
        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    #[test]
    fn a_run_of_a_story_that_has_stopped_still_looks_for_a_collection() {
        let mut vm = plain_line();
        run(&mut vm);
        run(&mut vm);
        allocate_until_a_collection_is_wanted(&mut vm.story.heap);

        let stopped = run(&mut vm);

        assert!(matches!(stopped, Stop::Ended { ending: None, .. }));
        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    #[test]
    fn a_line_that_a_run_handed_out_keeps_none_of_its_tables() {
        let mut vm = plain_line();
        let line = run(&mut vm);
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
        library.define("display", Builtin::new(display));
        let program = Arc::new(Program::from_bytes(&faulting).unwrap());
        let options = VmOptions::default();
        let (mut vm, _) = Vm::new(program, Arc::new(library), Silent, options).unwrap();

        let ended = run(&mut vm);

        let error = Some(Ending::Error);
        assert!(matches!(ended, Stop::Ended { ending, .. } if ending == error));
        assert!(vm.story.stack.is_empty());
    }

    #[test]
    fn the_line_a_story_ended_in_keeps_none_of_its_tables() {
        let mut vm = plain_line_shown_by(shows_and_leaves_the_line_open);
        let ended = run(&mut vm);
        assert!(matches!(ended, Stop::Ended { last: Some(_), .. }));
        assert_eq!(vm.story.heap.counts().tables, 1);

        allocate_until_a_collection_is_wanted(&mut vm.story.heap);
        vm.story.collect_when_wanted();

        assert_eq!(vm.story.heap.counts().tables, 0);
    }

    /// The statement that makes a table holding a value under the key 1, and gives it to `watch`.
    fn watching() -> [Code; 5] {
        [
            Code::Int(1),
            Code::True,
            Code::MakeTable { pairs: 1 },
            Code::Dup,
            Code::call_std("watch", 1),
        ]
    }

    /// Whether the table that the code `holds` gave to `watch` is still the heap's after a collection that ran while a library function was calling the script back.
    ///
    /// `holds` runs first, as statements of the function `main`. The function then has `pcall` call a function that makes the heap ask for a collection and, an instruction later, asks after the table.
    fn kept_through_a_callback(holds: &[Statement]) -> bool {
        let inside = Function::named("inside").body(&[
            Code::call_std("churn", 0),
            Code::Pop,
            Code::call_std("watched", 0),
            Code::Return,
        ]);
        let mut statements = holds.to_vec();
        statements.push(Statement::new(&[
            Code::get("inside"),
            Code::call_std("pcall", 1),
            Code::Unpack(2),
            Code::Pop,
            Code::Return,
        ]));
        let main = Function::named("main").statements(&statements);
        let returned = fixture::called(&mut fixture::vm(&fixture::story(&[inside, main])), "main");
        match returned.as_deref() {
            Ok([SurfaceValue::Bool(kept)]) => *kept,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_collection_inside_a_callback_frees_a_table_that_nothing_holds() {
        let mut dropped = Vec::from(watching());
        dropped.extend([Code::Pop, Code::Pop]);

        assert!(!kept_through_a_callback(&[Statement::new(&dropped)]));
    }

    #[test]
    fn a_collection_inside_a_callback_keeps_what_a_local_a_global_or_the_stack_holds() {
        let held_by = |keep: &[Code]| {
            let mut code = Vec::from(watching());
            code.push(Code::Pop);
            code.extend_from_slice(keep);
            kept_through_a_callback(&[Statement::new(&code)])
        };

        assert!(held_by(&[Code::local("held")]));
        assert!(held_by(&[Code::set("held")]));
        assert!(held_by(&[]));
    }

    #[test]
    fn a_collection_inside_a_callback_keeps_a_variable_that_only_a_closure_reaches() {
        let reads = [Code::get("held"), Code::Return];
        let mut makes = Vec::from(watching());
        makes.extend([Code::Pop, Code::local("held")]);
        let make = Function::named("make").statements(&[
            Statement::new(&makes),
            fixture::local_function("read", "\0read", &[], &["held"], &reads),
            Statement::new(&[Code::get("read"), Code::Return]),
        ]);
        let inside = Function::named("inside").body(&[
            Code::call_std("churn", 0),
            Code::Pop,
            Code::call_std("watched", 0),
            Code::Return,
        ]);
        let main = Function::named("main").body(&[
            Code::call("make", 0),
            Code::local("reader"),
            Code::get("inside"),
            Code::call_std("pcall", 1),
            Code::Unpack(2),
            Code::Pop,
            Code::get("reader"),
            Code::call_value(0),
            Code::Int(1),
            Code::Index,
            Code::Pack(2),
            Code::Return,
        ]);

        let returned = fixture::called(
            &mut fixture::vm(&fixture::story(&[make, inside, main])),
            "main",
        );

        let kept = SurfaceValue::Bool(true);
        assert_eq!(returned, Ok(Vec::from([kept.clone(), kept])));
    }

    #[test]
    fn a_collection_inside_a_callback_keeps_what_a_library_function_holds_in_a_slot() {
        let inside = Function::named("inside").body(&[
            Code::call_std("churn", 0),
            Code::Pop,
            Code::call_std("watched", 0),
            Code::Return,
        ]);
        let main = Function::named("main").body(&[
            Code::get("inside"),
            Code::call_std("holding", 1),
            Code::Return,
        ]);

        let returned = fixture::called(&mut fixture::vm(&fixture::story(&[inside, main])), "main");

        assert_eq!(returned, Ok(Vec::from([SurfaceValue::Bool(true)])));
    }

    #[test]
    fn a_function_that_a_library_function_calls_back_takes_none_of_the_library_function_s_slots() {
        let greedy = Function::named("greedy").body(&[
            Code::Pop,
            Code::Pop,
            Code::call_std("churn", 0),
            Code::Pop,
            Code::call_std("watched", 0),
            Code::Return,
        ]);
        let main = Function::named("main").body(&[
            Code::get("greedy"),
            Code::call_std("holding", 1),
            Code::Return,
        ]);

        let returned = fixture::called(&mut fixture::vm(&fixture::story(&[greedy, main])), "main");

        assert_eq!(
            returned,
            Err("The instruction takes 1 values off the stack, and the stack holds 0.".into())
        );
    }

    /// `stepped(function)`: returns an iterator whose state is a table that holds a value under the key 1, and the function.
    fn stepped(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.new_table(1, 0)?;
        let held = context.push(Value::Table(table));
        context.raw_set(table, Value::Number(1.0), Value::Bool(true))?;
        let step = context.function("step");
        let step = step.ok_or_else(|| context.error("the library holds no step"))?;
        let iterator = context.new_iterator(step, &[context.value(held), context.value(0)]);
        context.push(iterator.unwrap_or(Value::Nil));
        Ok(1)
    }

    /// The step of the iterator `stepped` makes: calls the function its state holds, and returns whether its state still holds the table, and the value that was called to reach the step.
    fn step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.push(context.state(1));
        context.call(0)?;
        let held = if let Value::Table(table) = context.state(0) {
            context.raw_get(table, Value::Number(1.0))
        } else {
            Value::Bool(false)
        };
        context.push(held);
        context.push(context.callee());
        Ok(2)
    }

    #[test]
    fn a_collection_inside_a_callback_keeps_the_iterator_whose_step_is_running() {
        let inside = Function::named("inside").body(&[
            Code::call_std("churn", 0),
            Code::Pop,
            Code::Void,
            Code::Return,
        ]);
        let once = [
            Code::get("inside"),
            Code::call_std("stepped", 1),
            Code::call_value(0),
            Code::Unpack(2),
            Code::local("held"),
            Code::call_std("type", 1),
            Code::get("held"),
            Code::Pack(2),
            Code::Return,
        ];
        let again = [
            Code::get("inside"),
            Code::call_std("stepped", 1),
            Code::call_value(0),
            Code::Unpack(2),
            Code::Pop,
            Code::call_value(0),
            Code::Unpack(2),
            Code::local("held"),
            Code::Pop,
            Code::get("held"),
            Code::Return,
        ];
        let returned = |code: &[Code]| {
            let mut library = fixture::library();
            library.define("stepped", Builtin::new(stepped));
            library.define("step", Builtin::new(step));
            let story = fixture::story(&[inside.clone(), fixture::main(code)]);
            fixture::called(&mut fixture::vm_with(&story, library), "main")
        };

        let kept = SurfaceValue::Bool(true);
        assert_eq!(
            returned(&once),
            Ok(Vec::from([fixture::text("function"), kept.clone()]))
        );
        assert_eq!(returned(&again), Ok(Vec::from([kept])));
    }

    #[test]
    fn a_sibling_shares_the_program_and_what_linking_resolved_and_nothing_of_the_story() {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[Code::Int(1), Code::global("score")]));
        packed.function(Function::named("raise").body(&[
            Code::get("score"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("score"),
        ]));
        let (mut first, _) = fixture::declared(&packed);
        first.call("raise", &[]).unwrap();

        let (second, declared) = first.sibling(fixture::Silent::default(), VmOptions::default());

        assert_eq!(declared.diagnostics, []);
        assert!(Arc::ptr_eq(&first.story.linked, &second.story.linked));
        assert!(Arc::ptr_eq(first.program(), second.program()));
        assert_eq!(first.global("score"), Ok(SurfaceValue::Number(2.0)));
        assert_eq!(second.global("score"), Ok(SurfaceValue::Number(1.0)));
        assert!(second.standing().untouched);
    }

    #[test]
    fn a_global_is_read_from_outside_once_it_was_given_a_value() {
        let mut packed = Packed::new();
        packed.function(Function::named("fill").body(&[
            Code::str("name"),
            Code::str("Ana"),
            Code::MakeTable { pairs: 1 },
            Code::set("player"),
            Code::Nil,
            Code::set("cleared"),
            Code::get("unset"),
            Code::Pop,
        ]));
        let (mut vm, _) = fixture::declared(&packed);
        assert_eq!(vm.global("player"), Err(GlobalError::UnknownGlobal));

        vm.call("fill", &[]).unwrap();

        let name = (b"name"[..].into(), SurfaceValue::String(b"Ana"[..].into()));
        assert_eq!(
            vm.global("player"),
            Ok(SurfaceValue::Map(Vec::from([name])))
        );
        assert_eq!(vm.global("cleared"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("unset"), Err(GlobalError::UnknownGlobal));
        assert_eq!(vm.global("nowhere"), Err(GlobalError::UnknownGlobal));
    }

    #[test]
    fn a_program_with_an_instruction_the_vm_does_not_run_or_a_function_it_lacks_makes_no_vm() {
        let make = |packed: &Packed| {
            let program = Arc::new(Program::from_bytes(&packed.pack()).unwrap());
            Vm::new(
                program,
                Arc::new(fixture::library()),
                fixture::Silent::default(),
                VmOptions::default(),
            )
            .err()
        };
        let unknown = Packed::of_scene(&[Code::call_std("nowhere", 0), Code::Done]);
        let unread = Packed::of_scene(&[Code::get("nowhere"), Code::Pop, Code::Done]);
        let refused = Packed::of_scene(&[
            Code::str("held"),
            Code::Raw {
                opcode: VAR_PTR,
                flags: ROOT_SLOT,
                aux: 0,
                arg: 0,
            },
            Code::Done,
        ]);

        assert_eq!(
            make(&unknown),
            Some(LinkError::UnknownFunction {
                name: "nowhere".into()
            })
        );
        assert_eq!(make(&unread), None);
        let Some(LinkError::Instruction { address }) = make(&refused) else {
            panic!("the program was linked");
        };
        assert_eq!(address.offset(), 2);
    }
}
