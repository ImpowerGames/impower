//! Reading a story from outside it, and changing its variables, as a debugger does where a run stopped.
//!
//! Reading changes nothing of the story. What it gives a caller names each table and each function by an id, which is good until the script next runs, as every id that an operation returns is. A variable is read as the thread whose frame holds it reads it: one that a fork has in its place, which the cell of the waiting thread's refers to for as long as the fork runs, holds for the waiting thread what it held at the fork. An assignment here is one the script could have made, so the next snapshot, the write summary and the changed set hear of it, and it is no hit of a watch, which is for what the script assigns.

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Address, SymbolId, SymbolKind};

use super::flow::Position;
use super::frame::{Captured, Frame, FrameKind, Frames, LocalSlot};
use super::globals::{referred, referred_until};
use super::land::flow_symbol;
use super::thread::Link;
use super::{Story, Vm};
use crate::debug::{
    CallFrame, CallKind, SetVariableError, ThreadInfo, Variable, VariableScope, is_made_by_compiler,
};
use crate::error::SetGlobalError;
use crate::heap::CellId;
use crate::host::Host;
use crate::literal::Literal;
use crate::refs::FunctionId;
use crate::value::{SymbolRef, Value};

/// What a frame is called that stands in no scene, no branch and no function.
pub(super) const NO_FLOW: &str = "global decl";

/// One thread of a story, as it stands.
#[derive(Clone, Copy)]
struct Stack<'story> {
    frames: &'story Frames,
    /// What its captured variables hold that the thread forked from it has others in the place of.
    lent: &'story [Link],
    /// Where its newest frame goes on.
    resume: Option<Position>,
    /// Whether it is the thread that runs.
    runs: bool,
}

impl<H: Host> Vm<H> {
    /// The story's threads, the oldest first. The last is the one that runs, and each of the others waits for the one after it.
    #[must_use]
    pub fn threads(&self) -> Vec<ThreadInfo> {
        let threads = &self.story.threads;
        let waiting = threads.each().iter().map(|thread| ThreadInfo {
            id: thread.number,
            current: false,
        });
        let running = ThreadInfo {
            id: threads.running(),
            current: true,
        };
        waiting.chain([running]).collect()
    }

    /// The frames of the thread numbered `thread`, the outermost first, or `None` where the story has no such thread.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{CallKind, RunOptions, VariableScope, Vm, VmOptions, Watch, WatchCheck};
    ///
    /// let program = spark_corpus::program("debugger", "stops-where-a-watched-global-is-assigned")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// vm.run(&RunOptions::default());
    /// vm.set_watches(vec![Watch { scope: None, name: "health".into() }]);
    /// let mut options = RunOptions::default();
    /// options.watches = WatchCheck::Check;
    /// vm.run(&options);
    ///
    /// let thread = vm.threads()[0].id;
    /// let frames = vm.frames(thread).ok_or("the story's one thread")?;
    /// assert_eq!((frames[0].kind, &*frames[0].name), (CallKind::Tunnel, "start"));
    /// assert_eq!((frames[1].kind, &*frames[1].name), (CallKind::Function, "hurt"));
    /// assert_eq!(frames[1].address, vm.standing().previous);
    ///
    /// let locals = vm.variables(VariableScope::Frame { thread, frame: 1 });
    /// let locals = locals.ok_or("the function's frame")?;
    /// let names: Vec<_> = locals.iter().map(|local| &*local.name).collect();
    /// assert_eq!(names, [&b"amount"[..], b"left"]);
    /// assert_eq!(vm.frames(9), None);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    #[must_use]
    pub fn frames(&self, thread: u32) -> Option<Vec<CallFrame>> {
        let stack = self.story.thread_stack(thread)?;
        let frames = 0..stack.frames.depth();
        let frames = frames.filter_map(|frame| self.story.call_frame(stack, frame));
        Some(frames.collect())
    }

    /// The variables of `scope`, without those the compiler made for itself, or `None` where the story has no such frame.
    ///
    /// A global that was never assigned is none, and the globals come in the order in which they were first assigned. The locals of a frame come with those of its innermost scope first, and a name that several scopes or several declarations of one scope have is listed once, as the script reads it. A variable that is bound to another holds what that one holds.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::refs::ValueRef;
    /// use spark_vm::{VariableScope, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("write-tracking", "summarizes-nothing-while-tracking-is-off")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let globals = vm.variables(VariableScope::Globals).ok_or("the globals are always there")?;
    /// let names: Vec<_> = globals.iter().map(|global| &*global.name).collect();
    /// assert_eq!(names, [&b"gold"[..], b"bag"]);
    /// assert!(matches!(globals[1].value, ValueRef::Table(_)));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn variables(&mut self, scope: VariableScope) -> Option<Vec<Variable>> {
        let story = &mut self.story;
        let held = match scope {
            VariableScope::Globals => story.assigned_globals(),
            VariableScope::Frame { thread, frame } => story.locals_of(thread, frame)?,
        };
        let variables = held.into_iter().map(|(name, value)| Variable {
            name,
            value: story.refs.ref_of(&story.heap, value),
        });
        Some(variables.collect())
    }

    /// Assigns `value` to the variable `name` of `scope`: a global, or the local that a script reads by the name in the frame.
    ///
    /// # Errors
    ///
    /// [`SetVariableError::NoSuchFrame`] where the story has no such frame, [`SetVariableError::UnknownVariable`] where the scope holds no variable of the name that an author wrote, [`SetVariableError::Constant`] for a constant, and [`SetVariableError::BoundElsewhere`] for a local that is bound by reference to a variable of another frame.
    pub fn set_variable(
        &mut self,
        scope: VariableScope,
        name: &str,
        value: &Literal,
    ) -> Result<(), SetVariableError> {
        let story = &mut self.story;
        if name.contains('$') {
            return Err(match scope {
                VariableScope::Frame { thread, frame } if !story.has_frame(thread, frame) => {
                    SetVariableError::NoSuchFrame
                }
                VariableScope::Globals | VariableScope::Frame { .. } => {
                    SetVariableError::UnknownVariable
                }
            });
        }
        match scope {
            VariableScope::Globals => {
                let slot = story.settable_global(name).map_err(|error| match error {
                    SetGlobalError::UnknownGlobal => SetVariableError::UnknownVariable,
                    SetGlobalError::Constant => SetVariableError::Constant,
                })?;
                let value = story.heap.value_of_literal(value);
                story.assign_global(slot, value);
            }
            VariableScope::Frame { thread, frame } => {
                let place = story.settable_local(thread, frame, name)?;
                let value = story.heap.value_of_literal(value);
                story.assign_local(thread, place, value);
            }
        }
        story.note_changed_by_caller();
        Ok(())
    }

    /// The name to show for the function that `function` names, written as an author writes a reference to it, or `None` for a stale id and for a function that has no such name.
    ///
    /// A function of the script is its qualified name, and that of a file which a `run` statement loads is qualified by the file's name. A scene, a branch and a label follow an arrow, as in `-> start`. A library function is the name the library gives it, as `math.floor`. One that the script gave no name has none, and neither has one that the program does not define.
    #[must_use]
    pub fn function_name(&self, function: FunctionId) -> Option<String> {
        let story = &self.story;
        let function = story.refs.function(&story.heap, function)?;
        if let Value::Symbol(symbol) = function {
            return story.reference_name(symbol);
        }
        if let Value::Closure(closure) = function {
            let runs = story.heap.closure(closure)?.function();
            let name = story.reference_name(runs);
            return name.filter(|_| story.names_function(runs));
        }
        let called = story.called_name(function);
        let name = called.and_then(|_| story.library_name(function));
        name.map(String::from)
    }
}

impl Story {
    /// The name of each global that was assigned with what it holds, those the compiler made left out.
    fn assigned_globals(&self) -> Vec<(Box<[u8]>, Value)> {
        let slots = self.globals.in_order().into_iter();
        let held = slots.filter_map(|slot| {
            let name = self.heap.string(self.globals.name(slot)?)?;
            let value = self.globals.get(slot, &self.heap)?;
            (!is_made_by_compiler(name)).then(|| (name.into(), value))
        });
        held.collect()
    }

    /// The thread numbered `thread`, or `None` where the story has none of the number.
    fn thread_stack(&self, thread: u32) -> Option<Stack<'_>> {
        if thread == self.threads.running() {
            return Some(Stack {
                frames: &self.frames,
                lent: &[],
                resume: self.position,
                runs: true,
            });
        }
        let mut waiting = self.threads.each().iter();
        let waiting = waiting.find(|waiting| waiting.number == thread)?;
        Some(Stack {
            frames: &waiting.frames,
            lent: &waiting.links,
            resume: Some(waiting.resume),
            runs: false,
        })
    }

    fn has_frame(&self, thread: u32, frame: usize) -> bool {
        let stack = self.thread_stack(thread);
        stack.is_some_and(|stack| frame < stack.frames.depth())
    }

    /// The symbol that the frame at `frame` of `stack` runs: the one it was entered at, or for a thread's flow the scene or the branch it stands in. `None` for a frame that stands in none.
    fn symbol_in(&self, stack: Stack<'_>, frame: usize) -> Option<SymbolId> {
        let entered = stack.frames.list().get(frame)?.symbol;
        let above = stack.frames.list().get(frame.saturating_add(1));
        let stands = above.map_or(stack.resume, |above| above.return_to);
        let stood = || {
            let ran = self.previous.filter(|_| above.is_none() && stack.runs)?;
            let (sequence, _) = self.program.holder(ran.chunk())?;
            Some(sequence.id())
        };
        let sequence = || stands.map(Position::sequence).or_else(stood);
        entered.or_else(|| flow_symbol(&self.program, sequence()?))
    }

    /// The symbol that the frame at `frame` of the thread that runs runs, or `None` for a frame that runs none.
    pub(super) fn symbol_of_frame(&self, frame: usize) -> Option<SymbolId> {
        let running = Stack {
            frames: &self.frames,
            lent: &[],
            resume: self.position,
            runs: true,
        };
        self.symbol_in(running, frame)
    }

    /// The frame at `frame` of `stack`, as a caller is told of it.
    fn call_frame(&self, stack: Stack<'_>, frame: usize) -> Option<CallFrame> {
        let Frame { kind, .. } = stack.frames.list().get(frame)?;
        let symbol = self.symbol_in(stack, frame);
        let shown = symbol.and_then(|symbol| self.program.shown_label(symbol));
        let label = symbol.and_then(|symbol| self.program.symbol_label(symbol));
        let text = |label: Option<&[u8]>| {
            let label = label.map(String::from_utf8_lossy);
            label.map_or_else(|| NO_FLOW.into(), Into::into)
        };
        Some(CallFrame {
            kind: match kind {
                FrameKind::Flow | FrameKind::Tunnel => CallKind::Tunnel,
                FrameKind::Scene => CallKind::Call,
                FrameKind::Function => CallKind::Function,
            },
            name: text(shown.as_deref()),
            scope: text(label.as_deref()),
            address: self.address_in(stack, frame),
        })
    }

    /// Where the frame at `frame` of `stack` stands.
    fn address_in(&self, stack: Stack<'_>, frame: usize) -> Option<Address> {
        let at = |position: Position, back: u32| {
            let chunk = self.chunk(position.sequence(), position.entry())?;
            Some(chunk.address(position.instruction().saturating_sub(back)))
        };
        match stack.frames.list().get(frame.saturating_add(1)) {
            Some(above) => at(above.return_to?, 1),
            None if stack.runs => self.previous,
            None => at(stack.resume?, 0),
        }
    }

    /// The name of each local that the script reads in the frame at `frame` of the thread numbered `thread`, with what it holds, those the compiler made left out.
    fn locals_of(&self, thread: u32, frame: usize) -> Option<Vec<(Box<[u8]>, Value)>> {
        let stack = self.thread_stack(thread)?;
        stack.frames.list().get(frame)?;
        let places = stack.frames.unhidden(frame).into_iter();
        let locals = places.filter_map(|place| {
            let local = stack.frames.at(place)?;
            let name = self.heap.string(local.name)?;
            let is_written = !name.contains(&b'$');
            is_written.then(|| (name.into(), self.held_in(stack.lent, local.value)))
        });
        Some(locals.collect())
    }

    /// What a local that holds `value` reads as in a thread whose captured variables `lent` are lent to the thread forked from it.
    fn held_in(&self, lent: &[Link], value: Value) -> Value {
        let Value::VarPtr(cell) = value else {
            return value;
        };
        let lends = |cell: CellId| lent.iter().find(|link| link.original == cell);
        let reached = referred_until(&self.heap, cell, |cell| lends(cell).is_some());
        let held = lends(reached).map(|link| link.kept);
        held.or_else(|| self.heap.cell(reached))
            .unwrap_or(Value::Nil)
    }

    /// The place, among the locals of the thread numbered `thread`, of the one that the script reads by `name` in the frame at `frame`, where a caller can assign it.
    fn settable_local(
        &self,
        thread: u32,
        frame: usize,
        name: &str,
    ) -> Result<usize, SetVariableError> {
        let stack = self.thread_stack(thread);
        let stack = stack.filter(|stack| frame < stack.frames.depth());
        let stack = stack.ok_or(SetVariableError::NoSuchFrame)?;
        let name = self.heap.find(name.as_bytes());
        let place = name.and_then(|name| stack.frames.newest(frame, name));
        let place = place.ok_or(SetVariableError::UnknownVariable)?;
        let is_bound = |local: LocalSlot| {
            local.captured == Captured::No && matches!(local.value, Value::VarPtr(_))
        };
        if stack.frames.at(place).is_some_and(is_bound) {
            return Err(SetVariableError::BoundElsewhere);
        }
        Ok(place)
    }

    /// Assigns `value` to the local at `place` among those of the thread numbered `thread`, which is its own variable.
    fn assign_local(&mut self, thread: u32, place: usize, value: Value) {
        self.move_on();
        if thread == self.threads.running() {
            match self.frames.captured(place) {
                Some(cell) => self.assign_captured(cell, value),
                None => self.frames.set_at(place, value),
            }
            return;
        }
        let Some(waiting) = self.threads.numbered_mut(thread) else {
            return;
        };
        let Some(cell) = waiting.frames.captured(place) else {
            waiting.frames.set_at(place, value);
            return;
        };
        let lent = waiting.links.iter_mut().find(|link| link.original == cell);
        match lent {
            Some(link) => link.kept = value,
            None => self.assign_captured(cell, value),
        }
    }

    /// Assigns `value` to the captured variable in `cell`.
    fn assign_captured(&mut self, cell: CellId, value: Value) {
        let cell = referred(&self.heap, cell);
        self.heap.set_cell(cell, value);
        self.note_written_cell(cell);
    }

    /// What an author writes for a reference to the function, the scene or the label that `reference` names, or `None` for one that the program does not define or that the compiler named.
    fn reference_name(&self, reference: SymbolRef) -> Option<String> {
        let symbol = self.symbol_of(reference)?;
        self.program.definition(symbol)?.kind?;
        if self.program.is_unnamed(symbol) {
            return None;
        }
        let shown = self.program.shown_label(symbol)?;
        let shown = String::from_utf8_lossy(&shown);
        Some(if self.names_function(reference) {
            shown.into()
        } else {
            alloc::format!("-> {shown}")
        })
    }

    /// Whether `reference` names a function of the program.
    fn names_function(&self, reference: SymbolRef) -> bool {
        let symbol = self.symbol_of(reference);
        let definition = symbol.and_then(|symbol| self.program.definition(symbol));
        definition.and_then(|definition| definition.kind) == Some(SymbolKind::Function)
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::{Instruction, IntrinsicOp};

    use crate::debug::{CallKind, SetVariableError, VariableScope};
    use crate::fixture::{
        Silent, address_where, called, library, local_function, number, run, vm, vm_with,
    };
    use crate::literal::Literal;
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::reactive::OnError;
    use crate::refs::{FunctionId, Scalar, ValueRef};
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::value::SurfaceValue;
    use crate::vm::{RunOptions, Stop, Vm};

    #[test]
    fn the_globals_are_those_that_were_assigned_and_that_an_author_wrote() {
        let mut packed = Packed::new();
        let first = [Code::get("cleared"), Code::Return];
        packed.function(Function::named("first").body(&first));
        packed.function(Function::named("fill").body(&[
            Code::Int(3),
            Code::set("count"),
            Code::Int(1),
            Code::set("made$1"),
            Code::Int(2),
            Code::set("$own"),
            Code::Nil,
            Code::set("cleared"),
            Code::get("unset"),
            Code::Pop,
            Code::Void,
            Code::Return,
        ]));
        let mut vm = vm(&packed);
        assert!(vm.variables(VariableScope::Globals).unwrap().is_empty());

        called(&mut vm, "fill").unwrap();

        let globals = vm.variables(VariableScope::Globals).unwrap().into_iter();
        let globals: Vec<_> = globals.map(|global| (global.name, global.value)).collect();
        let number = |number| ValueRef::Scalar(Scalar::Number(number));
        let expected = [
            (b"count"[..].into(), number(3.0)),
            (b"$own"[..].into(), number(2.0)),
            (b"cleared"[..].into(), ValueRef::Scalar(Scalar::Nil)),
        ];
        assert_eq!(globals, expected);
        assert_eq!(vm.global("count"), Ok(SurfaceValue::Number(3.0)));
    }

    /// Plays `vm` up to and with the first instruction that `is` holds for.
    fn stop_after(vm: &mut Vm<Silent>, is: impl Fn(&Instruction) -> bool) {
        let at = [address_where(vm, is)];
        let options = RunOptions {
            breakpoints: &at,
            ..RunOptions::default()
        };
        while vm.run(&options).stop != Stop::Breakpoint {}
    }

    fn is_marker(code: &Instruction) -> bool {
        matches!(code, Instruction::Dup)
    }

    fn frame(thread: u32, frame: usize) -> VariableScope {
        VariableScope::Frame { thread, frame }
    }

    /// The names and the numbers that the variables of `scope` hold.
    fn locals(vm: &mut Vm<Silent>, scope: VariableScope) -> Vec<(String, f64)> {
        let locals = vm.variables(scope).unwrap().into_iter();
        let locals = locals.map(|local| {
            let name = String::from_utf8(local.name.into()).unwrap();
            let ValueRef::Scalar(Scalar::Number(number)) = local.value else {
                panic!("{name} holds {:?}", local.value);
            };
            (name, number)
        });
        locals.collect()
    }

    fn named(locals: &[(&str, f64)]) -> Vec<(String, f64)> {
        let locals = locals.iter();
        locals.map(|(name, held)| ((*name).into(), *held)).collect()
    }

    #[test]
    fn the_locals_of_a_frame_are_those_the_script_reads_the_innermost_scope_s_first() {
        let declared = |value, name: &str| [Code::Int(value), Code::local(name)];
        let code = [
            &declared(1, "a")[..],
            &declared(2, "b"),
            &declared(3, "made$1"),
            &[Code::BeginScope],
            &declared(4, "c"),
            &declared(5, "a"),
            &declared(6, "c~1"),
            &[Code::Nil, Code::Dup, Code::Pack(2), Code::Pop, Code::Done],
        ]
        .concat();
        let mut vm = vm(&Packed::of_scene(&code));
        stop_after(&mut vm, is_marker);

        let expected = named(&[("c", 6.0), ("a", 5.0), ("b", 2.0)]);
        assert_eq!(locals(&mut vm, frame(0, 0)), expected);
        assert_eq!(vm.variables(frame(0, 1)), None);
        assert_eq!(vm.variables(frame(1, 0)), None);
    }

    /// A scene that captures its local `x`, declares `y`, and forks: the fork adds 10 to `x` through the closure and then calls `inner`, and the scene gives the global `after` what `x` holds.
    fn forked() -> Packed {
        let adds = [
            Code::get("x"),
            Code::Int(10),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("x"),
        ];
        let mut packed = Packed::new();
        packed.function(Function::named("inner").parameters(&["k"]).body(&[
            Code::Nil,
            Code::Dup,
            Code::Pack(2),
            Code::Return,
        ]));
        packed.scene(&[
            Statement::new(&[Code::Int(10), Code::local("x")]),
            Statement::new(&[Code::Int(1), Code::local("y")]),
            local_function("add", "start.add", &[], &["x"], &adds),
            Statement::new(&[
                Code::Thread { to: 8 },
                Code::get("add"),
                Code::call_value(0),
                Code::Pop,
                Code::Int(7),
                Code::call("inner", 1),
                Code::Pop,
                Code::Done,
                Code::get("x"),
                Code::global("after"),
                Code::Done,
            ]),
        ]);
        packed
    }

    #[test]
    fn each_thread_has_its_frames_and_reads_its_own_variables() {
        let mut vm = vm(&forked());
        stop_after(&mut vm, is_marker);

        let threads = vm.threads().into_iter();
        let threads: Vec<_> = threads.map(|thread| (thread.id, thread.current)).collect();
        assert_eq!(threads, [(0, false), (1, true)]);
        let waiting = vm.frames(0).unwrap();
        let [flow] = &waiting[..] else {
            panic!("{waiting:?}")
        };
        assert_eq!((flow.kind, &*flow.name), (CallKind::Tunnel, "start"));
        let goes_on = |code: &Instruction| matches!(code, Instruction::SetVar { .. });
        assert!(flow.address > Some(address_where(&vm, goes_on)));
        let running = vm.frames(1).unwrap();
        let names = running.iter().map(|frame| (frame.kind, &*frame.scope));
        let names: Vec<_> = names.collect();
        let expected = [(CallKind::Tunnel, "start"), (CallKind::Function, "inner")];
        assert_eq!(names, expected);
        let call = address_where(&vm, |code| matches!(code, Instruction::Call { .. }));
        assert_eq!(running[0].address, Some(call));
        assert_eq!(running[1].address, vm.standing().previous);
        assert_eq!(vm.frames(2), None);

        assert_eq!(locals(&mut vm, frame(1, 1)), named(&[("k", 7.0)]));
        let x = |vm: &mut Vm<Silent>, thread| {
            let held = vm.variables(frame(thread, 0)).unwrap();
            let held = held.into_iter().find(|local| *local.name == *b"x");
            held.unwrap().value
        };
        let number = |number| ValueRef::Scalar(Scalar::Number(number));
        assert_eq!((x(&mut vm, 0), x(&mut vm, 1)), (number(10.0), number(20.0)));
    }

    #[test]
    fn a_variable_of_a_thread_that_waits_is_assigned_for_when_the_thread_goes_on() {
        let mut vm = vm(&forked());
        stop_after(&mut vm, is_marker);

        vm.set_variable(frame(0, 0), "x", &Literal::Number(3.0))
            .unwrap();
        vm.set_variable(frame(0, 0), "y", &Literal::Number(4.0))
            .unwrap();

        let held = vm.variables(frame(0, 0)).unwrap();
        let held: Vec<_> = held.iter().map(|local| &local.value).collect();
        assert!(held.contains(&&ValueRef::Scalar(Scalar::Number(3.0))));
        assert!(held.contains(&&ValueRef::Scalar(Scalar::Number(4.0))));
        run(&mut vm);
        assert_eq!(vm.global("after"), Ok(number(3.0)));
    }

    #[test]
    fn a_local_is_assigned_in_its_frame_unless_another_frame_s_variable_stands_behind_it() {
        let mut packed = Packed::new();
        packed.function(Function::named("main").body(&[
            Code::Int(1),
            Code::local("x"),
            Code::var_ptr("x"),
            Code::call("inner", 1),
            Code::Pop,
            Code::get("x"),
            Code::Return,
        ]));
        packed.function(Function::named("inner").parameters(&["r"]).body(&[
            Code::Int(5),
            Code::local("own"),
            Code::Nil,
            Code::Dup,
            Code::Pack(2),
            Code::Pop,
            Code::get("own"),
            Code::global("seen"),
            Code::Void,
            Code::Return,
        ]));
        packed.scene(&[Statement::new(&[
            Code::call("main", 0),
            Code::global("returned"),
            Code::Done,
        ])]);
        let mut vm = vm(&packed);
        stop_after(&mut vm, is_marker);
        let before = vm.capture(SnapshotKind::Keyframe);
        let two = Literal::Number(2.0);

        let inner = named(&[("own", 5.0), ("r", 1.0)]);
        assert_eq!(locals(&mut vm, frame(0, 2)).len(), inner.len());
        assert!(
            inner
                .iter()
                .all(|local| locals(&mut vm, frame(0, 2)).contains(local))
        );
        let bound = vm.set_variable(frame(0, 2), "r", &two);
        assert_eq!(bound, Err(SetVariableError::BoundElsewhere));
        vm.set_variable(frame(0, 1), "x", &two).unwrap();
        vm.set_variable(frame(0, 2), "own", &two).unwrap();
        assert_ne!(vm.capture_beat(SnapshotKind::Delta), before);
        let unknown = |name, scope| (name, scope, SetVariableError::UnknownVariable);
        for (name, scope, error) in [
            unknown("x", frame(0, 2)),
            unknown("made$1", frame(0, 2)),
            unknown("x", VariableScope::Globals),
            ("x", frame(0, 3), SetVariableError::NoSuchFrame),
            ("made$1", frame(4, 0), SetVariableError::NoSuchFrame),
        ] {
            assert_eq!(vm.set_variable(scope, name, &two), Err(error), "{name}");
        }
        let after = vm.capture(SnapshotKind::Delta);

        vm.restore(before, Placement::Translated).unwrap();
        run(&mut vm);
        assert_eq!(vm.global("seen"), Ok(number(5.0)));
        assert_eq!(vm.global("returned"), Ok(number(1.0)));
        vm.restore(after, Placement::Translated).unwrap();
        run(&mut vm);
        assert_eq!(vm.global("seen"), Ok(number(2.0)));
        assert_eq!(vm.global("returned"), Ok(number(2.0)));
    }

    /// Pushes the library function `floor` of `math`.
    fn floor(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let floor = context.function("math.floor");
        context.push(floor.unwrap());
        Ok(1)
    }

    #[test]
    fn a_function_is_named_as_an_author_writes_a_reference_to_it() {
        let mut library = library();
        library.define("math.floor", Builtin::new(floor));
        library.define("floor", Builtin::new(floor));
        let gives = |name: &str, value: Code| Function::named(name).body(&[value, Code::Return]);
        let closure = |name: &str, symbol: &str| {
            Function::named(name).statements(&[
                local_function("made", symbol, &[], &[], &[]),
                Statement::new(&[Code::get("made"), Code::Return]),
            ])
        };
        let mut packed = Packed::new();
        for function in [
            gives("names_scene", Code::sym("start")),
            gives("names_function", Code::sym("helper")),
            gives("names_library", Code::call_std("floor", 0)),
            closure("names_local", "outer.inner"),
            closure("names_none", "__fn$1"),
            gives("helper", Code::Int(1)),
        ] {
            packed.function(function);
        }
        packed.scene(&[Statement::new(&[Code::Done])]);
        let mut vm = vm_with(&packed, library);
        let id = |vm: &mut Vm<Silent>, name: &str| -> FunctionId {
            let called = vm.call_tracked(name, &[], OnError::Stops).unwrap();
            let [ValueRef::Function(function)] = called.values[..] else {
                panic!("{name}: {:?}", called.values);
            };
            function
        };

        let helper = id(&mut vm, "names_function");
        for (name, expected) in [
            ("names_function", Some("helper")),
            ("names_library", Some("math.floor")),
            ("names_local", Some("outer.inner")),
            ("names_none", None),
        ] {
            let function = id(&mut vm, name);
            let shown = vm.function_name(function);
            assert_eq!(shown.as_deref(), expected, "{name}");
        }
        vm.reset(Some(1));
        assert_eq!(vm.function_name(helper), None);
    }
}
