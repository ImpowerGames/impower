//! The loop that executes instructions.
//!
//! [`Vm::run`] executes one instruction after another until a line ends, a limit is reached, something the run asked to stop at comes or the story stops. Each instruction has a handler, a small function of [`Story`] that takes the instruction's operands and returns `Result<(), Fault>`, and [`Story::execute`] is the one `match` that picks it: it lists every instruction, so an instruction added to the program cannot be left without a handler. A handler that returns a [`Fault`] ends the story with an error diagnostic at the address of the instruction that was executing. Nothing a program holds makes a handler panic.
//!
//! The loop is [`Story::step_loop`], which is compiled twice. A run that asks for nothing to be watched takes the plain one. The instrumented one asks before each instruction whether the run stops there, as a search does that pauses at decisions or stays within a scene, and after it what it hit, as a debugger does that set breakpoints or watches, so a run that watches nothing pays for none of it.
//!
//! A run stops only between two instructions of the story's own code. A library function that calls back into the script, and an operator that calls a metamethod, run what they call as part of the one instruction that called them: [`Story::run_callback`] executes those instructions, which count towards the run's steps and against the instruction's own allowance, `callback_steps`.

use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::mem;

use spark_program::{
    Address, CallResult, Constant, Decision, DoneForm, Instruction, Keep, LastValue, LeaveTo,
    NumberIndex, PointerScope, StrForm, StringIndex, SymbolId, TableForm, Truth,
};

use super::choice::Menu;
use super::decision::Watched;
use super::flow::{Ended, Ending, Next, Position, Standing};
use super::frame::{BlockEntry, MOST_SCOPES};
use super::observe::Observed;
use super::output::Beat;
use super::{Story, Vm};
use crate::debug::{Break, InstructionStarts, WatchCheck};
use crate::error::{Diagnostic, Fault, Raised, Severity};
use crate::heap::{HoldsTables, NoMemory, Table, readable};
use crate::host::{Host, PROGRESS_STEPS};
use crate::native::{Payload, ScriptError, VmAbort};
use crate::num::number_text;
use crate::search::{Beats, Decisions};
use crate::snapshot::History;
use crate::value::{SymbolRef, Value};

/// The most values a story's stack holds, which is the most Luau's does.
pub(super) const MOST_VALUES: usize = 1_000_000;

/// Why a run stopped.
#[derive(Clone, Debug, PartialEq)]
pub enum Stop {
    /// The story finished a line and is ready for the next.
    Beat {
        /// What the line shows.
        beat: Beat,
    },
    /// The story shows a menu, and waits for [`Vm::choose`] to take one of its choices.
    Choices {
        /// The menu.
        menu: Menu,
    },
    /// The story has stopped.
    Ended {
        /// How the story ended, or `None` when it had stopped before the run began, so that the run ended nothing.
        ending: Option<Ending>,
        /// What the story wrote since its last line end, or `None` when it wrote nothing.
        last: Option<Beat>,
        /// The statement that ended the story where one did, the instruction executed last where the story ran out, and `None` otherwise.
        address: Option<Address>,
        /// Whether the story ended at a tunnel's return that had no tunnel to return from, as [`TunnelAtBase::End`] lets it.
        tunnel_return: bool,
    },
    /// The story showed a menu at which a verdict waited, and took the choice the verdict names, as [`Vm::choose`] does. It is ready to go on in the choice's body.
    Chose {
        /// The menu, as it showed.
        menu: Menu,
        /// The place of the choice among the menu's.
        index: usize,
    },
    /// The run executed as many instructions as it was given, and the story is paused inside its line.
    StepLimit,
    /// An instruction left the call stack deeper than the run allows, and the story is paused inside its line.
    DepthLimit,
    /// An instruction hit what [`RunResult::breaks`] lists, and the story is paused inside its line, or ready where the instruction finished a line that the run goes on past.
    Breakpoint,
    /// The story is paused before a condition that is a decision, for which no verdict waits.
    Decision {
        /// The decision site: the address of the condition's conditional jump.
        site: Address,
        /// The value the condition holds now, or `None` where it holds what no jump can test.
        value: Option<bool>,
        /// The instruction that raised each choice that waits to be shown, in the order they were raised, fallbacks among them.
        raised: Vec<Address>,
    },
    /// The story is paused before an instruction outside the scene the run stays in.
    Left {
        /// The name of the scene the story stands in.
        scene: String,
    },
}

/// A decision condition that a run evaluated, and the value it took.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ConditionTaken {
    /// The decision site: the address of its conditional jump.
    pub site: Address,
    /// The value the condition took.
    pub value: bool,
}

/// What a run did.
#[derive(Clone, Debug, PartialEq)]
pub struct RunResult {
    /// Why the run stopped.
    pub stop: Stop,
    /// Where the story stands now.
    pub standing: Standing,
    /// How many instructions the run executed, with each step of work that a library function counted as one more.
    pub steps: u64,
    /// The errors and warnings the run raised, in order. An error ends the story.
    pub diagnostics: Vec<Diagnostic>,
    /// What the last instruction of the story's own code hit, whatever stopped the run: the breakpoints, in the order their instructions ran, one for each time one ran, and then the watches, in their own order. It is empty unless the run asked for either.
    pub breaks: Vec<Break>,
    /// Each decision condition the run evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
    /// The address of each instruction the run executed, in order, where the run was asked for them.
    pub executed: Vec<Address>,
    /// Where each instruction of the story's own code begins in [`RunResult::executed`] and in [`RunResult::diagnostics`], where the run was asked for what it executed.
    pub instruction_starts: InstructionStarts,
    /// The address of each instruction that belongs to the beat the run ended with, in the order they ran, where the run was asked for them. An instruction that runs while a line's end waits is listed once it is known which beat it belongs to, so a run can list what an earlier run executed, and leave what it executed itself to a later one.
    pub beat_addresses: Vec<Address>,
    /// How many times the run drew from the story's random generator.
    pub draws: u32,
    /// How many times the run read something the story does not hold, such as the host's time or the identity that a table is written as.
    pub ambient_reads: u32,
}

/// What a tunnel's return does where no tunnel is open.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TunnelAtBase {
    /// It raises an error.
    #[default]
    Error,
    /// It ends the flow, or goes to the place it names, as a story needs that was started in the middle of a tunnel's body.
    End,
}

/// What one run is asked for: its limits, and what it records. A run with none of them goes on to the next finished line or to the story's end.
///
/// ```
/// use spark_vm::RunOptions;
///
/// let mut options = RunOptions::default();
/// options.steps = Some(1);
///
/// assert_eq!(options.call_depth, None);
/// ```
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct RunOptions<'name> {
    /// How many instructions the run executes before it stops with [`Stop::StepLimit`]. A limit below 1 is taken as 1, so a run always executes an instruction.
    pub steps: Option<u64>,
    /// The most instructions that one instruction of the story's own code may execute in the script that its library functions call back, with each step of work that those functions count as one more. Passing it ends the story with an error that no protected call catches.
    pub callback_steps: Option<u64>,
    /// How many frames the call stack may hold after an instruction before the run stops with [`Stop::DepthLimit`]. A limit below 1 is taken as 1.
    pub call_depth: Option<u32>,
    /// What a tunnel's return does where no tunnel is open.
    pub tunnel_at_base: TunnelAtBase,
    /// Whether the run lists the address of each instruction it executes in [`RunResult::executed`], those a library function runs in the script among them.
    pub record_executed: bool,
    /// Whether the run lists the addresses of its beat in [`RunResult::beat_addresses`].
    pub record_beat_addresses: bool,
    /// The instructions after which the run stops with [`Stop::Breakpoint`]. One that a library function or a metamethod runs is hit when the instruction of the story's own code that called it has run.
    pub breakpoints: &'name [Address],
    /// Whether the run stops with [`Stop::Breakpoint`] after an instruction that assigned a variable which [`Vm::set_watches`] names.
    pub watches: WatchCheck,
    /// Whether the run keeps the start of the beat it begins and records the points the story rests at on the beat history, which [`Vm::history`] gives.
    pub history: History,
    /// Whether the run stops at the end of each line, or goes on past it as a search does, which reads no beat.
    pub beats: Beats,
    /// Whether the run stops before a decision for which no verdict waits, with [`Stop::Decision`].
    pub decisions: Decisions,
    /// The name of the scene the run stays in: it stops with [`Stop::Left`] before an instruction in another scene, unless something on the call stack stands in the named one. A function is in no scene, and the program having no scene of the name leaves every scene outside.
    pub within: Option<&'name str>,
}

/// A run's limits and what it asks for, as the loop reads them.
#[derive(Clone, Copy, Debug)]
pub(super) struct Limits {
    /// The count of executed instructions at which the run stops.
    steps: Option<u64>,
    /// The most frames the call stack may hold after an instruction.
    call_depth: Option<usize>,
    /// The most instructions one instruction may execute in callbacks.
    callback_steps: Option<u64>,
    /// What the run records of each line it goes on past.
    history: History,
    /// Whether it goes on past a line.
    beats: Beats,
    /// What it asks before each instruction.
    watched: Watched,
}

impl<H: Host> Vm<H> {
    /// Runs the story until it finishes a line, shows a menu, reaches a limit of `options` or stops, and says which.
    ///
    /// A run on a stopped story executes nothing and returns [`Stop::Ended`] with no ending, and one on a story that shows a menu executes nothing and returns the menu again, or takes the choice for which a verdict waits by now, or stops the story with an error where there is no memory for the menu's caption. After any run the story is no longer untouched.
    ///
    /// Every run lets the heap collect before it returns, whatever stopped it, so a story whose runs are each one instruction long, or one that has stopped, frees what it no longer reaches as any other does.
    pub fn run(&mut self, options: &RunOptions<'_>) -> RunResult {
        let story = &mut self.story;
        let executed = story.executed;
        let mut errors = Vec::new();
        story.begin_operation();
        story.beat_addresses = options.record_beat_addresses.then(Vec::new);
        story.tunnel_at_base = options.tunnel_at_base;
        let stop = if story.choices.is_menu() {
            let stop = story.show_menu(History::Skip, &mut errors);
            if matches!(stop, Stop::Ended { .. }) {
                story.leave_beat();
            }
            stop
        } else if story.has_stopped() {
            Stop::Ended {
                ending: None,
                last: None,
                address: None,
                tunnel_return: false,
            }
        } else {
            story.go_on(options.history);
            let limits = Limits {
                steps: options
                    .steps
                    .map(|steps| executed.saturating_add(steps.max(1))),
                call_depth: options.call_depth.map(|depth| depth.max(1) as usize),
                callback_steps: options.callback_steps,
                history: options.history,
                beats: options.beats,
                watched: story.watched(options.decisions, options.within),
            };
            let checks = options.watches == WatchCheck::Check && !story.watches.is_empty();
            story.observed = Observed::of(options, checks);
            let stop = if limits.watched.is_nothing() && story.observed.is_none() {
                story.step_loop::<false>(&mut self.host, limits, &mut errors)
            } else {
                if checks {
                    story.begin_watching();
                }
                let stop = story.step_loop::<true>(&mut self.host, limits, &mut errors);
                story.end_watching();
                stop
            };
            story.collect_when_wanted();
            story.rest(options.history, &stop);
            stop
        };
        story.collect_when_wanted();
        let mut diagnostics = mem::take(&mut story.warnings);
        diagnostics.extend(errors);
        let (breaks, listed, instruction_starts) = match story.observed.take() {
            Some(observed) => (observed.breaks, observed.executed, observed.starts),
            None => Default::default(),
        };
        RunResult {
            stop,
            standing: story.standing(),
            steps: story.executed.saturating_sub(executed),
            diagnostics,
            breaks,
            conditions: mem::take(&mut story.conditions),
            executed: listed,
            instruction_starts,
            beat_addresses: story.beat_addresses.take().unwrap_or_default(),
            draws: story.random.draws(),
            ambient_reads: story.ambient_reads,
        }
    }
}

impl Story {
    /// Executes instructions until the line the story is writing ends, where the run stops for one, the story shows a menu, a limit is reached, something the run asked to stop at comes, or the story stops. The line it hands back is no longer the story's, and neither are the tables the line showed, except that the story keeps the caption of a menu for as long as the menu shows. A run that stands between two lines begins the next one, which is over already, with no instruction executed, where the output that the line before it kept for it is a whole line.
    ///
    /// `INSTRUMENTED` is whether the loop watches each instruction for the run. Both loops execute the same instructions and stop for the same reasons.
    pub(super) fn step_loop<const INSTRUMENTED: bool>(
        &mut self,
        host: &mut dyn Host,
        mut limits: Limits,
        errors: &mut Vec<Diagnostic>,
    ) -> Stop {
        if !self.paused {
            self.begin_line();
        }
        if self.line.is_over() {
            self.observe_next(errors);
            if limits.beats == Beats::Stop {
                return self.finish_line(errors);
            }
            self.pass_line(limits.history);
            self.begin_next(limits.history, errors);
        }
        loop {
            if INSTRUMENTED && let Some(stop) = self.halt_before(&mut limits.watched) {
                self.paused = true;
                return stop;
            }
            self.callback_limit = limits.callback_steps;
            self.callback_left = limits.callback_steps;
            if INSTRUMENTED {
                self.observe_next(errors);
            }
            let ended = self.step::<INSTRUMENTED>(host, errors);
            let has_hit = INSTRUMENTED && self.settle_breaks();
            if let Some(ended) = ended {
                self.release_addresses();
                let last = match self.line.take(&self.heap, self.reading) {
                    Ok(last) => last,
                    Err(error) => return self.end_unshown(error, errors),
                };
                return Stop::Ended {
                    ending: Some(ended.ending),
                    last: last.shows().then_some(last),
                    address: ended.address,
                    tunnel_return: ended.tunnel_return,
                };
            }
            if self.choices.is_menu() {
                self.release_addresses();
                return self.show_menu(limits.history, errors);
            }
            let is_over = self.line.is_over();
            if is_over {
                if limits.beats == Beats::Stop {
                    return self.finish_line(errors);
                }
                self.pass_line(limits.history);
            }
            self.collect_when_wanted();
            if has_hit {
                self.paused = !is_over;
                return Stop::Breakpoint;
            }
            if limits
                .call_depth
                .is_some_and(|depth| self.frames.depth() > depth)
            {
                self.paused = !is_over;
                return Stop::DepthLimit;
            }
            if limits.steps.is_some_and(|steps| self.executed >= steps) {
                self.paused = !is_over;
                return Stop::StepLimit;
            }
            if is_over {
                self.begin_next(limits.history, errors);
            }
        }
    }

    /// Leaves the story between the line that is over, which a run goes on past, and the next one.
    fn pass_line(&mut self, history: History) {
        self.carry_line();
        self.release_addresses();
        self.paused = false;
        self.line.pass();
        self.end_beat(history);
    }

    /// Begins the line after the one that a run went on past. A line that is over already, because the output kept for it is a whole one, is gone past too, which is a step of the run that executes nothing. `errors` are those the run has raised.
    fn begin_next(&mut self, history: History, errors: &[Diagnostic]) {
        self.go_on(history);
        self.begin_line();
        while self.line.is_over() {
            self.observe_next(errors);
            self.pass_line(history);
            self.go_on(history);
            self.begin_line();
        }
    }

    /// Hands the menu that the story shows to the run's caller, or takes the choice that a verdict names. The point the story stopped at for the menu is recorded before the choice is taken, where `history` records.
    fn show_menu(&mut self, history: History, errors: &mut Vec<Diagnostic>) -> Stop {
        match self.menu() {
            Ok(menu) => {
                self.record_end(history);
                self.decide_menu(menu)
            }
            Err(error) => self.end_unshown(error, errors),
        }
    }

    /// Ends the story with `error` where there is no memory for the text of what it is about to show, and drops that text.
    fn end_unshown(&mut self, error: NoMemory, errors: &mut Vec<Diagnostic>) -> Stop {
        let fault = match Fault::from(error) {
            Fault::ScriptError(error) => error.raised_at(self.previous).into(),
            Fault::VmAbort(abort) => abort.into(),
        };
        errors.push(self.diagnostic_of(&fault));
        self.stop();
        self.line.clear();
        self.previous = None;
        Stop::Ended {
            ending: Some(Ending::Error),
            last: None,
            address: None,
            tunnel_return: false,
        }
    }

    /// Hands the line that is over to the run's caller, and leaves the story between it and the next one.
    fn finish_line(&mut self, errors: &mut Vec<Diagnostic>) -> Stop {
        self.carry_line();
        self.release_addresses();
        self.paused = false;
        match self.line.take(&self.heap, self.reading) {
            Ok(beat) => Stop::Beat { beat },
            Err(error) => self.end_unshown(error, errors),
        }
    }

    /// Executes the story's next instruction, and gives the end of the story when that ended it.
    fn step<const INSTRUMENTED: bool>(
        &mut self,
        host: &mut dyn Host,
        errors: &mut Vec<Diagnostic>,
    ) -> Option<Ended> {
        match self.advance::<INSTRUMENTED>(host) {
            Ok(()) => self.ended.take(),
            Err(fault) => {
                errors.push(self.diagnostic_of(&fault));
                self.stop();
                self.line.abandon_end();
                self.previous = None;
                Some(Ended {
                    ending: Ending::Error,
                    address: None,
                    tunnel_return: false,
                })
            }
        }
    }

    /// Executes the next instruction of the flow that is running, or ends the flow where it has none left. `INSTRUMENTED` is whether the run looks at each instruction.
    pub(super) fn advance<const INSTRUMENTED: bool>(
        &mut self,
        host: &mut dyn Host,
    ) -> Result<(), Fault> {
        self.count_beginning();
        let next = self.fetch();
        self.count(host, next.map(|next| next.address));
        match next {
            Some(next) => self.perform::<INSTRUMENTED>(host, next),
            None => self.run_out(),
        }
    }

    /// Counts one executed instruction, and tells the host that the VM is still running once in every [`PROGRESS_STEPS`] of them.
    pub(super) fn count(&mut self, host: &mut dyn Host, address: Option<Address>) {
        self.executed = self.executed.saturating_add(1);
        if self.executed.is_multiple_of(PROGRESS_STEPS) {
            host.progress(address);
        }
    }

    /// Runs the handler of `next` with the story standing right after it, moves the story on to the next statement where that is where it then stands, and notes which beat the instruction belongs to. `INSTRUMENTED` is whether the run looks at each instruction.
    pub(super) fn perform<const INSTRUMENTED: bool>(
        &mut self,
        host: &mut dyn Host,
        next: Next,
    ) -> Result<(), Fault> {
        let after = Some(next.at.at(next.at.instruction().saturating_add(1)));
        self.previous = Some(next.address);
        self.position = after;
        self.last_sequence = Some(next.at.sequence());
        self.executing = Some(next.at);
        self.running = Some(next.address);
        self.note_address(next.address);
        if INSTRUMENTED {
            self.observe(next.address);
        }
        let done = self.execute(host, next.instruction);
        let done = done.and_then(|()| {
            if self.stack.len() > self.most(MOST_VALUES) {
                Err(Raised::StackOverflow.into())
            } else if self.counts.take_refused() {
                Err(NoMemory.into())
            } else {
                Ok(())
            }
        });
        match done {
            Ok(()) => {
                self.settle_addresses();
                if next.last || self.position != after {
                    self.settle();
                }
                self.release_links();
                Ok(())
            }
            Err(fault) => Err(self.raised_by(host, next.address, fault)),
        }
    }

    /// The fault that came out of the instruction at `address`, which from now on names that instruction as the one that raised it, unless an instruction it called back into raised it and is named already. The handler that waits for the fault answers it here, unless it did already.
    fn raised_by(&mut self, host: &mut dyn Host, address: Address, fault: Fault) -> Fault {
        match fault {
            Fault::ScriptError(error) => self.answered(host, error.raised_at(Some(address))),
            Fault::VmAbort(abort) => {
                self.aborted = self.aborted.or(Some(address));
                Fault::VmAbort(abort)
            }
        }
    }

    /// The diagnostic of a fault that ends the story: its message, and the instruction that was executing when it was raised, which is none where none was.
    pub(super) fn diagnostic_of(&self, fault: &Fault) -> Diagnostic {
        let (message, address) = match fault {
            Fault::ScriptError(error) => (self.message_of(error), error.address()),
            Fault::VmAbort(
                abort @ (VmAbort::CallbackSteps { .. } | VmAbort::Work { .. } | VmAbort::RanOut),
            ) => (abort.to_string(), self.previous),
            Fault::VmAbort(
                abort @ (VmAbort::CallbackDepth { .. }
                | VmAbort::Reads { .. }
                | VmAbort::StackUnderflow { .. }
                | VmAbort::Unlinked
                | VmAbort::Misplaced),
            ) => (abort.to_string(), self.aborted),
        };
        Diagnostic {
            severity: Severity::Error,
            message,
            address,
        }
    }

    /// What the diagnostic of a script error that ends the story says: the message, or the value that was raised when it is a string or a number, or what kind of value it is.
    fn message_of(&self, error: &ScriptError) -> String {
        match error.payload() {
            Payload::Message(message) => said(message),
            Payload::Value(value) => match self.plain(*value) {
                Value::String(string) => said(self.heap.string(string).unwrap_or_default()),
                Value::Number(number) => number_text(number),
                other @ (Value::Nil
                | Value::Void
                | Value::Bool(_)
                | Value::Text(_)
                | Value::Table(_)
                | Value::Closure(_)
                | Value::Tuple(_)
                | Value::Symbol(_)
                | Value::Builtin(_)
                | Value::Iterator(_)
                | Value::Tag(_)
                | Value::Userdata(_)
                | Value::VarPtr(_)) => {
                    alloc::format!("(error object is a {} value)", self.type_name(other))
                }
            },
        }
    }

    /// Runs the handler of `instruction`.
    #[expect(
        clippy::too_many_lines,
        reason = "the match lists every instruction, and each arm calls the instruction's handler"
    )]
    pub(super) fn execute(
        &mut self,
        host: &mut dyn Host,
        instruction: Instruction,
    ) -> Result<(), Fault> {
        match instruction {
            Instruction::LineStart(_) => Ok(()),
            Instruction::Text(string) => self.write_string(string),
            Instruction::Newline => {
                self.write_line_end();
                Ok(())
            }
            Instruction::Out => self.write_value(host),
            Instruction::BeginTag => {
                self.open_tag();
                Ok(())
            }
            Instruction::EndTag => self.close_tag(),
            Instruction::Tag(string) => self.write_whole_tag(string),
            Instruction::BeginString => {
                self.begin_capture();
                Ok(())
            }
            Instruction::EndString(form) => self.end_capture(form),
            Instruction::Run(mark) => self.write_mark(mark),
            Instruction::Str { string, form } => self.push_string(string, form),
            Instruction::Int(number) => self.push(Value::Number(f64::from(number))),
            Instruction::Num(number) => self.push_number(number),
            Instruction::Const(Constant::Nil) => self.push(Value::Nil),
            Instruction::Const(Constant::Void) => self.push(Value::Void),
            Instruction::Const(Constant::True) => self.push(Value::Bool(true)),
            Instruction::Const(Constant::False) => self.push(Value::Bool(false)),
            Instruction::Const(Constant::Cleared) => {
                let mark = self.cleared_mark();
                self.push(mark)
            }
            Instruction::Sym(symbol) => self.push_symbol(symbol),
            Instruction::VarPtr {
                name,
                scope: scope @ (PointerScope::Nearest | PointerScope::Global),
            } => self.push_pointer(name, scope),
            Instruction::MakeTable { pairs, last, form } => self.make_table(pairs, last, form),
            Instruction::MakeClosure { captures, arity } => self.make_closure(captures, arity),
            Instruction::Dup => self.duplicate(),
            Instruction::Pop => self.pop(1).map(drop),
            Instruction::Pack(count) => self.pack(count),
            Instruction::Unpack(count) => self.unpack(count),
            Instruction::DeclareValue(global) => {
                self.declare_value(global);
                Ok(())
            }
            Instruction::GuardValue { to, values } => {
                self.guard_value(to, values);
                Ok(())
            }
            Instruction::Index => self.index(host),
            Instruction::StoreIndex => self.store_index(host),
            Instruction::GetVar(name) => self.get_variable(host, name),
            Instruction::SetVar { name, assignment } if !assignment.is_root_slotted() => {
                self.set_variable(host, name, assignment)
            }
            Instruction::BeginScope => self.begin_scope(),
            Instruction::EndScope => {
                self.frames.end_scope();
                Ok(())
            }
            Instruction::Intrinsic(operator) => {
                if operator.is_function() {
                    self.count_call_of_operator();
                }
                self.operate(host, operator)
            }
            Instruction::Native {
                name,
                arguments,
                form,
            } => self.call_native(host, name, arguments, form),
            Instruction::CallStd {
                name,
                arity,
                result,
            } => {
                self.call_library(host, name, arity)?;
                if result == CallResult::Discard {
                    self.stack.pop();
                }
                Ok(())
            }
            Instruction::Jump { to } => {
                self.jump(to);
                Ok(())
            }
            Instruction::JumpIfFalse {
                to,
                truth,
                decision,
                alternator: _,
            } => self.jump_if_false(to, truth, decision),
            Instruction::JumpIfKeep { to, keep, decision } => self.jump_if_keep(to, keep, decision),
            Instruction::Call { symbol, arguments } => self.call_symbol(symbol, arguments),
            Instruction::CallVar { name, arguments } => self.call_variable(host, name, arguments),
            Instruction::CallValue { arguments, callee } => {
                self.call_value(host, arguments, callee)
            }
            Instruction::CallMethod {
                name,
                arguments,
                receiver,
            } => self.call_method(host, name, arguments, receiver),
            Instruction::Return => self.return_from_function(),
            Instruction::EnterBlock(block) => self.enter_block(block),
            Instruction::Leave(to) => self.leave(to),
            Instruction::Choice { to, form } => self.raise_choice(to, form),
            Instruction::Done(DoneForm::Always) => self.done(),
            Instruction::Done(DoneForm::WhenChoicesWait) => self.done_for_choices(),
            Instruction::End => self.end_story(),
            Instruction::JumpSym { symbol, arguments } => self.jump_to_symbol(symbol, arguments),
            Instruction::JumpVar(name) => self.jump_to_variable(name),
            Instruction::Tunnel { symbol, arguments } => self.tunnel_to_symbol(symbol, arguments),
            Instruction::TunnelVar(name) => self.tunnel_to_variable(name),
            Instruction::TunnelReturn => self.return_from_tunnel(),
            Instruction::Thread { to } => self.fork_thread(to),
            Instruction::Visit(symbol) => {
                self.visit(symbol);
                Ok(())
            }
            Instruction::GetCount(symbol) => {
                self.push_visits(symbol);
                Ok(())
            }
            Instruction::VisitIndex(symbol) => {
                self.push_visit_index(symbol);
                Ok(())
            }
            Instruction::ShuffleIndex(symbol) => self.push_shuffled(symbol),
            Instruction::CountOf(form) => self.count_of(form),
            Instruction::VarPtr {
                scope: PointerScope::RootSlot,
                ..
            }
            | Instruction::SetVar { .. } => Err(VmAbort::Unlinked.into()),
        }
    }

    /// Pushes `value`.
    #[expect(
        clippy::unnecessary_wraps,
        reason = "it is the handler of the instructions that push a constant, and a handler returns a result"
    )]
    fn push(&mut self, value: Value) -> Result<(), Fault> {
        self.stack.push(value);
        Ok(())
    }

    /// `Str`: pushes a string of the program, as a string or as story text.
    fn push_string(&mut self, string: StringIndex, form: StrForm) -> Result<(), Fault> {
        let value = self.linked_string(string, form).ok_or(VmAbort::Unlinked)?;
        self.stack.push(value);
        Ok(())
    }

    /// `Num`: pushes a number of the program.
    fn push_number(&mut self, number: NumberIndex) -> Result<(), Fault> {
        let number = self.program.numbers().get(number);
        self.stack
            .push(Value::Number(number.ok_or(VmAbort::Unlinked)?));
        Ok(())
    }

    /// `Sym`: pushes the value that names a symbol of the program.
    fn push_symbol(&mut self, symbol: SymbolId) -> Result<(), Fault> {
        let symbol = SymbolRef::new(symbol.get(), self.program.generation());
        self.stack.push(Value::Symbol(symbol));
        Ok(())
    }

    /// `Dup`: pushes the value on top of the stack again.
    fn duplicate(&mut self) -> Result<(), Fault> {
        let top = self.own().last().copied();
        let top = top.ok_or(VmAbort::StackUnderflow { needed: 1, held: 0 })?;
        self.stack.push(top);
        Ok(())
    }

    /// `Pack`: pops `count` values and pushes the one multiple value they make. The last of them gives each of its values and the others one each, as the values of a call's arguments are taken.
    fn pack(&mut self, count: u32) -> Result<(), Fault> {
        let base = self.floor(count as usize)?;
        let mut values = Vec::new();
        self.gather(base, &mut values);
        self.stack.truncate(base);
        if count == 0
            && let Some(Value::Tuple(tuple)) = self.own().last().copied()
        {
            let held = self.heap.tuple(tuple).unwrap_or_default();
            let first = held.first().copied().unwrap_or(Value::Nil);
            values.extend(held.iter().skip(1));
            self.stack.pop();
            self.stack.push(first);
        }
        let packed = self.heap.new_tuple(values);
        self.stack.push(Value::Tuple(packed));
        Ok(())
    }

    /// `Unpack`: pops a value and pushes `count` values of it, the first on top: its own values when it holds several, and nil for each it does not have.
    fn unpack(&mut self, count: u32) -> Result<(), Fault> {
        let count = count as usize;
        if count > MOST_VALUES {
            return Err(Raised::StackOverflow.into());
        }
        let value = self.pop_one()?;
        let base = self.stack.len();
        self.stack.resize(base.saturating_add(count), Value::Nil);
        let values = match value {
            Value::Tuple(tuple) => self.heap.tuple(tuple).unwrap_or_default(),
            Value::Void => &[],
            Value::Nil
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => core::slice::from_ref(&value),
        };
        let slots = self.stack.get_mut(base..).unwrap_or_default();
        for (slot, value) in slots.iter_mut().rev().zip(values) {
            *slot = self.heap.single(*value);
        }
        Ok(())
    }

    /// `MakeTable`: pops `pairs` keys with their values, and pushes a table that holds them. A key given twice keeps its first place and its last value, a nil value makes no entry, and neither does a key whose guarded code failed in a declaration, and the table has the array part and the hash part that Luau gives a constructor of its list items and its named entries. Where `last` says the last pair is spread, its values go to its key and the whole-number keys after it. A call that returned nothing has none to give: it writes no entry, and its place in the list keeps its slot, as Luau's compiler counts one for a call. The running function's `...` takes a slot for each value it holds and none where it holds none, and it is the multiple value that a local of the function holds. A table whose `form` says that it was written as a part of a definition is one that the definition fills in.
    fn make_table(&mut self, pairs: u32, last: LastValue, form: TableForm) -> Result<(), Fault> {
        let count = (pairs as usize).saturating_mul(2);
        let base = self.floor(count)?;
        let written = self.stack.get(base..).unwrap_or_default();
        let (written, _) = written.as_chunks::<2>();
        let given = |index: usize, value: Value| {
            let spread = last == LastValue::Spread && index.saturating_add(1) == written.len();
            match (spread, value) {
                (true, Value::Tuple(tuple)) => match self.heap.tuple(tuple) {
                    Some([]) if !self.frames.holds(value) => Given::Nothing,
                    Some(values) => Given::Each(values),
                    None => Given::One,
                },
                (true, Value::Void) => Given::Nothing,
                _ => Given::One,
            }
        };
        let (mut listed, mut named) = (0_usize, 0_usize);
        for (index, [key, value]) in written.iter().enumerate() {
            let next = self.heap.single(*key) == Value::Number((listed.saturating_add(1)) as f64);
            let slots = match given(index, *value) {
                Given::Each(values) => values.len(),
                Given::One | Given::Nothing => 1,
            };
            if next {
                listed = listed.saturating_add(slots);
            } else {
                named = named.saturating_add(1);
            }
        }
        let mut table = Table::with_capacity(listed, named)?;
        for (index, [key, value]) in written.iter().enumerate() {
            let key = self.heap.single(*key);
            if key.is_nil() && self.is_failed_value(base.saturating_add(index.saturating_mul(2))) {
                continue;
            }
            match (given(index, *value), key) {
                (Given::Each(values), Value::Number(first)) => {
                    for (value, offset) in values.iter().zip(0_u32..) {
                        let key = Value::Number(first + f64::from(offset));
                        table.set(key, self.heap.single(*value))?;
                    }
                }
                (Given::Nothing, Value::Number(_)) => {}
                _ => table.set(key, self.heap.single(*value))?,
            }
        }
        self.stack.truncate(base);
        let table = self.heap.new_table(table);
        if form == TableForm::Written {
            self.mark_written(table);
        }
        self.stack.push(Value::Table(table));
        Ok(())
    }

    /// `BeginScope`: opens a scope of local variables.
    fn begin_scope(&mut self) -> Result<(), Fault> {
        if self.frames.begin_scope(self.most(MOST_SCOPES)) {
            Ok(())
        } else {
            Err(Raised::StackOverflow.into())
        }
    }

    /// `EnterBlock`: enters the body of the block `block` of the statement that is executing.
    fn enter_block(&mut self, block: u32) -> Result<(), Fault> {
        let at = self.executing.ok_or(VmAbort::Unlinked)?;
        let entered = BlockEntry {
            sequence: at.sequence(),
            entry: at.entry(),
            block,
        };
        let body = self.block(entered).ok_or(VmAbort::Unlinked)?.body;
        self.frames.enter_block(entered);
        self.position = Some(Position::new(body, 0, 0));
        Ok(())
    }

    /// `Leave`: leaves the body of the nearest loop, and goes on after the loop or with its next pass.
    fn leave(&mut self, to: LeaveTo) -> Result<(), Fault> {
        while let Some(left) = self.frames.leave_block() {
            let block = *self.block(left).ok_or(VmAbort::Unlinked)?;
            if !block.form.is_loop() {
                continue;
            }
            let instruction = match to {
                LeaveTo::Break => block.break_to.ok_or(VmAbort::Misplaced)?,
                LeaveTo::Continue => block.resume,
            };
            self.position = Some(Position::new(left.sequence, left.entry, instruction));
            return Ok(());
        }
        Err(VmAbort::Misplaced.into())
    }

    /// `JumpIfFalse`: pops a value, and jumps to `to` when it is not true. A verdict that waits for a decision says whether it is, whatever the value holds.
    fn jump_if_false(&mut self, to: u32, truth: Truth, decision: Decision) -> Result<(), Fault> {
        let value = self.pop_one()?;
        let value = self.heap.single(value);
        let holds = match truth {
            Truth::Luau => {
                let holds = is_true(value);
                if decision == Decision::Site && !self.decides_quietly() {
                    self.decide(|_| Ok(holds))?
                } else {
                    holds
                }
            }
            Truth::Story if decision == Decision::Site => {
                self.decide(|story| story.read_truth(value))?
            }
            Truth::Story => self.read_truth(value)?,
        };
        if !holds {
            self.jump(to);
        }
        Ok(())
    }

    /// `JumpIfKeep`: jumps to `to` and keeps the value on top of the stack when that decides the result of an `and` or an `or`, and otherwise pops it. Where a verdict that waits for a decision says otherwise than the value does, the value kept is the verdict.
    fn jump_if_keep(&mut self, to: u32, keep: Keep, decision: Decision) -> Result<(), Fault> {
        let top = self.pop_one()?;
        let top = self.heap.single(top);
        let natural = is_true(top);
        let holds = if decision == Decision::Site && !self.decides_quietly() {
            self.decide(|_| Ok(natural))?
        } else {
            natural
        };
        let decides = match keep {
            Keep::And => !holds,
            Keep::Or => holds,
        };
        if decides {
            let kept = if holds == natural {
                top
            } else {
                Value::Bool(holds)
            };
            self.stack.push(kept);
            self.jump(to);
        }
        Ok(())
    }

    /// Whether a decision of a Luau expression goes unlisted where the story stands: inside a function, and while the declarations run.
    fn decides_quietly(&self) -> bool {
        self.declaring.is_some() || self.executing.is_some_and(|at| self.in_function(at))
    }

    /// The value that the condition of the executing jump takes: that of the verdict that waits for it, or `natural`. It is listed among those the operation took.
    ///
    /// # Errors
    ///
    /// What `natural` raises, and Luau's memory error where there is no memory to list the condition.
    fn decide(
        &mut self,
        natural: impl FnOnce(&mut Self) -> Result<bool, Fault>,
    ) -> Result<bool, Fault> {
        let site = self.running.ok_or(VmAbort::Unlinked)?;
        let value = match self.script.take_condition(site) {
            Some(verdict) => verdict,
            None => natural(self)?,
        };
        self.conditions.try_reserve(1).map_err(|_| NoMemory)?;
        self.conditions.push(ConditionTaken { site, value });
        Ok(value)
    }

    /// What [`Story::story_truth`] says of `value`, for a condition of the script, which reads the table it asks for an entry.
    fn read_truth(&mut self, value: Value) -> Result<bool, Fault> {
        if let Value::Table(table) = value {
            self.note_fields(table);
        }
        self.story_truth(value)
    }

    /// What a story's own logic counts `value` as: false for nil, false, zero, the empty string and a table with no entry, and true for anything else.
    pub(super) fn story_truth(&self, value: Value) -> Result<bool, Fault> {
        match value {
            Value::Nil | Value::Void => Ok(false),
            Value::Bool(holds) => Ok(holds),
            Value::Number(number) => Ok(number != 0.0),
            Value::String(string) => Ok(self
                .heap
                .string(string)
                .is_some_and(|text| !text.is_empty())),
            Value::Table(table) => {
                let held = self.heap.table(table);
                let entries = held.is_some_and(|held| held.entries().next().is_some());
                let inherited = || {
                    let fields = self.heap.block_fields(table).into_iter();
                    self.heap.is_block(table) && !fields.into_iter().all(|(_, held)| held.is_nil())
                };
                Ok(entries || self.globals.is_table(table) || inherited())
            }
            Value::Symbol(symbol) => Err(Raised::ConditionTarget {
                label: self.symbol_label(symbol),
            }
            .into()),
            Value::Text(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => Ok(true),
        }
    }

    /// The values on the stack that are the running function's own: those above where its frame began. An instruction reads and takes none below them, so a function never reaches what its caller, or a library function that called it back, keeps on the stack.
    pub(super) fn own(&self) -> &[Value] {
        self.stack.get(self.frames.bottom()..).unwrap_or_default()
    }

    /// The running function's own values, to change where they stand.
    pub(super) fn own_mut(&mut self) -> &mut [Value] {
        let bottom = self.frames.bottom();
        self.stack.get_mut(bottom..).unwrap_or_default()
    }

    /// Where the stack stands below its top `count` values, which are the running function's own.
    pub(super) fn floor(&self, count: usize) -> Result<usize, Fault> {
        let bottom = self.frames.bottom();
        let held = self.stack.len().saturating_sub(bottom);
        let kept = held.checked_sub(count);
        let kept = kept.ok_or(VmAbort::StackUnderflow {
            needed: count,
            held,
        })?;
        Ok(bottom.saturating_add(kept))
    }

    /// Takes the top `count` values off the stack, in the order they were pushed.
    pub(super) fn pop(&mut self, count: usize) -> Result<Vec<Value>, Fault> {
        let base = self.floor(count)?;
        Ok(self.stack.split_off(base))
    }

    /// Takes the value on top of the stack, which is the running function's own.
    pub(super) fn pop_one(&mut self) -> Result<Value, Fault> {
        self.floor(1)?;
        let top = self.stack.pop();
        Ok(top.ok_or(VmAbort::StackUnderflow { needed: 1, held: 0 })?)
    }

    /// Adds the stack's values from `base` on to `values`, as the arguments of a call are taken: the last gives each value it holds and none when it is no value at all, and each one before it gives one.
    pub(super) fn gather(&self, base: usize, values: &mut Vec<Value>) {
        let written = self.stack.get(base..).unwrap_or_default();
        let Some((last, earlier)) = written.split_last() else {
            return;
        };
        values.extend(earlier.iter().map(|value| self.heap.single(*value)));
        match *last {
            Value::Tuple(tuple) => values.extend(self.heap.tuple(tuple).unwrap_or_default()),
            Value::Void => {}
            last @ (Value::Nil
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_)) => values.push(last),
        }
    }
}

/// What a pair of a table constructor gives the table.
enum Given<'heap> {
    /// One value: the pair's own, the first of those it holds where it holds several, and nil where it has none.
    One,
    /// Each of these values, to the pair's key and the whole-number keys after it: what the last pair holds where the constructor's code spreads it. It takes a slot for each, so the running function's `...` takes none where it holds none.
    Each(&'heap [Value]),
    /// No value and no entry: the last pair where the constructor's code spreads it and it is a call that returned nothing, whose place in the list keeps its slot.
    Nothing,
}

/// Whether Luau counts `value` as true: everything but nil and false.
pub(super) const fn is_true(value: Value) -> bool {
    !matches!(value, Value::Nil | Value::Void | Value::Bool(false))
}

/// `message` as a diagnostic says it, or what the memory error says where there is no memory for it.
fn said(message: &[u8]) -> String {
    readable(message).unwrap_or_else(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Body, BodyKind, Code, Function, Packed, Statement};
    use spark_program::{Address, Decision, IntrinsicOp, Keep, LeaveTo, Truth};

    use super::{ConditionTaken, Ending, RunOptions, Stop};
    use crate::fixture::{
        Silent, evaluate, evaluate_beside, evaluate_statements, number, text, vm,
    };
    use crate::host::PROGRESS_STEPS;
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Status, Vm};

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn gives(values: &[SurfaceValue]) -> Returned {
        Ok(values.to_vec())
    }

    fn raises(message: &str) -> Returned {
        Err(message.into())
    }

    /// A function that returns the numbers 10 and 20.
    fn two() -> Function {
        Function::named("two").body(&[Code::Int(10), Code::Int(20), Code::Pack(2), Code::Return])
    }

    /// A function that returns nothing.
    fn none() -> Function {
        Function::named("none").body(&[Code::Void, Code::Return])
    }

    /// A function that returns the arguments it is given.
    fn pass() -> Function {
        Function::named("pass")
            .variadic()
            .body(&[Code::get("__varargs$"), Code::Return])
    }

    /// The address of the instruction `index` of the first chunk of `vm`'s program whose code is `length` instructions long.
    fn address_in(vm: &Vm<Silent>, length: usize, index: u32) -> Address {
        let mut chunks = vm.program().chunks();
        let chunk = chunks.find(|chunk| chunk.code().len() == length).unwrap();
        chunk.address(index)
    }

    fn steps(steps: u64) -> RunOptions<'static> {
        RunOptions {
            steps: Some(steps),
            ..RunOptions::default()
        }
    }

    fn call_depth(depth: u32) -> RunOptions<'static> {
        RunOptions {
            call_depth: Some(depth),
            ..RunOptions::default()
        }
    }

    fn ended(stop: &Stop) -> Option<Ending> {
        match stop {
            Stop::Ended { ending, .. } => *ending,
            Stop::Beat { .. }
            | Stop::Choices { .. }
            | Stop::Chose { .. }
            | Stop::StepLimit
            | Stop::DepthLimit
            | Stop::Breakpoint
            | Stop::Decision { .. }
            | Stop::Left { .. } => None,
        }
    }

    #[test]
    fn a_constant_pushes_its_value() {
        let code = [
            Code::Nil,
            Code::True,
            Code::False,
            Code::Int(-3),
            Code::Num(1.5),
            Code::str("text"),
            Code::Dup,
            Code::Pack(7),
            Code::Return,
        ];

        assert_eq!(
            evaluate(&code),
            gives(&[
                SurfaceValue::Nil,
                SurfaceValue::Bool(true),
                SurfaceValue::Bool(false),
                number(-3.0),
                number(1.5),
                text("text"),
                text("text"),
            ])
        );
    }

    #[test]
    fn a_pack_makes_one_value_of_several_and_takes_the_last_as_each_value_it_holds() {
        let pack = |code: &[Code]| {
            let mut code = Vec::from(code);
            code.push(Code::Return);
            evaluate_beside(&[two()], &code)
        };
        let two = Code::call("two", 0);

        assert_eq!(
            pack(&[Code::Int(1), two.clone(), Code::Pack(2)]),
            gives(&[number(1.0), number(10.0), number(20.0)])
        );
        assert_eq!(
            pack(&[two.clone(), Code::Int(1), Code::Pack(2)]),
            gives(&[number(10.0), number(1.0)])
        );
        assert_eq!(
            pack(&[Code::Void, Code::Int(1), Code::Pack(2)]),
            gives(&[SurfaceValue::Nil, number(1.0)])
        );
        assert_eq!(
            pack(&[Code::Int(1), Code::Void, Code::Pack(2)]),
            gives(&[number(1.0)])
        );
        assert_eq!(pack(&[Code::Pack(0)]), gives(&[]));
        assert_eq!(
            pack(&[two, Code::Pack(0), Code::Pack(2)]),
            gives(&[number(10.0), number(20.0)])
        );
    }

    #[test]
    fn an_unpack_gives_as_many_values_as_it_is_asked_for_with_the_first_on_top() {
        let unpack = |value: Code, count: u32| {
            let code = [value, Code::Unpack(count), Code::Pack(count), Code::Return];
            evaluate_beside(&[two()], &code)
        };
        let two = Code::call("two", 0);

        assert_eq!(
            unpack(two.clone(), 3),
            gives(&[SurfaceValue::Nil, number(20.0), number(10.0)])
        );
        assert_eq!(unpack(two, 1), gives(&[number(10.0)]));
        assert_eq!(
            unpack(Code::Int(7), 2),
            gives(&[SurfaceValue::Nil, number(7.0)])
        );
        assert_eq!(
            unpack(Code::Void, 2),
            gives(&[SurfaceValue::Nil, SurfaceValue::Nil])
        );
        assert_eq!(unpack(Code::Int(7), 2_000_000), raises("stack overflow"));
    }

    /// The table that `code` leaves on the stack, read back through a global: how many slots its array part has, how many keys its hash part has room for, and its entries as a copy.
    fn made(code: &[Code]) -> (usize, usize, SurfaceValue) {
        let mut code = Vec::from(code);
        code.extend([Code::set("made"), Code::Done]);
        let mut packed = Packed::of_scene(&code);
        packed.function(two()).function(none()).function(pass());
        let mut vm = vm(&packed);
        let ran = vm.run(&RunOptions::default());
        assert_eq!(ran.diagnostics, [], "{code:?}");
        let name = vm.story.heap.intern(b"made");
        let slot = vm.story.globals.slot_of(name).unwrap();
        let Some(Value::Table(table)) = vm.story.globals.get(slot, &vm.story.heap) else {
            panic!("no table");
        };
        let held = vm.story.heap.table(table).unwrap();
        let sizes = (held.array_size(), held.hash_size());
        (sizes.0, sizes.1, vm.global("made").unwrap())
    }

    fn list(numbers: &[f64]) -> SurfaceValue {
        SurfaceValue::List(numbers.iter().copied().map(number).collect())
    }

    #[test]
    fn a_table_constructor_sizes_its_table_for_its_list_items_and_its_named_entries() {
        let listed = [
            Code::Int(1),
            Code::Int(10),
            Code::Int(2),
            Code::Int(20),
            Code::Int(3),
            Code::Int(30),
            Code::MakeTable { pairs: 3 },
        ];
        let named = [
            Code::str("a"),
            Code::Int(1),
            Code::str("b"),
            Code::Int(2),
            Code::str("c"),
            Code::Int(3),
            Code::MakeTable { pairs: 3 },
        ];
        let mixed = [
            Code::Int(1),
            Code::Int(10),
            Code::str("x"),
            Code::Int(1),
            Code::Int(2),
            Code::Int(20),
            Code::MakeTable { pairs: 3 },
        ];

        assert_eq!(made(&listed), (3, 0, list(&[10.0, 20.0, 30.0])));
        let (array, hash, _) = made(&named);
        assert_eq!((array, hash), (0, 4));
        let (array, hash, _) = made(&mixed);
        assert_eq!((array, hash), (2, 1));
        let (array, hash, _) = made(&[Code::MakeTable { pairs: 0 }]);
        assert_eq!((array, hash), (0, 0));
    }

    #[test]
    fn a_table_constructor_spreads_its_last_value_where_its_code_says_so() {
        let two = Code::call("two", 0);
        let last = [
            Code::Int(1),
            Code::Int(5),
            Code::Int(2),
            two.clone(),
            Code::MakeTableSpread { pairs: 2 },
        ];
        let earlier = [
            Code::Int(1),
            two.clone(),
            Code::Int(2),
            Code::Int(5),
            Code::MakeTableSpread { pairs: 2 },
        ];
        let single = [Code::Int(1), two, Code::MakeTable { pairs: 1 }];

        assert_eq!(made(&last), (3, 0, list(&[5.0, 10.0, 20.0])));
        assert_eq!(made(&earlier), (2, 0, list(&[10.0, 5.0])));
        assert_eq!(made(&single), (1, 0, list(&[10.0])));
    }

    #[test]
    fn a_table_constructor_writes_no_entry_for_a_last_call_that_returned_nothing() {
        let keyed = |last: &[Code]| {
            let earlier = [
                Code::Int(3),
                Code::str("keep"),
                Code::Int(1),
                Code::str("a"),
                Code::Int(2),
                Code::str("b"),
                Code::Int(3),
            ];
            let spread = Code::MakeTableSpread { pairs: 4 };
            [&earlier[..], last, &[spread]].concat()
        };
        let texts = |texts: &[&str]| SurfaceValue::List(texts.iter().copied().map(text).collect());
        let none = Code::call("none", 0);
        let of_the_library = [Code::Int(2), Code::str("x"), Code::call_std("select", 2)];
        let a_nil = [Code::Nil, Code::call("pass", 1)];
        let alone = [
            Code::Int(1),
            none.clone(),
            Code::MakeTableSpread { pairs: 1 },
        ];
        let named = [
            Code::str("x"),
            Code::Int(1),
            Code::Int(1),
            none.clone(),
            Code::MakeTableSpread { pairs: 2 },
        ];
        let same = [
            Code::Int(1),
            Code::str("keep"),
            Code::Int(1),
            none.clone(),
            Code::MakeTableSpread { pairs: 2 },
        ];

        let kept = (3, 1, texts(&["a", "b", "keep"]));
        assert_eq!(made(&keyed(core::slice::from_ref(&none))), kept);
        assert_eq!(made(&keyed(&of_the_library)), kept);
        assert_eq!(made(&keyed(&a_nil)), (3, 1, texts(&["a", "b"])));
        assert_eq!(made(&keyed(&[Code::call("pass", 0)])), kept);
        let (array, hash, _) = made(&alone);
        assert_eq!((array, hash), (1, 0));
        let (array, hash, _) = made(&named);
        assert_eq!((array, hash), (1, 1));
        assert_eq!(made(&same), (1, 1, texts(&["keep"])));
    }

    #[test]
    fn a_table_constructor_keeps_a_slot_for_a_last_call_and_none_for_a_last_varargs_without_values()
    {
        let holed = |last: &[Code]| {
            let earlier = [
                Code::Int(1),
                Code::str("a"),
                Code::Int(2),
                Code::Nil,
                Code::Int(3),
                Code::Nil,
                Code::Int(4),
                Code::str("d"),
                Code::Int(5),
            ];
            let length = [
                Code::MakeTableSpread { pairs: 5 },
                Code::Intrinsic(IntrinsicOp::Length),
                Code::Return,
            ];
            [&earlier[..], last, &length].concat()
        };
        let variadic =
            |name: &str, last: &[Code]| Function::named(name).variadic().body(&holed(last));
        let functions = [
            none(),
            pass(),
            variadic("given", &[Code::get("__varargs$")]),
            variadic("inner", &[Code::call("pass", 0)]),
            variadic("relay", &[Code::get("__varargs$"), Code::call("pass", 1)]),
        ];
        let length = |code: &[Code]| evaluate_beside(&functions, code);
        let of = |last: &[Code]| length(&holed(last));
        let passed = |arguments: &[Code]| {
            let count = u16::try_from(arguments.len()).unwrap();
            of(&[arguments, &[Code::call("pass", count)]].concat())
        };
        let called = |function: &str, arguments: &[Code]| {
            let count = u16::try_from(arguments.len()).unwrap();
            length(&[arguments, &[Code::call(function, count), Code::Return]].concat())
        };
        let e = || Code::str("e");
        let is = |length: f64| gives(&[number(length)]);

        assert_eq!(of(&[Code::call("none", 0)]), is(1.0));
        assert_eq!(
            of(&[Code::Int(2), e(), Code::call_std("select", 2)]),
            is(1.0)
        );
        assert_eq!(passed(&[]), is(1.0));
        assert_eq!(passed(&[e()]), is(5.0));
        assert_eq!(passed(&[e(), Code::str("f")]), is(6.0));
        assert_eq!(passed(&[Code::Nil]), is(1.0));
        assert_eq!(passed(&[Code::Nil, Code::Nil]), is(4.0));
        assert_eq!(passed(&[e(), Code::Nil]), is(5.0));
        assert_eq!(called("given", &[]), is(4.0));
        assert_eq!(called("given", &[Code::Nil]), is(1.0));
        assert_eq!(called("given", &[e()]), is(5.0));
        assert_eq!(called("inner", &[]), is(1.0));
        assert_eq!(called("inner", &[e()]), is(1.0));
        assert_eq!(called("relay", &[]), is(1.0));
        assert_eq!(called("relay", &[e()]), is(5.0));
        assert_eq!(called("relay", &[Code::Nil]), is(1.0));
    }

    #[test]
    fn a_table_constructor_keeps_the_last_value_of_a_key_and_no_entry_for_nil() {
        let read = |pairs: &[Code], key: Code| {
            let mut code = Vec::from(pairs);
            let pairs = u32::try_from(pairs.len() / 2).unwrap();
            code.extend([Code::MakeTable { pairs }, key, Code::Index, Code::Return]);
            evaluate(&code)
        };
        let twice = [Code::str("a"), Code::Int(1), Code::str("a"), Code::Int(2)];
        let hole = [
            Code::Int(1),
            Code::Int(10),
            Code::Int(2),
            Code::Nil,
            Code::Int(3),
            Code::Int(30),
        ];
        let length = |pairs: &[Code]| {
            let mut code = Vec::from(pairs);
            let pairs = u32::try_from(pairs.len() / 2).unwrap();
            code.extend([
                Code::MakeTable { pairs },
                Code::Intrinsic(IntrinsicOp::Length),
                Code::Return,
            ]);
            evaluate(&code)
        };

        let cleared = [Code::Int(3), Code::str("keep"), Code::Int(3), Code::Void];

        assert_eq!(read(&twice, Code::str("a")), gives(&[number(2.0)]));
        assert_eq!(read(&cleared, Code::Int(3)), gives(&[SurfaceValue::Nil]));
        assert_eq!(read(&hole, Code::Int(2)), gives(&[SurfaceValue::Nil]));
        assert_eq!(read(&hole, Code::Int(3)), gives(&[number(30.0)]));
        assert_eq!(length(&hole), gives(&[number(3.0)]));
        assert_eq!(
            read(&[Code::Nil, Code::Int(1)], Code::Int(1)),
            raises("table index is nil")
        );
        assert_eq!(
            read(&[Code::Num(f64::NAN), Code::Int(1)], Code::Int(1)),
            raises("table index is NaN")
        );
    }

    #[test]
    fn a_block_s_body_runs_in_the_scope_its_statement_opened_for_it() {
        let branch = Statement::new(&[
            Code::get("x"),
            Code::jump_if_false(5),
            Code::BeginScope,
            Code::EnterBlock(0),
            Code::EndScope,
        ])
        .block(Body::new(BodyKind::Plain, &[], 4).of(&[
            Statement::new(&[Code::Int(2), Code::set("x")]),
            Statement::new(&[Code::Int(7), Code::local("y")]),
        ]));
        let statements = [
            Statement::new(&[Code::Int(1), Code::local("x")]),
            branch,
            Statement::new(&[Code::get("x"), Code::get("y"), Code::Pack(2), Code::Return]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(2.0), SurfaceValue::Nil])
        );
    }

    /// The statement `if i == <number> then <leave> end`, as a compiler writes it inside the body of a loop whose every pass has a scope of its own: the code closes the branch's scope and the pass's before it leaves.
    fn leaving_at(number: i32, to: LeaveTo) -> Statement {
        Statement::new(&[
            Code::get("i"),
            Code::Int(number),
            Code::Intrinsic(IntrinsicOp::Equal),
            Code::jump_if_false(7),
            Code::BeginScope,
            Code::EnterBlock(0),
            Code::EndScope,
        ])
        .block(Body::new(
            BodyKind::Plain,
            &[Code::EndScope, Code::EndScope, Code::Leave(to)],
            6,
        ))
    }

    #[test]
    fn a_loop_s_body_runs_each_pass_in_a_scope_of_its_own_and_a_leave_goes_on_where_the_block_says()
    {
        let body = [
            Statement::new(&[
                Code::get("i"),
                Code::Int(1),
                Code::Intrinsic(IntrinsicOp::Add),
                Code::set("i"),
            ]),
            Statement::new(&[Code::get("i"), Code::local("pass")]),
            leaving_at(3, LeaveTo::Continue),
            leaving_at(6, LeaveTo::Break),
            Statement::new(&[
                Code::get("sum"),
                Code::get("pass"),
                Code::Intrinsic(IntrinsicOp::Add),
                Code::set("sum"),
            ]),
        ];
        let repeat = Statement::new(&[
            Code::BeginScope,
            Code::Int(10),
            Code::local("limit"),
            Code::get("i"),
            Code::get("limit"),
            Code::Intrinsic(IntrinsicOp::Less),
            Code::jump_if_false(11),
            Code::BeginScope,
            Code::EnterBlock(0),
            Code::EndScope,
            Code::Jump { to: 3 },
            Code::EndScope,
        ])
        .block(
            Body::new(BodyKind::PassLoop, &[], 10)
                .breaking_to(11)
                .of(&body),
        );
        let statements = [
            Statement::new(&[Code::Int(0), Code::local("i")]),
            Statement::new(&[Code::Int(0), Code::local("sum")]),
            repeat,
            Statement::new(&[
                Code::get("sum"),
                Code::get("i"),
                Code::get("pass"),
                Code::get("limit"),
                Code::Pack(4),
                Code::Return,
            ]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[
                number(12.0),
                number(6.0),
                SurfaceValue::Nil,
                SurfaceValue::Nil
            ])
        );
    }

    #[test]
    fn a_conditional_jump_takes_what_luau_counts_as_true_or_what_a_story_does() {
        let taken = |value: &[Code], truth: Truth| {
            let mut code = Vec::from(value);
            let to = u32::try_from(code.len()).unwrap() + 3;
            code.extend([
                Code::JumpIfFalse {
                    to,
                    truth,
                    decision: Decision::None,
                },
                Code::True,
                Code::Return,
                Code::False,
                Code::Return,
            ]);
            evaluate(&code)
        };
        let yes = gives(&[SurfaceValue::Bool(true)]);
        let no = gives(&[SurfaceValue::Bool(false)]);
        let empty = [Code::MakeTable { pairs: 0 }];
        let held = [Code::Int(1), Code::Int(1), Code::MakeTable { pairs: 1 }];

        for truth in [Truth::Luau, Truth::Story] {
            assert_eq!(taken(&[Code::Nil], truth), no);
            assert_eq!(taken(&[Code::False], truth), no);
            assert_eq!(taken(&[Code::Void], truth), no);
            assert_eq!(taken(&[Code::True], truth), yes);
            assert_eq!(taken(&[Code::Int(1)], truth), yes);
            assert_eq!(taken(&[Code::str("x")], truth), yes);
            assert_eq!(taken(&held, truth), yes);
        }
        assert_eq!(taken(&[Code::Int(0)], Truth::Luau), yes);
        assert_eq!(taken(&[Code::str("")], Truth::Luau), yes);
        assert_eq!(taken(&empty, Truth::Luau), yes);
        assert_eq!(taken(&[Code::Int(0)], Truth::Story), no);
        assert_eq!(taken(&[Code::str("")], Truth::Story), no);
        assert_eq!(taken(&empty, Truth::Story), no);
        assert_eq!(taken(&[Code::get("_G")], Truth::Story), yes);
        let target = taken(&[Code::sym("main")], Truth::Story).unwrap_err();
        assert!(
            target.starts_with("Shouldn't use a divert target (to "),
            "{target}"
        );
    }

    #[test]
    fn a_short_circuit_keeps_the_value_that_decides_the_result() {
        let both = |left: Code, keep: Keep, right: Code| {
            evaluate(&[
                left,
                Code::JumpIfKeep {
                    to: 3,
                    keep,
                    decision: Decision::None,
                },
                right,
                Code::Return,
            ])
        };

        assert_eq!(
            both(Code::Nil, Keep::And, Code::Int(1)),
            gives(&[SurfaceValue::Nil])
        );
        assert_eq!(
            both(Code::Int(1), Keep::And, Code::Int(2)),
            gives(&[number(2.0)])
        );
        assert_eq!(
            both(Code::False, Keep::Or, Code::Int(3)),
            gives(&[number(3.0)])
        );
        assert_eq!(
            both(Code::Int(1), Keep::Or, Code::Int(2)),
            gives(&[number(1.0)])
        );
    }

    #[test]
    fn a_run_lists_the_decisions_of_the_story_and_inside_a_function_only_those_of_story_logic() {
        let decision = |truth: Truth, to: u32| Code::JumpIfFalse {
            to,
            truth,
            decision: Decision::Site,
        };
        let check = Function::named("check").body(&[
            Code::True,
            decision(Truth::Luau, 2),
            Code::False,
            decision(Truth::Story, 4),
            Code::Nil,
            Code::JumpIfKeep {
                to: 6,
                keep: Keep::Or,
                decision: Decision::Site,
            },
            Code::Void,
            Code::Return,
            Code::LineStart,
        ]);
        let mut packed = Packed::of_scene(&[
            Code::call("check", 0),
            Code::Pop,
            Code::True,
            decision(Truth::Luau, 4),
            Code::Nil,
            Code::JumpIfKeep {
                to: 6,
                keep: Keep::And,
                decision: Decision::Site,
            },
            Code::Pop,
            Code::Done,
        ]);
        packed.function(check);
        let mut vm = vm(&packed);

        let ran = vm.run(&RunOptions::default());

        let taken = |site: Address, value: bool| ConditionTaken { site, value };
        assert_eq!(
            ran.conditions,
            [
                taken(address_in(&vm, 9, 3), false),
                taken(address_in(&vm, 8, 3), true),
                taken(address_in(&vm, 8, 5), false),
            ]
        );
    }

    #[test]
    fn a_run_given_a_number_of_steps_pauses_when_it_has_executed_them_and_the_next_goes_on() {
        let mut vm = vm(&Packed::of_scene(&[
            Code::Int(1),
            Code::Pop,
            Code::Int(2),
            Code::Pop,
            Code::Done,
        ]));

        let first = vm.run(&steps(2));
        assert_eq!((first.stop.clone(), first.steps), (Stop::StepLimit, 2));
        assert_eq!(first.standing.status, Status::Paused);
        assert_eq!(first.standing.at, Some(address_in(&vm, 5, 2)));

        let second = vm.run(&steps(0));
        assert_eq!((second.stop.clone(), second.steps), (Stop::StepLimit, 1));

        let last = vm.run(&RunOptions::default());
        assert_eq!((ended(&last.stop), last.steps), (Some(Ending::Out), 2));
        assert_eq!(last.standing.status, Status::Stopped);
    }

    #[test]
    fn a_run_given_a_call_depth_pauses_after_each_instruction_that_leaves_the_stack_deeper() {
        let mut packed = Packed::of_scene(&[Code::call("two", 0), Code::Pop, Code::Done]);
        packed.function(two());
        let mut vm = vm(&packed);

        let entered = vm.run(&call_depth(1));
        assert_eq!((entered.stop.clone(), entered.steps), (Stop::DepthLimit, 1));
        assert_eq!(entered.standing.status, Status::Paused);
        assert_eq!(entered.standing.call_depth, 2);

        let inside = vm.run(&call_depth(0));
        assert_eq!((inside.stop.clone(), inside.steps), (Stop::DepthLimit, 1));

        let both = RunOptions {
            call_depth: Some(1),
            ..steps(1)
        };
        assert_eq!(vm.run(&both).stop, Stop::DepthLimit);

        let allowed = vm.run(&call_depth(2));
        assert_eq!(ended(&allowed.stop), Some(Ending::Out));
    }

    #[test]
    fn a_stack_that_holds_more_values_than_luau_s_does_raises_an_overflow() {
        let mut vm = vm(&Packed::of_scene(&[Code::Int(1), Code::Jump { to: 0 }]));

        let ran = vm.run(&RunOptions::default());

        assert_eq!(ran.diagnostics[0].message, "stack overflow");
        assert_eq!(ended(&ran.stop), Some(Ending::Error));
        assert!(vm.story.stack.is_empty());
    }

    #[test]
    fn a_done_stops_the_story_and_inside_a_function_called_from_outside_ends_the_call() {
        let stops = Function::named("stops").body(&[Code::Done]);
        let mut packed = Packed::of_scene(&[
            Code::call("stops", 0),
            Code::Pop,
            Code::Int(1),
            Code::Pop,
            Code::Done,
        ]);
        packed.function(stops);
        let mut vm = vm(&packed);

        let called = vm.call("stops", &[]).unwrap();
        assert_eq!(called.values, []);
        assert_eq!(vm.standing().status, Status::Ready);

        let ran = vm.run(&RunOptions::default());
        assert_eq!((ended(&ran.stop), ran.steps), (Some(Ending::Out), 3));
    }

    #[test]
    fn code_that_no_compiler_writes_ends_the_story_with_an_error_and_never_a_panic() {
        let message = |packed: &Packed| {
            let mut vm = vm(packed);
            let ran = vm.run(&RunOptions::default());
            assert_eq!(ended(&ran.stop), Some(Ending::Error));
            ran.diagnostics[0].message.clone()
        };
        let mut runs_out = Packed::new();
        runs_out.scene(&[
            Statement::new(&[Code::call("open", 0), Code::Pop, Code::Done]),
            Statement::new(&[Code::Int(1)]).export("open", 0),
        ]);

        assert_eq!(
            message(&Packed::of_scene(&[Code::Pop])),
            "The instruction takes 1 values off the stack, and the stack holds 0."
        );
        assert_eq!(
            message(&Packed::of_scene(&[Code::Int(1), Code::Return])),
            "Found function return statement (return), when expected end of flow (-> END or choice)"
        );
        assert_eq!(
            message(&Packed::of_scene(&[Code::Leave(LeaveTo::Break)])),
            "The instruction closes a scope, leaves a loop or returns from a function where none is open."
        );
        assert_eq!(
            message(&runs_out),
            "The code of a function ended where the function has to return."
        );
        let mut closes = vm(&Packed::of_scene(&[Code::EndScope, Code::Done]));
        assert_eq!(
            ended(&closes.run(&RunOptions::default()).stop),
            Some(Ending::Out)
        );
    }

    #[test]
    fn a_function_reaches_no_value_on_the_stack_below_its_own() {
        let reaching = |body: &[Code]| {
            let inner = Function::named("inner").body(body);
            let outer = [Code::Int(100), Code::call("inner", 0), Code::Return];
            evaluate_beside(&[inner], &outer)
        };
        let short = |needed: usize, held: usize| {
            raises(&alloc::format!(
                "The instruction takes {needed} values off the stack, and the stack holds {held}."
            ))
        };
        let with_five = |operator: IntrinsicOp| {
            reaching(&[Code::Int(5), Code::Intrinsic(operator), Code::Return])
        };
        let alone = |code: Code| reaching(&[code, Code::Int(1), Code::Return]);

        for operator in [
            IntrinsicOp::Add,
            IntrinsicOp::Equal,
            IntrinsicOp::Less,
            IntrinsicOp::Concat,
            IntrinsicOp::And,
        ] {
            assert_eq!(with_five(operator), short(2, 1), "{operator:?}");
        }
        for code in [
            Code::Pop,
            Code::Dup,
            Code::Intrinsic(IntrinsicOp::Negate),
            Code::Intrinsic(IntrinsicOp::Not),
            Code::Intrinsic(IntrinsicOp::Length),
            Code::Unpack(1),
            Code::set("taken"),
        ] {
            assert_eq!(alone(code.clone()), short(1, 0), "{code:?}");
        }
        assert_eq!(reaching(&[Code::Return]), short(1, 0));
        let below_several = {
            let inner = Function::named("inner").body(&[Code::Pack(0), Code::Return]);
            let several = [Code::Int(10), Code::Int(20), Code::Pack(2)];
            let outer = [&several[..], &[Code::call("inner", 0), Code::Return]].concat();
            evaluate_beside(&[inner], &outer)
        };
        assert_eq!(
            below_several,
            gives(&[]),
            "a pack of no value spreads nothing of the caller's"
        );
        assert_eq!(
            reaching(&[Code::Int(5), Code::Return]),
            gives(&[number(5.0)])
        );
    }

    /// The statement that adds 1 to the global `count` until it is `passes`, which takes nine instructions a pass.
    fn counting(passes: i32) -> Statement {
        Statement::new(&[
            Code::Int(0),
            Code::global("count"),
            Code::get("count"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("count"),
            Code::get("count"),
            Code::Int(passes),
            Code::Intrinsic(IntrinsicOp::Less),
            Code::jump_if_false(11),
            Code::Jump { to: 2 },
        ])
    }

    #[test]
    fn the_host_hears_of_every_1024th_instruction_of_the_declarations_a_call_and_a_run() {
        let mut packed = Packed::new();
        packed.declare(counting(300));
        packed.function(Function::named("spin").statements(&[counting(100)]));
        packed.scene(&[counting(100), Statement::new(&[Code::Done])]);
        let mut vm = vm(&packed);
        let heard = |vm: &mut Vm<Silent>| {
            let heard = vm.host_mut().progress.len() as u64;
            assert_eq!(heard, vm.story.executed / PROGRESS_STEPS);
            heard
        };

        let declared = heard(&mut vm);
        vm.call("spin", &[]).unwrap();
        let called = heard(&mut vm);
        vm.run(&RunOptions::default());
        let ran = heard(&mut vm);

        assert_eq!(PROGRESS_STEPS, 1024);
        assert_eq!((declared, called, ran), (2, 3, 4));
        let inside = vm.host_mut().progress.iter().all(Option::is_some);
        assert!(inside);
    }
}
