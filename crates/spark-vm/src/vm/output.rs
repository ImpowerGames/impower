//! The lines a story writes, their tags and the beats they form.
//!
//! A [`Line`] is what a story has written since its last line end, as [`Piece`]s. An instruction and a library function write to it through [`Story::put`] and [`Story::put_text`], which hold the rules of a line end: one is written only where the line has something written to it and has not ended, so a line ends once and an empty line never does. A [`Beat`] is what a finished line shows, as plain data that a run hands its caller. The line holds its tables, its strings and its story texts by their ids until then, and is a root of the heap for them.
//!
//! # Line ends that wait
//!
//! A line can offer its end to the line after it, or hold it for a menu that shows it as a caption: its end then waits. A line that joins it goes on with it, and any other output that shows ends it where it stood. The story learns which only by running on, so it runs on with the line open. The output that ended the line belongs to the next one, and [`Line::carry`] keeps it until the next run begins with it. The addresses of the instructions that ran while the end waited are held the same way, until it is known which beat they belong to.
//!
//! # Captures
//!
//! `BeginString` opens a capture, which takes everything written until its `EndString` as a value in place of the line. Captures nest, and while one is open no line ends.
//!
//! # Functions
//!
//! What a function writes is trimmed of the blank text and the line ends around it, so a line that calls a function in its middle stays one line. A frame therefore knows where in the line the function began to write, until it shows something: a line end is dropped before that point, and the blank text at the line's end is dropped when the function returns. A place in the line counts from the line's first piece.
//!
//! What a function writes that the VM waits for, as a metamethod or a callback of a library function, is no part of the line. [`Line::suspend`] sets the line aside while such a function runs, and [`Line::resume`] drops what the function wrote.

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::mem;

use spark_program::{Address, CaptureForm, Mark, StringIndex};

use super::Story;
use super::piece::{
    LINE_END, Piece, TEXT, TextKind, outside_directives, parts_of, split_line_ends, table_shows,
    text_of,
};
use crate::error::{Diagnostic, Fault, Severity};
use crate::heap::{
    Buffer, Digest, Digester, Heap, Marker, NoMemory, StringId, Table, TableId, Trace, joined,
    readable,
};
use crate::host::Host;
use crate::native::VmAbort;
use crate::story_part::{Escapes, Space, StoryPart, append_value, cleaned};
use crate::value::{SurfaceValue, Value};

/// What one line shows.
#[derive(Clone, Debug, PartialEq)]
pub struct Beat {
    /// The line, as its parts.
    pub parts: Vec<StoryPart>,
    /// The line's tags, in the order the line gave them.
    pub tags: Vec<Box<[u8]>>,
    /// A copy of each table the line's `display` calls wrote, in order. The `text` of each is the list of its parts, as they were written.
    pub display: Vec<SurfaceValue>,
}

impl Beat {
    /// Whether the beat shows anything.
    pub(crate) const fn shows(&self) -> bool {
        !self.parts.is_empty() || !self.tags.is_empty() || !self.display.is_empty()
    }
}

/// How a library function ends the line it writes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineEnd {
    /// The line ends.
    Written,
    /// The line ends, and the next line may still say that it joins this one.
    Extended,
    /// The line's end waits. A line that joins it goes on with the line, and any other output that shows ends the line before it.
    Offered,
    /// The line's end waits, as a menu's caption does for the menu. No line joins it, and output that shows ends the line before it.
    Held,
}

/// How a beat reads the text of its line, as the VM's options set it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Reading {
    /// Whether the line's escapes are read.
    pub(crate) escapes: Escapes,
    /// Whether the line's space is collapsed.
    pub(crate) space: Space,
}

impl Reading {
    /// The parts of a finished line as its beat shows them, and those of a choice as its menu does.
    pub(super) fn clean(self, parts: Vec<StoryPart>) -> Result<Vec<StoryPart>, NoMemory> {
        cleaned(parts, self.escapes, self.space)
    }

    /// A tag of the beat whose text was written as `text`, or `None` where nothing was written.
    fn tag(self, text: &Buffer) -> Result<Option<Box<[u8]>>, NoMemory> {
        if text.is_empty() {
            return Ok(None);
        }
        self.tag_text(text).map(Some)
    }

    /// The text of a tag that was written as `text`.
    fn tag_text(self, text: &Buffer) -> Result<Box<[u8]>, NoMemory> {
        let text = joined(&[text.bytes()])?;
        let cleaned = self.clean(Vec::from([StoryPart::Text { text }]))?;
        let texts = cleaned.iter().filter_map(|part| match part {
            StoryPart::Text { text } => Some(&**text),
            StoryPart::Raw { .. } | StoryPart::Tag { .. } | StoryPart::Directive { .. } => None,
        });
        joined(&texts.collect::<Vec<_>>())
    }
}

/// What the instruction that waits for a function is part of.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Around {
    /// The line the story is writing.
    Line,
    /// A call from outside the VM.
    Call,
}

/// The output that is being written now: the story's own line, or what a function that the VM waits for writes.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Window {
    /// The first of its pieces among those the line holds.
    start: usize,
    /// The first of its open captures among those the line holds.
    captures: usize,
    /// Whether it ends in a line end.
    ended: bool,
    /// Whether anything that a line end can end is written to it.
    written: bool,
    /// Whether its line end waits.
    waits: bool,
    /// Whether a line that says it joins the one before it may join it.
    joinable: bool,
    /// Where a line whose end waited ended, once output that shows came after it.
    cut: Option<usize>,
    /// Whether the instruction that is executing joined a line end that waited.
    joined: bool,
    /// Whether the output around it holds the addresses of the instructions that run.
    holds: bool,
}

impl Window {
    /// Whether the addresses of the instructions that run are held until it is known which beat they belong to.
    const fn holds_addresses(&self) -> bool {
        self.waits || self.cut.is_some() || self.holds
    }
}

/// Where a line stood when a library function began to write to it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LineMark {
    pieces: usize,
    captures: usize,
    window: Window,
}

/// What a line that ended behind its output left for the next one.
#[derive(Clone, Debug)]
pub(crate) struct Carried {
    /// The output that ended the line.
    pub(crate) pieces: Vec<Piece>,
    /// Whether the line end that this output writes waits.
    pub(crate) waits: bool,
    /// The instructions that ran while it was written, which belong to the next line.
    pub(crate) addresses: Vec<Address>,
}

/// Where a line that ended stands towards the line after it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Joining {
    /// Whether the line's end waits.
    pub(crate) waits: bool,
    /// Whether a line that says it joins the one before it may join it.
    pub(crate) joinable: bool,
    /// How many pieces the line had where an end that waited ended it, once output that shows came after it.
    pub(crate) cut: Option<usize>,
}

/// What a statement begins on a line that a later instruction of it ends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Begun {
    /// A capture.
    Capture,
    /// A tag, a directive or a printed value, whose text is what is written up to the edge that ends it.
    Mark,
}

/// Which of what is begun and not ended on a line was begun by a statement that the story has left, the outermost first.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Left {
    /// For each capture.
    pub(crate) captures: Vec<bool>,
    /// For each tag, directive and printed value.
    pub(crate) marks: Vec<bool>,
}

/// Where in a line each part begins that is begun and not ended, in their order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct BegunAt {
    pub(crate) captures: Vec<usize>,
    /// The tags, directives and printed values.
    pub(crate) marks: Vec<usize>,
}

/// The line a story is writing.
#[derive(Clone, Debug, Default)]
pub(crate) struct Line {
    pieces: Vec<Piece>,
    captures: Vec<usize>,
    window: Window,
    carried: Option<Carried>,
    held: Vec<Address>,
}

impl Line {
    /// The line that `pieces` are written to, which leaves `carried` for the next one and holds the addresses `held` until it is known whose they are.
    pub(crate) fn of(
        pieces: Vec<Piece>,
        joining: Joining,
        carried: Option<Carried>,
        held: Vec<Address>,
    ) -> Self {
        let is_capture =
            |(at, piece): (usize, &Piece)| matches!(piece, Piece::Capture).then_some(at);
        let captures = pieces.iter().enumerate().filter_map(is_capture).collect();
        let length = pieces.len();
        let mut line = Self {
            pieces,
            captures,
            window: Window {
                waits: joining.waits,
                joinable: joining.joinable,
                cut: joining.cut.map(|cut| cut.min(length)),
                ..Window::default()
            },
            carried,
            held,
        };
        line.recount();
        line
    }

    /// Every piece that is written, in order.
    pub(crate) fn pieces(&self) -> &[Piece] {
        &self.pieces
    }

    /// Where the line stands towards the line after it.
    pub(crate) const fn joining(&self) -> Joining {
        Joining {
            waits: self.window.waits,
            joinable: self.window.joinable,
            cut: self.window.cut,
        }
    }

    /// The instructions that ran while the line's end waited, whose beat is not known yet.
    pub(crate) fn held_addresses(&self) -> &[Address] {
        &self.held
    }

    /// What the line leaves for the next one, where it ended behind its output.
    pub(crate) const fn carried(&self) -> Option<&Carried> {
        self.carried.as_ref()
    }

    /// How many pieces are written.
    pub(crate) const fn length(&self) -> usize {
        self.pieces.len().saturating_sub(self.window.start)
    }

    /// How many bytes the line holds, with what it keeps for the next one.
    pub(crate) fn bytes(&self) -> usize {
        let carried = self.carried.as_ref();
        let carried = carried.map_or(0, |carried| {
            size_of_val(&*carried.pieces) + size_of_val(&*carried.addresses)
        });
        size_of_val(&*self.pieces)
            + size_of_val(&*self.captures)
            + size_of_val(&*self.held)
            + carried
    }

    /// The pieces that are written.
    fn written(&self) -> &[Piece] {
        self.pieces.get(self.window.start..).unwrap_or_default()
    }

    /// Where the innermost open capture begins, or `None` where none is open.
    fn capture(&self) -> Option<usize> {
        let open = self.captures.get(self.window.captures..);
        open.unwrap_or_default().last().copied()
    }

    /// Where the tag that is open in the innermost open capture begins, or `None` where the capture has none open.
    fn open_tag(&self) -> Option<usize> {
        let capture = self.capture()?;
        let is_edge = |piece: &Piece| matches!(piece, Piece::TagOpen | Piece::TagClose);
        let edge = self.written().iter().rposition(is_edge)?;
        let opens = matches!(self.written().get(edge), Some(Piece::TagOpen));
        (opens && edge > capture).then_some(edge)
    }

    /// Whether the line is over: it has ended, or output that shows came after an end that waited.
    pub(crate) fn is_over(&self) -> bool {
        self.window.cut.is_some() || (self.window.ended && self.capture().is_none())
    }

    fn push(&mut self, piece: Piece) {
        self.window.ended = piece.ends_line(self.window.ended);
        self.window.written |= piece.is_written();
        self.pieces.push(piece);
    }

    /// Finds out again, once pieces were taken off, whether what is left ends in a line end and has anything written to it.
    fn recount(&mut self) {
        let written = self.pieces.get(self.window.start..).unwrap_or_default();
        let decides = |piece: &&Piece| piece.ends_line(true) == piece.ends_line(false);
        let last = written.iter().rev().find(decides);
        let ended = last.is_some_and(|piece| piece.ends_line(false));
        let written = written.iter().any(Piece::is_written);
        self.window.ended = ended;
        self.window.written = written;
    }

    /// Notes that output that shows comes next: no line joins the one before it any longer, and a line end that waited stands before the output.
    const fn note_shown(&mut self) {
        self.window.joinable = false;
        if self.window.waits {
            self.window.waits = false;
            self.window.cut = Some(self.length());
        }
    }

    /// Takes the pieces from `at` on off the line.
    fn split_off(&mut self, at: usize) -> Vec<Piece> {
        let at = self.window.start.saturating_add(at).min(self.pieces.len());
        self.pieces.split_off(at)
    }

    /// Takes the piece `at` off the line, and moves the open captures after it.
    fn remove(&mut self, at: usize) {
        let place = self.window.start.saturating_add(at);
        if place < self.pieces.len() {
            self.pieces.remove(place);
        }
        let open = self.captures.get_mut(self.window.captures..);
        for capture in open.unwrap_or_default() {
            if *capture > at {
                *capture = capture.saturating_sub(1);
            }
        }
    }

    /// Ends the line where output that shows came after an end that waited, and keeps that output, with the addresses held since the end began to wait, for the next line. The answer is where the line ended.
    fn carry(&mut self, line_end: StringId) -> Option<usize> {
        let cut = self.window.cut.take()?;
        self.carried = Some(Carried {
            pieces: self.split_off(cut),
            waits: mem::take(&mut self.window.waits),
            addresses: mem::take(&mut self.held),
        });
        self.push(Piece::Text {
            string: line_end,
            kind: TextKind::LineEnd,
        });
        Some(cut)
    }

    /// Begins the next line: it holds the output that the line before it kept for it, and otherwise nothing. The answer is the addresses that were held with that output. A line that says it joins the one before it may still do so where that line allowed it.
    fn begin(&mut self) -> Vec<Address> {
        self.empty();
        self.held.clear();
        let Some(carried) = self.carried.take() else {
            return Vec::new();
        };
        self.pieces = carried.pieces;
        self.window.waits = carried.waits;
        self.recount();
        carried.addresses
    }

    /// Takes everything that is written off the line. What the line before allows the next one stays.
    fn empty(&mut self) {
        self.pieces.clear();
        self.captures.clear();
        self.window = Window {
            joinable: self.window.joinable,
            ..Window::default()
        };
    }

    /// Drops what statements that the story has left had begun and not ended, each capture, tag, directive and printed value of theirs with the text it had taken up to the next one that is open. `left` says which those are, and what it says nothing of stays. The answer is the stretches of pieces that went, each where it began and how long it was, the last one first.
    pub(crate) fn drop_begun(&mut self, left: &Left) -> Vec<(usize, usize)> {
        let (mut captures, mut marks) = (left.captures.iter(), left.marks.iter());
        let open = self.open_parts().into_iter().map(|(place, of)| {
            let is_left = match of {
                Begun::Capture => captures.next(),
                Begun::Mark => marks.next(),
            };
            (place, is_left == Some(&true))
        });
        let open: Vec<(usize, bool)> = open.collect();
        let mut dropped = Vec::new();
        let mut end = self.length();
        for (place, is_left) in open.into_iter().rev() {
            if is_left {
                let after = self.split_off(end);
                let gone = self.split_off(place).len();
                self.pieces.extend(after);
                dropped.push((place, gone));
            }
            end = place;
        }
        self.captures.truncate(self.window.captures);
        let pieces = self.pieces.iter().enumerate().skip(self.window.start);
        let starts = pieces.filter(|(_, piece)| matches!(piece, Piece::Capture));
        self.captures.extend(starts.map(|(place, _)| place));
        self.recount();
        dropped
    }

    /// Where each part begins that is begun on the line and not ended.
    pub(crate) fn begun(&self) -> BegunAt {
        let mut begun = BegunAt::default();
        for (place, of) in self.open_parts() {
            match of {
                Begun::Capture => begun.captures.push(place),
                Begun::Mark => begun.marks.push(place),
            }
        }
        begun
    }

    /// Each capture, and each tag, directive and printed value, that is begun and not ended, by where it begins.
    fn open_parts(&self) -> Vec<(usize, Begun)> {
        let mut open: Vec<(usize, Begun)> = Vec::new();
        for (place, piece) in self.pieces.iter().enumerate().skip(self.window.start) {
            match piece {
                Piece::Capture => open.push((place, Begun::Capture)),
                Piece::TagOpen | Piece::DirectiveOpen(_) | Piece::ValueOpen => {
                    open.push((place, Begun::Mark));
                }
                Piece::TagClose | Piece::DirectiveClose | Piece::ValueClose => {
                    if let Some(closed) = open.iter().rposition(|(_, of)| *of == Begun::Mark) {
                        open.remove(closed);
                    }
                }
                Piece::Text { .. }
                | Piece::Story(_)
                | Piece::Table(_)
                | Piece::Part(_)
                | Piece::Tag(_) => {}
            }
        }
        open
    }

    /// Drops everything written, kept and held.
    pub(crate) fn clear(&mut self) {
        *self = Self::default();
    }

    /// Forgets the line end that waits and the output kept for the next line, as the end of the story does. What is written stays.
    pub(crate) fn abandon_end(&mut self) {
        self.window.waits = false;
        self.window.joinable = false;
        self.window.cut = None;
        self.carried = None;
    }

    /// Sets the output aside for a function that the VM waits for, which writes to output of its own. `around` is what the instruction that waits is part of. The answer is what [`Line::resume`] takes.
    pub(crate) fn suspend(&mut self, around: Around) -> Window {
        let window = Window {
            start: self.pieces.len(),
            captures: self.captures.len(),
            holds: around == Around::Line && self.window.holds_addresses(),
            ..Window::default()
        };
        mem::replace(&mut self.window, window)
    }

    /// Drops what was written since [`Line::suspend`] gave `window`, and goes on with the output it set aside.
    pub(crate) fn resume(&mut self, window: Window) {
        self.pieces.truncate(self.window.start);
        self.captures.truncate(self.window.captures);
        self.window = window;
    }

    /// Where the output stands before a library function writes to it, for [`Line::go_back`].
    pub(crate) const fn mark(&self) -> LineMark {
        LineMark {
            pieces: self.pieces.len(),
            captures: self.captures.len(),
            window: self.window,
        }
    }

    /// Drops what was written since [`Line::mark`] gave `mark`, and lets the output stand as it stood then.
    pub(crate) fn go_back(&mut self, mark: LineMark) {
        self.pieces.truncate(mark.pieces);
        self.captures.truncate(mark.captures);
        self.window = mark.window;
    }

    /// Forgets the addresses that are held, as a call from outside the VM does with those of its own instructions.
    pub(crate) fn forget_addresses(&mut self) {
        self.held.clear();
    }

    /// Forgets the addresses that are held and those that are kept for the next line, as the story does where its program can no longer say what they name.
    pub(crate) fn forget_all_addresses(&mut self) {
        self.held.clear();
        if let Some(carried) = &mut self.carried {
            carried.addresses.clear();
        }
    }

    /// Joins the line before this one, where that line allows it or is still open, and says whether it did.
    pub(crate) const fn join(&mut self) -> bool {
        let window = &mut self.window;
        if window.joinable {
            window.joined |= window.waits;
            window.joinable = false;
            window.waits = false;
            true
        } else {
            window.written && !window.ended && !window.waits
        }
    }

    /// What the line shows, as a run hands it to its caller: nothing is then written to the line, and it holds none of what it held.
    ///
    /// # Errors
    ///
    /// Those of [`Line::beat`].
    pub(crate) fn take(&mut self, heap: &Heap, reading: Reading) -> Result<Beat, NoMemory> {
        let beat = self.beat(heap, reading);
        self.empty();
        beat
    }

    /// Drops what the line shows, where nobody is handed it, and leaves the line as [`Line::take`] does.
    pub(super) fn pass(&mut self) {
        self.empty();
    }

    /// What the line shows.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the text of the line or of a tag.
    pub(super) fn beat(&self, heap: &Heap, reading: Reading) -> Result<Beat, NoMemory> {
        let mut shown = Vec::new();
        let mut display = Vec::new();
        let mut tags = Vec::new();
        let mut open: Option<Buffer> = None;
        for piece in self.written() {
            match (piece, &mut open) {
                (Piece::TagOpen, _) => {
                    if let Some(before) = open.replace(Buffer::default()) {
                        tags.extend(reading.tag(&before)?);
                    }
                }
                (Piece::TagClose, _) => {
                    if let Some(text) = open.take() {
                        tags.extend(reading.tag(&text)?);
                    }
                }
                (Piece::Text { string, .. }, Some(text)) => {
                    text.add(heap.string(*string).unwrap_or_default())?;
                }
                (Piece::Tag(string), None) => {
                    let text = heap.string(*string).unwrap_or_default();
                    if !text.is_empty() {
                        tags.push(joined(&[text])?);
                    }
                }
                (_, Some(_)) => {}
                (Piece::Table(table), None) => {
                    display.push(heap.copy_out(Value::Table(*table)));
                    shown.push(piece);
                }
                (_, None) => shown.push(piece),
            }
        }
        if let Some(text) = open {
            tags.extend(reading.tag(&text)?);
        }
        Ok(Beat {
            parts: reading.clean(parts_of(shown.into_iter(), heap)?)?,
            tags,
            display,
        })
    }
}

impl Digest for Line {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        let Window {
            start,
            captures,
            ended,
            written,
            waits,
            joinable,
            cut,
            joined: _,
            holds,
        } = self.window;
        to.list(self.pieces.iter(), |to, piece| piece.digest(to));
        to.list(self.captures.iter(), |to, capture| to.count(*capture));
        to.count(start);
        to.count(captures);
        for flag in [ended, written, waits, joinable, holds] {
            to.flag(flag);
        }
        to.option(cut, Digester::count);
        to.option(self.carried.as_ref(), |to, carried| {
            to.list(carried.pieces.iter(), |to, piece| piece.digest(to));
            to.flag(carried.waits);
            to.list(carried.addresses.iter(), |to, address| to.address(*address));
        });
        to.list(self.held.iter(), |to, address| to.address(*address));
    }
}

impl Trace for Line {
    fn trace(&self, marker: &mut Marker<'_>) {
        let carried = self.carried.iter().flat_map(|carried| &carried.pieces);
        for piece in self.pieces.iter().chain(carried) {
            piece.trace(marker);
        }
    }
}

impl Story {
    /// `Text`: writes a string of the program.
    pub(super) fn write_string(&mut self, string: StringIndex) -> Result<(), Fault> {
        let string = self.strings.get(string.get()).copied();
        Ok(self.put_text(string.ok_or(VmAbort::Unlinked)?)?)
    }

    /// `Newline`: writes a line end, where the line has one to write.
    pub(super) fn write_line_end(&mut self) {
        let line_end = self.heap.intern(LINE_END);
        if !self.put_captured(line_end, TextKind::LineEnd) {
            self.put_piece_of_text(line_end, TextKind::LineEnd);
        }
    }

    /// `Out`: pops a value and writes what it reads as. No value at all writes nothing, story text is written as its parts, and any other value shows as it is written, whatever its text holds.
    pub(super) fn write_value(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let value = self.pop_one()?;
        if matches!(value, Value::Void) {
            return Ok(());
        }
        if let Value::Text(text) = self.plain(value) {
            self.put(Piece::Story(text));
            return Ok(());
        }
        let text = self.text_of(host, value)?;
        if self.line.capture().is_some() {
            self.put_text(text)?;
        } else {
            self.put(Piece::ValueOpen);
            self.put_text(text)?;
            self.put(Piece::ValueClose);
        }
        Ok(())
    }

    /// `BeginTag`: opens a tag of the beat, whose text is what is written until it closes.
    pub(super) fn open_tag(&mut self) {
        self.put(Piece::TagOpen);
    }

    /// `EndTag`: closes the open tag of the beat. In a capture the tag is a choice's: it is taken out of what the capture took and pushed, for the choice to take from beneath its text.
    pub(super) fn close_tag(&mut self) -> Result<(), Fault> {
        if self.line.capture().is_none() {
            self.put(Piece::TagClose);
            return Ok(());
        }
        let open = self.line.open_tag().ok_or(VmAbort::Misplaced)?;
        let pieces = self.line.split_off(open);
        self.line.recount();
        let written = pieces.iter().filter_map(|piece| match piece {
            Piece::Text { string, .. } => self.heap.string(*string),
            Piece::Story(_)
            | Piece::Table(_)
            | Piece::Part(_)
            | Piece::ValueOpen
            | Piece::ValueClose
            | Piece::DirectiveOpen(_)
            | Piece::DirectiveClose
            | Piece::TagOpen
            | Piece::TagClose
            | Piece::Tag(_)
            | Piece::Capture => None,
        });
        let mut text = Buffer::default();
        for written in written {
            text.add(written)?;
        }
        let text = self.reading.tag_text(&text)?;
        let text = self.heap.try_intern(&text)?;
        self.stack.push(Value::Tag(text));
        Ok(())
    }

    /// `Tag`: writes a whole tag of the beat.
    pub(super) fn write_whole_tag(&mut self, string: StringIndex) -> Result<(), Fault> {
        let string = self.strings.get(string.get()).copied();
        self.put(Piece::Tag(string.ok_or(VmAbort::Unlinked)?));
        Ok(())
    }

    /// `Run`: writes a mark among the parts of the line.
    pub(super) fn write_mark(&mut self, mark: Mark) -> Result<(), Fault> {
        let linked = &self.linked;
        let piece = match mark {
            Mark::Tag(tag) => linked
                .tag(tag)
                .map(|tag| Piece::Part(StoryPart::Tag { tag })),
            Mark::Directive(directive) => {
                let directive = linked.directive(directive);
                directive.map(|directive| Piece::Part(StoryPart::Directive { directive }))
            }
            Mark::Raw(string) => {
                let text = self.program.strings().get(string);
                text.map(|text| Piece::Part(StoryPart::Raw { text: text.into() }))
            }
            Mark::ValueOpen => Some(Piece::ValueOpen),
            Mark::ValueClose => Some(Piece::ValueClose),
            Mark::DirectiveOpen(directive) => linked.directive(directive).map(Piece::DirectiveOpen),
            Mark::DirectiveClose => Some(Piece::DirectiveClose),
        };
        self.put(piece.ok_or(VmAbort::Unlinked)?);
        Ok(())
    }

    /// `BeginString`: opens a capture.
    pub(super) fn begin_capture(&mut self) {
        self.put(Piece::Capture);
    }

    /// `EndString`: closes the innermost open capture and pushes what it took, as a string or as story text. A whole tag of the beat that it took is written to what stands around the capture.
    pub(super) fn end_capture(&mut self, form: CaptureForm) -> Result<(), Fault> {
        let at = self.line.capture().ok_or(VmAbort::Misplaced)?;
        self.line.captures.pop();
        let pieces = self.line.split_off(at);
        self.line.recount();
        let is_tag = |piece: &&Piece| matches!(piece, Piece::Tag(_));
        let (value, tags): (Value, Vec<Piece>) = match form {
            CaptureForm::String => {
                let text = text_of(&pieces, &self.heap)?;
                let tags = outside_directives(&pieces).filter(is_tag);
                (
                    Value::String(self.heap.try_intern(&text)?),
                    tags.cloned().collect(),
                )
            }
            CaptureForm::StoryText => {
                let parts = parts_of(pieces.iter(), &self.heap)?;
                let tags = pieces.iter().filter(is_tag);
                (
                    Value::Text(self.heap.try_new_text(parts)?),
                    tags.cloned().collect(),
                )
            }
        };
        for tag in tags {
            self.put(tag);
        }
        self.stack.push(value);
        Ok(())
    }

    /// Writes `text` to the line, or to the innermost open capture. On the line, the line ends that `text` begins with are one line end, and so are those it ends with, whatever blank text stands among them, and a line end that the line has no use for is dropped.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for a piece of the text.
    pub(super) fn put_text(&mut self, text: StringId) -> Result<(), NoMemory> {
        let bytes = self.heap.string(text).unwrap_or_default();
        let kind = TextKind::of(bytes);
        if self.put_captured(text, kind) {
            return Ok(());
        }
        let bytes = self.heap.string(text).unwrap_or_default();
        let is_space = |byte: &u8| matches!(byte, b' ' | b'\t' | b'\n');
        if !bytes.iter().all(is_space) {
            self.line.note_shown();
        }
        let Some(split) = split_line_ends(bytes) else {
            self.put_piece_of_text(text, kind);
            return Ok(());
        };
        let split = split.into_iter().map(|piece| joined(&[piece]));
        for piece in split.collect::<Result<Vec<_>, _>>()? {
            let kind = TextKind::of(&piece);
            let string = self.heap.try_intern(&piece)?;
            self.put_piece_of_text(string, kind);
        }
        Ok(())
    }

    /// Writes `text`, which is of the kind `kind`, to the innermost open capture, and says whether one is open.
    fn put_captured(&mut self, text: StringId, kind: TextKind) -> bool {
        let Some(capture) = self.line.capture() else {
            return false;
        };
        if self.writes_inside(capture) {
            match kind {
                TextKind::LineEnd => return true,
                TextKind::Blank => {}
                TextKind::Shown => self.frames.mark_shown(),
            }
        }
        self.line.push(Piece::Text { string: text, kind });
        true
    }

    /// Whether the running function was called while the capture that begins at `capture` was open, and has shown nothing in it yet.
    fn writes_inside(&self, capture: usize) -> bool {
        let start = self.frames.output_start();
        start.is_some_and(|start| start > capture)
    }

    /// Writes one piece of text to the line, outside any capture. A line end is dropped where the running function has shown nothing yet, where the line has ended, and where nothing is written to it.
    fn put_piece_of_text(&mut self, string: StringId, kind: TextKind) {
        match kind {
            TextKind::LineEnd => {
                let window = &self.line.window;
                let unshown = self.frames.output_start().is_some();
                if unshown || window.ended || !window.written {
                    return;
                }
            }
            TextKind::Blank => {}
            TextKind::Shown => self.frames.mark_shown(),
        }
        self.line.push(Piece::Text { string, kind });
    }

    /// Writes a piece that is no text to the line, or to the innermost open capture.
    fn put(&mut self, piece: Piece) {
        let capture = self.line.capture();
        if capture.is_none() && piece.shows() {
            self.line.note_shown();
        }
        let shown = if let Piece::Table(table) = piece {
            table_shows(table, &self.heap)
        } else {
            let inside = capture.is_none_or(|capture| self.writes_inside(capture));
            piece.is_mark() && inside
        };
        if shown {
            self.frames.mark_shown();
        }
        if matches!(piece, Piece::Capture) {
            let at = self.line.length();
            self.line.captures.push(at);
        }
        self.line.push(piece);
    }

    /// Drops the blank text and the line ends that a function which is returning wrote after what it shows. `start` is where the function began to write, or `None` once it has shown something.
    pub(super) fn trim_output(&mut self, start: Option<usize>) {
        let start = start.unwrap_or(0);
        let mut trimmed = false;
        for at in (start..self.line.length()).rev() {
            let Some(piece) = self.line.written().get(at) else {
                break;
            };
            if let Piece::Text { kind, .. } = piece {
                if *kind == TextKind::Shown {
                    break;
                }
                self.line.remove(at);
                trimmed = true;
            } else if piece.is_written() {
                break;
            }
        }
        if trimmed {
            self.line.recount();
        }
    }

    /// Writes `table` as a display table: it is shown with the line's beat, and its `text` is the line's text. Where `text` is a string, the beat shows a copy of the table whose `text` is story text that shows the string as it is written.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for that story text. Nothing is then written.
    pub(crate) fn show(&mut self, table: TableId) -> Result<(), NoMemory> {
        self.note_fields(table);
        let key = self.heap.find(TEXT).map(Value::String);
        let held = key.and_then(|key| Some((key, self.heap.table(table)?.get(key))));
        let mut shown = table;
        if let Some((key, Value::String(text))) = held {
            let mut parts = Vec::new();
            append_value(&mut parts, self.heap.string(text).unwrap_or_default())?;
            let parts = Value::Text(self.heap.try_new_text(parts)?);
            let copy = self.heap.table(table).map(Table::detached);
            if let Some(mut copy) = copy
                && copy.set(key, parts).is_ok()
            {
                shown = self.heap.new_table(copy);
            }
        }
        self.put(Piece::Table(shown));
        Ok(())
    }

    /// Whether a capture is open.
    pub(crate) fn is_capturing(&self) -> bool {
        self.line.capture().is_some()
    }

    /// Writes the string or the story text `text`.
    ///
    /// # Errors
    ///
    /// Those of [`Story::put_text`].
    pub(crate) fn write_shown(&mut self, text: Value) -> Result<(), NoMemory> {
        if let Value::Text(text) = text {
            self.put(Piece::Story(text));
        } else if let Value::String(text) = text {
            self.put_text(text)?;
        }
        Ok(())
    }

    /// Writes a tag of the beat whose text is `text`.
    ///
    /// # Errors
    ///
    /// Those of [`Story::put_text`].
    pub(crate) fn show_tag(&mut self, text: StringId) -> Result<(), NoMemory> {
        self.put(Piece::TagOpen);
        self.put_text(text)?;
        self.put(Piece::TagClose);
        Ok(())
    }

    /// Ends the line as `end` says.
    pub(crate) fn end_line(&mut self, end: LineEnd) {
        match end {
            LineEnd::Written => self.write_line_end(),
            LineEnd::Extended => {
                self.write_line_end();
                self.line.window.joinable = true;
            }
            LineEnd::Offered => {
                self.line.window.waits = true;
                self.line.window.joinable = true;
            }
            LineEnd::Held => self.line.window.waits = true,
        }
    }

    /// What a line the script prints now is given beside its text: the instruction that is executing, and the warnings raised since the last line, which no later line is given.
    pub(crate) fn logged(&mut self) -> (Option<Address>, Vec<Diagnostic>) {
        (self.running, mem::take(&mut self.unlogged))
    }

    /// Raises a warning at the instruction that is executing. The operation that runs the story returns it among its diagnostics, and the story goes on. A byte of `message` that is no part of UTF-8 reads as U+FFFD.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the warning. The story then raises none.
    pub(crate) fn warn(&mut self, message: &[u8]) -> Result<(), NoMemory> {
        let logged = readable(message)?;
        let message = readable(message)?;
        let warning = Diagnostic {
            severity: Severity::Warning,
            message,
            address: self.running,
        };
        self.unlogged.push(Diagnostic {
            message: logged,
            ..warning
        });
        if let Some(warning) = self.warn_in_declaration(warning) {
            self.warnings.push(warning);
        }
        Ok(())
    }

    /// Ends the line where output that shows came after an end that waited, and keeps that output for the next line. A function that began to write after that point then began in the next line.
    pub(super) fn carry_line(&mut self) {
        let line_end = self.heap.intern(LINE_END);
        if let Some(cut) = self.line.carry(line_end) {
            self.frames.move_output(cut);
        }
    }

    /// Begins the next line, whose first addresses are those that were held with what the line before it kept for it.
    pub(super) fn begin_line(&mut self) {
        let addresses = self.line.begin();
        self.note_beat_addresses(addresses);
    }

    /// Adds `addresses` to those of the beat, where the run records them.
    fn note_beat_addresses(&mut self, addresses: Vec<Address>) {
        if let Some(log) = &mut self.beat_addresses {
            log.extend(addresses);
        }
    }

    /// Notes that the instruction at `address` runs: as one of the beat, or among those held until it is known which beat they belong to.
    pub(super) fn note_address(&mut self, address: Address) {
        self.line.window.joined = false;
        if self.line.window.holds_addresses() {
            self.line.held.push(address);
        } else if let Some(log) = &mut self.beat_addresses {
            log.push(address);
        }
    }

    /// Adds the held addresses to those of the beat once the instruction that has run settled that they belong to it: it joined the line whose end waited, or no end waits any longer.
    pub(super) fn settle_addresses(&mut self) {
        let window = &self.line.window;
        let settled = window.cut.is_none() && !window.holds && (window.joined || !window.waits);
        if settled && !self.line.held.is_empty() {
            self.release_addresses();
        }
    }

    /// Adds every held address to those of the beat, as the end of a line and of the story do.
    pub(super) fn release_addresses(&mut self) {
        let held = mem::take(&mut self.line.held);
        self.note_beat_addresses(held);
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, LineMark, Packed, Statement};
    use spark_program::{Address, CaptureForm, ChunkId};

    use super::{Beat, LineEnd};
    use crate::error::{CallError, Diagnostic, Severity};
    use crate::fixture::{self, Silent, text as string};
    use crate::heap::Table;
    use crate::native::{Builtin, NativeContext, NativeFault};
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, Value};
    use crate::vm::{Ending, RunOptions, RunResult, StartTarget, Stop, Vm, VmOptions};

    fn shows(context: &mut NativeContext<'_>, end: Option<LineEnd>) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.show(table)?;
        }
        if let Some(end) = end {
            context.end_line(end);
        }
        Ok(0)
    }

    fn line(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        shows(context, Some(LineEnd::Written))
    }

    fn open(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        shows(context, None)
    }

    fn offered(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        shows(context, Some(LineEnd::Offered))
    }

    fn held(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        shows(context, Some(LineEnd::Held))
    }

    fn extended(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        shows(context, Some(LineEnd::Extended))
    }

    /// Shows a line that says it joins the one before it, and warns where it does not.
    fn joining(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if !context.join_line() {
            context.warn(b"joins none")?;
        }
        line(context)
    }

    fn tagged(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.show_tag(context.value(0))?;
        Ok(0)
    }

    fn fails(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        Err(context.error("no"))
    }

    fn vm_as(packed: &Packed, options: VmOptions) -> Vm<Silent> {
        let mut library = fixture::library();
        library.define("line", Builtin::new(line));
        library.define("open", Builtin::new(open));
        library.define("offered", Builtin::new(offered));
        library.define("held", Builtin::new(held));
        library.define("extended", Builtin::new(extended));
        library.define("joining", Builtin::new(joining));
        library.define("tagged", Builtin::new(tagged));
        library.define("fails", Builtin::new(fails));
        let program = spark_program::Program::from_bytes(&packed.pack()).unwrap();
        let (program, library) = (
            alloc::sync::Arc::new(program),
            alloc::sync::Arc::new(library),
        );
        Vm::new(program, library, Silent::default(), options)
            .unwrap()
            .0
    }

    fn vm(packed: &Packed) -> Vm<Silent> {
        vm_as(packed, VmOptions::default())
    }

    /// The code that gives the library function `function` a display table whose text is `text`.
    fn shown(function: &str, text: &str) -> Vec<Code> {
        Vec::from([
            Code::str("text"),
            Code::StoryText(text.into()),
            Code::MakeTable { pairs: 1 },
            Code::run_std(function, 1),
        ])
    }

    /// A story of one scene, whose code is `code` and then a `Done`.
    fn scene(code: &[Vec<Code>]) -> Packed {
        let mut code = code.concat();
        code.push(Code::Done);
        Packed::of_scene(&code)
    }

    fn text(text: &str) -> StoryPart {
        StoryPart::Text {
            text: text.as_bytes().into(),
        }
    }

    fn run(vm: &mut Vm<Silent>) -> RunResult {
        vm.run(&RunOptions::default())
    }

    /// The options of a run that lists the addresses of its beat.
    fn recording() -> RunOptions<'static> {
        RunOptions {
            record_beat_addresses: true,
            ..RunOptions::default()
        }
    }

    fn beat(stop: Stop) -> Beat {
        let Stop::Beat { beat } = stop else {
            panic!("{stop:?}");
        };
        beat
    }

    /// The text of each beat of `packed`'s story, up to its end, and the text of what it left at its end.
    fn beats(packed: &Packed) -> (Vec<String>, Option<String>) {
        beats_of(&mut vm(packed))
    }

    fn beats_of(vm: &mut Vm<Silent>) -> (Vec<String>, Option<String>) {
        let text = |beat: &Beat| {
            let texts = beat.parts.iter().map(|part| {
                let StoryPart::Text { text } = part else {
                    panic!("{part:?}");
                };
                String::from_utf8(text.to_vec()).unwrap()
            });
            texts.collect::<String>()
        };
        let mut beats = Vec::new();
        loop {
            let ran = run(vm);
            let is_error = |raised: &&Diagnostic| raised.severity == Severity::Error;
            assert_eq!(ran.diagnostics.iter().find(is_error), None);
            match ran.stop {
                Stop::Beat { beat } => beats.push(text(&beat)),
                Stop::Ended { last, .. } => return (beats, last.as_ref().map(text)),
                other @ (Stop::Choices { .. }
                | Stop::Chose { .. }
                | Stop::StepLimit
                | Stop::DepthLimit
                | Stop::Decision { .. }
                | Stop::Left { .. }) => {
                    panic!("{other:?}")
                }
            }
        }
    }

    fn played(code: &[Vec<Code>]) -> (Vec<String>, Option<String>) {
        beats(&scene(code))
    }

    fn whole(beats: &[&str]) -> (Vec<String>, Option<String>) {
        (beats.iter().copied().map(Into::into).collect(), None)
    }

    fn left(beats: &[&str], last: &str) -> (Vec<String>, Option<String>) {
        (whole(beats).0, Some(last.into()))
    }

    fn put(text: &str) -> Vec<Code> {
        Vec::from([Code::text(text)])
    }

    const NEWLINE: [Code; 1] = [Code::Newline];

    fn newline() -> Vec<Code> {
        NEWLINE.to_vec()
    }

    #[test]
    fn a_display_table_shows_its_text_and_its_line_ends() {
        let mut vm = vm(&scene(&[shown("line", "Hello world.")]));

        let shown = beat(run(&mut vm).stop);

        assert_eq!(shown.parts, [text("Hello world.\n")]);
        assert_eq!(shown.tags, []);
        let parts = SurfaceValue::List(Vec::from([text("Hello world.").plain()]));
        let table = SurfaceValue::Map(Vec::from([(b"text"[..].into(), parts)]));
        assert_eq!(shown.display, [table]);
        assert!(matches!(run(&mut vm).stop, Stop::Ended { last: None, .. }));
    }

    #[test]
    fn a_table_with_no_text_makes_a_line_that_shows_the_table_and_a_line_end() {
        let table = [
            Code::str("image"),
            Code::str("park"),
            Code::MakeTable { pairs: 1 },
            Code::run_std("line", 1),
        ];
        let mut vm = vm(&scene(&[table.to_vec()]));

        let shown = beat(run(&mut vm).stop);

        assert_eq!(shown.parts, [text("\n")]);
        let table = SurfaceValue::Map(Vec::from([(b"image"[..].into(), string("park"))]));
        assert_eq!(shown.display, [table]);
    }

    #[test]
    fn a_table_whose_text_is_a_string_is_shown_as_it_is_with_story_text_and_stays_as_the_script_made_it()
     {
        let mut code = Vec::from([
            Code::str("text"),
            Code::str(r"a\*b"),
            Code::MakeTable { pairs: 1 },
            Code::set("shown"),
            Code::get("shown"),
            Code::run_std("open", 1),
            Code::get("shown"),
            Code::str("later"),
            Code::True,
            Code::StoreIndex,
        ]);
        code.push(Code::Newline);
        let mut vm = vm(&scene(&[code]));

        let shown = beat(run(&mut vm).stop);

        assert_eq!(shown.parts, [text("a\\*b\n")]);
        let parts = SurfaceValue::List(Vec::from([text(r"a\\*b").plain()]));
        let table = SurfaceValue::Map(Vec::from([(b"text"[..].into(), parts)]));
        assert_eq!(shown.display, [table]);
        assert_eq!(
            vm.global("shown"),
            Ok(SurfaceValue::Map(Vec::from([
                (b"text"[..].into(), string(r"a\*b")),
                (b"later"[..].into(), SurfaceValue::Bool(true)),
            ])))
        );
    }

    #[test]
    fn a_line_end_is_written_once_and_only_after_something_else() {
        assert_eq!(played(&[newline(), put("\n"), put("a")]), left(&[], "a"));
        assert_eq!(played(&[put("a"), newline(), newline()]), whole(&["a\n"]));
        assert_eq!(
            played(&[put("\n a \n\n "), put("b"), newline()]),
            whole(&["a\n", "b\n"])
        );
        assert_eq!(played(&[put(" \t"), newline()]), whole(&["\n"]));
        assert_eq!(played(&[put("a\nb"), newline()]), whole(&["a\nb\n"]));
    }

    #[test]
    fn a_line_joins_the_one_before_it_where_that_one_offered_its_end_or_is_open() {
        assert_eq!(
            played(&[shown("offered", "a "), shown("joining", "b")]),
            whole(&["a b\n"])
        );
        assert_eq!(
            played(&[shown("open", "a "), shown("joining", "b")]),
            whole(&["a b\n"])
        );
        assert_eq!(
            played(&[shown("offered", "a "), put(" \n"), shown("joining", "b")]),
            whole(&["a\n", "b\n"]),
            "a line end the story writes itself is written"
        );
        assert_eq!(played(&[shown("offered", "a")]), left(&[], "a"));
    }

    #[test]
    fn a_line_end_that_waits_stands_before_the_output_that_does_not_join_it() {
        for function in ["offered", "held"] {
            assert_eq!(
                played(&[shown(function, "a"), shown("line", "b"), shown("line", "c")]),
                whole(&["a\n", "b\n", "c\n"]),
                "{function}"
            );
            assert_eq!(
                played(&[shown(function, "a"), put("b")]),
                left(&["a\n"], "b"),
                "{function}"
            );
        }
        assert_eq!(
            played(&[
                shown("offered", "a"),
                shown("offered", "b"),
                shown("joining", "c")
            ]),
            whole(&["a\n", "bc\n"])
        );
    }

    #[test]
    fn a_run_that_begins_with_a_whole_line_kept_for_it_executes_nothing() {
        let mut vm = vm(&scene(&[shown("offered", "a"), shown("line", "b")]));

        let first = run(&mut vm);
        let second = run(&mut vm);

        assert_eq!(first.steps, 8);
        assert_eq!(second.steps, 0);
        assert_eq!(beat(second.stop).parts, [text("b\n")]);
        assert_eq!(first.standing.at, second.standing.at);
    }

    /// What a run said of a line that joins the one before it, and what it warned of.
    fn joined_after(before: &[Vec<Code>]) -> (Vec<String>, Vec<String>) {
        let mut code = before.to_vec();
        code.push(shown("joining", "z"));
        let mut vm = vm(&scene(&code));
        let mut warned = Vec::new();
        let mut shown = Vec::new();
        loop {
            let ran = run(&mut vm);
            for diagnostic in ran.diagnostics {
                assert_eq!(diagnostic.severity, Severity::Warning);
                warned.push(diagnostic.message);
            }
            match ran.stop {
                Stop::Beat { beat } => {
                    let [StoryPart::Text { text }] = &beat.parts[..] else {
                        panic!("{beat:?}")
                    };
                    shown.push(String::from_utf8(text.to_vec()).unwrap());
                }
                Stop::Ended { .. } => return (shown, warned),
                other @ (Stop::Choices { .. }
                | Stop::Chose { .. }
                | Stop::StepLimit
                | Stop::DepthLimit
                | Stop::Decision { .. }
                | Stop::Left { .. }) => {
                    panic!("{other:?}")
                }
            }
        }
    }

    #[test]
    fn a_line_is_warned_that_it_joins_none_unless_the_one_before_it_lets_it() {
        let shows = |beats: &[&str], warned: &[&str]| {
            let texts = |texts: &[&str]| texts.iter().copied().map(Into::into).collect();
            (texts(beats), texts(warned))
        };
        let refused = ["joins none"];

        assert_eq!(joined_after(&[]), shows(&["z\n"], &refused));
        assert_eq!(
            joined_after(&[shown("line", "a")]),
            shows(&["a\n", "z\n"], &refused)
        );
        assert_eq!(
            joined_after(&[shown("held", "a")]),
            shows(&["a\n", "z\n"], &refused)
        );
        assert_eq!(
            joined_after(&[shown("extended", "a")]),
            shows(&["a\n", "z\n"], &[])
        );
        assert_eq!(
            joined_after(&[shown("extended", "a"), shown("line", "b")]),
            shows(&["a\n", "b\n", "z\n"], &refused)
        );
        assert_eq!(
            joined_after(&[shown("offered", "a")]),
            shows(&["az\n"], &[])
        );
    }

    /// The indexes, in the scene's one statement, of the addresses that each run of `packed`'s story gives its beat.
    fn addresses(packed: &Packed) -> Vec<Vec<u32>> {
        let mut vm = vm(packed);
        let options = recording();
        let mut runs = Vec::new();
        loop {
            let ran = vm.run(&options);
            let listed = ran.beat_addresses.iter().map(|address| {
                assert_eq!(address.chunk(), ChunkId::new(1));
                address.offset() / 2
            });
            runs.push(listed.collect());
            if matches!(ran.stop, Stop::Ended { .. }) {
                return runs;
            }
        }
    }

    #[test]
    fn a_beat_lists_the_instructions_that_belong_to_it() {
        let plain = scene(&[shown("line", "a"), shown("line", "b")]);
        let aside = Vec::from([Code::Int(1), Code::set("x")]);
        let joined = scene(&[shown("offered", "a"), aside.clone(), shown("joining", "b")]);
        let apart = scene(&[shown("offered", "a"), aside.clone(), shown("line", "b")]);
        let waiting = scene(&[shown("offered", "a"), aside]);
        let range = |from: u32, to: u32| (from..to).collect::<Vec<_>>();

        assert_eq!(addresses(&plain), [range(0, 4), range(4, 8), range(8, 9)]);
        assert_eq!(addresses(&joined), [range(0, 10), range(10, 11)]);
        assert_eq!(
            addresses(&apart),
            [range(0, 4), range(4, 10), range(10, 11)],
            "what ran while the end waited belongs to the line that ended the wait"
        );
        assert_eq!(addresses(&waiting), [range(0, 7)]);
    }

    #[test]
    fn a_run_lists_no_address_unless_it_is_asked_to() {
        let mut vm = vm(&scene(&[shown("offered", "a"), shown("line", "b")]));

        let first = run(&mut vm);
        let options = recording();
        let second = vm.run(&options);

        assert_eq!(first.beat_addresses, []);
        let held = (4..8).map(|index| Address::new(ChunkId::new(1), index * 2));
        assert_eq!(second.beat_addresses, held.collect::<Vec<_>>());
    }

    #[test]
    fn a_function_the_vm_waits_for_holds_its_addresses_with_the_instruction_that_waits() {
        let aside = [Code::get("inside"), Code::call_std("pcall", 1), Code::Pop];
        let mut code = [shown("offered", "a"), aside.to_vec(), shown("line", "b")].concat();
        code.push(Code::Done);
        let mut packed = Packed::of_scene(&code);
        packed.function(Function::named("inside").body(&shown("offered", "c")));
        let mut vm = vm(&packed);
        let options = recording();

        let first = vm.run(&options);
        let second = vm.run(&options);

        let scene = vm.program().beginning().unwrap();
        let scene = vm.program().sequence(scene).unwrap().chunks()[0].id();
        let own = |ran: &RunResult| {
            let addresses = ran.beat_addresses.iter();
            addresses.filter(|address| address.chunk() == scene).count()
        };
        assert_eq!((first.beat_addresses.len(), own(&first)), (4, 4));
        assert_eq!(own(&second), 7);
        assert!(second.beat_addresses.len() > 7);
    }

    #[test]
    fn a_beat_s_tags_are_read_as_its_text_is_and_no_part_of_it() {
        let tag = |text: &str| Vec::from([Code::str(text), Code::run_std("tagged", 1)]);
        let written = Vec::from([
            Code::BeginTag,
            Code::text(" the "),
            Code::BeginTag,
            Code::text("park"),
            Code::EndTag,
            Code::Tag(r"\*  whole".into()),
            Code::Tag(String::new()),
            Code::BeginTag,
            Code::EndTag,
        ]);
        let mut vm = vm(&scene(&[
            tag(r"a  \* b"),
            tag("  "),
            tag(""),
            written,
            shown("line", "Hi."),
        ]));

        let shown = beat(run(&mut vm).stop);

        assert_eq!(shown.parts, [text("Hi.\n")]);
        let tags: Vec<&[u8]> = shown.tags.iter().map(|tag| &**tag).collect();
        assert_eq!(tags, [&b"a * b"[..], b"", b"the", b"park", br"\*  whole"]);
    }

    #[test]
    fn a_beat_of_tags_alone_is_what_a_story_leaves_at_its_end() {
        let mut vm = vm(&scene(&[Vec::from([Code::Tag("end".into())])]));

        let Stop::Ended { last, .. } = run(&mut vm).stop else {
            panic!("the story has one run")
        };

        assert_eq!(last.unwrap().tags, [b"end"[..].into()]);
    }

    #[test]
    fn a_line_prints_a_value_as_it_is_written_story_text_as_its_parts_and_no_value_as_nothing() {
        let printed = |value: Code| {
            let code = Vec::from([value, Code::Out, Code::Newline]);
            played(&[put("="), code])
        };

        assert_eq!(printed(Code::Num(0.5)), whole(&["=0.5\n"]));
        assert_eq!(printed(Code::Num(f64::INFINITY)), whole(&["=inf\n"]));
        assert_eq!(printed(Code::str(r"\*")), whole(&["=\\*\n"]));
        assert_eq!(printed(Code::StoryText(br"\*".to_vec())), whole(&["=*\n"]));
        assert_eq!(printed(Code::Nil), whole(&["=nil\n"]));
        assert_eq!(printed(Code::Void), whole(&["=\n"]));
    }

    #[test]
    fn a_function_that_returned_no_value_prints_nothing_and_one_that_returned_an_empty_varargs_nil()
    {
        let mut packed = scene(&[
            put("a"),
            Vec::from([Code::call("nothing", 0), Code::Out, Code::Newline]),
            put("b"),
            Vec::from([Code::call("pass", 0), Code::Out, Code::Newline]),
        ]);
        packed
            .function(Function::named("nothing").body(&[]))
            .function(
                Function::named("pass")
                    .variadic()
                    .body(&[Code::get("__varargs$"), Code::Return]),
            );

        assert_eq!(beats(&packed), whole(&["a\n", "bnil\n"]));
    }

    /// The code that leaves what `code` writes on the stack, as `form`.
    fn captured(code: &[Code], form: CaptureForm) -> Vec<Code> {
        [&[Code::BeginString][..], code, &[Code::EndString(form)]].concat()
    }

    /// What `code` leaves on the stack in a function of a program that holds `functions` too.
    fn left_by(functions: &[Function], code: &[Code]) -> SurfaceValue {
        let mut story = fixture::story(functions);
        let mut code = code.to_vec();
        code.push(Code::Return);
        story.function(Function::named("main").body(&code));
        let mut values = vm(&story).call("main", &[]).unwrap().values;
        assert_eq!(values.len(), 1);
        values.remove(0)
    }

    #[test]
    fn a_capture_takes_what_is_written_until_it_closes_and_captures_nest() {
        let inner = captured(&[Code::text("in"), Code::Newline], CaptureForm::String);
        let code = [
            &[Code::text(" a "), Code::Newline][..],
            &inner,
            &[Code::Out, Code::text("z\n\n")],
        ]
        .concat();

        assert_eq!(
            left_by(&[], &captured(&code, CaptureForm::String)),
            string(" a \nin\nz\n\n")
        );
        let tag = LineMark::Tag(r#"{"name":"b"}"#.into());
        let marked = [
            Code::text("a"),
            Code::Run(tag),
            Code::Run(LineMark::Raw(r"\*".into())),
            Code::Run(LineMark::ValueOpen),
            Code::text(r"\"),
            Code::Run(LineMark::ValueClose),
        ];
        assert_eq!(
            left_by(&[], &captured(&marked, CaptureForm::String)),
            string(r"a\*\")
        );
        let SurfaceValue::List(parts) = left_by(&[], &captured(&marked, CaptureForm::StoryText))
        else {
            panic!("story text is a list of its parts")
        };
        let parts: Vec<StoryPart> = parts
            .iter()
            .map(|part| StoryPart::read(part).unwrap())
            .collect();
        assert!(matches!(
            &parts[..],
            [
                StoryPart::Text { .. },
                StoryPart::Tag { .. },
                StoryPart::Raw { .. },
                last
            ] if *last == text(r"\\")
        ));
    }

    #[test]
    fn a_line_does_not_end_while_a_capture_is_open_and_goes_on_as_it_was_after_it() {
        let taken = |form: CaptureForm| {
            let mut code = captured(&[Code::text("x"), Code::Newline], form);
            code.push(Code::Pop);
            code
        };
        for form in [CaptureForm::String, CaptureForm::StoryText] {
            assert_eq!(
                played(&[put("a"), taken(form), newline()]),
                whole(&["a\n"]),
                "{form:?}"
            );
            assert_eq!(
                played(&[shown("offered", "a"), taken(form), shown("joining", "b")]),
                whole(&["ab\n"]),
                "{form:?}"
            );
        }
    }

    #[test]
    fn a_whole_tag_in_a_capture_is_the_beat_s() {
        for form in [CaptureForm::String, CaptureForm::StoryText] {
            let mut code = captured(&[Code::text("x"), Code::Tag("t".into())], form);
            code.push(Code::Pop);
            let mut vm = vm(&scene(&[code, shown("line", "a")]));

            assert_eq!(beat(run(&mut vm).stop).tags, [b"t"[..].into()], "{form:?}");
        }
    }

    #[test]
    fn a_capture_that_no_compiler_writes_ends_the_story_with_an_error() {
        let message = |code: &[Code]| {
            let ran = run(&mut vm(&Packed::of_scene(code)));
            assert!(matches!(
                ran.stop,
                Stop::Ended {
                    ending: Some(Ending::Error),
                    ..
                }
            ));
            ran.diagnostics[0].message.clone()
        };

        assert!(message(&[Code::EndString(CaptureForm::String)]).ends_with("where none is open."));
        assert!(message(&[Code::BeginString, Code::EndTag]).ends_with("where none is open."));
    }

    /// A scene whose one line holds a call of the function `f`, whose body is `body`, between two texts.
    fn around_a_call(body: &[Code]) -> Packed {
        let mut packed = scene(&[
            put("a"),
            Vec::from([Code::call("f", 0), Code::Pop]),
            put("b"),
            newline(),
        ]);
        packed.function(Function::named("f").body(body));
        packed
    }

    #[test]
    fn a_function_s_output_is_trimmed_of_the_line_ends_and_the_blank_text_around_it() {
        let trimmed = |body: &[Code]| beats(&around_a_call(body)).0;

        assert_eq!(trimmed(&[Code::Newline]), ["ab\n"]);
        assert_eq!(
            trimmed(&[
                Code::Newline,
                Code::text("x"),
                Code::text(" "),
                Code::text("\t")
            ]),
            ["axb\n"]
        );
        assert_eq!(
            trimmed(&[Code::text("x"), Code::Newline, Code::text("y")]),
            ["ax\n", "yb\n"]
        );
        let shows = [&shown("open", "x")[..], &[Code::Newline]].concat();
        assert_eq!(trimmed(&shows), ["ax\n", "b\n"]);
        let blank = [&shown("open", " ")[..], &[Code::Newline]].concat();
        assert_eq!(trimmed(&blank), ["a b\n"]);
    }

    #[test]
    fn a_function_called_in_a_capture_is_trimmed_there_and_one_that_opens_a_capture_is_not() {
        let f = Function::named("f").body(&[Code::Newline, Code::text("x"), Code::Newline]);
        let quiet = Function::named("quiet").body(&[Code::Newline]);
        let code = [
            Code::text("a"),
            Code::call("quiet", 0),
            Code::Pop,
            Code::call("f", 0),
            Code::Pop,
            Code::text("b"),
        ];

        assert_eq!(
            left_by(&[f, quiet], &captured(&code, CaptureForm::String)),
            string("axb")
        );
        let keeps = Function::named("keeps").body(
            &[
                &captured(&[Code::Newline, Code::text("x")], CaptureForm::String)[..],
                &[Code::Return],
            ]
            .concat(),
        );
        assert_eq!(left_by(&[keeps], &[Code::call("keeps", 0)]), string("\nx"));
    }

    #[test]
    fn what_a_function_the_vm_waits_for_writes_is_no_part_of_the_line() {
        let calls = |function: &str, argument: &[Code]| {
            let count = 1 + u16::from(!argument.is_empty());
            [
                &[Code::get(function)][..],
                argument,
                &[Code::call_std("pcall", count), Code::Pop],
            ]
            .concat()
        };
        let table = [
            Code::str("text"),
            Code::StoryText(b"x".to_vec()),
            Code::MakeTable { pairs: 1 },
        ];
        let mut packed = scene(&[
            shown("offered", "a"),
            calls("inside", &[]),
            shown("joining", "b"),
            put("c"),
            calls("open", &table),
            newline(),
        ]);
        let writes = [
            shown("line", "x"),
            Vec::from([Code::BeginString, Code::text("y")]),
        ];
        packed.function(Function::named("inside").body(&writes.concat()));

        assert_eq!(beats(&packed), whole(&["ab\n", "cx\n"]));
    }

    #[test]
    fn a_call_from_outside_leaves_the_line_that_is_kept_as_it_is() {
        let mut packed = scene(&[shown("offered", "a"), shown("line", "b")]);
        let body = [
            shown("offered", "x"),
            shown("line", "y"),
            shown("joining", "z"),
        ];
        packed.function(Function::named("outside").body(&body.concat()));
        let mut vm = vm(&packed);
        assert_eq!(beat(run(&mut vm).stop).parts, [text("a\n")]);

        let called = vm.call("outside", &[]).unwrap();
        vm.story.heap.collect(&vm.story.line);

        let warned = called.diagnostics.iter();
        let warned: Vec<_> = warned.map(|raised| raised.message.as_str()).collect();
        assert_eq!(warned, ["joins none"]);
        assert!(called.diagnostics[0].address.is_some());
        let options = recording();
        let next = vm.run(&options);
        assert_eq!(next.beat_addresses.len(), 4);
        assert_eq!(beat(next.stop).parts, [text("b\n")]);
    }

    #[test]
    fn a_line_keeps_what_it_shows_and_what_it_kept_for_the_next_one_from_a_collection() {
        let mut vm = vm(&scene(&[shown("offered", "a"), shown("line", "b")]));
        run(&mut vm);
        let story = &mut vm.story;
        let line = story.heap.new_table(Table::new());
        story.show(line).unwrap();
        let printed = story.heap.new_table(Table::new());

        story.heap.collect(&story.line);

        assert!(story.heap.table(line).is_some());
        assert!(story.heap.table(printed).is_none());
        assert_eq!(story.heap.counts().tables, 2);
    }

    #[test]
    fn an_error_ends_a_story_with_what_it_wrote_and_no_line_end_that_waited() {
        let fails = Vec::from([Code::call_std("fails", 0)]);
        let raises_as_it_shows = |context: &mut NativeContext<'_>| {
            let table = context.new_table(0, 0)?;
            context.show(table)?;
            Err(context.error("no"))
        };
        let ended = |code: &[Vec<Code>]| {
            let mut library = fixture::library();
            library.define("offered", Builtin::new(offered));
            library.define("fails", Builtin::new(self::fails));
            library.define("raises", Builtin::new(raises_as_it_shows));
            let mut vm = fixture::vm_with(&scene(code), library);
            let ran = run(&mut vm);
            assert_eq!(ran.diagnostics.len(), 1);
            let Stop::Ended { ending, last, .. } = ran.stop else {
                panic!("the story did not end");
            };
            assert_eq!(ending, Some(Ending::Error));
            vm.start(&StartTarget::Beginning, None).unwrap();
            assert_eq!(vm.story.line.length(), 0);
            last
        };

        assert_eq!(ended(core::slice::from_ref(&fails)), None);
        let last = ended(&[shown("offered", "a"), fails]).unwrap();
        assert_eq!(last.parts, [text("a")]);
        let raises = Vec::from([Code::call_std("raises", 0)]);
        let last = ended(&[shown("offered", "a"), raises]).unwrap();
        assert_eq!(
            (last.parts, last.display.len()),
            (Vec::from([text("a")]), 2)
        );
    }

    #[test]
    fn each_option_of_a_vm_says_how_its_beats_read_a_line() {
        let story = scene(&[
            Vec::from([Code::str(r"t  \*"), Code::run_std("tagged", 1)]),
            shown("line", r"  a  \* b "),
        ]);
        let read = |process_escapes: bool, collapse_whitespace: bool| {
            let options = VmOptions {
                process_escapes,
                collapse_whitespace,
                ..VmOptions::default()
            };
            let mut vm = vm_as(&story, options);
            let shown = beat(run(&mut vm).stop);
            let tag = String::from_utf8(shown.tags[0].to_vec()).unwrap();
            (shown.parts, tag)
        };

        assert_eq!(
            read(true, true),
            (Vec::from([text("a * b\n")]), "t *".into())
        );
        assert_eq!(
            read(false, true),
            (Vec::from([text("a \\* b\n")]), r"t \*".into())
        );
        assert_eq!(
            read(true, false),
            (Vec::from([text("  a  * b \n")]), "t  *".into())
        );
        assert_eq!(
            read(false, false),
            (Vec::from([text("  a  \\* b \n")]), r"t  \*".into())
        );
    }

    #[test]
    fn a_warning_names_the_instruction_that_raised_it_and_stands_before_the_error_that_ends_a_call()
    {
        let body = [
            shown("joining", "a"),
            Vec::from([Code::call_std("fails", 0), Code::Return]),
        ];
        let mut packed = Packed::new();
        packed.function(Function::named("main").body(&body.concat()));
        let mut vm = vm(&packed);

        let Err(CallError::Raised { diagnostics, .. }) = vm.call("main", &[]) else {
            panic!("the call returned")
        };

        let [warning, error] = &diagnostics[..] else {
            panic!("{diagnostics:?}")
        };
        assert_eq!(
            (warning.severity, error.severity),
            (Severity::Warning, Severity::Error)
        );
        let offsets = [warning, error].map(|raised| raised.address.unwrap().offset());
        assert_eq!(offsets, [6, 8]);
    }

    #[test]
    fn the_warnings_of_the_declarations_stand_before_their_errors_and_name_the_declaration() {
        let mut packed = Packed::new();
        packed
            .declare(Statement::new(&[
                Code::GuardValue { to: 2, values: 1 },
                Code::call_std("fails", 0),
                Code::global("first"),
            ]))
            .declare(Statement::new(&[
                Code::call("warns", 0),
                Code::global("second"),
            ]))
            .function(Function::named("warns").body(&shown("joining", "a")));
        let mut library = fixture::library();
        library.define("joining", Builtin::new(joining));
        library.define("fails", Builtin::new(fails));
        let program = spark_program::Program::from_bytes(&packed.pack()).unwrap();
        let options = VmOptions::default();
        let made = Vm::new(
            alloc::sync::Arc::new(program),
            alloc::sync::Arc::new(library),
            Silent::default(),
            options,
        );

        let (vm, declared) = made.unwrap();

        let [warning, error] = &declared.diagnostics[..] else {
            panic!("{declared:?}")
        };
        assert_eq!(warning.diagnostic.severity, Severity::Warning);
        assert_eq!(error.diagnostic.severity, Severity::Error);
        assert!(error.declaration < warning.declaration);
        assert_ne!(warning.diagnostic.address, Some(warning.declaration));
        assert_eq!((warning.global, error.global), (0, 0));
        assert_eq!(vm.story.line.length(), 0);
    }

    #[test]
    fn a_table_s_own_writes_after_it_is_shown_are_in_the_beat() {
        let mut vm = vm(&scene(&[shown("open", "a"), newline()]));
        let table = vm.story.heap.new_table(Table::new());
        vm.story.show(table).unwrap();
        let key = Value::String(vm.story.heap.intern(b"late"));
        let mut held = vm.story.heap.table_mut(table).unwrap();
        held.set(key, Value::Bool(true)).unwrap();
        drop(held);

        let reading = vm.story.reading;
        let shown = vm.story.line.take(&vm.story.heap, reading);

        let late = SurfaceValue::Map(Vec::from([(b"late"[..].into(), SurfaceValue::Bool(true))]));
        assert_eq!(shown.unwrap().display, [late]);
    }
}
