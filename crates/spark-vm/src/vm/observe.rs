//! What a run says of the instructions it executes: the breakpoints they hit, and the list of their addresses.
//!
//! An [`Observed`] is there for as long as a run that asks for either goes on, and only the instrumented loop fills it. An instruction that a library function or a metamethod executes belongs to the instruction of the story's own code that called it, so what it hits is among the breaks of that one, and its address stands after that one's. Breaks are those of one instruction of the story's own code, so a run that goes on holds no more of them than one such instruction hit, and a run that asks for no list keeps no address.

use alloc::collections::BTreeSet;
use alloc::vec::Vec;

use spark_program::Address;

use super::Story;
use super::step::RunOptions;
use crate::debug::{Break, InstructionStarts};
use crate::error::Diagnostic;

/// What a run that looks at its instructions has found so far.
#[derive(Debug)]
pub(super) struct Observed {
    breakpoints: BTreeSet<Address>,
    /// Whether the run lists what it executes.
    lists: bool,
    /// The address of each instruction the run executed, in order.
    pub(super) executed: Vec<Address>,
    /// Where each instruction of the story's own code stands in that list.
    pub(super) starts: InstructionStarts,
    /// What the instruction of the story's own code that ran last hit.
    pub(super) breaks: Vec<Break>,
}

impl Observed {
    /// What a run with `options` looks for, or `None` for one that asks about no instruction, where `checks_watches` is whether it checks any watch.
    pub(super) fn of(options: &RunOptions<'_>, checks_watches: bool) -> Option<Self> {
        let lists = options.record_executed;
        let asks = lists || checks_watches || !options.breakpoints.is_empty();
        asks.then(|| Self {
            breakpoints: options.breakpoints.iter().copied().collect(),
            lists,
            executed: Vec::new(),
            starts: InstructionStarts::default(),
            breaks: Vec::new(),
        })
    }
}

impl Story {
    /// Notes that an instruction of the story's own code is next, where the run has raised `errors` by now. The step at which a flow runs out is one, though it executes no instruction, and so is that of a line which was over before the run came to it.
    pub(super) fn observe_next(&mut self, errors: &[Diagnostic]) {
        let raised = self.warnings.len().saturating_add(errors.len());
        if let Some(observed) = &mut self.observed {
            observed.breaks.clear();
            if observed.lists {
                observed.starts.executed.push(observed.executed.len());
                observed.starts.diagnostics.push(raised);
            }
        }
    }

    /// Notes the instruction that is executed next, where there is one and the run asks about instructions.
    pub(super) fn observe_ahead(&mut self) {
        if self.observed.is_none() {
            return;
        }
        self.count_beginning();
        let next = self.fetch().map(|next| next.address);
        if let (Some(observed), Some(address)) = (&mut self.observed, next) {
            if observed.breakpoints.contains(&address) {
                observed.breaks.push(Break::Address(address));
            }
            if observed.lists {
                observed.executed.push(address);
            }
        }
    }

    /// Adds the watches that the instruction which has run hit to its breaks, and says whether it has any. A run that checks no watch has each let go of a local whose scope the instruction closed.
    pub(super) fn settle_breaks(&mut self) -> bool {
        self.leave_closed_scopes();
        let Some(mut observed) = self.observed.take() else {
            return false;
        };
        self.take_watch_hits(&mut observed.breaks);
        let has_hit = !observed.breaks.is_empty();
        self.observed = Some(observed);
        has_hit
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::{Address, Instruction};

    use crate::debug::{Break, InstructionStarts};
    use crate::fixture::{Silent, address_where, library, vm, vm_with};
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::search::Beats;
    use crate::vm::{RunOptions, Status, Stop, Vm};

    /// Calls its argument twice.
    fn twice(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        for _ in 0..2 {
            let callee = context.value(0);
            context.push(callee);
            context.call(0)?;
        }
        Ok(0)
    }

    /// A story whose first instructions call `twice` with the function `f`, which returns at once, before it writes a line.
    fn calling_back() -> Vm<Silent> {
        let mut library = library();
        library.define("twice", Builtin::new(twice));
        let mut packed = Packed::new();
        packed.function(Function::named("f").body(&[Code::Void, Code::Return]));
        packed.scene(&[
            Statement::new(&[Code::get("f"), Code::run_std("twice", 1)]),
            Statement::new(&[Code::text("Hi."), Code::Newline]),
            Statement::new(&[Code::Done]),
        ]);
        vm_with(&packed, library)
    }

    /// Whether `code` is the instruction that `f` begins with.
    fn begins_function(code: &Instruction) -> bool {
        matches!(code, Instruction::EnterBlock(_))
    }

    fn is_line_end(code: &Instruction) -> bool {
        matches!(code, Instruction::Newline)
    }

    fn stopping_at(breakpoints: &[Address]) -> RunOptions<'_> {
        RunOptions {
            breakpoints,
            ..RunOptions::default()
        }
    }

    #[test]
    fn a_breakpoint_in_a_callback_is_hit_each_time_it_runs_once_the_calling_instruction_is_done() {
        let mut vm = calling_back();
        let at = address_where(&vm, begins_function);
        let call = address_where(&vm, |code| matches!(code, Instruction::CallStd { .. }));

        let hit = vm.run(&stopping_at(&[at]));

        assert_eq!(hit.stop, Stop::Breakpoint);
        assert_eq!(hit.breaks, [Break::Address(at); 2]);
        assert_eq!(hit.executed, []);
        let on_the_call = vm.run(&stopping_at(&[call]));
        assert!(matches!(on_the_call.stop, Stop::Beat { .. }));
    }

    #[test]
    fn a_breakpoint_on_the_instruction_that_ends_a_line_is_told_with_the_beat() {
        let mut vm = calling_back();
        let at = address_where(&vm, is_line_end);

        let ended = vm.run(&stopping_at(&[at]));
        let next = vm.run(&stopping_at(&[at]));

        assert!(matches!(ended.stop, Stop::Beat { .. }));
        assert_eq!(ended.breaks, [Break::Address(at)]);
        assert!(matches!(next.stop, Stop::Ended { .. }));
        assert_eq!(next.breaks, []);
    }

    #[test]
    fn a_breakpoint_on_a_line_that_a_run_goes_on_past_leaves_the_story_between_two_lines() {
        let mut vm = calling_back();
        let at = address_where(&vm, is_line_end);
        let options = RunOptions {
            beats: Beats::Pass,
            ..stopping_at(&[])
        };
        let breakpoints = [at];
        let options = RunOptions {
            breakpoints: &breakpoints,
            ..options
        };

        let hit = vm.run(&options);

        assert_eq!(hit.stop, Stop::Breakpoint);
        assert_eq!(hit.standing.status, Status::Ready);
        let calling = address_where(&vm, |code| matches!(code, Instruction::Done { .. }));
        assert_eq!(vm.standing().at, Some(calling));
    }

    #[test]
    fn what_a_run_executed_is_divided_by_the_instructions_of_the_story_s_own() {
        let mut vm = calling_back();
        let options = RunOptions {
            record_executed: true,
            ..RunOptions::default()
        };

        let ran = vm.run(&options);

        let starts = InstructionStarts {
            executed: [0, 1, 8, 9].into(),
            diagnostics: [0; 4].into(),
        };
        assert_eq!((ran.steps, ran.executed.len()), (10, 10));
        assert_eq!(ran.instruction_starts, starts);
        let plain = calling_back().run(&RunOptions::default());
        assert_eq!((plain.stop, plain.steps), (ran.stop, ran.steps));
        assert_eq!(plain.executed, Vec::<Address>::new());
    }

    #[test]
    fn a_step_at_which_the_story_runs_out_executes_no_address() {
        let mut vm = vm(&Packed::of_scene(&[Code::Nil, Code::Pop]));
        let options = RunOptions {
            record_executed: true,
            ..RunOptions::default()
        };

        let ran = vm.run(&options);

        assert!(matches!(ran.stop, Stop::Ended { .. }));
        assert_eq!(ran.executed.len(), 2);
        assert_eq!(ran.instruction_starts.executed, [0, 1, 2]);
    }
}
