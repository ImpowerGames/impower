//! Declarations: the statements that give a story's globals their first values.
//!
//! A program lists its declarations in the order they run, and making a story of the program runs each one, to its end, in a frame of its own. An error in a declaration is no error of the story: it becomes a [`DeclarationDiagnostic`], which says which declaration was running and how many of its globals it had declared. A declaration guards the code of each value it computes, so an error there leaves nil for the value and the declaration goes on after it, and an error outside any guard ends the declaration it is in and no other.

use alloc::collections::BTreeSet;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::mem;

use spark_program::{Address, ChunkId, Program};

use super::define::WaitingDefinitions;
use super::flow::Position;
use super::frame::FrameKind;
use super::globals::{Global, Globals};
use super::save_values::DeclaredStores;
use super::{Declared, Story};
use crate::error::{DeclarationDiagnostic, Diagnostic, Fault};
use crate::heap::{Heap, Kept, Marker, StringId, TableId, Trace};
use crate::host::Host;
use crate::native::VmAbort;
use crate::save::Anchors;
use crate::value::{SymbolRef, Value};

/// The code of one value that a declaration computes, which an error inside leaves.
#[derive(Clone, Copy, Debug)]
struct Guard {
    /// The instruction that opened the guard.
    start: u32,
    /// The instruction the declaration goes on at when the guarded code fails.
    end: u32,
    /// How many values the guarded code computes.
    values: u16,
    /// How many values the stack held when the guard opened.
    height: usize,
}

/// The declaration that is running.
#[derive(Clone, Debug)]
pub(super) struct Declaring {
    /// The declaration's statement.
    chunk: ChunkId,
    /// The first instruction of the declaration's statement.
    start: Position,
    /// How many frames the call stack holds while the declaration's own code runs.
    depth: usize,
    /// The instruction of the declaration's own code that is executing, or was when it called a function.
    own: u32,
    /// How many of the declaration's globals it has declared.
    globals: u32,
    /// The guards the declaration has opened.
    guards: Vec<Guard>,
    /// The places on the stack that hold nil for a value whose guarded code failed.
    failed: Vec<usize>,
    /// The warnings raised while the declaration ran.
    warnings: Vec<DeclarationDiagnostic>,
}

/// What the declarations of a program left when they last ran.
#[derive(Debug, Default)]
pub(super) struct Initial {
    /// Each global they gave a value, as they left it.
    globals: Vec<Global>,
    /// What every table and every captured variable held, where the story keeps snapshots that know nothing of them.
    objects: Option<Kept>,
    /// The definitions that wait for another.
    waiting: WaitingDefinitions,
    /// What they made, and where it stands.
    anchors: Arc<Anchors>,
    /// Whether they raised a warning.
    warned: bool,
    /// The globals that they left to be listed as stores.
    stores: DeclaredStores,
    /// The seed that they ran under, or the one that the story was given in its place since.
    seed: i64,
    /// Whether they drew from the random generator or gave it a seed.
    used_random: bool,
}

impl Initial {
    /// Whether nothing the declarations of a program left asks for them to run again in the next version of it.
    pub(super) const fn is_clean(&self) -> bool {
        !self.warned
    }

    /// The globals that they left to be listed as stores.
    pub(super) const fn stores(&self) -> &DeclaredStores {
        &self.stores
    }

    /// The seed that they ran under, or the one given in its place since.
    pub(super) const fn seed(&self) -> i64 {
        self.seed
    }

    /// Whether what they left follows from that seed: they drew from the random generator or gave it a seed.
    pub(super) const fn used_random(&self) -> bool {
        self.used_random
    }

    /// Has what they left belong to `seed`, which they would have left the same under.
    pub(super) const fn reseed(&mut self, seed: i64) {
        self.seed = seed;
    }

    /// Gives each symbol that they left in a global, a table or a captured variable the number that `renumber` gives for it, as [`Heap::renumber`] does for the versions of the tables.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for global in &mut self.globals {
            global.renumber(renumber);
        }
        if let Some(objects) = &mut self.objects {
            objects.renumber(renumber);
        }
    }

    /// The definitions that wait for another in a story that went back to a snapshot of another version of the program: `waiting`, which the snapshot holds, and those of this version whose tables the snapshot knows nothing of and whose kind the story has, which `stands` says of a kind by its name. `known` is what the snapshot keeps.
    pub(super) fn waiting_beside(
        &self,
        waiting: WaitingDefinitions,
        known: &[&Kept],
        stands: impl Fn(StringId, TableId) -> bool,
    ) -> WaitingDefinitions {
        let is_new = |table| known.iter().all(|kept| !kept.knows(table));
        waiting.beside(&self.waiting, is_new, stands)
    }

    /// What the declarations made of what a story holds that went back to a snapshot of another version of the program, whose story had `anchors`.
    pub(super) fn anchors_beside(&self, anchors: &Arc<Anchors>) -> Arc<Anchors> {
        if Arc::ptr_eq(anchors, &self.anchors) {
            return Arc::clone(anchors);
        }
        Arc::new(anchors.beside(&self.anchors))
    }

    /// Gives a story that went back to a snapshot of another version of `program` what the declarations of this one gave the constants, and the globals that the snapshot knows nothing of, with what their tables and captured variables held. `known` is what the snapshot keeps.
    pub(super) fn give(
        &self,
        program: &Program,
        known: &[&Kept],
        globals: &mut Globals,
        heap: &mut Heap,
    ) {
        if let Some(objects) = &self.objects {
            heap.go_back_beside(objects, known);
        }
        let constants = constants_of(program, heap);
        let is_constant = |name| constants.contains(&name);
        globals.take_declared(&self.globals, is_constant, heap);
    }
}

impl Trace for Initial {
    fn trace(&self, marker: &mut Marker<'_>) {
        for global in &self.globals {
            marker.string(global.name());
            marker.value(global.value());
        }
        self.waiting.trace(marker);
        self.anchors.trace(marker);
        self.stores.trace(marker);
        if let Some(objects) = &self.objects {
            objects.trace(marker);
        }
    }
}

/// The names of the constants of `program`, those that `heap` holds.
fn constants_of(program: &Program, heap: &Heap) -> BTreeSet<StringId> {
    let names = program.constant_names();
    names.filter_map(|name| heap.find(name)).collect()
}

impl Story {
    /// Keeps what the declarations left, which ran under `seed` and raised a warning where `warned` says so, in the place of what they left before.
    fn note_initial(&mut self, seed: i64, warned: bool) {
        let objects = (!self.snapshots.is_empty()).then(|| self.heap.keep_all());
        self.anchors = Arc::new(self.anchors_made());
        self.stores = None;
        let stores = self.declared_stores();
        let before = mem::replace(
            &mut self.initial,
            Initial {
                globals: self.globals.assigned(&self.heap),
                objects,
                waiting: self.definitions.waiting().clone(),
                anchors: Arc::clone(&self.anchors),
                warned,
                stores,
                seed,
                used_random: self.random.was_used(),
            },
        );
        if let Some(objects) = before.objects {
            self.heap.let_go(&objects);
        }
        let constants = constants_of(&self.program, &self.heap).into_iter();
        let slots = constants.filter_map(|name| self.globals.slot_of(name));
        let held = slots.filter_map(|slot| self.globals.get(slot, &self.heap));
        let held = held.collect();
        self.heap.watch_constants(held);
    }

    /// Runs the program's declarations, each to its end, and says what they raised and decided, the warnings before the errors. A program compiled from a Luau script runs none. The story then stands nowhere, with nothing on its stack.
    pub(super) fn run_declarations(&mut self, host: &mut dyn Host) -> Declared {
        let mut diagnostics = Vec::new();
        let mut errors = Vec::new();
        self.conditions.clear();
        self.random.begin_count();
        let seed = self.random.seeded();
        self.callback_limit = None;
        self.callback_left = None;
        self.begin_definitions();
        if !self.program.is_luau() {
            let declarations = self.program.initialization().to_vec();
            for declaration in declarations {
                diagnostics.extend(self.run_declaration(host, declaration, &mut errors));
                self.settle_definitions();
            }
        }
        self.end_definitions();
        let warned = !diagnostics.is_empty();
        diagnostics.extend(errors);
        self.stop();
        self.previous = None;
        self.unlogged.clear();
        self.begin_line();
        self.note_initial(seed, warned);
        self.collect_when_wanted();
        Declared {
            diagnostics,
            conditions: mem::take(&mut self.conditions),
        }
    }

    /// Runs the declaration whose statement is the chunk `declaration`, in a frame of its own, adds the errors it raised to `errors` and gives its warnings.
    fn run_declaration(
        &mut self,
        host: &mut dyn Host,
        declaration: ChunkId,
        errors: &mut Vec<DeclarationDiagnostic>,
    ) -> Vec<DeclarationDiagnostic> {
        let held = self.program.holder(declaration);
        let Some((sequence, entry)) = held.map(|(sequence, entry)| (sequence.id(), entry)) else {
            return Vec::new();
        };
        let start = Position::new(sequence, entry, 0);
        let floor = self.stack.len();
        self.frames
            .push(FrameKind::Function, None, None, floor, None, None);
        self.declaring = Some(Declaring {
            chunk: declaration,
            start,
            depth: self.frames.depth(),
            own: 0,
            globals: 0,
            guards: Vec::new(),
            failed: Vec::new(),
            warnings: Vec::new(),
        });
        self.position = Some(start);
        while let Err(fault) = self.declare(host) {
            let Some(declaring) = self.declaring.as_ref() else {
                break;
            };
            let (own, depth) = (declaring.own, declaring.depth);
            let guards = declaring.guards.iter().rev();
            let guard = guards
                .copied()
                .find(|guard| (guard.start..guard.end).contains(&own));
            let diagnostic = self.diagnostic_of(&fault);
            errors.push(self.declared_by(declaring, diagnostic));
            self.abort = None;
            self.aborted = None;
            while self.end_thread(0) {}
            self.frames.unwind(depth);
            self.frames.keep_scopes(1);
            self.line.clear();
            self.choices.clear();
            let Some(guard) = guard else {
                break;
            };
            self.stack.truncate(guard.height);
            let filled = guard.height.saturating_add(usize::from(guard.values));
            self.stack.resize(filled, Value::Nil);
            if let Some(declaring) = self.declaring.as_mut() {
                declaring.failed.extend(guard.height..filled);
            }
            self.position = Some(start.at(guard.end));
        }
        while self.end_thread(0) {}
        self.choices.clear();
        let declaring = self.declaring.take();
        let depth = declaring.as_ref().map_or(1, |declaring| declaring.depth);
        self.frames.unwind(depth.saturating_sub(1));
        self.stack.truncate(floor);
        declaring.map_or_else(Vec::new, |declaring| declaring.warnings)
    }

    /// The first instruction of the declaration that is running, or `None` where none is.
    pub(super) fn declaration_address(&self) -> Option<Address> {
        let declaring = self.declaring.as_ref()?;
        Some(Address::new(declaring.chunk, 0))
    }

    /// `diagnostic` as the declaration `declaring` raises it: with the instruction of the declaration that is running, and how many of its globals it has declared.
    fn declared_by(&self, declaring: &Declaring, diagnostic: Diagnostic) -> DeclarationDiagnostic {
        let at = declaring.start;
        let chunk = self.chunk(at.sequence(), at.entry());
        DeclarationDiagnostic {
            diagnostic,
            declaration: chunk.map_or_else(
                || Address::new(declaring.chunk, 0),
                |chunk| chunk.address(declaring.own),
            ),
            global: declaring.globals,
        }
    }

    /// Keeps `warning` among those of the declaration that is running, or gives it back where none is.
    pub(super) fn warn_in_declaration(&mut self, warning: Diagnostic) -> Option<Diagnostic> {
        let Some(declaring) = self.declaring.as_ref() else {
            return Some(warning);
        };
        let warning = self.declared_by(declaring, warning);
        if let Some(declaring) = self.declaring.as_mut() {
            declaring.warnings.push(warning);
        }
        None
    }

    /// Executes the declaration that is running until its own code runs out.
    fn declare(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        loop {
            let Some(declaring) = self.declaring.as_mut() else {
                return Ok(());
            };
            let own = self.frames.depth() <= declaring.depth;
            let start = declaring.start;
            let next = self.fetch();
            let Some(next) = next else {
                return if own {
                    Ok(())
                } else {
                    Err(VmAbort::RanOut.into())
                };
            };
            if own {
                let within =
                    next.at.sequence() == start.sequence() && next.at.entry() == start.entry();
                if !within {
                    return Ok(());
                }
                if let Some(declaring) = self.declaring.as_mut() {
                    declaring.own = next.at.instruction();
                }
            }
            self.count(host, Some(next.address));
            self.perform(host, next)?;
            self.collect_when_wanted();
        }
    }

    /// Whether the instruction that is executing belongs to the running declaration's own code, and not to a function the declaration called.
    fn declares_here(&self) -> bool {
        let declaring = self.declaring.as_ref();
        declaring.is_some_and(|declaring| self.frames.depth() <= declaring.depth)
    }

    /// `DeclareValue`: names, in a declaration's own code, the global whose first value the code after it computes. Anywhere else it does nothing.
    pub(super) fn declare_value(&mut self, global: u32) {
        if self.declares_here()
            && let Some(declaring) = self.declaring.as_mut()
        {
            declaring.globals = global;
        }
    }

    /// `GuardValue`: guards, in a declaration's own code, the code up to `to`, which computes `values` values. Anywhere else it does nothing.
    pub(super) fn guard_value(&mut self, to: u32, values: u16) {
        let height = self.stack.len();
        if self.declares_here()
            && let Some(declaring) = self.declaring.as_mut()
        {
            declaring.failed.retain(|place| *place < height);
            declaring.guards.push(Guard {
                start: declaring.own,
                end: to,
                values,
                height,
            });
        }
    }

    /// Whether the value at `place` of the stack is the nil that stands for a value of the running declaration whose code failed.
    pub(super) fn is_failed_value(&self, place: usize) -> bool {
        let declaring = self.declaring.as_ref();
        declaring.is_some_and(|declaring| declaring.failed.contains(&place))
    }

    /// Counts a global that a declaration's own code declared.
    pub(super) fn note_declared_global(&mut self) {
        if self.declares_here()
            && let Some(declaring) = self.declaring.as_mut()
        {
            declaring.globals = declaring.globals.saturating_add(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{ChoiceMark, Code, Function, Packed, Statement};
    use spark_program::{Address, Decision, IntrinsicOp, Truth};

    use crate::error::{DeclarationDiagnostic, Diagnostic, GlobalError, Severity};
    use crate::fixture::{Silent, declared, number, run};
    use crate::value::SurfaceValue;
    use crate::vm::{ConditionTaken, Ending, Status, Stop, Vm};

    /// The address of the instruction `index` of the first chunk of `vm`'s program whose code is `length` instructions long.
    fn address_in(vm: &Vm<Silent>, length: usize, index: u32) -> Address {
        let mut chunks = vm.program().chunks();
        let chunk = chunks.find(|chunk| chunk.code().len() == length).unwrap();
        chunk.address(index)
    }

    fn raised(
        message: &str,
        address: Address,
        declaration: Address,
        global: u32,
    ) -> DeclarationDiagnostic {
        DeclarationDiagnostic {
            diagnostic: Diagnostic {
                severity: Severity::Error,
                message: message.into(),
                address: Some(address),
            },
            declaration,
            global,
        }
    }

    #[test]
    fn the_declarations_run_when_a_story_is_made_each_in_a_frame_of_its_own() {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[
            Code::Int(5),
            Code::global("score"),
            Code::Int(1),
            Code::local("scratch"),
            Code::Int(8),
            Code::Int(9),
        ]));
        packed.declare(Statement::new(&[
            Code::get("score"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::global("next"),
            Code::get("scratch"),
            Code::global("seen"),
        ]));

        let (vm, declared) = declared(&packed);

        assert_eq!(declared.diagnostics, []);
        assert_eq!(vm.global("score"), Ok(number(5.0)));
        assert_eq!(vm.global("next"), Ok(number(6.0)));
        assert_eq!(vm.global("seen"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("scratch"), Err(GlobalError::UnknownGlobal));
        assert!(vm.story.stack.is_empty());
        assert_eq!(vm.standing().call_depth, 1);
        assert!(vm.standing().untouched);
        assert_eq!(vm.standing().status, Status::Stopped);
    }

    #[test]
    fn an_error_in_a_guarded_value_leaves_nil_for_the_value_and_the_declaration_goes_on() {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[
            Code::DeclareValue(0),
            Code::GuardValue { to: 5, values: 1 },
            Code::Nil,
            Code::str("x"),
            Code::Index,
            Code::global("first"),
            Code::DeclareValue(1),
            Code::GuardValue { to: 11, values: 1 },
            Code::Int(1),
            Code::Nil,
            Code::Intrinsic(IntrinsicOp::Add),
            Code::global("second"),
            Code::Int(3),
            Code::global("third"),
        ]));

        let (vm, declared) = declared(&packed);

        let at = |index: u32| address_in(&vm, 14, index);
        assert_eq!(
            declared.diagnostics,
            [
                raised("attempt to index nil with 'x'", at(4), at(4), 0),
                raised(
                    "attempt to perform arithmetic (add) on number and nil",
                    at(10),
                    at(10),
                    1
                ),
            ]
        );
        assert_eq!(vm.global("first"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("second"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("third"), Ok(number(3.0)));
    }

    #[test]
    fn a_choice_that_a_declaration_raises_ends_with_it_or_with_the_value_that_fails() {
        let raises = |ending: &[Code]| {
            let mut code = Vec::from([
                Code::Choice {
                    to: 2,
                    form: Vec::from([ChoiceMark::Fallback]),
                },
                Code::Jump { to: 4 },
                Code::Int(1),
                Code::global("went"),
            ]);
            code.extend_from_slice(ending);
            code
        };
        let mut packed = Packed::new();
        packed.function(Function::named("raises").body(&raises(&[Code::Nil, Code::Return])));
        packed.function(Function::named("fails").body(&raises(&[
            Code::Nil,
            Code::Int(1),
            Code::Index,
            Code::Return,
        ])));
        packed.function(Function::named("ends").body(&[Code::Done]));
        packed.declare(Statement::new(&[Code::call("raises", 0), Code::Pop]));
        packed.declare(Statement::new(&[Code::call("ends", 0), Code::Pop]));
        packed.declare(Statement::new(&[
            Code::GuardValue { to: 2, values: 1 },
            Code::call("fails", 0),
            Code::global("first"),
            Code::call("ends", 0),
            Code::Pop,
        ]));

        let (vm, _) = declared(&packed);

        assert_eq!(vm.global("first"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("went"), Err(GlobalError::UnknownGlobal));
    }

    #[test]
    fn an_error_in_a_function_a_declaration_called_names_the_call_as_the_declaration_s_place() {
        let mut packed = Packed::new();
        packed.function(Function::named("fails").body(&[
            Code::Int(1),
            Code::local("kept"),
            Code::Nil,
            Code::str("x"),
            Code::Index,
            Code::Return,
        ]));
        packed.declare(Statement::new(&[
            Code::GuardValue { to: 2, values: 1 },
            Code::call("fails", 0),
            Code::global("got"),
            Code::Int(2),
            Code::global("after"),
        ]));

        let (vm, declared) = declared(&packed);

        assert_eq!(
            declared.diagnostics,
            [raised(
                "attempt to index nil with 'x'",
                address_in(&vm, 6, 4),
                address_in(&vm, 5, 1),
                0
            )]
        );
        assert_eq!(vm.global("got"), Ok(SurfaceValue::Nil));
        assert_eq!(vm.global("after"), Ok(number(2.0)));
        assert_eq!(vm.standing().call_depth, 1);
    }

    #[test]
    fn an_error_outside_every_guard_ends_its_declaration_and_no_other() {
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[
            Code::Int(1),
            Code::global("before"),
            Code::Nil,
            Code::str("x"),
            Code::Index,
            Code::global("never"),
        ]));
        packed.declare(Statement::new(&[Code::Int(2), Code::global("other")]));
        packed.scene(&[Statement::new(&[Code::Done])]);

        let (mut vm, declared) = declared(&packed);

        let failed = address_in(&vm, 6, 4);
        assert_eq!(
            declared.diagnostics,
            [raised("attempt to index nil with 'x'", failed, failed, 1)]
        );
        assert_eq!(vm.global("before"), Ok(number(1.0)));
        assert_eq!(vm.global("never"), Err(GlobalError::UnknownGlobal));
        assert_eq!(vm.global("other"), Ok(number(2.0)));
        assert_eq!(vm.standing().status, Status::Ready);
        assert!(matches!(
            run(&mut vm),
            Stop::Ended {
                ending: Some(Ending::Out),
                ..
            }
        ));
    }

    #[test]
    fn the_declarations_list_the_decisions_of_story_logic_they_evaluated() {
        let decision = |truth: Truth, to: u32| Code::JumpIfFalse {
            to,
            truth,
            decision: Decision::Site,
        };
        let mut packed = Packed::new();
        packed.declare(Statement::new(&[
            Code::True,
            decision(Truth::Luau, 2),
            Code::False,
            decision(Truth::Story, 4),
            Code::Int(1),
            Code::global("g"),
        ]));

        let (vm, declared) = declared(&packed);

        let site = address_in(&vm, 6, 3);
        assert_eq!(declared.conditions, [ConditionTaken { site, value: false }]);
    }

    #[test]
    fn the_instructions_of_a_declaration_do_nothing_in_a_story_s_own_code() {
        let mut vm = declared(&Packed::of_scene(&[
            Code::DeclareValue(3),
            Code::GuardValue { to: 5, values: 1 },
            Code::Nil,
            Code::str("x"),
            Code::Index,
            Code::Done,
        ]))
        .0;

        let ran = vm.run(&crate::vm::RunOptions::default());

        assert_eq!(ran.diagnostics[0].message, "attempt to index nil with 'x'");
        assert!(matches!(
            ran.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
    }
}
