//! Where a story starts: at its program's beginning, at a flow or a label by its name, or at an instruction.
//!
//! Starting places the story, and is the one way a caller moves it. It abandons whatever the story was doing: the line it was writing, its threads and its call stack. The globals, the tables and the counts stay as they are, except where the caller gives a preset: the story then begins from what its declarations give it and the values of the preset. The story then stands at the target in a call stack of one frame, whose scopes are those the target stands in, a turn has begun, and the flows the target is in are counted. A story that was only made, or made anew, stands at its beginning as well, but no turn has begun and nothing is counted until it runs.

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use spark_program::{Address, Instruction, Place, SymbolId};

use super::flow::Position;
use super::frame::MOST_SCOPES;
use super::land::{flow_symbol, scopes_of_flows};
use super::link::Target;
use super::save_values::{StartPreset, Started};
use super::{Story, Vm};
use crate::heap::StringId;
use crate::host::Host;
use crate::literal::Literal;
use crate::value::Value;

/// Where [`Vm::start`] places a story.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum StartTarget<'start> {
    /// The program's beginning. A program that has none leaves the story stopped.
    Beginning,
    /// A scene, a branch, a function or a label.
    Flow {
        /// The flow's qualified name, as `ACT_TWO.cellar`.
        name: &'start str,
        /// The arguments it is entered with. A parameter past the last is nil, and an argument past the last parameter is dropped, as in a call.
        arguments: &'start [Literal],
    },
    /// An instruction.
    Address {
        /// Its address.
        address: Address,
        /// The values of the parameters of the innermost scene or branch the address stands in, in order, where the caller gives them. A parameter past the last is nil.
        arguments: Option<&'start [Literal]>,
    },
}

/// Why [`Vm::start`] places no story.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StartError {
    /// The program defines no scene, branch, function or label of that name.
    UnknownFlow {
        /// The name.
        name: String,
    },
    /// The program holds no instruction at that address.
    UnknownAddress {
        /// The address.
        address: Address,
    },
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownFlow { name } => write!(
                f,
                "The program has no scene, branch, function or label named `{name}`."
            ),
            Self::UnknownAddress { address } => write!(
                f,
                "The program has no instruction at offset {} of chunk {}.",
                address.offset(),
                address.chunk()
            ),
        }
    }
}

impl core::error::Error for StartError {}

/// The top of the scene a story begins in.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Beginning {
    /// Where the scene stands.
    pub(crate) position: Position,
    /// The scene's symbol.
    pub(crate) symbol: SymbolId,
}

/// Where a target stands in the program, with the arguments it is entered with.
enum PlacedTarget<'start> {
    /// The beginning of a program that has none.
    Nowhere,
    Flow(Target, &'start [Literal]),
    Position(Position, Option<&'start [Literal]>),
}

impl<H: Host> Vm<H> {
    /// Places the story at `target`, ready to be run from there, with nothing on its stack and nothing called, and begins a turn. The line it was writing is dropped. Afterwards it is no longer untouched.
    ///
    /// Without a preset the story keeps its globals, its counts and its seed. With one it starts from what its declarations give it under the seed of `preset`, with the values of the preset applied. A story that [`Vm::reseed`] would give that seed keeps what the declarations gave it, and any other is first made anew, as [`Vm::reset`] does, so the answer holds what the declarations raised. A store's own value is applied before those of its fields, whatever order they have in the preset.
    ///
    /// A story that [`Vm::new`] left at its beginning needs no start: a run plays it from there, in no turn.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Literal, RunOptions, SaveValue, StartError, StartPreset, StartTarget, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("smoke", "scenes-without-explicit-done-auto-terminate-cleanly")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// let first = vm.run(&RunOptions::default()).stop;
    ///
    /// vm.start(&StartTarget::Flow { name: "start", arguments: &[] }, None)?;
    /// assert_eq!(vm.run(&RunOptions::default()).stop, first);
    ///
    /// let value = SaveValue { key: "visits:start".to_owned(), value: Literal::Number(2.0) };
    /// let preset = StartPreset { seed: 7, values: vec![value], ..StartPreset::default() };
    /// assert!(vm.start(&StartTarget::Beginning, Some(&preset))?.skipped.is_empty());
    ///
    /// let nowhere = StartTarget::Flow { name: "nowhere", arguments: &[] };
    /// assert_eq!(vm.start(&nowhere, None), Err(StartError::UnknownFlow { name: "nowhere".to_owned() }));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`StartError::UnknownFlow`] and [`StartError::UnknownAddress`] when the program holds no such target. The story then stands where it stood.
    pub fn start(
        &mut self,
        target: &StartTarget<'_>,
        preset: Option<&StartPreset>,
    ) -> Result<Started, StartError> {
        let place = self.story.placed_target(target)?;
        let started = preset.map(|preset| self.begin_from(preset));
        let story = &mut self.story;
        story.abandon();
        match place {
            PlacedTarget::Nowhere => {}
            PlacedTarget::Flow(place, arguments) => story.start_at_flow(place, arguments),
            PlacedTarget::Position(position, arguments) => {
                story.start_at_position(position, arguments);
            }
        }
        story.untouched = false;
        story.loaded = None;
        story.leave_beat();
        story.collect_when_wanted();
        Ok(started.unwrap_or_default())
    }

    /// Stops the story where it stands: it stands nowhere, with no function called and no line begun, until a start places it. Its globals, its tables, its counts, its snapshots and its beat history stay as they are. Afterwards the story is no longer untouched.
    pub fn end(&mut self) {
        self.story.abandon();
        self.story.leave_beat();
        self.story.untouched = false;
    }
}

impl Story {
    /// Where `target` stands.
    fn placed_target<'start>(
        &self,
        target: &StartTarget<'start>,
    ) -> Result<PlacedTarget<'start>, StartError> {
        Ok(match *target {
            StartTarget::Beginning => {
                let beginning = self.beginning;
                let place = beginning.and_then(|scene| self.linked.place(scene.symbol));
                place.map_or(PlacedTarget::Nowhere, |place| {
                    PlacedTarget::Flow(place, &[])
                })
            }
            StartTarget::Flow { name, arguments } => {
                let place = self.place_named(name.as_bytes());
                let place = place.ok_or_else(|| StartError::UnknownFlow { name: name.into() })?;
                PlacedTarget::Flow(place, arguments)
            }
            StartTarget::Address { address, arguments } => {
                let position = self.position_of(address);
                let position = position.ok_or(StartError::UnknownAddress { address })?;
                PlacedTarget::Position(position, arguments)
            }
        })
    }

    /// The top of the scene the program begins in, or `None` for a program that has no beginning.
    pub(super) fn beginning_of(program: &spark_program::Program) -> Option<Beginning> {
        let sequence = program.beginning()?;
        let Place::Flow { symbol, .. } = program.sequence(sequence)?.place() else {
            return None;
        };
        Some(Beginning {
            position: Position::new(sequence, 0, 0),
            symbol,
        })
    }

    /// Puts the story at the top of its program's beginning, or nowhere when the program has none, having executed nothing and called nothing. No turn begins, and nothing is counted.
    pub(super) fn place_at_beginning(&mut self) {
        self.abandon();
        let beginning = self.beginning;
        if let Some(place) = beginning.and_then(|scene| self.linked.place(scene.symbol)) {
            self.push_arguments(place, &[]);
            self.place(place.position, 0);
        }
    }

    /// Stops the story, with nothing executed and no line begun.
    pub(super) fn abandon(&mut self) {
        self.stop();
        self.previous = None;
        self.line.clear();
    }

    /// Places the stopped story at `position`, as [`Story::land`] does with the first `flows` scopes for its scene and its branch open already. A place that holds more scopes than a call stack can leaves the story stopped.
    fn place(&mut self, position: Position, flows: usize) {
        if self.land(position, flows).is_err() {
            self.stop();
        }
    }

    /// Where the scene, the branch, the function or the label named `name` stands.
    pub(super) fn place_named(&self, name: &[u8]) -> Option<Target> {
        let symbols = u32::try_from(self.program.symbol_count()).unwrap_or(u32::MAX);
        let mut symbols = (0..symbols).filter_map(|number| self.program.symbol(number));
        let symbol = symbols.find(|symbol| self.program.symbol_name(*symbol) == Some(name))?;
        self.linked.place(symbol)
    }

    /// The place of the instruction at `address`, or of the statement there where the statement has no code.
    fn position_of(&self, address: Address) -> Option<Position> {
        let (sequence, entry) = self.program.holder(address.chunk())?;
        let length = sequence.chunks().get(entry)?.code().len();
        let offset = address.offset();
        let instruction = offset / 2;
        let is_instruction = offset.is_multiple_of(2) && (instruction as usize) < length;
        (is_instruction || (offset == 0 && length == 0))
            .then(|| Position::new(sequence.id(), entry, instruction))
    }

    /// The values that `literals` write, as new values of the story.
    fn values_of(&mut self, literals: &[Literal]) -> Vec<Value> {
        let values = literals.iter();
        values
            .map(|literal| self.value_of_literal(literal))
            .collect()
    }

    /// Starts the stopped story at the symbol that stands at `place`, entered with `arguments`.
    fn start_at_flow(&mut self, place: Target, arguments: &[Literal]) {
        let arguments = self.values_of(arguments);
        self.push_arguments(place, &arguments);
        self.start_turn_at(place.position, 0);
    }

    /// Starts the stopped story at `position`, with `arguments` as the parameters of the innermost scene or branch the position stands in, where they are given. The parameters are bound in that flow's own scope, or in the innermost scope where the position is inside a function that is written in the flow. A position in the code that binds the parameters finds the values it still has to bind on the stack.
    fn start_at_position(&mut self, position: Position, arguments: Option<&[Literal]>) {
        let flow = flow_symbol(&self.program, position.sequence());
        let place = flow.and_then(|flow| self.linked.place(flow));
        let bound = arguments.is_some();
        let values = self.values_of(arguments.unwrap_or_default());
        let parameters = place.filter(|_| bound).map(|place| self.parameters(place));
        let parameters = parameters.unwrap_or_default();
        let given = values.iter().copied().chain(core::iter::repeat(Value::Nil));
        let bound: Vec<_> = parameters.into_iter().zip(given).collect();
        let scopes = scopes_of_flows(&self.program, position.sequence());
        let own = scopes
            .iter()
            .position(|scope| scope.is_some() && *scope == flow);
        if let Some(place) = place {
            let start = place.position;
            let same = start.sequence() == position.sequence() && start.entry() == position.entry();
            let ran = position.instruction().checked_sub(start.instruction());
            let left = ran.and_then(|ran| place.bindings.checked_sub(ran as usize));
            if let Some(left) = left.filter(|_| same) {
                self.push_arguments(place, &values);
                self.stack.truncate(left);
            }
        }
        let declare = |story: &mut Self| {
            for ((name, number), value) in &bound {
                story.frames.declare(*name, *number, *value);
            }
        };
        let mut open = 0;
        if let Some(own) = own.filter(|_| !bound.is_empty()) {
            open = own.saturating_add(1);
            for _ in 0..open {
                self.frames.begin_scope(MOST_SCOPES);
            }
            declare(self);
        }
        self.start_turn_at(position, open);
        if own.is_none() {
            declare(self);
        }
    }

    /// The parameters of the flow at `place`, in the order the script writes them and without a `...`, each as the declaration its code binds.
    fn parameters(&self, place: Target) -> Vec<(StringId, u32)> {
        let start = place.position;
        let chunk = self.chunk(start.sequence(), start.entry());
        let first = start.instruction() as usize;
        let code = chunk.and_then(|chunk| chunk.code().get(first..));
        let binds = code.unwrap_or_default().iter().take(place.bindings);
        let names = binds.filter_map(|instruction| {
            if let Instruction::SetVar { name, assignment } = instruction
                && !assignment.keeps_every_value()
            {
                self.declared(*name).ok()
            } else {
                None
            }
        });
        let mut names: Vec<_> = names.collect();
        names.reverse();
        names
    }

    /// Begins a turn with the story placed at `position`, and counts the flows it enters there.
    fn start_turn_at(&mut self, position: Position, flows: usize) {
        self.counts.begin_turn();
        self.place(position, flows);
        self.count_entered(position.sequence(), None);
        self.count_labels_above(position);
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Body, BodyKind, Code, Packed, Scene, Statement};
    use spark_program::{Address, ChunkId, Instruction};

    use super::{StartError, StartTarget};
    use crate::fixture::{Silent, address_where, number, run, vm};
    use crate::literal::Literal;
    use crate::value::SurfaceValue;
    use crate::vm::{Status, Vm};

    /// The scene `side` of the parameters `a` and `b`, whose second statement is a branch's block. The block declares the local `c` as 3, and its second statement keeps `a`, `b` and `c` in the globals `kept_a`, `kept_b` and `kept_c`.
    fn story() -> Vm<Silent> {
        let mut packed = Packed::of_scene(&[Code::Done]);
        let kept = ["a", "b", "c"].iter().flat_map(|name| {
            let global = alloc::format!("kept_{name}");
            [Code::get(name), Code::global(&global)]
        });
        let kept: Vec<Code> = [Code::LineStart].into_iter().chain(kept).collect();
        let mut body = Body::new(BodyKind::Plain, &[], 2).of(&[
            Statement::new(&[Code::Int(3), Code::local("c")]),
            Statement::new(&kept),
        ]);
        body.scopes = 1;
        let block = Statement::new(&[Code::BeginScope, Code::EnterBlock(0), Code::EndScope]);
        let side = Scene::named("side", &[block.block(body)]);
        packed.add_scene(side.parameters(&["a", "b"]));
        vm(&packed)
    }

    fn kept(vm: &mut Vm<Silent>) -> [SurfaceValue; 3] {
        run(vm);
        ["kept_a", "kept_b", "kept_c"].map(|name| vm.global(name).unwrap())
    }

    #[test]
    fn an_address_inside_a_block_starts_in_the_scopes_around_it_with_its_flow_s_parameters_bound() {
        let mut vm = story();
        let inside = address_where(&vm, |code| matches!(code, Instruction::LineStart(_)));
        let arguments = [Literal::Number(1.0)];
        let target = StartTarget::Address {
            address: inside,
            arguments: Some(&arguments),
        };

        vm.start(&target, None).unwrap();

        assert_eq!(vm.standing().at, Some(inside));
        assert_eq!(vm.story.frames.open_scopes(), 3);
        assert_eq!(vm.story.frames.blocks().len(), 1);
        let nil = SurfaceValue::Nil;
        assert_eq!(kept(&mut vm), [number(1.0), nil.clone(), nil]);
    }

    #[test]
    fn an_address_in_the_code_that_binds_the_parameters_binds_those_that_are_left() {
        let mut vm = story();
        let binds = address_where(&vm, |code| matches!(code, Instruction::SetVar { .. }));
        let arguments = [Literal::Number(1.0), Literal::Number(2.0)];

        for index in 0..2 {
            let target = StartTarget::Address {
                address: Address::new(binds.chunk(), index * 2),
                arguments: Some(&arguments),
            };
            vm.start(&target, None).unwrap();
            assert_eq!(kept(&mut vm), [number(1.0), number(2.0), number(3.0)]);
        }
    }

    #[test]
    fn a_target_the_program_does_not_hold_is_declined_and_the_story_stands_where_it_stood() {
        let mut vm = story();
        let stood = vm.standing();
        let last = address_where(&vm, |code| matches!(code, Instruction::LineStart(_)));

        for address in [
            Address::new(ChunkId::new(99), 0),
            Address::new(last.chunk(), 1),
            Address::new(last.chunk(), 14),
        ] {
            let target = StartTarget::Address {
                address,
                arguments: None,
            };
            let unknown = Err(StartError::UnknownAddress { address });
            assert_eq!(vm.start(&target, None), unknown);
        }
        let target = StartTarget::Flow {
            name: "sid",
            arguments: &[],
        };
        let unknown = Err(StartError::UnknownFlow { name: "sid".into() });
        assert_eq!(vm.start(&target, None), unknown);
        assert_eq!(vm.standing(), stood);
    }

    #[test]
    fn a_program_with_no_beginning_is_stopped_by_a_start_at_it() {
        let mut packed = Packed::new();
        packed.add_scene(Scene::named("side", &[Statement::new(&[Code::Done])]));
        let mut vm = vm(&packed);
        assert_eq!(vm.standing().status, Status::Stopped);
        let side = StartTarget::Flow {
            name: "side",
            arguments: &[],
        };
        vm.start(&side, None).unwrap();
        assert_eq!(vm.standing().status, Status::Ready);

        vm.start(&StartTarget::Beginning, None).unwrap();

        assert_eq!(vm.standing().status, Status::Stopped);
        assert_eq!(vm.stack(), []);
    }

    #[test]
    fn a_start_goes_on_drawing_and_a_reset_draws_from_the_beginning_again() {
        let mut vm = vm(&Packed::of_scene(&[
            Code::call_std("draw", 0),
            Code::global("drawn"),
            Code::Done,
        ]));
        let mut played = |place: fn(&mut Vm<Silent>)| {
            place(&mut vm);
            run(&mut vm);
            vm.global("drawn").unwrap()
        };

        let first = played(|_| {});
        let second = played(|vm| {
            vm.start(&StartTarget::Beginning, None).unwrap();
        });
        let anew = played(|vm| {
            vm.reset(None);
        });

        assert_ne!(first, second);
        assert_eq!(first, anew);
    }
}
