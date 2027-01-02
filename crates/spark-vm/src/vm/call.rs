//! Calling functions and returning from them.
//!
//! A call of a function of the script arranges its arguments as Luau passes them, pushes a frame and goes on at the function's entry, so the instructions of the function are the story's own and a run can stop between them. The function's return pops the frame and leaves what it returned as one value: the value itself, several values held at once, or no value at all.
//!
//! A call of a library function hands the function the values on top of the stack as its arguments, through a [`NativeContext`]. The arguments stay on the stack for as long as the function runs, so they belong to the story throughout.
//!
//! The VM also calls functions itself and waits for them: a metamethod for an operator, a callback for a library function, a function for a caller outside the VM. [`Story::call_back`] runs such a call to its return inside the instruction that is executing. Each one that is waiting is a level of the machine's own stack, so the VM holds no more than [`MOST_WAITING`] at once and ends the story before they overflow it.

use alloc::borrow::Cow;
use alloc::boxed::Box;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::mem;

use spark_program::{
    Address, CalleePlace, NativeForm, ReceiverPlace, StringIndex, SymbolId, SymbolKind,
};

use super::frame::{Answer, Frame, FrameKind, MOST_FRAMES};
use super::level::Callee;
use super::link::{Linkage, Target};
use super::meta::Event;
use super::output::Around;
use super::{Story, Vm};
use crate::error::{CallError, Diagnostic, Fault, FlowEnd, Raised};
use crate::heap::{Closure, ClosureId, NoMemory, joined};
use crate::host::Host;
use crate::native::{
    BuiltinId, Counted, NativeContext, Parameters, Payload, Protected, ScriptError, VmAbort,
};
use crate::reactive::OnError;
use crate::value::{SurfaceValue, SymbolRef, Value};

/// The most calls the VM waits for at once, one inside another. Luau lets its library functions nest 200 deep; half of that keeps a build with no optimisation, whose every level takes from 6 KB to 9 KB of a wasm module's stack of 1 MB, within that stack.
pub(super) const MOST_WAITING: usize = 100;

/// What a call from outside the VM returned.
#[derive(Clone, Debug, PartialEq)]
pub struct Called {
    /// A copy of every value the function returned, in order.
    pub values: Vec<SurfaceValue>,
    /// The warnings the call raised. An error is none of them: it is the call's failure.
    pub diagnostics: Vec<Diagnostic>,
    /// Each decision condition the call evaluated, in order.
    pub conditions: Vec<super::ConditionTaken>,
    /// How many times the call drew from the story's random generator.
    pub draws: u32,
    /// How many times the call read something the story does not hold.
    pub ambient_reads: u32,
}

/// A protected call that is running.
#[derive(Clone, Copy, Debug)]
pub(super) struct Catch {
    /// The function that answers an error the call raises, where it has one.
    pub(super) handler: Option<Value>,
    /// Whether that function is running, so that an error it raises itself asks no handler.
    is_answering: bool,
    /// How many threads waited when the call began. A thread that the call forks waits above them.
    threads: usize,
}

/// What calls a function that the VM waits for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Caller {
    /// A caller outside the VM. The function it names is counted as no visit.
    Outside,
    /// A caller outside the VM that asks what a value reads as, for the value's `__tostring`. It is counted as no visit, and calls no scene.
    OutsideText,
    /// An operator, a read, a write or a call that asks a metamethod. A metamethod is counted as a visit, but not while a call from outside runs.
    Metamethod,
    /// A library function, whose callbacks are counted as visits.
    Library,
}

/// A call that the VM waits for.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Waited {
    /// What made it.
    pub(super) caller: Caller,
    /// How many frames the call stack held before it.
    pub(super) depth: usize,
    /// How many threads waited before it. A thread that the call forks waits above them.
    pub(super) threads: usize,
}

/// A function of the script as a call enters it.
#[derive(Clone, Copy, Debug)]
pub(super) struct Entered {
    /// The function's symbol.
    pub(super) symbol: SymbolId,
    /// Where the function is entered.
    pub(super) target: Target,
    /// How many arguments the function takes before a `...`.
    pub(super) fixed: usize,
    /// The closure whose captured variables the entry binds, where the function is called through one.
    closure: Option<ClosureId>,
}

impl<H: Host> Vm<H> {
    /// Whether `name` is the name of a function or a scene that [`Vm::call`] can run.
    #[must_use]
    pub fn has_function(&self, name: &str) -> bool {
        self.story.function_named(name.as_bytes()).is_some()
    }

    /// Runs the function or the scene `name` to its return, on top of whatever the story is doing, and returns what it returned. A scene returns where its flow ends, or at a tunnel's return, and gives no value. Each argument is copied in.
    ///
    /// What the call writes to the story's line is discarded, and so are the choices it raises, and the story stands where it stood, with the menu it shows. A call takes no limit: it runs to its end, and tells the host that it is still running as a run does. Afterwards the story is no longer untouched.
    ///
    /// # Errors
    ///
    /// [`CallError::UnknownFunction`] when the program defines no function and no scene of that name, and [`CallError::Paused`] when the story stands inside a line, each with nothing changed. [`CallError::Raised`] when the function raised an error: the story has then stopped, as after an error in a run.
    pub fn call(&mut self, name: &str, arguments: &[SurfaceValue]) -> Result<Called, CallError> {
        let story = &mut self.story;
        let function = story.function_named(name.as_bytes());
        let function = function.ok_or(CallError::UnknownFunction)?;
        if story.paused {
            return Err(CallError::Paused);
        }
        let outside = story.begin_outside();
        let mut passed = Vec::with_capacity(arguments.len());
        for argument in arguments {
            passed.push(story.heap.copy_in(argument));
        }
        let done = story.call_from_outside(&mut self.host, function, &passed);
        let (returned, did) = story.end_outside(outside, done, OnError::Stops);
        let Did {
            diagnostics,
            conditions,
            draws,
            ambient_reads,
        } = did;
        let called = match returned {
            Some(returned) => Ok(Called {
                values: returned
                    .iter()
                    .map(|value| story.returned(*value))
                    .collect(),
                diagnostics,
                conditions,
                draws,
                ambient_reads,
            }),
            None => Err(CallError::Raised {
                diagnostics,
                conditions,
                draws,
                ambient_reads,
            }),
        };
        story.collect_when_wanted();
        called
    }
}

/// Where the story stood when a caller outside the VM began to run code of the script on top of it.
#[derive(Clone, Copy, Debug)]
pub(super) struct Outside {
    executed: u64,
    previous: Option<Address>,
    /// How many values the stack held.
    floor: usize,
}

/// What code that a caller outside the VM ran did beside returning.
#[derive(Clone, Debug)]
pub(super) struct Did {
    pub(super) diagnostics: Vec<Diagnostic>,
    pub(super) conditions: Vec<super::ConditionTaken>,
    pub(super) draws: u32,
    pub(super) ambient_reads: u32,
}

impl Story {
    /// Begins to run code of the script for a caller outside the VM, on top of whatever the story is doing.
    pub(super) fn begin_outside(&mut self) -> Outside {
        self.begin_operation();
        self.callback_limit = None;
        self.callback_left = None;
        Outside {
            executed: self.executed,
            previous: self.previous,
            floor: self.stack.len(),
        }
    }

    /// Calls the function or the scene `function` with `arguments` for a caller outside the VM, and leaves what it returned as one value on the stack.
    pub(super) fn call_from_outside(
        &mut self,
        host: &mut dyn Host,
        function: SymbolId,
        arguments: &[Value],
    ) -> Result<(), Fault> {
        let symbol = SymbolRef::new(function.get(), self.program.generation());
        self.stack.push(Value::Symbol(symbol));
        self.stack.extend(arguments);
        self.call_back(host, arguments.len(), Caller::Outside)
    }

    /// Ends what [`Story::begin_outside`] began, where `done` is how it went, and gives the values it left on the stack, or `None` where it raised an error. The story stands where it stood, except that an error stops it where `on_error` says so, and is then the last of the diagnostics.
    pub(super) fn end_outside(
        &mut self,
        outside: Outside,
        done: Result<(), Fault>,
        on_error: OnError,
    ) -> (Option<Vec<Value>>, Did) {
        let mut did = Did {
            diagnostics: mem::take(&mut self.warnings),
            conditions: mem::take(&mut self.conditions),
            draws: self.random.draws(),
            ambient_reads: self.ambient_reads,
        };
        self.line.forget_addresses();
        let returned = match (done, on_error) {
            (Ok(()), _) => {
                let mut returned = Vec::new();
                self.gather(outside.floor, &mut returned);
                Some(returned)
            }
            (Err(_), OnError::Trapped) => None,
            (Err(fault), OnError::Stops) => {
                did.diagnostics.push(self.diagnostic_of(&fault));
                self.stop();
                self.previous = outside.previous;
                self.line.clear();
                self.leave_beat_by_error();
                return (None, did);
            }
        };
        self.stack.truncate(outside.floor);
        self.previous = outside.previous;
        self.stay_at_beat(outside.executed);
        (returned, did)
    }

    /// The function or the scene named `name` that a caller outside the VM can call.
    pub(super) fn function_named(&self, name: &[u8]) -> Option<SymbolId> {
        let symbol = self.linked.function(name)?;
        self.linked.place(symbol).map(|_| symbol)
    }

    /// The library function named `name`, or `None` when the library the story was linked against holds none.
    pub(crate) fn library_function(&self, name: &[u8]) -> Option<BuiltinId> {
        self.library.find(name)
    }

    /// The copy of a value that a call from outside returned: a reference to a scene or a label as the text that names it, and anything else as it copies out.
    fn returned(&self, value: Value) -> SurfaceValue {
        match self.place_text(value) {
            Some(text) => SurfaceValue::String(text),
            None => self.heap.copy_out(value),
        }
    }

    /// The text that names the scene or the label that `value` refers to, as a call from outside returns it, or `None` for any other value.
    pub(super) fn place_text(&self, value: Value) -> Option<Box<[u8]>> {
        if let Value::Symbol(reference) = value
            && let Some(symbol) = self.symbol_of(reference)
            && self.linked.target(symbol).is_none()
            && self
                .program
                .definition(symbol)
                .is_some_and(|defined| defined.kind.is_some())
        {
            let name = self.program.symbol_name(symbol).unwrap_or_default();
            return Some([b"-> ", name].concat().into_boxed_slice());
        }
        None
    }

    /// The symbol of this program that a value names, or `None` for a value that names a symbol of another generation of the program's tables, or one the program does not hold.
    pub(super) fn symbol_of(&self, reference: SymbolRef) -> Option<SymbolId> {
        let current = reference.generation() == self.program.generation();
        current
            .then(|| self.program.symbol(reference.symbol()))
            .flatten()
    }

    /// What a frame of the symbol that a value names shows as its name.
    pub(super) fn symbol_label(&self, reference: SymbolRef) -> String {
        let label = self.symbol_of(reference);
        let label = label.and_then(|symbol| self.program.symbol_label(symbol));
        let label = label.or_else(|| self.lost.label(reference).map(Cow::Borrowed));
        String::from_utf8_lossy(&label.unwrap_or_default()).into_owned()
    }

    /// `MakeClosure`: pops the references to the variables a function captures and the symbol of its code beneath them, and pushes the closure they make.
    pub(super) fn make_closure(&mut self, captures: u32, arity: u16) -> Result<(), Fault> {
        let base = self.floor((captures as usize).saturating_add(1))?;
        let written = self.stack.get(base..).unwrap_or_default();
        let Some((Value::Symbol(function), captured)) = written.split_first() else {
            return Err(VmAbort::Unlinked.into());
        };
        let cells = captured.iter().map(|value| match value {
            Value::VarPtr(cell) => Some(*cell),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_) => None,
        });
        let cells: Option<Vec<_>> = cells.collect();
        let closure = Closure::new(*function, u32::from(arity), cells.ok_or(VmAbort::Unlinked)?);
        let closure = self.heap.new_closure(closure);
        self.stack.truncate(base);
        self.stack.push(Value::Closure(closure));
        Ok(())
    }

    /// The function of the script that `callee` is, as a call enters it, or `None` when it is none the program defines.
    pub(super) fn entered(&self, callee: Value) -> Option<Entered> {
        let (function, closure) = match callee {
            Value::Symbol(function) => (function, None),
            Value::Closure(closure) => (self.heap.closure(closure)?.function(), Some(closure)),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Tuple(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => return None,
        };
        let symbol = self.symbol_of(function)?;
        let target = self.linked.target(symbol)?;
        let fixed = match closure.and_then(|closure| self.heap.closure(closure)) {
            Some(closure) => closure.arity() as usize,
            None => target.bindings.saturating_sub(usize::from(target.variadic)),
        };
        Some(Entered {
            symbol,
            target,
            fixed,
            closure,
        })
    }

    /// The scene that `callee` names, as a call from outside the VM enters it. No other call enters a scene.
    fn entered_scene(&self, callee: Value) -> Option<Entered> {
        let Value::Symbol(reference) = callee else {
            return None;
        };
        let symbol = self.symbol_of(reference)?;
        let target = self.linked.place(symbol)?;
        let fixed = target.bindings.saturating_sub(usize::from(target.variadic));
        (target.kind == SymbolKind::Scene).then_some(Entered {
            symbol,
            target,
            fixed,
            closure: None,
        })
    }

    /// Whether the call that `caller` makes of a function of the script counts as a visit of it, where `None` is the script itself.
    fn counts_visit(&self, caller: Option<Caller>) -> bool {
        match caller {
            None | Some(Caller::Library) => true,
            Some(Caller::Outside | Caller::OutsideText) => false,
            Some(Caller::Metamethod) => {
                let first = self.waiting.first();
                !first.is_some_and(|first| {
                    matches!(first.caller, Caller::Outside | Caller::OutsideText)
                })
            }
        }
    }

    /// Spreads the call's arguments, which are the stack's values from `base` on, where they stand: each but the last is one value, and the last is each value it holds, or none when it is no value at all. The answer is how many arguments there then are.
    fn spread(&mut self, base: usize) -> usize {
        let written = self.stack.get_mut(base..).unwrap_or_default();
        let Some((last, earlier)) = written.split_last_mut() else {
            return 0;
        };
        for value in earlier {
            if matches!(value, Value::Tuple(_) | Value::Void) {
                *value = self.heap.single(*value);
            }
        }
        if let Value::Tuple(tuple) = *last {
            self.stack.pop();
            self.stack
                .extend(self.heap.tuple(tuple).unwrap_or_default());
        } else if matches!(last, Value::Void) {
            self.stack.pop();
        }
        self.stack.len().saturating_sub(base)
    }

    /// Enters a function of the script with the arguments that stand on the stack from `base` on: the arguments are cut or filled with nil to the function's own number, those past it are held at once for a `...`, the variables a closure captured are put beneath them, and a frame is pushed that returns to where the story stands. The call counts as a visit of the function where `caller` is one whose calls do, except when the function calls itself. The line trims what the function writes, except where a caller outside the VM called it.
    fn enter(
        &mut self,
        entered: Entered,
        base: usize,
        caller: Option<Caller>,
    ) -> Result<(), Fault> {
        if self.frames.depth() >= self.most(MOST_FRAMES) {
            return Err(Raised::StackOverflow.into());
        }
        let written = self.spread(base);
        let fixed = base.saturating_add(entered.fixed);
        if entered.target.variadic {
            let extra = if written > entered.fixed {
                self.stack.split_off(fixed)
            } else {
                Vec::new()
            };
            self.stack.resize(fixed, Value::Nil);
            let extra = self.heap.new_tuple(extra);
            self.stack.push(Value::Tuple(extra));
        } else {
            self.stack.resize(fixed, Value::Nil);
        }
        if let Some(closure) = entered
            .closure
            .and_then(|closure| self.heap.closure(closure))
        {
            let cells = closure.captures().iter().map(|cell| Value::VarPtr(*cell));
            self.stack.splice(base..base, cells);
        }
        let symbol = Some(entered.symbol);
        let calls_itself = self.frames.top().is_some_and(|top| top.symbol == symbol);
        if !calls_itself && self.counts_visit(caller) {
            self.visit(entered.symbol);
        }
        let output = self.executing.map(|_| self.line.length());
        if entered.target.kind == SymbolKind::Scene {
            self.frames.push(
                FrameKind::Scene,
                symbol,
                self.position,
                base,
                output,
                self.running,
            );
            return self.land(entered.target.position, 0);
        }
        self.frames.push(
            FrameKind::Function,
            symbol,
            self.position,
            base,
            output,
            self.running,
        );
        self.frames.note_closure(entered.closure);
        self.position = Some(entered.target.position);
        Ok(())
    }

    /// `Return`: returns from the function that is running, leaving the value on top of the stack as what it returned. The blank text and the line ends that the function wrote last are taken off the line. A return from the code that the VM waits for ends every thread that code forked, whichever of them it comes from.
    ///
    /// # Errors
    ///
    /// [`Raised::WrongEnd`] where no function is running.
    pub(super) fn return_from_function(&mut self) -> Result<(), Fault> {
        let expected = match self.frames.top().map(|top| top.kind) {
            Some(FrameKind::Function | FrameKind::Scene) => None,
            Some(FrameKind::Tunnel) => Some(FlowEnd::Tunnel),
            Some(FrameKind::Flow) | None => Some(FlowEnd::Flow),
        };
        if let Some(expected) = expected {
            return Err(Raised::WrongEnd {
                found: FlowEnd::Function,
                expected,
            }
            .into());
        }
        let result = self.pop_one()?;
        let called_from = self.frames.depth().saturating_sub(1);
        let waited = self.waiting.last().copied();
        let frame = match waited.filter(|waited| waited.depth == called_from) {
            Some(waited) => self.leave_waited(waited),
            None => self.frames.pop(),
        };
        let frame = frame.ok_or(VmAbort::Misplaced)?;
        self.trim_output(frame.output);
        self.stack.truncate(frame.stack);
        self.stack.push(result);
        self.drop_unawaited(&frame);
        self.position = frame.return_to;
        Ok(())
    }

    /// Empties the running code's part of the stack where nothing waits for what `frame`, which has returned to that code, left there.
    pub(super) fn drop_unawaited(&mut self, frame: &Frame) {
        if frame.answer == Answer::Dropped {
            self.stack.truncate(self.frames.bottom());
        }
    }

    /// Ends the function or the scene that the VM is waiting for, with every thread that it forked, as the end of its flow does: it returns no value.
    pub(super) fn finish_waited(&mut self) -> Result<(), Fault> {
        let waited = self.waiting.last().copied().ok_or(VmAbort::Misplaced)?;
        let frame = self.leave_waited(waited);
        let frame = frame.ok_or(VmAbort::Misplaced)?;
        self.stack.truncate(frame.stack);
        self.stack.push(Value::Void);
        self.position = frame.return_to;
        Ok(())
    }

    /// Ends every thread that the code `waited` tells of forked, and pops its frame with those above it. The answer is the frame, or `None` where the call stack no longer holds it.
    fn leave_waited(&mut self, waited: Waited) -> Option<Frame> {
        while self.end_thread(waited.threads) {}
        self.frames.unwind(waited.depth)
    }

    /// Calls `callee` with the arguments that stand on the stack from `base` on. A function of the script is entered, and what any other callee returns takes the arguments' place as one value. `method` is the name the call looked the callee up by, where it is a method call, and `caller` what the VM makes the call for, where the script does not make it itself.
    fn call(
        &mut self,
        host: &mut dyn Host,
        callee: Value,
        base: usize,
        method: Option<StringIndex>,
        caller: Option<Caller>,
    ) -> Result<(), Fault> {
        if let Some(entered) = self.entered(callee) {
            return self.enter(entered, base, caller);
        }
        match callee {
            Value::Builtin(function) => self.call_builtin(host, function, base, callee),
            Value::Iterator(iterator) => {
                let step = self.heap.iterator(iterator).map(|held| held.step());
                self.call_builtin(host, step.ok_or(VmAbort::Unlinked)?, base, callee)
            }
            Value::Table(_) | Value::Userdata(_) => {
                let handler = self.asked_metamethod(callee, Event::Call);
                let Some(handler) = handler.filter(|handler| self.is_function(*handler)) else {
                    return Err(self.call_error(callee, base, method));
                };
                let arguments = self.stack.len().saturating_sub(base).saturating_add(1);
                self.stack.splice(base..base, [handler, callee]);
                self.call_back(host, arguments, Caller::Metamethod)
            }
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Tag(_)
            | Value::VarPtr(_) => Err(self.call_error(callee, base, method)),
        }
    }

    /// The error Luau raises for calling `callee`, which is no function: for a method that its receiver, the first argument, does not have, the one that names the method.
    fn call_error(&self, callee: Value, base: usize, method: Option<StringIndex>) -> Fault {
        let receiver = self.stack.get(base).copied();
        if let (Value::Nil, Some(name), Some(receiver)) = (callee, method, receiver) {
            let name = self.program.strings().get(name).unwrap_or_default();
            return Raised::MissingMethod {
                name: String::from_utf8_lossy(name).into_owned(),
                of: self.type_name(receiver),
            }
            .into();
        }
        Raised::Call {
            of: self.type_name(callee),
        }
        .into()
    }

    /// Calls the library function `function` with the arguments that stand on the stack from `base` on, and leaves what it returned in their place as one value. `callee` is the value the script called to reach it, which the story holds for as long as the function runs: an iterator's state lives through whatever the function calls back, though the call took the iterator off the stack.
    fn call_builtin(
        &mut self,
        host: &mut dyn Host,
        function: BuiltinId,
        base: usize,
        callee: Value,
    ) -> Result<(), Fault> {
        let builtin = self.library.builtin(function).ok_or(VmAbort::Unlinked)?;
        let mut arguments = self.spread(base);
        if let Parameters::Fixed(most) = builtin.parameters()
            && arguments > usize::from(most)
        {
            arguments = usize::from(most);
            self.stack.truncate(base.saturating_add(arguments));
        }
        self.note_references(base);
        let for_library = self.is_called_by_library();
        self.callees.push(Callee {
            value: callee,
            depth: self.frames.depth(),
        });
        let maker = self.heap.enter_library();
        let mut context = NativeContext::new(self, host, base, arguments, callee);
        let returned = (builtin.function())(&mut context);
        self.heap.go_on_as(maker);
        let returned = match (returned, &self.abort) {
            (_, Some(abort)) => Err(abort.clone().into()),
            (Err(Fault::ScriptError(error)), None) if for_library => {
                Err(self.answered(host, error.raised_for_library()))
            }
            (Err(Fault::ScriptError(error)), None) => {
                let error = error.raised_at(self.running);
                Err(self.answered(host, error))
            }
            (returned, None) => returned,
        };
        self.callees.pop();
        let returned = returned?;
        let first = self.stack.len().saturating_sub(returned).max(base);
        let result = match self.stack.get(first..).unwrap_or_default() {
            [] => Value::Void,
            [one] => *one,
            several => Value::Tuple(self.heap.new_tuple(several.to_vec())),
        };
        self.stack.truncate(base);
        self.stack.push(result);
        Ok(())
    }

    /// `CallStd`: calls the library function that `name` names with the top `arity` values of the stack, and leaves what it returned in their place as one value.
    pub(super) fn call_library(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
        arity: u16,
    ) -> Result<(), Fault> {
        let function = self.linked.name(name).function.ok_or(VmAbort::Unlinked)?;
        let base = self.floor(usize::from(arity))?;
        self.count_call(function);
        self.call_builtin(host, function.id, base, Value::Builtin(function.id))
    }

    /// Counts a call of a library function among the calls the story made, where the function says its calls count.
    fn count_call(&mut self, function: Linkage) {
        match function.counted {
            Counted::Call => self.calls = self.calls.saturating_add(1),
            Counted::Nothing => {}
        }
    }

    /// Counts an operator that stands for a function of the library among the calls the story made.
    pub(super) const fn count_call_of_operator(&mut self) {
        self.calls = self.calls.saturating_add(1);
    }

    /// `Native`: calls the library function that `name` names with the `arguments` values the call wrote, and pushes what it returns. Where a script assigns the global of the function's namespace and gave it a table, the table's function of that name is called in the library's place. Where the function is a built-in method and its receiver, the first argument, is a table or a userdata that holds a function under the method's name, that function is called in the method's place, as Luau calls a method.
    ///
    /// The stack holds the values the call wrote, except in the fixed form of a function that takes a fixed number: there the code brought them to that number, popping the values past it and pushing a value for each one missing, which the function is not given.
    pub(super) fn call_native(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
        arguments: u16,
        form: NativeForm,
    ) -> Result<(), Fault> {
        let function = self.linked.name(name).function.ok_or(VmAbort::Unlinked)?;
        let written = usize::from(arguments);
        let (held, given) = match (form, function.parameters) {
            (NativeForm::Fixed, Parameters::Fixed(taken)) => {
                (usize::from(taken), written.min(usize::from(taken)))
            }
            (NativeForm::Fixed, Parameters::Written)
            | (NativeForm::Call | NativeForm::ReceiverLast, _) => (written, written),
        };
        let base = self.floor(held)?;
        self.stack.truncate(base.saturating_add(given));
        let kept = self.stack.get_mut(base..).unwrap_or_default();
        if written > given
            && let Some(last) = kept.last_mut()
        {
            *last = self.heap.single(*last);
        }
        if form == NativeForm::ReceiverLast
            && let Some(written) = self.stack.get_mut(base..)
        {
            written.rotate_right(1.min(written.len()));
        }
        self.count_call(function);
        if let Some(namespace) = function.namespace
            && let Some(slot) = self.globals.linked(namespace.global)
            && let Some(name) = self.globals.name(slot)
        {
            self.note_global(name);
        }
        let imported = self.is_imported(self.linked.name(name));
        if !imported && let Some(replacement) = self.replacement(name, function) {
            return self.call(host, replacement, base, None, None);
        }
        if let Some(own) = self.own_method(host, name, base)? {
            if form == NativeForm::ReceiverLast {
                self.drop_namespace(base);
            }
            return self.call(host, own, base, None, None);
        }
        self.call_builtin(host, function.id, base, Value::Builtin(function.id))
    }

    /// Takes the first of the arguments from `base` on off the stack where it is the table of a namespace of the library, for a call written on the namespace's name with a colon, as `math:floor(1.5)`. The compiler writes such a call with no receiver where the script never assigns the namespace, and with the receiver last where it does, so either way the library's function is given the arguments that were written.
    fn drop_namespace(&mut self, base: usize) {
        let receiver = self.stack.get(base).copied();
        if receiver.is_some_and(|receiver| self.is_namespace(self.heap.single(receiver))) {
            self.stack.remove(base);
        }
    }

    /// What a method call reaches on its receiver in the place of the built-in method that the string `name` names, as Luau looks a method up. The receiver is the first of the arguments from `base` on. A table gives what it holds under the method's own name, by its own entry or through its `__index`, and the library's function answers where it holds nothing. A userdata gives its `__namecall` where it has one, and otherwise what its `__index` gives under the method's name. `None` where `name` names no built-in method or the receiver leaves the method to the library.
    ///
    /// # Errors
    ///
    /// The error Luau raises for a userdata that has no such method: the one for indexing it where it has no `__index`, and the one that names the missing method where its `__index` gives nil.
    fn own_method(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
        base: usize,
    ) -> Result<Option<Value>, Fault> {
        let Some(method) = self.methods.get(name.get()).copied().flatten() else {
            return Ok(None);
        };
        let receiver = self.stack.get(base).copied();
        let receiver = receiver.map(|receiver| self.heap.single(receiver));
        let Some(receiver @ (Value::Table(_) | Value::Userdata(_))) = receiver else {
            return Ok(None);
        };
        self.note_named_call(receiver);
        if let Some(named) = self.named_call(receiver) {
            return Ok(Some(named));
        }
        let own = self.index_value(host, receiver, Value::String(method))?;
        if own.is_nil() && matches!(receiver, Value::Userdata(_)) {
            let name = self.heap.string(method).unwrap_or_default();
            return Err(Raised::MissingMethod {
                name: String::from_utf8_lossy(name).into_owned(),
                of: self.type_name(receiver),
            }
            .into());
        }
        Ok((!own.is_nil()).then_some(own))
    }

    /// The function that a script put in the library's place for the library function `function`, which the string `name` names: the entry of that name in the table that the global of the function's namespace holds. `None` where no script gave that global a value, which one bit says.
    fn replacement(&mut self, name: StringIndex, function: Linkage) -> Option<Value> {
        let namespace = function.namespace?;
        if !self.globals.is_shadowing(namespace.bit) {
            return None;
        }
        let slot = self.globals.linked(namespace.global)?;
        let Some(Value::Table(table)) = self.globals.get(slot, &self.heap) else {
            return None;
        };
        let whole = self.program.strings().get(name)?;
        let dot = whole.iter().position(|byte| *byte == b'.')?;
        let member = self.heap.find(whole.get(dot.saturating_add(1)..)?);
        self.note_table(table);
        let member = member?;
        let held = self.heap.table(table)?.get(Value::String(member));
        (!held.is_nil()).then_some(held)
    }

    /// `Call`: calls the function `symbol` with the `arguments` values the call wrote.
    pub(super) fn call_symbol(&mut self, symbol: SymbolId, arguments: u16) -> Result<(), Fault> {
        let base = self.floor(usize::from(arguments))?;
        let function = SymbolRef::new(symbol.get(), self.program.generation());
        let entered = self.entered(Value::Symbol(function));
        self.calls = self.calls.saturating_add(1);
        self.enter(entered.ok_or(Raised::NoTarget)?, base, None)
    }

    /// `CallVar`: calls what a variable held before the call's `arguments` arguments ran, which stands beneath them.
    pub(super) fn call_variable(
        &mut self,
        host: &mut dyn Host,
        _name: StringIndex,
        arguments: u16,
    ) -> Result<(), Fault> {
        self.call_value(host, arguments, CalleePlace::BelowArguments)
    }

    /// `CallValue`: calls a value with the `arguments` values the call wrote. The value stands beneath them or on top of them, as `callee` says.
    pub(super) fn call_value(
        &mut self,
        host: &mut dyn Host,
        arguments: u16,
        callee: CalleePlace,
    ) -> Result<(), Fault> {
        let arguments = usize::from(arguments);
        let (base, called) = match callee {
            CalleePlace::BelowArguments => {
                let base = self.floor(arguments.saturating_add(1))?;
                (base, self.stack.remove(base))
            }
            CalleePlace::AboveArguments => {
                let called = self.pop_one()?;
                (self.floor(arguments)?, called)
            }
        };
        let called = self.heap.single(called);
        self.calls = self.calls.saturating_add(1);
        self.call(host, called, base, None, None)
    }

    /// `CallMethod`: calls the value on top of the stack as the method `name` of the call's first argument, the receiver, which stands before the other arguments or after them, as `receiver` says. The value is what the `Index` before the call looked up. A receiver whose `__namecall` takes its method calls is answered by that `__namecall`, which the lookup left unasked.
    pub(super) fn call_method(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
        arguments: u16,
        receiver: ReceiverPlace,
    ) -> Result<(), Fault> {
        let called = self.pop_one()?;
        let called = self.heap.single(called);
        let base = self.floor(usize::from(arguments))?;
        if receiver == ReceiverPlace::Last
            && let Some(written) = self.stack.get_mut(base..)
        {
            written.rotate_right(1.min(written.len()));
        }
        let first = self.stack.get(base).copied();
        let first = first.map(|first| self.heap.single(first));
        let named = first.and_then(|first| self.named_call(first));
        if receiver == ReceiverPlace::Last && self.is_function(called) {
            self.drop_namespace(base);
        }
        self.calls = self.calls.saturating_add(1);
        self.call(host, named.unwrap_or(called), base, Some(name), None)
    }

    /// Calls the function that stands beneath the top `arguments` values with those values for `caller`, runs it to its return inside the instruction that is executing, and leaves what it returned as one value in place of the function and its arguments. The choices it raises end with it. What a function of the script writes is no part of the line, and neither is what a `__call` it reaches writes. A library function called this way writes to the line itself.
    ///
    /// # Errors
    ///
    /// The fault the function raised, with the stack as it was beneath the function, and a [`VmAbort`] when the VM is already waiting for as many calls as it holds, or when the callbacks of the executing instruction have run as many instructions as they may. A [`VmAbort`] ends the story whatever the caller makes of it, so every call after it is given the same one and runs nothing.
    pub(super) fn call_back(
        &mut self,
        host: &mut dyn Host,
        arguments: usize,
        caller: Caller,
    ) -> Result<(), Fault> {
        if let Some(abort) = &self.abort {
            return Err(abort.clone().into());
        }
        let floor = self.floor(arguments.saturating_add(1));
        let floor = self.ended_by(floor)?;
        if self.waiting.len() >= self.most(MOST_WAITING) {
            self.stack.truncate(floor);
            let limit = u32::try_from(MOST_WAITING).unwrap_or(u32::MAX);
            return self.ended_by(Err(VmAbort::CallbackDepth { limit }.into()));
        }
        let callee = self.stack.remove(floor);
        let callee = self.heap.single(callee);
        let depth = self.frames.depth();
        let threads = self.threads.waiting();
        let at = (self.executing, self.running, self.last_sequence);
        let around = if self.executing.is_some() {
            Around::Line
        } else {
            Around::Call
        };
        let of_library = matches!(callee, Value::Builtin(_) | Value::Iterator(_));
        let window = (!of_library).then(|| self.line.suspend(around));
        let before = of_library.then(|| (self.line.mark(), self.frames.output_starts()));
        let aside = self.choices.suspend();
        self.waiting.push(Waited {
            caller,
            depth,
            threads,
        });
        let scene = self
            .entered_scene(callee)
            .filter(|_| caller == Caller::Outside);
        let entered = match scene {
            Some(scene) => self.enter(scene, floor, Some(caller)),
            None => self.call(host, callee, floor, None, Some(caller)),
        };
        let done = entered.and_then(|()| self.run_callback(host, depth));
        self.waiting.pop();
        self.choices.resume(aside);
        if let Some(window) = window {
            self.line.resume(window);
        }
        if done.is_err() {
            while self.end_thread(threads) {}
            if let Some(frame) = self.frames.unwind(depth) {
                self.position = frame.return_to;
            }
            self.stack.truncate(floor);
            if let Some((line, starts)) = before {
                self.line.go_back(line);
                self.frames.unshow(starts);
            }
        }
        (self.executing, self.running, self.last_sequence) = at;
        self.ended_by(done)
    }

    /// The abort that ends the story from now on: `abort`, or the one that ended it already.
    pub(crate) fn end(&mut self, abort: VmAbort) -> VmAbort {
        self.abort.get_or_insert(abort).clone()
    }

    /// `done`, where a [`VmAbort`] is the one that [`Story::end`] gives for it. Whatever hands a library function a fault goes through here, so that nothing the function makes of it lets the story go on.
    pub(crate) fn ended_by<T>(&mut self, done: Result<T, Fault>) -> Result<T, Fault> {
        done.map_err(|fault| match fault {
            Fault::VmAbort(abort) => Fault::VmAbort(self.end(abort)),
            Fault::ScriptError(error) => Fault::ScriptError(error),
        })
    }

    /// Whether a library function that a script can name is running and has nothing of the script's above it, so that it is what calls the function called next. A function that no script names stands for the code that called it, as the one that begins a `for` loop does.
    pub(super) fn is_called_by_library(&self) -> bool {
        let caller = self.callees.last();
        let caller = caller.filter(|callee| callee.depth == self.frames.depth());
        caller.is_some_and(|callee| self.called_name(callee.value).is_some())
    }

    /// How many the story may hold of something it holds `most` of at once: an eighth more while the function that handles an error runs, so that it can run where the error is that `most` were held.
    pub(super) const fn most(&self, most: usize) -> usize {
        if self.handling {
            most.saturating_add(most / 8)
        } else {
            most
        }
    }

    /// Executes instructions until the call stack is back to `depth` frames, which is when the function the VM entered above them has returned.
    fn run_callback(&mut self, host: &mut dyn Host, depth: usize) -> Result<(), Fault> {
        let maker = self.heap.enter_script();
        let ran = if self.observed.is_some() {
            self.run_to_depth::<true>(host, depth)
        } else {
            self.run_to_depth::<false>(host, depth)
        };
        self.heap.go_on_as(maker);
        ran
    }

    /// Executes instructions until the call stack is back to `depth` frames. `INSTRUMENTED` is whether the run looks at each instruction.
    fn run_to_depth<const INSTRUMENTED: bool>(
        &mut self,
        host: &mut dyn Host,
        depth: usize,
    ) -> Result<(), Fault> {
        while self.frames.depth() > depth {
            if let Some(left) = self.callback_left {
                let limit = self.callback_limit.unwrap_or(0);
                let left = left.checked_sub(1);
                self.callback_left = Some(left.ok_or(VmAbort::CallbackSteps { limit })?);
            }
            if INSTRUMENTED {
                self.observe_ahead();
            }
            self.advance(host)?;
            if let Some(abort) = &self.abort {
                self.aborted = self.aborted.or(self.running);
                return Err(abort.clone().into());
            }
            self.collect_when_wanted();
        }
        Ok(())
    }

    /// Calls a metamethod as [`Story::call_back`] does, and gives the one value it returned.
    pub(super) fn call_for_value(
        &mut self,
        host: &mut dyn Host,
        arguments: usize,
    ) -> Result<Value, Fault> {
        self.call_back(host, arguments, Caller::Metamethod)?;
        let returned = self.pop_one()?;
        Ok(self.heap.single(returned))
    }

    /// Spreads what a call left at `floor` of the stack into the values it holds, and says how many those are.
    pub(crate) fn spread_result(&mut self, floor: usize) -> usize {
        self.spread(floor)
    }

    /// Calls a function for a library function, as [`Story::call_back`] does, where `caller` says whether the function is a callback of the library function's or a metamethod it asks. An error that the call raised before the function began is from then on a message a script reads alone, where a script can name the library function.
    pub(crate) fn call_back_for_library(
        &mut self,
        host: &mut dyn Host,
        arguments: usize,
        caller: Caller,
    ) -> Result<(), Fault> {
        let for_library = self.is_called_by_library();
        let called = self.call_back(host, arguments, caller);
        if for_library {
            called.map_err(raised_for_library)
        } else {
            called
        }
    }

    /// Reads the value of `base` at `key` for a library function, as an `Index` of the script reads it. An error of the reading itself is one a script reads alone, where a script can name the library function.
    pub(crate) fn index_for_library(
        &mut self,
        host: &mut dyn Host,
        base: Value,
        key: Value,
    ) -> Result<Value, Fault> {
        let for_library = self.is_called_by_library();
        let read = self.index_value(host, base, key);
        let read = self.ended_by(read);
        if for_library {
            read.map_err(raised_for_library)
        } else {
            read
        }
    }

    /// Calls a function for a library function, and catches a script error it raises: the value that was raised then stands at `floor` of the stack, where the function stood. Where there is a `handler`, what it returns for the value stands there instead.
    pub(crate) fn call_back_protected(
        &mut self,
        host: &mut dyn Host,
        arguments: usize,
        floor: usize,
        handler: Option<Value>,
    ) -> Result<Protected, VmAbort> {
        self.catches.push(Catch {
            handler,
            is_answering: false,
            threads: self.threads.waiting(),
        });
        let done = self.call_back_for_library(host, arguments, Caller::Library);
        let done = done.map_err(|fault| match fault {
            Fault::ScriptError(error) => self.answered(host, error),
            Fault::VmAbort(abort) => Fault::VmAbort(abort),
        });
        self.catches.pop();
        match done {
            Ok(()) => Ok(Protected::Returned(self.spread(floor))),
            Err(Fault::ScriptError(error)) => {
                let raised = self.raised_value(&error);
                self.stack.push(raised);
                Ok(Protected::Raised)
            }
            Err(Fault::VmAbort(abort)) => Err(abort),
        }
    }

    /// The fault of the script error `error`, once the handler of the protected call that will catch it has answered it: the first value the handler returns for the error's value is from then on what is caught. An error that a handler answered already, and one that no handler waits for, is passed on as it is.
    ///
    /// This runs where the error is raised, before anything that led there has returned, so a level that counts from the handler reaches those calls. The threads they forked end with the error, so the handler reads and writes the variables of the thread that made the protected call. Nothing waits for an error that the handler raises: Luau's message for that is caught in its place.
    pub(super) fn answered(&mut self, host: &mut dyn Host, error: ScriptError) -> Fault {
        let waiting = self.catches.last().filter(|catch| !catch.is_answering);
        let waiting = waiting.and_then(|catch| Some((catch.handler?, catch.threads)));
        let Some((handler, threads)) = waiting.filter(|_| !error.is_answered()) else {
            return error.into();
        };
        let raised = self.raised_value(&error);
        let around = mem::replace(&mut self.handling, true);
        self.answering(true);
        self.stack.extend([handler, raised]);
        self.hand_back(threads);
        let returned = self.call_back(host, 1, Caller::Library);
        self.lend_again(threads);
        let returned = returned.and_then(|()| self.pop_one());
        self.answering(false);
        self.handling = around;
        let answer = match returned {
            Ok(answer) => self.heap.single(answer),
            Err(Fault::ScriptError(_)) => {
                Value::String(self.heap.intern(b"error in error handling"))
            }
            Err(Fault::VmAbort(abort)) => return abort.into(),
        };
        error.answered_with(answer).into()
    }

    /// Notes whether the handler of the newest protected call is running.
    fn answering(&mut self, is_answering: bool) {
        if let Some(catch) = self.catches.last_mut() {
            catch.is_answering = is_answering;
        }
    }

    /// The value a script catches for `error`: the value it carries, or its message as a string, which begins with the script and the line of the place the error names, as Luau writes the errors it raises. A message there is no memory for is that of the memory error.
    fn raised_value(&mut self, error: &ScriptError) -> Value {
        let message = match error.payload() {
            Payload::Value(value) => return self.plain(*value),
            Payload::Message(message) => message,
        };
        let address = error.named_place();
        let place = address.and_then(|address| self.source_at(address));
        let place = place.map(|place| {
            let line = alloc::format!(":{}: ", place.line);
            [&place.script[..], line.as_bytes()].concat()
        });
        let text = joined(&[&place.unwrap_or_default(), message]);
        let text = text.and_then(|text| self.heap.try_intern(&text));
        let refused = |error: NoMemory| self.heap.intern(error.to_string().as_bytes());
        Value::String(text.unwrap_or_else(refused))
    }
}

/// `fault` as a library function that a script can name passes it on: an error that no instruction of the script raised is one whose message a script reads alone.
pub(super) fn raised_for_library(fault: Fault) -> Fault {
    match fault {
        Fault::ScriptError(error) => Fault::ScriptError(error.raised_for_library()),
        Fault::VmAbort(abort) => Fault::VmAbort(abort),
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed, Statement};
    use spark_program::{CalleePlace, Instruction, IntrinsicOp, NativeForm, ReceiverPlace};

    use super::MOST_WAITING;
    use crate::error::CallError;
    use crate::fixture::{
        Silent, address_where, called, caught_at, evaluate, evaluate_beside, evaluate_statements,
        library, local_function, main, number, run, story, table_with_metatable, text, vm, vm_with,
    };
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Ending, RunOptions, StartTarget, Status, Stop, Vm};

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn gives(values: &[SurfaceValue]) -> Returned {
        Ok(values.to_vec())
    }

    /// A function that returns its `parameters` parameters, in order.
    fn returning(name: &str, parameters: &[&str]) -> Function {
        let mut body: Vec<Code> = parameters.iter().map(|name| Code::get(name)).collect();
        body.extend([
            Code::Pack(u32::try_from(parameters.len()).unwrap()),
            Code::Return,
        ]);
        Function::named(name).parameters(parameters).body(&body)
    }

    /// A function that returns the numbers 10 and 20.
    fn two() -> Function {
        Function::named("two").body(&[Code::Int(10), Code::Int(20), Code::Pack(2), Code::Return])
    }

    /// The message of the error that ends a story whose calls back into the script nest too deep.
    fn too_deep() -> String {
        alloc::format!(
            "Library functions called back into the script more than {MOST_WAITING} deep."
        )
    }

    #[test]
    fn a_call_cuts_its_arguments_to_the_function_s_parameters_and_fills_the_rest_with_nil() {
        let pair = returning("pair", &["a", "b"]);
        let more = [
            Code::Int(1),
            Code::Int(2),
            Code::Int(3),
            Code::call("pair", 3),
            Code::Return,
        ];
        let fewer = [Code::Int(1), Code::call("pair", 1), Code::Return];

        assert_eq!(
            evaluate_beside(core::slice::from_ref(&pair), &more),
            gives(&[number(1.0), number(2.0)])
        );
        assert_eq!(
            evaluate_beside(&[pair], &fewer),
            gives(&[number(1.0), SurfaceValue::Nil])
        );
    }

    #[test]
    fn the_last_argument_gives_each_of_its_values_and_an_earlier_one_its_first() {
        let triple = returning("triple", &["a", "b", "c"]);
        let code = [
            Code::call("two", 0),
            Code::call("two", 0),
            Code::call("triple", 2),
            Code::Return,
        ];

        assert_eq!(
            evaluate_beside(&[two(), triple], &code),
            gives(&[number(10.0), number(10.0), number(20.0)])
        );
    }

    #[test]
    fn a_variadic_function_holds_the_arguments_past_its_parameters_at_once() {
        let rest = Function::named("rest")
            .parameters(&["first"])
            .variadic()
            .body(&[Code::get("__varargs$"), Code::Return]);
        let count = Function::named("count").variadic().body(&[
            Code::str("#"),
            Code::get("__varargs$"),
            Code::call_std("select", 2),
            Code::Return,
        ]);
        let several = [
            Code::Int(1),
            Code::Int(2),
            Code::Int(3),
            Code::call("rest", 3),
            Code::Return,
        ];
        let none = [Code::Int(1), Code::call("rest", 1), Code::Return];
        let counted = [Code::call("two", 0), Code::call("count", 1), Code::Return];

        assert_eq!(
            evaluate_beside(core::slice::from_ref(&rest), &several),
            gives(&[number(2.0), number(3.0)])
        );
        assert_eq!(evaluate_beside(&[rest], &none), gives(&[]));
        assert_eq!(
            evaluate_beside(&[two(), count], &counted),
            gives(&[number(2.0)])
        );
    }

    #[test]
    fn a_function_returns_no_value_one_value_or_several() {
        let nothing = Function::named("nothing").body(&[]);
        let code = |function: &str| [Code::call(function, 0), Code::Return];

        assert_eq!(evaluate_beside(&[nothing], &code("nothing")), gives(&[]));
        assert_eq!(
            evaluate_beside(&[two()], &code("two")),
            gives(&[number(10.0), number(20.0)])
        );
        let first = [Code::call("two", 0), Code::Unpack(1), Code::Return];
        assert_eq!(evaluate_beside(&[two()], &first), gives(&[number(10.0)]));
    }

    #[test]
    fn a_closure_shares_the_variable_it_captured_with_the_function_that_made_it() {
        let bump = [
            Code::get("counter"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("counter"),
            Code::Void,
            Code::Return,
        ];
        let statements = [
            Statement::new(&[Code::Int(0), Code::local("counter")]),
            local_function("bump", "\0bump", &[], &["counter"], &bump),
            Statement::new(&[
                Code::get("bump"),
                Code::call_value(0),
                Code::Pop,
                Code::get("bump"),
                Code::call_value(0),
                Code::Pop,
                Code::Int(5),
                Code::get("counter"),
                Code::Intrinsic(IntrinsicOp::Add),
                Code::set("counter"),
                Code::get("bump"),
                Code::call_value(0),
                Code::Pop,
                Code::get("counter"),
                Code::Return,
            ]),
        ];

        assert_eq!(evaluate_statements(&statements), gives(&[number(8.0)]));
    }

    #[test]
    fn a_captured_variable_outlives_the_call_that_declared_it() {
        let next = [
            Code::get("n"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("n"),
            Code::get("n"),
            Code::Return,
        ];
        let counter = Function::named("counter").statements(&[
            Statement::new(&[Code::Int(0), Code::local("n")]),
            local_function("next", "\0next", &[], &["n"], &next),
            Statement::new(&[Code::get("next"), Code::Return]),
        ]);
        let code = [
            Code::call("counter", 0),
            Code::local("first"),
            Code::call("counter", 0),
            Code::local("second"),
            Code::get("first"),
            Code::call_value(0),
            Code::Pop,
            Code::get("first"),
            Code::call_value(0),
            Code::get("second"),
            Code::call_value(0),
            Code::Pack(2),
            Code::Return,
        ];

        assert_eq!(
            evaluate_beside(&[counter], &code),
            gives(&[number(2.0), number(1.0)])
        );
    }

    #[test]
    fn a_closure_takes_its_own_number_of_arguments_whatever_it_captured() {
        let sum = [
            Code::get("base"),
            Code::get("a"),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::get("b"),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::Return,
        ];
        let statements = [
            Statement::new(&[Code::Int(100), Code::local("base")]),
            local_function("add", "\0add", &["a", "b"], &["base"], &sum),
            Statement::new(&[
                Code::get("add"),
                Code::Int(1),
                Code::Int(2),
                Code::Int(3),
                Code::call_value(3),
                Code::Return,
            ]),
        ];

        assert_eq!(evaluate_statements(&statements), gives(&[number(103.0)]));
    }

    #[test]
    fn a_value_is_called_from_beneath_its_arguments_or_from_on_top_of_them() {
        let pair = returning("pair", &["a", "b"]);
        let beneath = [
            Code::get("pair"),
            Code::Int(1),
            Code::Int(2),
            Code::call_value(2),
            Code::Return,
        ];
        let on_top = [
            Code::Int(1),
            Code::Int(2),
            Code::get("pair"),
            Code::CallValue {
                arguments: 2,
                callee: CalleePlace::AboveArguments,
            },
            Code::Return,
        ];
        let through_a_variable = [
            Code::get("pair"),
            Code::Int(1),
            Code::Int(2),
            Code::CallVar {
                name: "pair".into(),
                arguments: 2,
            },
            Code::Return,
        ];

        for code in [&beneath[..], &on_top, &through_a_variable] {
            assert_eq!(
                evaluate_beside(core::slice::from_ref(&pair), code),
                gives(&[number(1.0), number(2.0)])
            );
        }
    }

    #[test]
    fn a_method_call_gives_its_receiver_as_the_first_argument() {
        let method = [Code::get("x"), Code::Return];
        let call = |receiver: ReceiverPlace, written: [Code; 2]| {
            let mut code = Vec::from(written);
            code.extend([
                Code::get("t"),
                Code::str("echo"),
                Code::Index,
                Code::CallMethod {
                    name: "echo".into(),
                    arguments: 2,
                    receiver,
                },
                Code::Return,
            ]);
            evaluate_statements(&[
                local_function("echo", "\0echo", &["self", "x"], &[], &method),
                Statement::new(&[
                    Code::str("echo"),
                    Code::get("echo"),
                    Code::MakeTable { pairs: 1 },
                    Code::local("t"),
                ]),
                Statement::new(&code),
            ])
        };

        let first = call(ReceiverPlace::First, [Code::get("t"), Code::Int(5)]);
        let last = call(ReceiverPlace::Last, [Code::Int(5), Code::get("t")]);

        assert_eq!(first, gives(&[number(5.0)]));
        assert_eq!(last, gives(&[number(5.0)]));
    }

    #[test]
    fn calling_what_is_no_function_raises_luau_s_error() {
        let missing_method = [
            Code::MakeTable { pairs: 0 },
            Code::Dup,
            Code::str("nope"),
            Code::Index,
            Code::CallMethod {
                name: "nope".into(),
                arguments: 1,
                receiver: ReceiverPlace::First,
            },
            Code::Return,
        ];

        assert_eq!(
            evaluate(&[Code::Int(5), Code::call_value(0), Code::Return]),
            Err("attempt to call a number value".into())
        );
        assert_eq!(
            evaluate(&[Code::Nil, Code::call_value(0), Code::Return]),
            Err("attempt to call a nil value".into())
        );
        assert_eq!(
            evaluate(&missing_method),
            Err("attempt to call missing method 'nope' of table".into())
        );
        assert_eq!(
            evaluate(&[Code::call("nowhere", 0), Code::Return]),
            Err("Divert target not found.".into())
        );
    }

    #[test]
    fn a_table_with_a_call_metamethod_is_called_with_itself_before_its_arguments() {
        let handlers: &[(&str, &[&str], &[Code])] =
            &[("__call", &["self", "x"], &[Code::get("x"), Code::Return])];
        let mut statements = table_with_metatable(handlers);
        statements.push(Statement::new(&[
            Code::get("t"),
            Code::Int(9),
            Code::call_value(1),
            Code::Return,
        ]));

        assert_eq!(evaluate_statements(&statements), gives(&[number(9.0)]));
    }

    /// The statements that make the local `proxy` a userdata whose metatable holds, under each key of `handlers`, a function of the parameters `self` and `x` with the body given with the key.
    fn proxy_with(handlers: &[(&str, &[Code])]) -> Vec<Statement> {
        let mut statements = Vec::from([Statement::new(&[
            Code::call_std("newproxy", 0),
            Code::local("proxy"),
        ])]);
        for (index, (key, body)) in handlers.iter().enumerate() {
            let name = alloc::format!("handler{index}");
            let symbol = alloc::format!("\0handler{index}");
            statements.push(local_function(&name, &symbol, &["self", "x"], &[], body));
            statements.push(Statement::new(&[
                Code::get("proxy"),
                Code::call_std("getmetatable", 1),
                Code::str(key),
                Code::get(&name),
                Code::StoreIndex,
            ]));
        }
        statements
    }

    /// The call `proxy:anything(10)` as a compiler writes it, and the return of what it gives.
    fn calling_a_method_of_the_proxy() -> Statement {
        Statement::new(&[
            Code::get("proxy"),
            Code::Int(10),
            Code::get("proxy"),
            Code::str("anything"),
            Code::Index,
            Code::CallMethod {
                name: "anything".into(),
                arguments: 2,
                receiver: ReceiverPlace::First,
            },
            Code::Return,
        ])
    }

    #[test]
    fn a_method_call_on_a_userdata_asks_its_namecall_and_never_its_index() {
        let names = [
            Code::str("named "),
            Code::get("x"),
            Code::Intrinsic(IntrinsicOp::Concat),
        ];
        let named = [&names[..], &[Code::Return]].concat();
        let refuses = [
            Code::str("the index ran"),
            Code::call_std("error", 1),
            Code::Return,
        ];
        let on = |handlers: &[(&str, &[Code])]| {
            let mut statements = proxy_with(handlers);
            statements.push(calling_a_method_of_the_proxy());
            evaluate_statements(&statements)
        };

        assert_eq!(on(&[("__namecall", &named)]), gives(&[text("named 10")]));
        assert_eq!(
            on(&[("__index", &refuses), ("__namecall", &named)]),
            gives(&[text("named 10")])
        );
    }

    #[test]
    fn a_method_call_on_a_userdata_with_no_namecall_looks_the_method_up_as_an_index_does() {
        let method = [Code::get("x"), Code::Return];
        let gives_a_method = [
            Code::Sym("\0method".into()),
            Code::MakeClosure {
                captures: 0,
                arity: 2,
            },
            Code::Return,
        ];
        let gives_nothing = [Code::Nil, Code::Return];
        let on = |handlers: &[(&str, &[Code])]| {
            let mut statements = Vec::from([local_function(
                "method",
                "\0method",
                &["self", "x"],
                &[],
                &method,
            )]);
            statements.extend(proxy_with(handlers));
            statements.push(calling_a_method_of_the_proxy());
            evaluate_statements(&statements)
        };

        assert_eq!(on(&[("__index", &gives_a_method)]), gives(&[number(10.0)]));
        assert_eq!(
            on(&[("__index", &gives_nothing)]),
            Err("attempt to call missing method 'anything' of userdata".into())
        );
        assert_eq!(
            on(&[]),
            Err("attempt to index userdata with 'anything'".into())
        );
    }

    #[test]
    fn a_read_of_a_userdata_s_entry_is_never_its_namecall_s_to_answer() {
        let named = [Code::str("named"), Code::Return];
        let reading = |code: &[Code]| {
            let mut statements = proxy_with(&[("__namecall", &named)]);
            statements.push(Statement::new(code));
            evaluate_statements(&statements)
        };
        let by_an_index = [
            Code::get("proxy"),
            Code::str("anything"),
            Code::Index,
            Code::Return,
        ];
        let by_a_number = [Code::get("proxy"), Code::Int(1), Code::Index, Code::Return];
        let by_a_dotted_name = [Code::get("proxy.anything"), Code::Return];
        let called_with_a_dot = [
            Code::get("proxy"),
            Code::str("anything"),
            Code::Index,
            Code::get("proxy"),
            Code::Int(1),
            Code::call_value(2),
            Code::Return,
        ];
        let written = [
            Code::get("proxy"),
            Code::str("anything"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Nil,
            Code::Return,
        ];
        let of_a_name = Err("attempt to index userdata with 'anything'".into());

        assert_eq!(reading(&by_an_index), of_a_name);
        assert_eq!(
            reading(&by_a_number),
            Err("attempt to index userdata with number".into())
        );
        assert_eq!(reading(&by_a_dotted_name), of_a_name);
        assert_eq!(reading(&called_with_a_dot), of_a_name);
        assert_eq!(reading(&written), of_a_name);
    }

    #[test]
    fn a_protected_call_catches_an_error_with_the_script_and_the_line_of_what_raised_it() {
        let fails = Function::named("fails").statements(&[
            Statement::new(&[Code::Int(1), Code::Pop]),
            Statement::new(&[Code::Int(2), Code::Pop]),
            Statement::new(&[Code::Nil, Code::str("x"), Code::Index, Code::Return]),
        ]);
        let says = Function::named("says").statements(&[
            Statement::new(&[Code::Int(1), Code::Pop]),
            Statement::new(&[Code::str("no"), Code::call_std("error", 1), Code::Return]),
        ]);
        let caught = |function: &str| {
            let code = [
                Code::get(function),
                Code::call_std("pcall", 1),
                Code::Return,
            ];
            let mut vm = vm(&story(&[fails.clone(), says.clone(), main(&code)]));
            let caught = called(&mut vm, "main");
            (vm, caught)
        };
        let line = |vm: &Vm<Silent>, address| vm.program().location_of(address).unwrap().start_line;

        let (vm, by_an_instruction) = caught("fails");
        let index = address_where(&vm, |instruction| *instruction == Instruction::Index);
        let call = address_where(&vm, |instruction| {
            matches!(instruction, Instruction::CallStd { arity: 1, .. })
        });
        assert_ne!(line(&vm, index), line(&vm, call));
        assert_eq!(
            by_an_instruction,
            gives(&[
                SurfaceValue::Bool(false),
                caught_at(&vm, index, "attempt to index nil with 'x'")
            ])
        );

        let (vm, by_a_library_function) = caught("says");
        let error = address_where(&vm, |instruction| {
            let Instruction::CallStd { name, .. } = instruction else {
                return false;
            };
            vm.program().strings().get(*name) == Some(b"error")
        });
        assert_eq!(
            by_a_library_function,
            gives(&[SurfaceValue::Bool(false), caught_at(&vm, error, "no")])
        );
    }

    #[test]
    fn a_message_that_no_instruction_of_the_script_raised_is_caught_alone() {
        let no_function = [Code::Int(5), Code::call_std("pcall", 1), Code::Return];
        let no_table = [
            Code::MakeTable { pairs: 0 },
            Code::call_std("pcall", 1),
            Code::Return,
        ];
        let a_library_function = [
            Code::get("error"),
            Code::str("plain"),
            Code::call_std("pcall", 2),
            Code::Return,
        ];
        let caught = |message: &str| gives(&[SurfaceValue::Bool(false), text(message)]);

        assert_eq!(
            evaluate(&no_function),
            caught("attempt to call a number value")
        );
        assert_eq!(evaluate(&no_table), caught("attempt to call a table value"));
        assert_eq!(evaluate(&a_library_function), caught("plain"));
    }

    #[test]
    fn an_error_names_the_instruction_that_raised_it_inside_whatever_called_it_back() {
        let handlers: &[(&str, &[&str], &[Code])] = &[(
            "__index",
            &["self", "key"],
            &[
                Code::Nil,
                Code::Intrinsic(IntrinsicOp::Length),
                Code::Return,
            ],
        )];
        let mut statements = table_with_metatable(handlers);
        statements.push(Statement::new(&[
            Code::get("t"),
            Code::str("missing"),
            Code::Index,
            Code::Return,
        ]));
        let main = Function::named("main").statements(&statements);
        let short = Function::named("short").body(&[Code::Pop]);
        let mut vm = vm(&story(&[main, short]));
        let raised = |vm: &mut Vm<Silent>, name: &str| match vm.call(name, &[]) {
            Err(CallError::Raised { diagnostics, .. }) => diagnostics,
            other => panic!("{other:?}"),
        };

        let inside = raised(&mut vm, "main");
        let beneath = raised(&mut vm, "short");

        let length = address_where(&vm, |instruction| {
            *instruction == Instruction::Intrinsic(IntrinsicOp::Length)
        });
        let pop = address_where(&vm, |instruction| *instruction == Instruction::Pop);
        assert_eq!(inside[0].message, "attempt to get length of a nil value");
        assert_eq!(inside[0].address, Some(length));
        assert_eq!(beneath[0].address, Some(pop));
    }

    #[test]
    fn a_raised_value_that_is_no_string_is_caught_as_it_is() {
        let fails = Function::named("fails").body(&[
            Code::str("code"),
            Code::Int(7),
            Code::MakeTable { pairs: 1 },
            Code::call_std("error", 1),
            Code::Return,
        ]);
        let code = [Code::get("fails"), Code::call_std("pcall", 1), Code::Return];
        let raised = SurfaceValue::Map(Vec::from([(b"code"[..].into(), number(7.0))]));

        assert_eq!(
            evaluate_beside(core::slice::from_ref(&fails), &code),
            gives(&[SurfaceValue::Bool(false), raised])
        );
        assert_eq!(
            evaluate_beside(&[fails], &[Code::call("fails", 0), Code::Return]),
            Err("(error object is a table value)".into())
        );
    }

    #[test]
    fn a_protected_call_returns_true_and_what_its_function_returned() {
        let code = [Code::get("two"), Code::call_std("pcall", 1), Code::Return];

        assert_eq!(
            evaluate_beside(&[two()], &code),
            gives(&[SurfaceValue::Bool(true), number(10.0), number(20.0)])
        );
    }

    #[test]
    fn an_error_that_nothing_catches_ends_the_story_at_the_instruction_that_raised_it() {
        let fails =
            Function::named("fails").body(&[Code::Nil, Code::str("x"), Code::Index, Code::Return]);
        let mut packed = Packed::of_scene(&[Code::call("fails", 0), Code::Pop, Code::Done]);
        packed.function(fails);
        let mut vm = vm(&packed);

        let ran = vm.run(&RunOptions::default());

        let raised = &ran.diagnostics[0];
        let program = vm.program();
        let body = program
            .chunks()
            .find(|chunk| chunk.code().len() == 4)
            .unwrap();
        assert_eq!(raised.message, "attempt to index nil with 'x'");
        assert_eq!(raised.address, Some(body.address(2)));
        assert!(matches!(
            ran.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
        assert_eq!(ran.standing.status, Status::Stopped);
        assert_eq!(ran.standing.call_depth, 1);
    }

    #[test]
    fn calls_the_vm_waits_for_end_the_story_when_they_nest_too_deep_and_nothing_catches_that() {
        let deep = Function::named("deep").body(&[
            Code::get("deep"),
            Code::call_std("pcall", 1),
            Code::Return,
        ]);
        let mut vm = vm(&story(&[deep]));

        let raised = called(&mut vm, "deep");

        assert_eq!(raised, Err(too_deep()));
        assert_eq!(vm.standing().status, Status::Stopped);
        assert!(vm.story.stack.is_empty());
        assert!(vm.story.waiting.is_empty());
    }

    #[test]
    fn a_callback_that_runs_more_instructions_than_it_may_ends_the_story_and_nothing_catches_that()
    {
        let spins = Function::named("spins").body(&[Code::Jump { to: 0 }]);
        let mut packed = Packed::of_scene(&[
            Code::get("spins"),
            Code::call_std("pcall", 1),
            Code::Pop,
            Code::Done,
        ]);
        packed.function(spins);
        let mut vm = vm(&packed);
        let options = RunOptions {
            callback_steps: Some(100),
            ..RunOptions::default()
        };

        let ran = vm.run(&options);

        assert_eq!(
            ran.diagnostics[0].message,
            "A library function ran more than 100 instructions of the script it called back."
        );
        assert!(matches!(
            ran.stop,
            Stop::Ended {
                ending: Some(Ending::Error),
                ..
            }
        ));
        assert!(ran.steps > 100 && ran.steps < 110, "{}", ran.steps);
        assert!(vm.story.waiting.is_empty());
    }

    #[test]
    fn a_function_that_calls_itself_without_end_raises_an_overflow_that_a_protected_call_catches() {
        let forever = Function::named("forever").body(&[Code::call("forever", 0), Code::Return]);
        let code = [
            Code::get("forever"),
            Code::call_std("pcall", 1),
            Code::Return,
        ];

        let caught = evaluate_beside(&[forever], &code).unwrap();

        let [SurfaceValue::Bool(false), SurfaceValue::String(message)] = &caught[..] else {
            panic!("{caught:?}");
        };
        assert!(message.ends_with(b": stack overflow"));
    }

    fn range(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let count = context.new_table(1, 0)?;
        context.push(Value::Table(count));
        context.raw_set(count, Value::Number(1.0), Value::Number(0.0))?;
        let step = context.function("range_step");
        let step = step.ok_or_else(|| context.error("no step"))?;
        let iterator = context.new_iterator(step, &[Value::Table(count)]);
        context.push(iterator.unwrap_or(Value::Nil));
        Ok(1)
    }

    fn range_step(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let Value::Table(count) = context.state(0) else {
            return Err(context.error("no count"));
        };
        let reached = context.raw_get(count, Value::Number(1.0));
        let reached = context.number(reached);
        let next = Value::Number(reached.unwrap_or(0.0) + 1.0);
        context.raw_set(count, Value::Number(1.0), next)?;
        context.push(next);
        Ok(1)
    }

    #[test]
    fn calling_an_iterator_calls_its_step_with_its_state() {
        let mut library = library();
        library.define("range", Builtin::new(range));
        library.define("range_step", Builtin::new(range_step));
        let code = [
            Code::call_std("range", 0),
            Code::local("each"),
            Code::get("each"),
            Code::call_value(0),
            Code::Pop,
            Code::get("each"),
            Code::call_value(0),
            Code::Return,
        ];
        let mut vm = vm_with(&story(&[main(&code)]), library);

        assert_eq!(called(&mut vm, "main"), gives(&[number(2.0)]));
    }

    fn counts(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.arguments();
        context.push(Value::Number(given as f64));
        Ok(1)
    }

    fn both(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        Ok(context.arguments())
    }

    #[test]
    fn a_library_function_called_by_name_takes_its_own_number_of_values() {
        let native = |name: &str, arguments: u16, form: NativeForm| Code::Native {
            name: name.into(),
            arguments,
            form,
        };
        let run = |code: &[Code]| {
            let mut library = library();
            library.define("one", Builtin::new(counts).taking(1));
            library.define("two", Builtin::new(counts).taking(2));
            library.define("any", Builtin::new(counts));
            library.define("pair", Builtin::new(both).taking(2));
            called(&mut vm_with(&story(&[two(), main(code)]), library), "main")
        };
        let cut_by_the_code = [
            Code::call("two", 0),
            native("one", 3, NativeForm::Fixed),
            Code::Return,
        ];
        let filled_by_the_code = [
            Code::Int(1),
            Code::Void,
            native("two", 1, NativeForm::Fixed),
            Code::Return,
        ];
        let spread_past_the_fill = [
            Code::call("two", 0),
            Code::Void,
            native("pair", 1, NativeForm::Fixed),
            Code::Return,
        ];
        let written = [
            Code::Int(1),
            Code::Int(2),
            Code::Int(3),
            native("any", 3, NativeForm::Fixed),
            Code::Return,
        ];
        let cut = [
            Code::Int(1),
            Code::Int(2),
            Code::Int(3),
            native("two", 3, NativeForm::Call),
            Code::Return,
        ];
        let fewer = [
            Code::Int(1),
            native("two", 1, NativeForm::Call),
            Code::Return,
        ];
        let receiver_last = [
            Code::Int(1),
            Code::Int(2),
            native("pair", 2, NativeForm::ReceiverLast),
            Code::Return,
        ];

        assert_eq!(run(&cut_by_the_code), gives(&[number(1.0)]));
        assert_eq!(run(&filled_by_the_code), gives(&[number(1.0)]));
        assert_eq!(
            run(&spread_past_the_fill),
            gives(&[number(10.0), number(20.0)])
        );
        assert_eq!(run(&written), gives(&[number(3.0)]));
        assert_eq!(run(&cut), gives(&[number(2.0)]));
        assert_eq!(run(&fewer), gives(&[number(1.0)]));
        assert_eq!(run(&receiver_last), gives(&[number(2.0), number(1.0)]));
    }

    fn minus_one(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.push(Value::Number(-1.0));
        Ok(1)
    }

    #[test]
    fn a_table_in_the_global_of_a_library_s_namespace_answers_in_the_library_s_place() {
        let floor = Code::Native {
            name: "math.floor".into(),
            arguments: 1,
            form: NativeForm::Fixed,
        };
        let replaced = [
            local_function(
                "mine",
                "\0mine",
                &["x"],
                &[],
                &[Code::Int(99), Code::Return],
            ),
            Statement::new(&[
                Code::str("floor"),
                Code::get("mine"),
                Code::MakeTable { pairs: 1 },
                Code::set("math"),
            ]),
            Statement::new(&[Code::Num(1.5), floor.clone(), Code::Return]),
        ];
        let emptied = [
            Statement::new(&[Code::MakeTable { pairs: 0 }, Code::set("math")]),
            Statement::new(&[Code::Num(1.5), floor.clone(), Code::Return]),
        ];
        let inherited = [
            local_function(
                "mine",
                "\0mine",
                &["x"],
                &[],
                &[Code::Int(99), Code::Return],
            ),
            Statement::new(&[
                Code::MakeTable { pairs: 0 },
                Code::str("__index"),
                Code::str("floor"),
                Code::get("mine"),
                Code::MakeTable { pairs: 1 },
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::set("math"),
            ]),
            Statement::new(&[Code::Num(1.5), floor.clone(), Code::Return]),
        ];
        let numbered = [
            Statement::new(&[Code::Int(5), Code::set("math")]),
            Statement::new(&[Code::Num(1.5), floor.clone(), Code::Return]),
        ];
        let run = |statements: &[Statement]| {
            let mut library = library();
            library.define("math.floor", Builtin::new(minus_one).taking(1));
            let main = Function::named("main").statements(statements);
            let mut vm = vm_with(&story(&[main]), library);
            let shadowing = vm.story.globals.is_shadowing(0);
            (
                shadowing,
                called(&mut vm, "main"),
                vm.story.globals.is_shadowing(0),
            )
        };

        let plain = [Statement::new(&[Code::Num(1.5), floor, Code::Return])];
        assert_eq!(run(&plain), (false, gives(&[number(-1.0)]), false));
        assert_eq!(run(&replaced), (false, gives(&[number(99.0)]), true));
        assert_eq!(run(&emptied), (false, gives(&[number(-1.0)]), true));
        assert_eq!(run(&inherited), (false, gives(&[number(-1.0)]), true));
        assert_eq!(run(&numbered), (false, gives(&[number(-1.0)]), true));
    }

    #[test]
    fn a_closure_that_assigns_the_namespace_it_captured_puts_its_table_in_the_library_s_place() {
        let floor = Code::Native {
            name: "math.floor".into(),
            arguments: 1,
            form: NativeForm::Fixed,
        };
        let replaces = [
            Code::str("floor"),
            Code::get("mine"),
            Code::MakeTable { pairs: 1 },
            Code::set("math"),
            Code::Void,
            Code::Return,
        ];
        let statements = [
            local_function(
                "mine",
                "\0mine",
                &["x"],
                &[],
                &[Code::Int(99), Code::Return],
            ),
            local_function("replace", "\0replace", &[], &["math", "mine"], &replaces),
            Statement::new(&[
                Code::Num(1.5),
                floor.clone(),
                Code::get("replace"),
                Code::call_value(0),
                Code::Pop,
                Code::Num(1.5),
                floor,
                Code::Pack(2),
                Code::Return,
            ]),
        ];
        let mut library = library();
        library.define("math.floor", Builtin::new(minus_one).taking(1));
        let main = Function::named("main").statements(&statements);

        assert_eq!(
            called(&mut vm_with(&story(&[main]), library), "main"),
            gives(&[number(-1.0), number(99.0)])
        );
    }

    fn built_in(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let answer = context.string(b"built in")?;
        context.push(answer);
        Ok(1)
    }

    /// What `main` returns when its statements are `statements` and the library holds the built-in method `gsub`.
    fn with_a_built_in_method(statements: &[Statement]) -> Returned {
        let mut library = library();
        library.define("__method_gsub", Builtin::new(built_in));
        let main = Function::named("main").statements(statements);
        called(&mut vm_with(&story(&[main]), library), "main")
    }

    /// The call `<receiver>:gsub(<arguments>)` as a compiler writes it for a receiver that stands first, with `arguments` values counting the receiver.
    fn method(arguments: u16) -> Code {
        Code::Native {
            name: "__method_gsub".into(),
            arguments,
            form: NativeForm::Fixed,
        }
    }

    #[test]
    fn a_method_called_by_name_runs_the_function_its_receiver_holds_before_the_built_in_one() {
        let own = [
            Code::str("own "),
            Code::get("x"),
            Code::Intrinsic(IntrinsicOp::Concat),
            Code::Return,
        ];
        let holder = local_function("own", "\0own", &["self", "x"], &[], &own);
        let held = Statement::new(&[
            Code::str("gsub"),
            Code::get("own"),
            Code::MakeTable { pairs: 1 },
            Code::local("t"),
        ]);
        let inherited = Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::str("__index"),
            Code::get("t"),
            Code::MakeTable { pairs: 1 },
            Code::call_std("setmetatable", 2),
            Code::local("child"),
        ]);
        let calling = |receiver: Code| {
            Statement::new(&[receiver, Code::str("field"), method(2), Code::Return])
        };
        let on = |receiver: Code| {
            let statements = [
                holder.clone(),
                held.clone(),
                inherited.clone(),
                calling(receiver),
            ];
            with_a_built_in_method(&statements)
        };

        assert_eq!(on(Code::get("t")), gives(&[text("own field")]));
        assert_eq!(on(Code::get("child")), gives(&[text("own field")]));
        assert_eq!(on(Code::MakeTable { pairs: 0 }), gives(&[text("built in")]));
        assert_eq!(on(Code::str("a1b")), gives(&[text("built in")]));
    }

    #[test]
    fn a_method_called_by_name_on_a_receiver_written_last_gives_the_receiver_first() {
        let own = [Code::get("x"), Code::Return];
        let statements = [
            local_function("own", "\0own", &["self", "x"], &[], &own),
            Statement::new(&[
                Code::str("gsub"),
                Code::get("own"),
                Code::MakeTable { pairs: 1 },
                Code::local("t"),
            ]),
            Statement::new(&[
                Code::Int(7),
                Code::get("t"),
                Code::Native {
                    name: "__method_gsub".into(),
                    arguments: 2,
                    form: NativeForm::ReceiverLast,
                },
                Code::Return,
            ]),
        ];

        assert_eq!(with_a_built_in_method(&statements), gives(&[number(7.0)]));
    }

    #[test]
    fn a_built_in_method_s_name_called_on_a_userdata_asks_its_namecall_and_then_its_index() {
        let named = [Code::str("named"), Code::Return];
        let own = [Code::str("own"), Code::Return];
        let gives_its_own = [
            Code::Sym("\0own".into()),
            Code::MakeClosure {
                captures: 0,
                arity: 1,
            },
            Code::Return,
        ];
        let gives_nothing = [Code::Nil, Code::Return];
        let on = |handlers: &[(&str, &[Code])]| {
            let mut statements = Vec::from([local_function("own", "\0own", &["self"], &[], &own)]);
            statements.extend(proxy_with(handlers));
            statements.push(Statement::new(&[
                Code::get("proxy"),
                method(1),
                Code::Return,
            ]));
            with_a_built_in_method(&statements)
        };

        assert_eq!(on(&[("__namecall", &named)]), gives(&[text("named")]));
        assert_eq!(
            on(&[("__index", &gives_its_own), ("__namecall", &named)]),
            gives(&[text("named")])
        );
        assert_eq!(on(&[("__index", &gives_its_own)]), gives(&[text("own")]));
        assert_eq!(
            on(&[("__index", &gives_nothing)]),
            Err("attempt to call missing method 'gsub' of userdata".into())
        );
        assert_eq!(on(&[]), Err("attempt to index userdata with 'gsub'".into()));
    }

    /// What `main` gives when the metatable of the table `t` holds, under `key`, a function of `parameters` that runs `handler`, and `main` then runs `start`.
    fn recurring(key: &str, parameters: &[&str], handler: &[Code], start: &[Code]) -> Returned {
        let mut handler = Vec::from(handler);
        handler.push(Code::Return);
        let handlers: &[(&str, &[&str], &[Code])] = &[(key, parameters, &handler)];
        let mut statements = table_with_metatable(handlers);
        let mut code = Vec::from(start);
        code.push(Code::Return);
        statements.push(Statement::new(&code));
        evaluate_statements(&statements)
    }

    #[test]
    fn an_operator_whose_metamethod_runs_it_again_without_end_ends_the_story_at_that_depth() {
        let of_two = [
            ("__add", IntrinsicOp::Add, Code::Int(1)),
            ("__lt", IntrinsicOp::Less, Code::get("t")),
            ("__le", IntrinsicOp::GreaterOrEqual, Code::get("t")),
            ("__concat", IntrinsicOp::Concat, Code::str("x")),
        ];
        let of_one = [
            ("__len", IntrinsicOp::Length),
            ("__unm", IntrinsicOp::Negate),
        ];

        for (key, operator, other) in of_two {
            let again = [Code::get("a"), Code::get("b"), Code::Intrinsic(operator)];
            let start = [Code::get("t"), other, Code::Intrinsic(operator)];
            let ended = recurring(key, &["a", "b"], &again, &start);
            assert_eq!(ended, Err(too_deep()), "{key}");
        }
        for (key, operator) in of_one {
            let again = [Code::get("self"), Code::Intrinsic(operator)];
            let start = [Code::get("t"), Code::Intrinsic(operator)];
            let ended = recurring(key, &["self"], &again, &start);
            assert_eq!(ended, Err(too_deep()), "{key}");
        }
    }

    #[test]
    fn a_read_a_write_or_a_call_whose_metamethod_runs_it_again_without_end_ends_the_story() {
        let read = |table: &str| [Code::get(table), Code::str("missing"), Code::Index];
        let write = |table: &str| {
            [
                Code::get(table),
                Code::str("k"),
                Code::Int(1),
                Code::StoreIndex,
                Code::Void,
            ]
        };
        let call = |table: &str| [Code::get(table), Code::call_value(0)];

        let reading = recurring("__index", &["self", "key"], &read("self"), &read("t"));
        let writing = recurring(
            "__newindex",
            &["self", "key", "value"],
            &write("self"),
            &write("t"),
        );
        let calling = recurring("__call", &["self"], &call("self"), &call("t"));

        assert_eq!(reading, Err(too_deep()));
        assert_eq!(writing, Err(too_deep()));
        assert_eq!(calling, Err(too_deep()));
    }

    #[test]
    fn a_call_from_outside_copies_its_arguments_in_and_what_the_function_returned_out() {
        let pair = returning("pair", &["a", "b"]);
        let mut vm = vm(&story(&[pair]));
        let list = SurfaceValue::List(Vec::from([number(1.0), text("two")]));

        let called = vm.call("pair", &[list.clone(), text("b")]).unwrap();

        assert_eq!(called.values, [list, text("b")]);
        assert!(vm.has_function("pair"));
        assert!(!vm.has_function("nowhere"));
        assert_eq!(vm.call("nowhere", &[]), Err(CallError::UnknownFunction));
        assert!(!vm.standing().untouched);
    }

    #[test]
    fn a_call_from_outside_leaves_the_story_where_it_stood_and_an_error_in_it_stops_the_story() {
        let fails = Function::named("fails").body(&[Code::Int(1), Code::call_value(0)]);
        let mut packed = Packed::of_scene(&[Code::Int(1), Code::Pop, Code::Int(2), Code::Pop]);
        packed.function(two());
        packed.function(fails);
        let mut vm = vm(&packed);
        let one_step = RunOptions {
            steps: Some(1),
            ..RunOptions::default()
        };

        let stood = vm.standing();
        assert_eq!(vm.call("two", &[]).unwrap().values.len(), 2);
        assert_eq!(vm.standing().at, stood.at);

        assert_eq!(vm.run(&one_step).stop, Stop::StepLimit);
        assert_eq!(vm.call("two", &[]), Err(CallError::Paused));
        assert!(matches!(run(&mut vm), Stop::Ended { .. }));
        vm.start(&StartTarget::Beginning, None).unwrap();

        let raised = vm.call("fails", &[]).unwrap_err();
        assert!(matches!(raised, CallError::Raised { .. }));
        assert_eq!(vm.standing().status, Status::Stopped);
    }
}
