//! Diverts: going to a flow or a label by its symbol, for good or as a tunnel that comes back.
//!
//! A divert names where it goes by a symbol, or by a variable that holds one. It leaves the arguments it writes on the stack, and the code at the top of the flow it goes to binds them, so going there makes the stack hold a value for each parameter first. A jump moves the newest frame, which keeps the scopes that stand around both places ([`Story::land`]). A tunnel pushes a frame above it, and the tunnel's return pops the frame and goes on after the tunnel, or at the place the return names. Whichever way the story gets to a flow, the flow is counted where the story was not in it already.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{DivertArguments, Instruction, StringIndex, SymbolId};

use super::Story;
use super::flow::{Ended, Ending};
use super::frame::{FrameKind, MOST_FRAMES, MOST_SCOPES};
use super::land::{Forked, flow_symbol};
use super::link::Target;
use super::step::TunnelAtBase;
use crate::error::{Fault, FlowEnd, Raised};
use crate::native::VmAbort;
use crate::value::Value;

/// The scope of a frame that holds the locals of the scene the frame stands in, counted from the frame's own scope.
const SCENE_SCOPE: usize = 1;

impl Story {
    /// `JumpSym`: goes to `symbol`.
    pub(super) fn jump_to_symbol(
        &mut self,
        symbol: SymbolId,
        arguments: DivertArguments,
    ) -> Result<(), Fault> {
        let place = self.linked.place(symbol).ok_or(Raised::NoTarget)?;
        self.fill_omitted(place, arguments);
        self.go_to(place, self.flow_left(), self.forked_here())
    }

    /// `JumpVar`: goes to the scene, the branch, the function or the label that the variable `name` holds.
    pub(super) fn jump_to_variable(&mut self, name: StringIndex) -> Result<(), Fault> {
        let symbol = self.symbol_of_variable(name)?;
        let place = self.linked.place(symbol).ok_or(Raised::NoTarget)?;
        self.go_to(place, self.flow_left(), self.forked_here())
    }

    /// `Tunnel`: goes to `symbol` and comes back after this instruction once the flow there returns.
    pub(super) fn tunnel_to_symbol(
        &mut self,
        symbol: SymbolId,
        arguments: DivertArguments,
    ) -> Result<(), Fault> {
        let place = self.linked.place(symbol).ok_or(Raised::NoTarget)?;
        self.fill_omitted(place, arguments);
        self.enter_tunnel(symbol, place)
    }

    /// `TunnelVar`: goes as a tunnel to what the variable `name` holds.
    pub(super) fn tunnel_to_variable(&mut self, name: StringIndex) -> Result<(), Fault> {
        let symbol = self.symbol_of_variable(name)?;
        let place = self.linked.place(symbol).ok_or(Raised::NoTarget)?;
        self.enter_tunnel(symbol, place)
    }

    /// `TunnelReturn`: pops the symbol that the return names or no value, and goes back to where the tunnel was entered, and from there to that symbol where there is one. A scene that a caller outside the VM called ends there. Where no tunnel is open, the return ends the flow if the run asks for that, and is an error otherwise.
    pub(super) fn return_from_tunnel(&mut self) -> Result<(), Fault> {
        let target = match self.pop_one()? {
            Value::Symbol(target) => Some(target),
            Value::Void => None,
            Value::Nil
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => return Err(Raised::TunnelTarget.into()),
        };
        match self.frames.top().map_or(FrameKind::Flow, |top| top.kind) {
            FrameKind::Tunnel => {
                let frame = self.frames.pop().ok_or(VmAbort::Misplaced)?;
                self.position = frame.return_to;
                if target.is_none() {
                    self.stack.truncate(frame.stack);
                }
                self.drop_unawaited(&frame);
            }
            FrameKind::Scene => return self.finish_waited(),
            FrameKind::Flow if self.tunnel_at_base == TunnelAtBase::End => {
                if target.is_none() {
                    return self.end_flow(Ended {
                        ending: Ending::Out,
                        address: self.running,
                        tunnel_return: true,
                    });
                }
            }
            FrameKind::Flow => return Err(wrong_end(FlowEnd::Flow)),
            FrameKind::Function => return Err(wrong_end(FlowEnd::Function)),
        }
        let Some(target) = target else {
            return Ok(());
        };
        let symbol = self.symbol_of(target).ok_or(Raised::NoTarget)?;
        let place = self.linked.place(symbol).ok_or(Raised::NoTarget)?;
        let at = self.position.map(|at| at.sequence());
        let left = at.and_then(|at| flow_symbol(&self.program, at));
        self.go_to(place, left, Forked::No)
    }

    /// Goes to `place` in the newest frame, and counts what the story enters by it from the flow `left`.
    fn go_to(
        &mut self,
        place: Target,
        left: Option<SymbolId>,
        forked: Forked,
    ) -> Result<(), Fault> {
        self.fill_missing(place);
        let flows = self.kept_flows(place.position, place.kind, forked);
        self.land(place.position, flows)?;
        self.count_entered(place.position.sequence(), left);
        self.count_labels_above(place.position);
        Ok(())
    }

    /// Pushes the frame of a tunnel to `symbol`, which stands at `place`, and goes there. A tunnel to a place in the scene that the story stands in shares the scene's locals: the frame's scene scope holds a reference to each of them, as they stand when the tunnel is entered.
    fn enter_tunnel(&mut self, symbol: SymbolId, place: Target) -> Result<(), Fault> {
        if self.frames.depth() >= self.most(MOST_FRAMES) {
            return Err(Raised::StackOverflow.into());
        }
        self.calls = self.calls.saturating_add(1);
        self.fill_missing(place);
        let stack = self.floor(place.bindings)?;
        let shares =
            self.forked_here() == Forked::No && self.stays_in_scene(place.position, place.kind);
        let mut shared = Vec::new();
        if shares {
            for local in self.frames.places_in(SCENE_SCOPE) {
                let cell = self.cell_of_local(local);
                let local = self.frames.at(local).ok_or(VmAbort::Unlinked)?;
                shared.push((local, cell.ok_or(VmAbort::Unlinked)?));
            }
        }
        let left = self.flow_left();
        self.frames.push(
            FrameKind::Tunnel,
            Some(symbol),
            self.position,
            stack,
            None,
            self.running,
        );
        if shares && !self.frames.begin_scope(self.most(MOST_SCOPES)) {
            self.frames.pop();
            return Err(Raised::StackOverflow.into());
        }
        for (local, cell) in shared {
            self.frames
                .declare(local.name, local.number, Value::VarPtr(cell));
        }
        if let Err(fault) = self.land(place.position, usize::from(shares)) {
            self.frames.pop();
            return Err(fault);
        }
        self.count_entered(place.position.sequence(), left);
        self.count_labels_above(place.position);
        Ok(())
    }

    /// The flow that the instruction which is executing is in.
    fn flow_left(&self) -> Option<SymbolId> {
        flow_symbol(&self.program, self.executing?.sequence())
    }

    /// Whether the instruction that is executing is the first of a forked thread, which is the one right after a `Thread` in the statement that the waiting thread goes on in.
    fn forked_here(&self) -> Forked {
        let forks = self.executing.is_some_and(|at| {
            let resumes = self.threads.resume();
            if resumes.is_none_or(|resume| resume.at(0) != at.at(0)) {
                return false;
            }
            let before = at.instruction().checked_sub(1);
            let chunk = self.chunk(at.sequence(), at.entry());
            let before = before.and_then(|before| chunk?.code().get(before as usize));
            matches!(before, Some(Instruction::Thread { .. }))
        });
        if forks { Forked::Yes } else { Forked::No }
    }

    /// Pushes what a divert that wrote no arguments leaves out for a variadic scene or branch at `place`: nil for each parameter before the `...`, and no value for the `...`. The compiler pushes the arguments of every other divert itself.
    fn fill_omitted(&mut self, place: Target, arguments: DivertArguments) {
        if arguments == DivertArguments::Omitted && place.variadic && place.is_scene_or_branch() {
            self.push_arguments(place, &[]);
        }
    }

    /// Makes the running code's part of the stack hold a value for each parameter that the code at `place` binds, with nil beneath the values it holds for each one missing. A divert through a variable writes the arguments the script gave it, since the compiler does not know the parameters they are for.
    fn fill_missing(&mut self, place: Target) {
        self.fill_beneath(place.bindings);
    }

    /// Makes the running code's part of the stack hold at least `count` values, with nil beneath those it holds for each one missing.
    pub(super) fn fill_beneath(&mut self, count: usize) {
        let missing = count.saturating_sub(self.own().len());
        if missing > 0 {
            let bottom = self.frames.bottom().min(self.stack.len());
            let nils = core::iter::repeat_n(Value::Nil, missing);
            self.stack.splice(bottom..bottom, nils);
        }
    }

    /// Pushes `arguments` as the flow at `place` binds them, as Luau passes the arguments of a call: nil for each parameter past them, none of those past the parameters, and all of those together for a `...`.
    pub(super) fn push_arguments(&mut self, place: Target, arguments: &[Value]) {
        let fixed = place.bindings.saturating_sub(usize::from(place.variadic));
        let given = arguments.iter().copied().take(fixed);
        let given = given.chain(core::iter::repeat(Value::Nil)).take(fixed);
        self.stack.extend(given);
        if place.variadic {
            let extra = arguments.get(fixed..).unwrap_or_default().to_vec();
            let extra = self.heap.new_tuple(extra);
            self.stack.push(Value::Tuple(extra));
        }
    }

    /// The symbol that the variable `name` holds, for a divert to go to.
    ///
    /// # Errors
    ///
    /// [`Raised::NoDivertVariable`] where the story holds no variable of the name, and [`Raised::DivertVariable`] where the variable holds no scene, function or label.
    fn symbol_of_variable(&mut self, name: StringIndex) -> Result<SymbolId, Fault> {
        let written = self.name_of(name)?;
        let held = self.variable_held(name)?;
        let shown = || {
            let name = self.heap.string(written).unwrap_or_default();
            String::from_utf8_lossy(name).into_owned()
        };
        let Some(held) = held else {
            return Err(Raised::NoDivertVariable { name: shown() }.into());
        };
        let Value::Symbol(reference) = held else {
            return Err(Raised::DivertVariable {
                name: shown(),
                held: self.shown(held)?,
            }
            .into());
        };
        Ok(self.symbol_of(reference).ok_or(Raised::NoTarget)?)
    }
}

/// The error of a tunnel's return in a place that ends another way.
fn wrong_end(expected: FlowEnd) -> Fault {
    Raised::WrongEnd {
        found: FlowEnd::Tunnel,
        expected,
    }
    .into()
}

#[cfg(test)]
mod tests {
    use spark_corpus::{Code, Function, Packed, Scene, Statement};
    use spark_program::{Address, DivertArguments, Instruction};

    use super::MOST_SCOPES;
    use crate::fixture::{address_where, library, number, run, vm, vm_with};
    use crate::literal::Literal;
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Ending, RunOptions, StartTarget, Stop};

    #[test]
    fn a_tunnel_that_enters_itself_without_end_raises_an_overflow() {
        let mut packed = Packed::new();
        packed.scene(&[Statement::new(&[Code::tunnel("start")])]);
        let mut vm = vm(&packed);

        let ran = vm.run(&RunOptions::default());

        assert!(matches!(
            ran.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
        assert_eq!(ran.diagnostics[0].message, "stack overflow");
    }

    /// How many calls run when the scopes of a scene that enters itself as a tunnel have filled the call stack, in the story of the test below: the scene the story is in, `handles`, `dives`, each tunnel but the one that found no room, and the handler.
    const CALLS: usize = MOST_SCOPES / 64 + 3;

    /// Pushes whether as many calls run as `CALLS` says.
    fn counts_the_calls(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let last = context.running(CALLS - 1).is_some();
        let past = context.running(CALLS).is_some();
        context.push(Value::Bool(last && !past));
        Ok(1)
    }

    #[test]
    fn a_tunnel_that_finds_no_room_for_its_scopes_leaves_no_call_behind() {
        let dive = |scopes: usize| {
            let mut code = alloc::vec![Code::BeginScope; scopes];
            code.push(Code::tunnel("deep"));
            Statement::new(&code)
        };
        let mut packed = Packed::of_scene(&[
            Code::get("dives"),
            Code::get("counts_the_calls"),
            Code::call_std("handles", 2),
            Code::global("exact"),
            Code::Done,
        ]);
        packed.function(Function::named("dives").statements(&[dive(61)]));
        packed.add_scene(Scene::named("deep", &[dive(62)]));
        let mut library = library();
        library.define("counts_the_calls", Builtin::new(counts_the_calls));
        let mut vm = vm_with(&packed, library);

        run(&mut vm);

        assert_eq!(vm.global("exact"), Ok(SurfaceValue::Bool(true)));
    }

    #[test]
    fn a_start_at_the_divert_of_a_thread_statement_forks_no_thread() {
        let fork = Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.inner")]);
        let mut packed = Packed::new();
        packed.add_scene(Scene::named("start", &[fork]).parameters(&["a"]));
        let inner = Statement::new(&[Code::get("a"), Code::global("seen"), Code::Done]);
        packed.add_scene(Scene::named("start.inner", &[inner]));
        let mut vm = vm(&packed);
        let thread = address_where(&vm, |code| matches!(code, Instruction::Thread { .. }));
        let start = |offset: u32| StartTarget::Address {
            address: Address::new(thread.chunk(), offset),
            arguments: Some(&[Literal::Number(5.0)]),
        };

        vm.start(&start(0), None).unwrap();
        run(&mut vm);
        assert_eq!(vm.global("seen"), Ok(SurfaceValue::Nil));

        vm.start(&start(2), None).unwrap();
        run(&mut vm);
        assert_eq!(vm.global("seen"), Ok(number(5.0)));
    }

    #[test]
    fn a_tunnel_s_return_leaves_none_of_the_values_the_tunnel_pushed() {
        let mut packed = Packed::new();
        packed.scene(&[
            Statement::new(&[Code::tunnel("side")]),
            Statement::new(&[Code::Int(7), Code::Done]),
        ]);
        let side = [Code::Int(1), Code::Int(2), Code::Void, Code::TunnelReturn];
        packed.add_scene(Scene::named("side", &[Statement::new(&side)]));
        let mut vm = vm(&packed);
        let returned = RunOptions {
            steps: Some(5),
            ..RunOptions::default()
        };

        vm.run(&returned);

        assert_eq!(vm.standing().call_depth, 1);
        assert!(vm.story.stack.is_empty());
    }

    #[test]
    fn a_divert_that_writes_no_arguments_gives_a_variadic_flow_nil_and_no_extra_value() {
        let divert = |arguments: DivertArguments, before: &[Code]| {
            let jump = Code::JumpSym {
                name: "side".into(),
                arguments,
            };
            let mut packed = Packed::new();
            packed.scene(&[Statement::new(&[before, &[jump]].concat())]);
            let side = [
                Code::get("a"),
                Code::global("first"),
                Code::Int(1),
                Code::get("__varargs$"),
                Code::MakeTableSpread { pairs: 1 },
                Code::global("rest"),
            ];
            let side = Scene::named("side", &[Statement::new(&side)]);
            packed.add_scene(side.parameters(&["a"]).variadic());
            let mut vm = vm(&packed);
            run(&mut vm);
            (vm.global("first").unwrap(), vm.global("rest").unwrap())
        };
        let written = [Code::Int(5), Code::Int(6), Code::Int(7), Code::Pack(2)];

        assert_eq!(
            divert(DivertArguments::Omitted, &[]),
            (SurfaceValue::Nil, SurfaceValue::Map([].into()))
        );
        assert_eq!(
            divert(DivertArguments::Written, &written),
            (
                number(5.0),
                SurfaceValue::List([number(6.0), number(7.0)].into())
            )
        );
    }

    #[test]
    fn a_divert_to_a_symbol_the_program_defines_nowhere_ends_the_story_with_an_error() {
        for code in [Code::jump_sym("nowhere"), Code::tunnel("nowhere")] {
            let mut vm = vm(&Packed::of_scene(&[code]));

            let ran = vm.run(&RunOptions::default());

            assert_eq!(ran.diagnostics[0].message, "Divert target not found.");
        }
    }

    #[test]
    fn a_tunnel_s_return_takes_a_symbol_or_no_value_and_nothing_else() {
        let mut vm = vm(&Packed::of_scene(&[Code::Nil, Code::TunnelReturn]));

        let ran = vm.run(&RunOptions::default());

        assert_eq!(
            ran.diagnostics[0].message,
            "Expected void if ->-> doesn't override target"
        );
    }
}
