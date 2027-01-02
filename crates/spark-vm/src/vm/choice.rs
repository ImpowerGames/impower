//! Choices: what a story offers a player, the menu that shows them, and taking one.
//!
//! An instruction raises a choice with the text and the tags that the code before it captured. The flow then runs on, so a menu is every choice that was raised by the time the flow stops, by whichever thread raised it. [`Choices`] holds them in the order they were raised, until one is taken or the story ends. A choice that is a fallback is never shown: the story takes it by itself where the flow stops and nothing but fallbacks was raised, and shows a [`Menu`] where anything else was.
//!
//! # The thread a choice holds
//!
//! A choice goes on in the flow that raised it as that flow stood when it did, whatever ran since. So each holds a copy of the call stack, as a fork of the thread does, and taking it puts that copy in the place of the story's own. A local that a closure captured lives in a cell that the copy refers to as well, and the story writes the cell as it runs on, so a choice keeps what each such cell held, and taking it writes that back.
//!
//! A forked thread has copies of the captured variables, in cells of their own (see [`super::thread`]), which are the fork's alone once it has ended. The variable of a choice that a fork raised therefore lives in the cell of the oldest thread that has it, which every closure made before the fork refers to. Where a closure was made in the fork before the choice was raised, it refers to the copy, and taking the choice makes the copy refer to that oldest cell. So a closure made before the choice reads and writes the variable of the flow that goes on, one that the fork made after it keeps the fork's, and a variable is reached through as few references however many choices were taken.

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::fmt;
use core::mem;

use spark_program::{Address, ChoiceForm, ChunkId, Instruction, SymbolId};

use super::flow::Position;
use super::frame::{Frames, MOST_FRAMES, MOST_SCOPES};
use super::land::flow_symbol;
use super::output::Beat;
use super::{Story, Vm};
use crate::error::{Fault, Raised};
use crate::heap::{CellId, Digest, Digester, Marker, NoMemory, Trace, joined, parts_bytes};
use crate::host::Host;
use crate::native::VmAbort;
use crate::story_part::{StoryPart, append_part, append_text, copied};
use crate::value::{SymbolRef, Value};

/// One choice of a menu.
#[derive(Clone, Debug, PartialEq)]
pub struct Choice {
    /// The address of the instruction that raised the choice, which is what identifies it.
    pub address: Address,
    /// The choice's text, as its parts.
    pub parts: Vec<StoryPart>,
    /// The choice's tags, in the order its line gives them.
    pub tags: Vec<Box<[u8]>>,
}

/// The choices a story shows while it waits for one of them to be taken.
#[derive(Clone, Debug, PartialEq)]
pub struct Menu {
    /// The instruction the story executed last before the menu showed, or `None` when it has executed none since it was placed.
    pub site: Option<Address>,
    /// What the story wrote since its last line end, or `None` when it wrote nothing.
    pub caption: Option<Beat>,
    /// The choices, in the order they were raised. There is always one.
    pub choices: Vec<Choice>,
}

/// Why [`Vm::choose`] takes no choice.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChooseError {
    /// The story shows no menu.
    NoMenu,
    /// The menu has no choice of that index.
    NoSuchChoice {
        /// How many choices the menu has.
        choices: usize,
    },
}

impl fmt::Display for ChooseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoMenu => f.write_str("The story shows no menu."),
            Self::NoSuchChoice { choices } => write!(
                f,
                "The menu has no choice of that index: it has {choices}, and the first is at index 0."
            ),
        }
    }
}

impl core::error::Error for ChooseError {}

/// A choice that was raised, with the flow that goes on when it is taken.
#[derive(Clone, Debug)]
pub(crate) struct Offer {
    /// The choice as a menu shows it.
    pub(crate) choice: Choice,
    /// Whether the story takes the choice by itself where nothing else was raised.
    pub(crate) fallback: bool,
    /// Where the flow goes on.
    pub(crate) target: Position,
    /// The call stack of the thread that raised the choice, whose captured variables live in the cells of the oldest thread that has them.
    pub(crate) frames: Frames,
    /// The cell of each captured variable of that call stack, with what the variable held.
    pub(crate) kept: Vec<(CellId, Value)>,
    /// Each fork's copy of a captured variable that something referred to, with the variable's cell.
    pub(crate) copies: Vec<(CellId, CellId)>,
}

/// The choices a story has raised since one was last taken.
#[derive(Clone, Debug, Default)]
pub(crate) struct Choices {
    offers: Vec<Offer>,
    /// How many of them, the oldest first, were raised before the call that the VM waits for, whose own choices follow them.
    aside: usize,
    /// How many frames their call stacks hold together.
    frames: usize,
    /// How many scopes they hold together.
    scopes: usize,
    /// The menu, where the story shows one.
    menu: Option<Opened>,
}

/// A menu that shows.
#[derive(Clone, Copy, Debug)]
struct Opened {
    /// The flow the story was in when it stopped for the menu, or `None` for one in no flow.
    left: Option<SymbolId>,
}

impl Choices {
    /// The choices `offers`, in the order they were raised, with no menu showing. `None` where their call stacks hold more together than the choices of a story can.
    pub(crate) fn of(offers: Vec<Offer>) -> Option<Self> {
        let mut choices = Self::default();
        for offer in offers {
            if !choices.has_room_for(&offer.frames) {
                return None;
            }
            choices.push(offer);
        }
        Some(choices)
    }

    /// Every choice that was raised, the oldest first.
    pub(crate) fn each(&self) -> &[Offer] {
        &self.offers
    }

    /// The choices that were raised by the code that is running: the story's own, or those of the call that the VM waits for.
    fn own(&self) -> &[Offer] {
        self.offers.get(self.aside..).unwrap_or_default()
    }

    /// The choices that a menu shows.
    fn shown(&self) -> impl Iterator<Item = &Offer> {
        self.own().iter().filter(|offer| !offer.fallback)
    }

    /// The address of the instruction that raised each choice of the code that is running, the oldest first, fallbacks among them.
    pub(super) fn raised_at(&self) -> impl Iterator<Item = Address> {
        self.own().iter().map(|offer| offer.choice.address)
    }

    /// Whether the story shows a menu.
    pub(crate) const fn is_menu(&self) -> bool {
        self.menu.is_some()
    }

    /// Whether the statement `chunk` raised one of the choices.
    fn raised_by(&self, chunk: ChunkId) -> bool {
        self.raised_at().any(|address| address.chunk() == chunk)
    }

    /// Whether the call stacks the choices hold can take that of `frames` beside them, as one call stack holds its own frames and scopes.
    const fn has_room_for(&self, frames: &Frames) -> bool {
        self.frames.saturating_add(frames.depth()) <= MOST_FRAMES
            && self.scopes.saturating_add(frames.scopes()) <= MOST_SCOPES
    }

    /// Notes that `count` pieces were taken off the line from the place `from` on, for the functions that the choices were raised in, as [`Frames::drop_output`] does.
    pub(super) fn drop_output(&mut self, from: usize, count: usize) {
        for offer in &mut self.offers {
            offer.frames.drop_output(from, count);
        }
    }

    fn push(&mut self, offer: Offer) {
        self.frames = self.frames.saturating_add(offer.frames.depth());
        self.scopes = self.scopes.saturating_add(offer.frames.scopes());
        self.offers.push(offer);
    }

    /// How many choices were raised, those set aside among them.
    pub(super) const fn raised(&self) -> usize {
        self.offers.len()
    }

    /// How many bytes the choices hold.
    pub(crate) fn bytes(&self) -> usize {
        let held = |offer: &Offer| {
            let tags = offer.choice.tags.iter().map(|tag| tag.len());
            size_of::<Offer>()
                + offer.frames.bytes()
                + size_of_val(&*offer.kept)
                + size_of_val(&*offer.copies)
                + parts_bytes(&offer.choice.parts)
                + tags.sum::<usize>()
        };
        self.offers.iter().map(held).sum()
    }

    /// Gives each symbol that a variable of the choices names the number that `renumber` gives for it.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        for offer in &mut self.offers {
            offer.frames.renumber(renumber);
            for (_, held) in &mut offer.kept {
                *held = held.renumbered(renumber);
            }
        }
    }

    /// The instruction that raised each choice, the call stack it holds and where it goes on, in the order they were raised.
    pub(super) fn offers(&self) -> impl Iterator<Item = (Address, &Frames, Position)> {
        let offers = self.offers.iter();
        offers.map(|offer| (offer.choice.address, &offer.frames, offer.target))
    }

    /// The choices with the instructions, the call stacks and the places to go on at that `moved` makes of theirs, without those it makes nothing of. `flow` gives the flow that the one the story left for the menu is now. No menu shows where none of the choices it would show is left.
    pub(super) fn moved(
        self,
        mut moved: impl FnMut(Frames) -> Option<(Address, Frames, Position)>,
        flow: impl Fn(SymbolId) -> Option<SymbolId>,
    ) -> Self {
        let mut choices = Self::default();
        for offer in self.offers {
            if let Some((address, frames, target)) = moved(offer.frames) {
                choices.push(Offer {
                    choice: Choice {
                        address,
                        ..offer.choice
                    },
                    frames,
                    target,
                    ..offer
                });
            }
        }
        let menu = self.menu.filter(|_| choices.shown().next().is_some());
        choices.menu = menu.map(|menu| Opened {
            left: menu.left.and_then(flow),
        });
        choices
    }

    /// Drops every choice, and the menu with them.
    pub(super) fn clear(&mut self) {
        *self = Self::default();
    }

    /// Sets the choices aside for a call that the VM waits for, which raises choices of its own. The answer is what [`Choices::resume`] takes.
    pub(super) const fn suspend(&mut self) -> usize {
        mem::replace(&mut self.aside, self.offers.len())
    }

    /// Drops the choices raised since [`Choices::suspend`] gave `aside`, and goes on with those it set aside.
    pub(super) fn resume(&mut self, aside: usize) {
        for dropped in self.offers.drain(self.aside.min(self.offers.len())..) {
            self.frames = self.frames.saturating_sub(dropped.frames.depth());
            self.scopes = self.scopes.saturating_sub(dropped.frames.scopes());
        }
        self.aside = aside;
    }
}

impl Digest for Choices {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        to.list(self.offers.iter(), |to, offer| {
            let Offer {
                choice,
                fallback,
                target,
                frames,
                kept,
                copies,
            } = offer;
            to.address(choice.address);
            to.parts(&choice.parts);
            to.list(choice.tags.iter(), |to, tag| to.bytes(tag));
            to.flag(*fallback);
            target.digest(to);
            frames.digest(to);
            to.list(kept.iter(), |to, (cell, held)| {
                to.cell(*cell);
                to.value(*held);
            });
            to.list(copies.iter(), |to, (copy, cell)| {
                to.cell(*copy);
                to.cell(*cell);
            });
        });
        to.count(self.aside);
        to.option(self.menu, |to, menu| {
            to.option(menu.left, |to, flow| to.number(u64::from(flow.get())));
        });
    }
}

impl Trace for Choices {
    fn trace(&self, marker: &mut Marker<'_>) {
        for offer in &self.offers {
            offer.frames.trace(marker);
            for (cell, held) in &offer.kept {
                marker.cell(*cell);
                marker.value(*held);
            }
            for (copy, cell) in &offer.copies {
                marker.cell(*copy);
                marker.cell(*cell);
            }
        }
    }
}

impl<H: Host> Vm<H> {
    /// Takes the choice at `index` of the menu that the story shows, counted from 0, and begins a turn. The next run goes on in the choice's body, in the flow that raised the choice as it stood then.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{ChooseError, RunOptions, Status, Stop, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("choices", "sticky-choices-stay-sticky-after-one-is-chosen")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// assert_eq!(vm.choose(0), Err(ChooseError::NoMenu));
    ///
    /// let options = RunOptions::default();
    /// let menu = loop {
    ///     match vm.run(&options).stop {
    ///         Stop::Beat { .. } => {}
    ///         Stop::Choices { menu } => break menu,
    ///         other => panic!("the story shows a menu, and not {other:?}"),
    ///     }
    /// };
    /// assert_eq!(vm.standing().status, Status::Choosing);
    /// assert_eq!(vm.run(&options).stop, Stop::Choices { menu: menu.clone() });
    ///
    /// let choices = menu.choices.len();
    /// assert_eq!(vm.choose(choices), Err(ChooseError::NoSuchChoice { choices }));
    /// vm.choose(0)?;
    /// assert_eq!(vm.standing().status, Status::Ready);
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`ChooseError::NoMenu`] when the story shows no menu, and [`ChooseError::NoSuchChoice`] when the menu has no choice at `index`. The story then stands as it stood.
    pub fn choose(&mut self, index: usize) -> Result<(), ChooseError> {
        self.story.take_shown(index)
    }
}

impl Story {
    /// How many choices the story has raised since one was last taken.
    pub(crate) const fn choices_raised(&self) -> usize {
        self.choices.raised()
    }

    /// Takes the choice at `index` of the menu that shows, as [`Vm::choose`] does.
    pub(super) fn take_shown(&mut self, index: usize) -> Result<(), ChooseError> {
        let menu = self.choices.menu.ok_or(ChooseError::NoMenu)?;
        let chosen = self.choices.shown().nth(index).cloned();
        let choices = self.choices.shown().count();
        let chosen = chosen.ok_or(ChooseError::NoSuchChoice { choices })?;
        let target = chosen.target.sequence();
        self.leave_beat_by(chosen.choice.address);
        self.line.clear();
        self.take(chosen);
        self.choices.menu = None;
        self.counts.begin_turn();
        self.count_entered(target, menu.left);
        self.collect_when_wanted();
        Ok(())
    }

    /// `Choice`: pops the text that only the menu shows and the text that the choice's line shows, as `form` says, each with the tags beneath it, and raises the choice they make, which goes on at the instruction `to` of the statement that is executing. A choice that is offered once is not raised where it was taken before: the first instruction it goes on at counts it.
    ///
    /// # Errors
    ///
    /// A stack overflow when the choices raised would hold more frames or scopes together than one call stack can, and Luau's memory error where there is no memory for its text.
    pub(super) fn raise_choice(&mut self, to: u32, form: ChoiceForm) -> Result<(), Fault> {
        let at = self.executing.ok_or(VmAbort::Unlinked)?;
        let mut tags = Vec::new();
        let only = self.pop_choice_text(form.has_choice_only_text(), &mut tags)?;
        let mut parts = self.pop_choice_text(form.has_start_text(), &mut tags)?;
        tags.reverse();
        if form.is_once_only() {
            let chunk = self.chunk(at.sequence(), at.entry());
            let entry = chunk.and_then(|chunk| chunk.code().get(to as usize));
            let Some(Instruction::Visit(counted)) = entry else {
                return Err(VmAbort::Unlinked.into());
            };
            if self.visits(*counted) > 0 {
                return Ok(());
            }
        }
        if !self.choices.has_room_for(&self.frames) {
            return Err(Raised::StackOverflow.into());
        }
        for part in &only {
            append_part(&mut parts, part)?;
        }
        let parts = self.reading.clean(parts)?;
        let floor = self.thread_floor();
        let mut frames = self.frames.clone();
        let (mut kept, mut copies) = (Vec::new(), Vec::new());
        for (place, cell) in self.frames.captures() {
            let mut copied = Vec::new();
            let origin = self.threads.origin(&self.frames, place, floor, &mut copied);
            let variable = origin.captured(place).unwrap_or(cell);
            copies.extend(copied.into_iter().map(|copy| (copy, variable)));
            frames.take_back(place, origin);
            kept.push((variable, self.heap.cell(cell).unwrap_or(Value::Nil)));
        }
        let offer = Offer {
            choice: Choice {
                address: self.running.ok_or(VmAbort::Unlinked)?,
                parts,
                tags,
            },
            fallback: form.is_invisible_default(),
            target: at.at(to),
            frames,
            kept,
            copies,
        };
        self.choices.push(offer);
        Ok(())
    }

    /// Takes one text of a choice off the stack where the choice `has` one, and the tags beneath it, which are added to `tags`, the last one first.
    fn pop_choice_text(
        &mut self,
        has: bool,
        tags: &mut Vec<Box<[u8]>>,
    ) -> Result<Vec<StoryPart>, Fault> {
        let mut parts = Vec::new();
        if !has {
            return Ok(parts);
        }
        let text = self.pop_one()?;
        while let Some(Value::Tag(tag)) = self.own().last().copied() {
            self.stack.pop();
            tags.push(joined(&[self.heap.string(tag).unwrap_or_default()])?);
        }
        match text {
            Value::Text(text) => parts = copied(self.heap.text(text).unwrap_or_default())?,
            Value::String(text) => {
                append_text(&mut parts, self.heap.string(text).unwrap_or_default())?;
            }
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => return Err(VmAbort::Unlinked.into()),
        }
        Ok(parts)
    }

    /// `Done` with its hold: ends the flow that is running, as [`Story::done`] does, where the statement that is executing raised a choice that waits to be taken, and otherwise goes on.
    pub(super) fn done_for_choices(&mut self) -> Result<(), Fault> {
        let chunk = self.running.ok_or(VmAbort::Unlinked)?.chunk();
        if self.choices.raised_by(chunk) {
            self.done()
        } else {
            Ok(())
        }
    }

    /// Goes on with the first fallback where the flow that ended raised nothing else, and says whether it did. It begins no turn, and enters no flow that the choice was not raised in.
    pub(super) fn take_fallback(&mut self) -> bool {
        let raised = self.choices.own();
        if raised.iter().any(|offer| !offer.fallback) {
            return false;
        }
        let Some(fallback) = raised.first().cloned() else {
            return false;
        };
        self.take(fallback);
        true
    }

    /// Shows the choices that were raised as a menu, where there is any that a menu shows, and says whether it did.
    pub(super) fn open_menu(&mut self) -> bool {
        if self.choices.shown().next().is_none() {
            return false;
        }
        let left = self.last_sequence;
        let left = left.and_then(|at| flow_symbol(&self.program, at));
        self.choices.menu = Some(Opened { left });
        true
    }

    /// The menu the story shows, as plain data.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the text of the caption.
    pub(super) fn menu(&self) -> Result<Menu, NoMemory> {
        let caption = self.line.beat(&self.heap, self.reading)?;
        let choices = self.choices.shown();
        Ok(Menu {
            site: self.previous,
            caption: caption.shows().then_some(caption),
            choices: choices.map(|offer| offer.choice.clone()).collect(),
        })
    }

    /// Puts the story where `offer` goes on, in the flow that raised it as it stood then, and drops every choice of the flow that ended.
    fn take(&mut self, offer: Offer) {
        for (cell, held) in offer.kept {
            self.move_variable(cell, held);
        }
        for (copy, cell) in offer.copies {
            self.move_variable(copy, Value::VarPtr(cell));
        }
        self.frames = offer.frames;
        self.threads.begin_next();
        self.position = Some(offer.target);
        self.settle();
        let aside = self.choices.aside;
        self.choices.resume(aside);
    }
}

#[cfg(test)]
mod tests {
    use alloc::boxed::Box;
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{ChoiceMark, Code, Function, Packed, Scene, Statement};
    use spark_program::{CaptureForm, CountForm, Instruction};

    use super::{ChooseError, Menu};
    use crate::error::CallError;
    use crate::fixture::{
        Silent, address_where, library, local_function, number, run, text, vm, vm_with,
    };
    use crate::heap::{Table, Tracking};
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::reactive::OnError;
    use crate::refs::{Scalar, ValueRef};
    use crate::snapshot::{Placement, SnapshotKind};
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Ending, LineEnd, RunOptions, Status, Stop, Vm};

    /// The code that captures `words` as one text of a choice, with each of `tags` in it.
    fn captured(words: &str, tags: &[&str]) -> Vec<Code> {
        let mut code = Vec::from([Code::BeginString, Code::text(words)]);
        for tag in tags {
            code.extend([Code::BeginTag, Code::text(tag), Code::EndTag]);
        }
        code.push(Code::EndString(CaptureForm::StoryText));
        code
    }

    /// The statement of a `choose` block that raises one choice for each of `choices`, whose texts are its words. A choice that is taken counts itself, assigns its place among them to the global `taken`, and the story goes on after the statement.
    fn choose(choices: &[(&str, &[ChoiceMark])]) -> Statement {
        let raising: usize = choices.iter().map(|(words, _)| raise_length(words)).sum();
        let mut code = Vec::new();
        let mut labels = Vec::new();
        let end = raising + 2 + choices.len() * 4;
        for (index, (words, marks)) in choices.iter().enumerate() {
            let mut form = marks.to_vec();
            if !words.is_empty() {
                code.extend(captured(words, &[]));
                form.push(ChoiceMark::Start);
            }
            let to = u32::try_from(raising + 2 + index * 4).unwrap();
            code.push(Code::Choice { to, form });
        }
        let end = u32::try_from(end).unwrap();
        code.extend([Code::DoneForChoices, Code::Jump { to: end }]);
        for (index, (words, _)) in choices.iter().enumerate() {
            let name = alloc::format!("start.choice{index}{words}");
            labels.push((name.clone(), u32::try_from(code.len()).unwrap()));
            code.extend([
                Code::Visit(name),
                Code::Int(i32::try_from(index).unwrap()),
                Code::set("taken"),
                Code::Jump { to: end },
            ]);
        }
        let mut statement = Statement::new(&code);
        statement.labels = labels;
        statement
    }

    fn raise_length(words: &str) -> usize {
        if words.is_empty() { 1 } else { 4 }
    }

    const STICKY: &[ChoiceMark] = &[];
    const ONCE: &[ChoiceMark] = &[ChoiceMark::Once];
    const FALLBACK: &[ChoiceMark] = &[ChoiceMark::Fallback];

    fn scene(statements: &[Statement]) -> Vm<Silent> {
        let mut packed = Packed::new();
        packed.scene(statements);
        vm(&packed)
    }

    fn menu(vm: &mut Vm<Silent>) -> Menu {
        let stop = run(vm);
        let Stop::Choices { menu } = stop else {
            panic!("{stop:?}");
        };
        menu
    }

    fn texts(menu: &Menu) -> Vec<String> {
        let shown = |parts: &[StoryPart]| {
            let texts = parts.iter().map(|part| {
                let StoryPart::Text { text } = part else {
                    panic!("{part:?}");
                };
                String::from_utf8(text.to_vec()).unwrap()
            });
            texts.collect::<String>()
        };
        let choices = menu.choices.iter();
        choices.map(|choice| shown(&choice.parts)).collect()
    }

    fn message(vm: &mut Vm<Silent>) -> String {
        let ran = vm.run(&RunOptions::default());
        let error = Some(Ending::Error);
        assert!(matches!(ran.stop, Stop::Ended { ending, .. } if ending == error));
        ran.diagnostics[0].message.clone()
    }

    #[test]
    fn a_choice_shows_its_line_s_text_and_then_its_own_with_the_tags_of_both() {
        let code = [
            captured(" Open  the", &["a", " b  c "]),
            captured(" door ", &["d"]),
            Vec::from([
                Code::Choice {
                    to: 16,
                    form: Vec::from([ChoiceMark::Start, ChoiceMark::ChoiceOnly]),
                },
                Code::Done,
            ]),
        ]
        .concat();
        let mut vm = scene(&[Statement::new(&code)]);

        let menu = menu(&mut vm);

        assert_eq!(texts(&menu), ["Open the door"]);
        let tags = &menu.choices[0].tags;
        assert_eq!(
            tags[..],
            [b"a"[..].into(), b"b c"[..].into(), b"d"[..].into()] as [Box<[u8]>; 3]
        );
        let raised = address_where(&vm, |code| matches!(code, Instruction::Choice { .. }));
        assert_eq!(menu.choices[0].address, raised);
    }

    #[test]
    fn a_story_that_shows_a_menu_waits_for_a_choice_and_shows_the_same_menu_until_then() {
        let caption = Statement::new(&[Code::text("Where to?")]);
        let mut vm = scene(&[caption, choose(&[("In", STICKY), ("Out", STICKY)])]);

        let first = vm.run(&RunOptions::default());
        let again = vm.run(&RunOptions::default());

        let Stop::Choices { menu } = &first.stop else {
            panic!("{:?}", first.stop)
        };
        assert_eq!(texts(menu), ["In", "Out"]);
        let caption = menu.caption.as_ref().unwrap();
        let parts = StoryPart::Text {
            text: b"Where to?"[..].into(),
        };
        assert_eq!(caption.parts, [parts]);
        assert_eq!(menu.site, first.standing.previous);
        assert_eq!(
            (first.standing.status, first.standing.at),
            (Status::Choosing, None)
        );
        assert_eq!((&again.stop, again.steps), (&first.stop, 0));
        assert_eq!(again.standing, first.standing);
    }

    #[test]
    fn taking_a_choice_goes_on_at_its_body_in_a_new_turn_and_drops_the_others() {
        let mut vm = scene(&[
            choose(&[("In", STICKY), ("Out", STICKY)]),
            Statement::new(&[
                Code::sym("start"),
                Code::CountOf(CountForm::TurnsSince),
                Code::set("turns"),
                Code::Done,
            ]),
        ]);
        menu(&mut vm);

        assert_eq!(vm.choose(2), Err(ChooseError::NoSuchChoice { choices: 2 }));
        assert_eq!(vm.standing().status, Status::Choosing);
        assert_eq!(vm.choose(1), Ok(()));

        assert_eq!(vm.standing().status, Status::Ready);
        assert!(vm.standing().at.is_some());
        assert_eq!(vm.choose(0), Err(ChooseError::NoMenu));
        assert!(matches!(run(&mut vm), Stop::Ended { last: None, .. }));
        assert_eq!(vm.global("taken"), Ok(number(1.0)));
        assert_eq!(vm.global("turns"), Ok(number(1.0)));
    }

    #[test]
    fn a_choice_counts_the_flow_a_fork_raised_it_in_where_the_story_ran_out_as_the_fork_ended() {
        let mut packed = Packed::new();
        packed.scene(&[Statement::new(&[
            Code::Thread { to: 2 },
            Code::jump_sym("side"),
        ])]);
        let raises = Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::new(),
            },
            Code::Done,
            Code::GetCount("side".into()),
            Code::set("visits"),
            Code::GetCount("start".into()),
            Code::set("starts"),
        ]);
        packed.add_scene(Scene::named("side", &[raises]));
        let mut vm = vm(&packed);
        menu(&mut vm);

        vm.choose(0).unwrap();
        run(&mut vm);

        assert_eq!(vm.global("visits"), Ok(number(2.0)));
        assert_eq!(vm.global("starts"), Ok(number(1.0)));
    }

    /// The statement that raises a choice whose body assigns how often the scene `start` and its branch `start.pick` were visited to the globals `starts` and `picks`.
    fn counting_choice() -> Statement {
        Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::new(),
            },
            Code::Done,
            Code::GetCount("start".into()),
            Code::set("starts"),
            Code::GetCount("start.pick".into()),
            Code::set("picks"),
            Code::Done,
        ])
    }

    /// The visits that the choice of [`counting_choice`] counts where the scene `start` forks the branch that raises it and goes on with `after`, whose functions are `functions`. Each run executes at most `steps` instructions.
    fn visits(
        after: &[Statement],
        functions: &[Function],
        steps: Option<u64>,
    ) -> [SurfaceValue; 2] {
        let mut statements = Vec::from([Statement::new(&[
            Code::Thread { to: 2 },
            Code::jump_sym("start.pick"),
        ])]);
        statements.extend_from_slice(after);
        let mut packed = Packed::new();
        packed.scene(&statements);
        packed.add_scene(Scene::named("start.pick", &[counting_choice()]));
        let raises = Statement::new(&[Code::str("no"), Code::call_std("error", 1), Code::Pop]);
        packed.add_scene(Scene::named("fails", &[raises]));
        for function in functions {
            packed.function(function.clone());
        }
        let mut library = library();
        library.define("extended", Builtin::new(extended));
        let mut vm = vm_with(&packed, library);
        let options = RunOptions {
            steps,
            ..RunOptions::default()
        };
        while !matches!(vm.run(&options).stop, Stop::Choices { .. }) {}
        vm.choose(0).unwrap();
        run(&mut vm);
        ["starts", "picks"].map(|name| vm.global(name).unwrap())
    }

    #[test]
    fn a_choice_counts_the_same_where_the_run_that_shows_its_menu_executes_nothing() {
        let line = Statement::new(&[Code::text("a"), Code::run_std("extended", 0)]);
        let counted = [number(1.0), number(2.0)];

        assert_eq!(visits(&[], &[], None), counted);
        assert_eq!(visits(&[], &[], Some(1)), counted);
        assert_eq!(visits(&[line], &[], None), counted);
    }

    #[test]
    fn a_choice_counts_the_same_after_an_error_that_the_story_handled_in_a_fork_of_a_call() {
        let guarded = Statement::new(&[Code::get("forks"), Code::run_std("pcall", 1)]);
        let forks = Function::named("forks").statements(&[
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("fails")]),
            Statement::new(&[Code::Nil, Code::Return]),
        ]);

        assert_eq!(
            visits(&[guarded], &[forks], None),
            [number(1.0), number(2.0)]
        );
    }

    /// Writes a line that the next one may join.
    fn extended(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let text = context.string(b"a")?;
        context.show_tag(text)?;
        context.end_line(LineEnd::Extended);
        Ok(0)
    }

    /// Says whether the line joins the one before it.
    fn joins(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let joins = Value::Bool(context.join_line());
        context.push(joins);
        Ok(1)
    }

    #[test]
    fn no_line_of_a_taken_choice_joins_the_line_before_its_menu() {
        let joined = |after_raising: Code| {
            let mut library = library();
            library.define("extended", Builtin::new(extended));
            library.define("joins", Builtin::new(joins));
            let packed = Packed::of_scene(&[
                Code::text("a"),
                Code::run_std("extended", 0),
                Code::Choice {
                    to: 4,
                    form: Vec::new(),
                },
                after_raising,
                Code::call_std("joins", 0),
                Code::set("joined"),
                Code::Done,
            ]);
            let mut vm = vm_with(&packed, library);
            assert!(matches!(run(&mut vm), Stop::Beat { .. }));
            menu(&mut vm);
            if vm.global("joined").is_err() {
                vm.choose(0).unwrap();
                run(&mut vm);
            }
            vm.global("joined")
        };

        assert_eq!(joined(Code::Jump { to: 4 }), Ok(SurfaceValue::Bool(true)));
        assert_eq!(joined(Code::Done), Ok(SurfaceValue::Bool(false)));
    }

    #[test]
    fn a_choice_raised_once_is_gone_when_it_was_taken_and_a_sticky_one_comes_back() {
        let again = Statement::new(&[Code::jump_sym("start.again")]);
        let mut vm = scene(&[
            Statement::label("start.again"),
            choose(&[("Once", ONCE), ("Always", STICKY)]),
            again,
        ]);

        assert_eq!(texts(&menu(&mut vm)), ["Once", "Always"]);
        vm.choose(1).unwrap();
        assert_eq!(texts(&menu(&mut vm)), ["Once", "Always"]);
        vm.choose(0).unwrap();
        assert_eq!(texts(&menu(&mut vm)), ["Always"]);
    }

    #[test]
    fn a_fallback_is_taken_by_itself_where_nothing_else_was_raised_and_begins_no_turn() {
        let after = Statement::new(&[
            Code::sym("start"),
            Code::CountOf(CountForm::TurnsSince),
            Code::set("turns"),
            Code::Done,
        ]);
        let mut alone = scene(&[choose(&[("", FALLBACK), ("", FALLBACK)]), after.clone()]);
        let mut beside = scene(&[choose(&[("", FALLBACK), ("Go", STICKY)]), after]);

        assert!(matches!(run(&mut alone), Stop::Ended { .. }));
        assert_eq!(alone.global("taken"), Ok(number(0.0)));
        assert_eq!(alone.global("turns"), Ok(number(0.0)));

        assert_eq!(texts(&menu(&mut beside)), ["Go"]);
        assert_eq!(
            beside.choose(1),
            Err(ChooseError::NoSuchChoice { choices: 1 })
        );
        beside.choose(0).unwrap();
        run(&mut beside);
        assert_eq!(beside.global("taken"), Ok(number(1.0)));
    }

    #[test]
    fn a_block_that_raised_nothing_does_not_stop_the_flow_and_one_whose_statement_did_does() {
        let hold = Statement::new(&[Code::DoneForChoices, Code::Int(1), Code::set("passed")]);
        let mut vm = scene(&[
            Statement::new(&[Code::Choice {
                to: 1,
                form: Vec::new(),
            }]),
            hold,
        ]);

        assert_eq!(menu(&mut vm).choices.len(), 1);
        assert_eq!(vm.global("passed"), Ok(number(1.0)));
    }

    /// A story whose closure `get`, made before the menu, reads the local `x`, which is 1 when the first choice is raised, 2 when the second is, and 3 when the menu shows. Taking a choice assigns `x` and what `get` returns to globals.
    fn with_a_captured_local(raising: &[Statement]) -> Packed {
        let reads = [Code::get("x"), Code::Return];
        let mut packed = Packed::new();
        let mut statements = Vec::from([
            Statement::new(&[Code::Int(1), Code::local("x")]),
            local_function("get", "\0get", &[], &["x"], &reads),
            Statement::new(&[Code::get("get"), Code::set("getter")]),
        ]);
        statements.extend_from_slice(raising);
        packed.scene(&statements);
        packed.function(Function::named("read").body(&[
            Code::get("getter"),
            Code::call_value(0),
            Code::Return,
        ]));
        packed
    }

    /// The statement that raises a choice whose body assigns the globals `x` and `got`, and ends the story.
    fn reading_choice() -> Statement {
        Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::new(),
            },
            Code::Jump { to: 9 },
            Code::Int(10),
            Code::get("x"),
            Code::Pack(2),
            Code::global("held"),
            Code::call("read", 0),
            Code::global("got"),
            Code::Done,
        ])
    }

    fn assign(value: i32) -> Statement {
        Statement::new(&[Code::Int(value), Code::set("x")])
    }

    #[test]
    fn a_choice_goes_on_with_the_locals_as_they_were_when_it_was_raised_and_so_does_a_closure() {
        let raising = [
            reading_choice(),
            assign(2),
            reading_choice(),
            assign(3),
            Statement::new(&[Code::Done]),
        ];
        for (index, held) in [(0, 1.0), (1, 2.0)] {
            let mut vm = vm(&with_a_captured_local(&raising));
            menu(&mut vm);
            assert_eq!(vm.call("read", &[]).unwrap().values, [number(3.0)]);

            vm.choose(index).unwrap();

            assert_eq!(vm.call("read", &[]).unwrap().values, [number(held)]);
            run(&mut vm);
            assert_eq!(vm.global("got"), Ok(number(held)));
        }
    }

    /// `with_a_captured_local`, where the global `alias` is bound to `x` before the statements `raising`, and `aliased` returns it.
    fn with_a_bound_global(raising: &[Statement]) -> Vm<Silent> {
        let bind = Statement::new(&[Code::var_ptr("x"), Code::global("alias")]);
        let mut packed = with_a_captured_local(&[&[bind], raising].concat());
        let body = [Code::get("alias"), Code::Return];
        packed.function(Function::named("aliased").body(&body));
        let mut vm = vm(&packed);
        vm.track_changes(Tracking::On);
        vm
    }

    /// What a tracked call that reads the global `alias` returns, once it is seen to list the global.
    fn aliased(vm: &mut Vm<Silent>) -> Vec<ValueRef> {
        let read = vm.call_tracked("aliased", &[], OnError::Stops).unwrap();
        assert!(read.reads.globals.contains(&b"alias"[..].into()));
        read.values
    }

    fn scalar(number: f64) -> Vec<ValueRef> {
        Vec::from([ValueRef::Scalar(Scalar::Number(number))])
    }

    #[test]
    fn a_global_bound_to_a_local_that_a_taken_choice_puts_back_has_changed() {
        let mut vm =
            with_a_bound_global(&[reading_choice(), assign(3), Statement::new(&[Code::Done])]);
        menu(&mut vm);
        assert_eq!(aliased(&mut vm), scalar(3.0));
        vm.take_changes();

        vm.choose(0).unwrap();

        assert_eq!(aliased(&mut vm), scalar(1.0));
        let changed = vm.take_changes().globals;
        assert_eq!(
            changed.into_iter().collect::<Vec<_>>(),
            [b"alias"[..].into()]
        );
    }

    #[test]
    fn a_global_bound_to_a_local_that_an_ended_fork_wrote_has_changed() {
        let line = |text: &str| Statement::new(&[Code::text(text), Code::Newline]);
        let mut vm = with_a_bound_global(&[
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.side")]),
            line("after"),
            Statement::new(&[Code::Done]),
            Statement::label("start.side"),
            assign(5),
            line("one"),
            line("two"),
            Statement::new(&[Code::Done]),
        ]);
        vm.run(&RunOptions::default());
        assert_eq!(aliased(&mut vm), scalar(5.0));
        vm.take_changes();

        while !matches!(vm.run(&RunOptions::default()).stop, Stop::Ended { .. }) {}

        assert_eq!(aliased(&mut vm), scalar(1.0));
        assert!(vm.take_changes().globals.contains(&b"alias"[..].into()));
    }

    #[test]
    fn a_global_bound_to_a_local_that_a_fork_wrote_has_changed_though_the_story_went_back_since() {
        let line = |text: &str| Statement::new(&[Code::text(text), Code::Newline]);
        let mut vm = with_a_bound_global(&[
            line("before"),
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.side")]),
            line("after"),
            Statement::new(&[Code::Done]),
            Statement::label("start.side"),
            line("one"),
            assign(5),
            line("two"),
            line("three"),
            Statement::new(&[Code::Done]),
        ]);
        vm.run(&RunOptions::default());
        let before = vm.capture(SnapshotKind::Keyframe);
        vm.run(&RunOptions::default());
        vm.take_changes();
        vm.run(&RunOptions::default());
        assert_eq!(aliased(&mut vm), scalar(5.0));

        vm.restore(before, Placement::Translated).unwrap();

        assert_eq!(aliased(&mut vm), scalar(1.0));
        assert!(vm.take_changes().globals.contains(&b"alias"[..].into()));
    }

    #[test]
    fn a_choice_of_a_forked_thread_goes_on_with_the_fork_s_variables_and_closures_read_those() {
        let fork = Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.side")]);
        let mut vm = vm(&with_a_captured_local(&[
            fork,
            assign(5),
            Statement::new(&[Code::Done]),
            Statement::label("start.side"),
            assign(2),
            reading_choice(),
            assign(4),
            Statement::new(&[Code::Done]),
        ]));
        menu(&mut vm);
        assert_eq!(vm.call("read", &[]).unwrap().values, [number(5.0)]);

        vm.choose(0).unwrap();

        assert_eq!(vm.call("read", &[]).unwrap().values, [number(2.0)]);
        run(&mut vm);
        assert_eq!(vm.global("got"), Ok(number(2.0)));
    }

    #[test]
    fn a_closure_reaches_its_variable_through_no_reference_however_many_forks_raised_a_taken_choice()
     {
        let goes_round = Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::new(),
            },
            Code::Done,
            Code::jump_sym("start.again"),
        ]);
        let mut vm = vm(&with_a_captured_local(&[
            Statement::label("start.again"),
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.side")]),
            Statement::new(&[Code::Done]),
            Statement::label("start.side"),
            goes_round,
        ]));

        for _ in 0..3 {
            menu(&mut vm);
            vm.choose(0).unwrap();
        }

        let story = &mut vm.story;
        let name = story.heap.intern(b"getter");
        let slot = story.globals.slot_of(name).unwrap();
        let Some(Value::Closure(getter)) = story.globals.get(slot, &story.heap) else {
            panic!("the global holds a closure");
        };
        let cells = story.heap.closure(getter).unwrap().captures();
        assert_eq!(story.heap.cell(cells[0]), Some(Value::Number(1.0)));
    }

    #[test]
    fn a_fallback_that_a_call_inside_a_fork_takes_leaves_the_fork_and_its_thread_their_variables() {
        let to_global = |name: &str| Statement::new(&[Code::get("x"), Code::global(name)]);
        let statements = [
            Statement::new(&[Code::Thread { to: 2 }, Code::jump_sym("start.side")]),
            to_global("after"),
            Statement::new(&[Code::Done]),
            Statement::label("start.side"),
            assign(2),
            Statement::new(&[Code::text("a"), Code::run_std("extended", 0)]),
            to_global("inside"),
            Statement::new(&[Code::Done]),
        ];
        let fallback = Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::from([ChoiceMark::Fallback]),
            },
            Code::Done,
            Code::Void,
            Code::TunnelReturn,
        ]);
        let mut packed = with_a_captured_local(&statements);
        packed.add_scene(Scene::named(
            "deep",
            &[Statement::new(&[Code::tunnel("inner")])],
        ));
        packed.add_scene(Scene::named("inner", &[fallback]));
        let mut library = library();
        library.define("extended", Builtin::new(extended));
        let mut vm = vm_with(&packed, library);
        assert!(matches!(run(&mut vm), Stop::Beat { .. }));
        assert_eq!(vm.story.threads.waiting(), 1);

        vm.call("deep", &[]).unwrap();
        run(&mut vm);

        assert_eq!(vm.global("inside"), Ok(number(2.0)));
        assert_eq!(vm.global("after"), Ok(number(1.0)));
    }

    /// Makes tables that nothing holds until the heap asks for a collection.
    fn ask_for_a_collection(vm: &mut Vm<Silent>) {
        while !vm.story.heap.wants_collection() {
            let table = Table::with_capacity(4096, 0).unwrap();
            vm.story.heap.new_table(table);
        }
    }

    #[test]
    fn a_collection_while_a_menu_shows_keeps_what_its_choices_go_on_with() {
        let raising = [
            Statement::new(&[
                Code::Int(1),
                Code::True,
                Code::MakeTable { pairs: 1 },
                Code::Dup,
                Code::call_std("watch", 1),
                Code::Pop,
                Code::set("x"),
                Code::Int(1),
                Code::True,
                Code::MakeTable { pairs: 1 },
                Code::local("plain"),
            ]),
            Statement::new(&[
                Code::Choice {
                    to: 2,
                    form: Vec::new(),
                },
                Code::Jump { to: 7 },
                Code::get("x"),
                Code::set("kept"),
                Code::get("plain"),
                Code::set("kept_plain"),
                Code::Done,
            ]),
            assign(0),
            Statement::new(&[Code::Int(0), Code::set("plain")]),
            Statement::new(&[Code::Done]),
        ];
        let mut vm = vm(&with_a_captured_local(&raising));
        menu(&mut vm);
        ask_for_a_collection(&mut vm);

        vm.story.collect_when_wanted();

        assert!(!vm.story.heap.wants_collection());
        vm.choose(0).unwrap();
        run(&mut vm);
        let held = SurfaceValue::List(Vec::from([SurfaceValue::Bool(true)]));
        assert_eq!(vm.global("kept"), Ok(held.clone()));
        assert_eq!(vm.global("kept_plain"), Ok(held));
    }

    /// Shows the table it is given with the line.
    fn shows(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.show(table)?;
        }
        Ok(0)
    }

    #[test]
    fn taking_a_choice_lets_a_collection_free_the_tables_of_the_menu_s_caption() {
        let packed = Packed::of_scene(&[
            Code::Int(1),
            Code::True,
            Code::MakeTable { pairs: 1 },
            Code::Dup,
            Code::call_std("watch", 1),
            Code::Pop,
            Code::run_std("shows", 1),
            Code::Choice {
                to: 9,
                form: Vec::new(),
            },
            Code::Done,
            Code::call_std("watched", 0),
            Code::set("kept"),
            Code::Done,
        ]);
        let mut library = library();
        library.define("shows", Builtin::new(shows));
        let mut vm = vm_with(&packed, library);
        assert_eq!(menu(&mut vm).caption.unwrap().display.len(), 1);
        ask_for_a_collection(&mut vm);

        vm.choose(0).unwrap();
        run(&mut vm);

        assert_eq!(vm.global("kept"), Ok(SurfaceValue::Bool(false)));
    }

    #[test]
    fn a_choice_that_a_function_the_library_calls_raises_ends_with_that_call() {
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
            Function::named("raises").body(&code)
        };
        let fails = [Code::str("no"), Code::call_std("error", 1), Code::Return];
        for ending in [&[Code::Nil, Code::Return][..], &fails[..]] {
            let mut packed = Packed::new();
            packed.function(raises(ending));
            packed.scene(&[Statement::new(&[
                Code::get("raises"),
                Code::call_std("pcall", 1),
                Code::Pop,
                Code::Done,
            ])]);
            let mut vm = vm(&packed);

            assert!(matches!(run(&mut vm), Stop::Ended { .. }));
            assert!(vm.global("went").is_err());
        }
    }

    #[test]
    fn a_call_from_outside_leaves_the_menu_with_its_own_choices_and_none_of_the_call_s() {
        let mut packed = Packed::new();
        packed.scene(&[choose(&[("In", STICKY)])]);
        packed.add_scene(Scene::named(
            "other",
            &[choose(&[("X", STICKY), ("Y", STICKY)])],
        ));
        packed.function(Function::named("broken").body(&[
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Return,
        ]));
        let mut vm = vm(&packed);
        let shown = menu(&mut vm);

        assert_eq!(vm.call("other", &[]).unwrap().values, []);
        assert_eq!(menu(&mut vm), shown);

        assert!(matches!(
            vm.call("broken", &[]),
            Err(CallError::Raised { .. })
        ));
        assert_eq!(vm.standing().status, Status::Stopped);
        assert_eq!(vm.choose(0), Err(ChooseError::NoMenu));
    }

    #[test]
    fn a_scene_called_from_outside_takes_a_fallback_inside_its_tunnel_and_not_in_itself() {
        let mut packed = Packed::new();
        packed.scene(&[choose(&[("In", STICKY)])]);
        let fallback = Statement::new(&[
            Code::Choice {
                to: 2,
                form: Vec::from([ChoiceMark::Fallback]),
            },
            Code::Done,
            Code::str("taken"),
            Code::set("log"),
        ]);
        let returns = Statement::new(&[Code::Void, Code::TunnelReturn]);
        packed.add_scene(Scene::named("alone", core::slice::from_ref(&fallback)));
        packed.add_scene(Scene::named(
            "deep",
            &[Statement::new(&[Code::tunnel("inner")])],
        ));
        packed.add_scene(Scene::named("inner", &[fallback, returns]));
        let mut vm = vm(&packed);
        let shown = menu(&mut vm);

        vm.call("alone", &[]).unwrap();
        assert!(vm.global("log").is_err());
        vm.call("deep", &[]).unwrap();
        assert_eq!(vm.global("log"), Ok(text("taken")));
        assert_eq!(menu(&mut vm), shown);
        vm.choose(0).unwrap();
        assert!(matches!(run(&mut vm), Stop::Ended { .. }));
    }

    #[test]
    fn starting_or_stopping_the_story_drops_its_menu() {
        let mut vm = scene(&[choose(&[("In", STICKY)])]);
        menu(&mut vm);

        vm.end();
        assert_eq!(vm.standing().status, Status::Stopped);
        assert_eq!(vm.story.last_sequence, None);
        assert!(matches!(run(&mut vm), Stop::Ended { ending: None, .. }));

        vm.reset(None);
        assert_eq!(texts(&menu(&mut vm)), ["In"]);
    }

    #[test]
    fn a_choice_that_no_compiler_writes_ends_the_story_with_an_error() {
        let once = Code::Choice {
            to: 1,
            form: Vec::from([ChoiceMark::Once]),
        };
        let texted = Code::Choice {
            to: 2,
            form: Vec::from([ChoiceMark::Start]),
        };
        let refused = |code: &[Code]| message(&mut scene(&[Statement::new(code)]));

        assert!(refused(&[once, Code::Done]).contains("did not link"));
        assert!(refused(&[Code::Int(1), texted.clone(), Code::Done]).contains("did not link"));
        assert!(refused(&[texted, Code::Done, Code::Done]).contains("holds 0"));
        let tag_outside_the_capture = [Code::BeginTag, Code::BeginString, Code::EndTag];
        assert!(refused(&tag_outside_the_capture).ends_with("where none is open."));
    }

    #[test]
    fn a_function_that_raised_a_choice_knows_where_it_began_to_write_once_text_before_it_went() {
        let story = |tag: &str, before: usize| {
            let mut story = Packed::new();
            for time in 0..before {
                let other = Statement::new(&[Code::text("Other."), Code::Newline]);
                story.add_scene(Scene::named(&alloc::format!("other{time}"), &[other]));
            }
            story.scene(&[Statement::new(&[
                Code::BeginTag,
                Code::text(tag),
                Code::call("f", 0),
                Code::Pop,
                Code::EndTag,
                Code::Newline,
            ])]);
            let returning = Statement::new(&[Code::Void, Code::Return]);
            let body = [choose(&[("", FALLBACK)]), returning];
            story.function(Function::named("f").statements(&body));
            story
        };
        let began = |vm: &Vm<Silent>| {
            let offers = vm.story.choices.offers.iter();
            let began = offers.map(|offer| offer.frames.output_start());
            began.collect::<Vec<_>>()
        };
        let was = story("was", 40);
        let mut vm = vm(&was);
        let options = RunOptions {
            steps: Some(5),
            ..RunOptions::default()
        };
        assert_eq!(vm.run(&options).stop, Stop::StepLimit);
        assert_eq!(began(&vm), [Some(2)]);
        let snapshot = vm.capture(SnapshotKind::Keyframe);

        vm.set_program(&story("now", 0).pack_anew(&was)).unwrap();
        vm.restore(snapshot, Placement::Translated).unwrap();

        assert_eq!(began(&vm), [Some(0)]);
    }

    #[test]
    fn a_statement_that_raises_choices_without_end_raises_an_overflow() {
        let forever = [
            Code::Choice {
                to: 2,
                form: Vec::new(),
            },
            Code::Jump { to: 0 },
            Code::Done,
        ];
        let mut vm = scene(&[Statement::new(&forever)]);

        assert_eq!(message(&mut vm), "stack overflow");
        assert_eq!(vm.choose(0), Err(ChooseError::NoMenu));
    }
}
