//! The loop that executes instructions.
//!
//! [`Vm::run`] executes one instruction after another until a line ends or the story does. Each instruction has a handler, a small function of [`Story`] that takes the instruction's operands and returns `Result<(), Fault>`, and [`Story::execute`] is the one `match` that picks it: it lists every instruction, so an instruction added to the program cannot be left without a handler. A handler that returns a [`Fault`] ends the story with an error diagnostic at the instruction's address. Nothing a program holds makes a handler panic.

use alloc::string::ToString;
use alloc::vec::Vec;

use spark_program::{
    Address, CallResult, DoneForm, Instruction, LastValue, StrForm, StringIndex, TableForm,
};

use super::flow::Standing;
use super::output::Beat;
use super::{Story, Vm};
use crate::error::{Diagnostic, Fault, Severity};
use crate::heap::Table;
use crate::host::{Host, PROGRESS_STEPS};
use crate::value::Value;

/// How a story came to its end.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ending {
    /// The story ran out of story.
    Out,
    /// The story raised an error.
    Error,
}

/// Why a run stopped.
#[derive(Clone, Debug, PartialEq)]
pub enum Stop {
    /// The story finished a line and is ready for the next.
    Beat {
        /// What the line shows.
        beat: Beat,
    },
    /// The story has stopped.
    Ended {
        /// How the story ended, or `None` when it had stopped before the run began, so that the run ended nothing.
        ending: Option<Ending>,
        /// What the story wrote since its last line end, or `None` when it wrote nothing.
        last: Option<Beat>,
        /// The instruction executed last when the story ran out, and `None` otherwise.
        address: Option<Address>,
        /// Whether the story ended at a tunnel's return.
        tunnel_return: bool,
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
    /// How many instructions the run executed.
    pub steps: u64,
    /// The errors the run raised, in order. An error ends the story.
    pub diagnostics: Vec<Diagnostic>,
    /// Each decision condition the run evaluated, in order.
    pub conditions: Vec<ConditionTaken>,
    /// How many times the run drew from the story's random generator.
    pub draws: u32,
    /// How many times the run read something the story does not hold, such as the host's time.
    pub ambient_reads: u32,
}

impl<H: Host> Vm<H> {
    /// Runs the story until it finishes a line or stops, and says which.
    ///
    /// A run on a stopped story executes nothing and returns [`Stop::Ended`] with no ending. After any run the story is no longer untouched.
    ///
    /// Every run lets the heap collect before it returns, whatever stopped it, so a story whose runs are each one instruction long, or one that has stopped, frees what it no longer reaches as any other does.
    pub fn run(&mut self) -> RunResult {
        let executed = self.story.executed;
        let mut diagnostics = Vec::new();
        self.story.untouched = false;
        self.story.refs.begin_run();
        let stop = if self.story.has_stopped() {
            Stop::Ended {
                ending: None,
                last: None,
                address: None,
                tunnel_return: false,
            }
        } else {
            self.story.play(&mut self.host, &mut diagnostics)
        };
        self.story.collect_when_wanted();
        RunResult {
            stop,
            standing: self.story.standing(),
            steps: self.story.executed.saturating_sub(executed),
            diagnostics,
            conditions: Vec::new(),
            draws: 0,
            ambient_reads: 0,
        }
    }
}

impl Story {
    /// Executes instructions until the line the story is writing ends, or the story does. The line it hands back is no longer the story's, and neither are the tables the line showed.
    fn play(&mut self, host: &mut dyn Host, diagnostics: &mut Vec<Diagnostic>) -> Stop {
        loop {
            if let Some(ending) = self.step(host, diagnostics) {
                let address = match ending {
                    Ending::Out => self.previous,
                    Ending::Error => None,
                };
                return Stop::Ended {
                    ending: Some(ending),
                    last: self.line.take(&self.heap),
                    address,
                    tunnel_return: false,
                };
            }
            if self.line.has_ended()
                && let Some(beat) = self.line.take(&self.heap)
            {
                return Stop::Beat { beat };
            }
            self.collect_when_wanted();
        }
    }

    /// Executes the story's next instruction, and says how the story ended when that ended it.
    fn step(&mut self, host: &mut dyn Host, diagnostics: &mut Vec<Diagnostic>) -> Option<Ending> {
        let next = self.next();
        self.executed = self.executed.saturating_add(1);
        if self.executed.is_multiple_of(PROGRESS_STEPS) {
            host.progress(next.map(|next| next.address));
        }
        let Some(next) = next else {
            self.stop();
            return Some(Ending::Out);
        };
        self.advance(next.address, next.after);
        match self.execute(next.instruction) {
            Ok(()) => self.has_stopped().then_some(Ending::Out),
            Err(fault) => {
                diagnostics.push(Diagnostic {
                    severity: Severity::Error,
                    message: fault.to_string(),
                    address: Some(next.address),
                });
                self.stop();
                self.previous = None;
                Some(Ending::Error)
            }
        }
    }

    /// Runs the handler of `instruction`.
    fn execute(&mut self, instruction: Instruction) -> Result<(), Fault> {
        match instruction {
            Instruction::LineStart(_) => Ok(()),
            Instruction::Str { string, form } => self.push_string(string, form),
            Instruction::MakeTable {
                pairs,
                last: LastValue::One,
                form: TableForm::Plain,
            } => self.make_table(pairs),
            Instruction::CallStd {
                name,
                arity,
                result: CallResult::Discard,
            } => self.call_library(name, arity),
            Instruction::Done(DoneForm::Always) => {
                self.stop();
                Ok(())
            }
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
            | Instruction::End => Err(Fault::Unlinked),
        }
    }

    /// `Str`: pushes a string of the program, as a string or as story text.
    fn push_string(&mut self, string: StringIndex, form: StrForm) -> Result<(), Fault> {
        let value = self.linked(string, form).ok_or(Fault::Unlinked)?;
        self.stack.push(value);
        Ok(())
    }

    /// `MakeTable`: pops `pairs` keys with their values, and pushes a table that holds them. A key given twice keeps its first place and its last value.
    fn make_table(&mut self, pairs: u32) -> Result<(), Fault> {
        let values = self.pop((pairs as usize).saturating_mul(2))?;
        let (pairs, _) = values.as_chunks::<2>();
        let mut table = Table::new();
        for [key, value] in pairs {
            table.set(*key, *value).map_err(Fault::Table)?;
        }
        self.stack.push(Value::Table(self.heap.new_table(table)));
        Ok(())
    }

    /// Takes the top `count` values off the stack, in the order they were pushed.
    pub(super) fn pop(&mut self, count: usize) -> Result<Vec<Value>, Fault> {
        let held = self.stack.len();
        let base = held.checked_sub(count).ok_or(Fault::StackUnderflow {
            needed: count,
            held,
        })?;
        Ok(self.stack.split_off(base))
    }
}
