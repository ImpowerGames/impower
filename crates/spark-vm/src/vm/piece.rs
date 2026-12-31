//! The pieces of output a story writes, and what a run of pieces shows.
//!
//! A [`Piece`] is what one instruction, or one step of a library function, adds to the line the story is writing: text, story text, a display table, a tag, or a mark that says how the pieces around it are read. A run of pieces is read once, when the line or a capture ends: [`parts_of`] gives the story text it shows and [`text_of`] its plain text. A piece names what it holds by the ids of the story's heap, so whoever keeps pieces is a root of the heap for them.

use alloc::borrow::Cow;
use alloc::boxed::Box;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::slice;

use crate::heap::{
    Buffer, Digest, Digester, Heap, Marker, NoMemory, StringId, TableId, TextId, Trace, joined,
};
use crate::story_part::{
    CompiledDirective, StoryPart, append_part, append_text, append_value, has_content, is_blank,
    shown_text,
};
use crate::value::Value;

/// The key under which a display table holds the text its line shows.
pub(super) const TEXT: &[u8] = b"text";

/// What ends a line.
pub(super) const LINE_END: &[u8] = b"\n";

/// What a piece of text does to the line it is written to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TextKind {
    /// It is a line end alone.
    LineEnd,
    /// It is spaces and tabs, or nothing.
    Blank,
    /// It is anything else.
    Shown,
}

impl TextKind {
    /// The kind of `text`.
    pub(crate) fn of(text: &[u8]) -> Self {
        if text == LINE_END {
            Self::LineEnd
        } else if text.iter().all(|byte| matches!(byte, b' ' | b'\t')) {
            Self::Blank
        } else {
            Self::Shown
        }
    }
}

/// One piece of what a story writes.
#[derive(Clone, Debug)]
pub(crate) enum Piece {
    /// Text of the program, or a value it printed.
    Text {
        /// The text.
        string: StringId,
        /// What kind of text it is.
        kind: TextKind,
    },
    /// Story text that a line printed.
    Story(TextId),
    /// A display table.
    Table(TableId),
    /// A tag, a directive or raw text among the parts of a line.
    Part(StoryPart),
    /// The edge where a printed value begins, whose text shows as it is written.
    ValueOpen,
    /// The edge where a printed value ends.
    ValueClose,
    /// The edge where the text of a directive begins.
    DirectiveOpen(Arc<CompiledDirective>),
    /// The edge where the text of the newest open directive ends.
    DirectiveClose,
    /// The edge where a tag of the beat begins, whose text the line does not show.
    TagOpen,
    /// The edge where a tag of the beat ends.
    TagClose,
    /// A whole tag of the beat.
    Tag(StringId),
    /// Where an open capture begins.
    Capture,
}

impl Digest for Piece {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        match self {
            Self::Text { string, kind } => {
                to.number(0);
                to.string(*string);
                to.number(*kind as u64);
            }
            Self::Story(text) => {
                to.number(1);
                to.text(*text);
            }
            Self::Table(table) => {
                to.number(2);
                to.table(*table);
            }
            Self::Part(part) => {
                to.number(3);
                to.parts(slice::from_ref(part));
            }
            Self::ValueOpen => to.number(4),
            Self::ValueClose => to.number(5),
            Self::DirectiveOpen(directive) => {
                to.number(6);
                let directive = Arc::clone(directive);
                to.parts(&[StoryPart::Directive { directive }]);
            }
            Self::DirectiveClose => to.number(7),
            Self::TagOpen => to.number(8),
            Self::TagClose => to.number(9),
            Self::Tag(string) => {
                to.number(10);
                to.string(*string);
            }
            Self::Capture => to.number(11),
        }
    }
}

impl Piece {
    /// Whether the piece marks the parts of a line: a part of its own, or an edge.
    pub(crate) const fn is_mark(&self) -> bool {
        match self {
            Self::Part(_)
            | Self::ValueOpen
            | Self::ValueClose
            | Self::DirectiveOpen(_)
            | Self::DirectiveClose => true,
            Self::Text { .. }
            | Self::Story(_)
            | Self::Table(_)
            | Self::TagOpen
            | Self::TagClose
            | Self::Tag(_)
            | Self::Capture => false,
        }
    }

    /// Whether a piece that is no text shows where the line did not wait for it, so that a line end which waits stands before it. Story text that a line prints does not: it goes on with the line it is printed in.
    pub(crate) const fn shows(&self) -> bool {
        matches!(self, Self::Table(_) | Self::Tag(_) | Self::TagOpen) || self.is_mark()
    }

    /// Whether a line that holds the piece has something written to it, so that a line end after it is one to write.
    pub(crate) const fn is_written(&self) -> bool {
        matches!(self, Self::Text { .. } | Self::Table(_)) || self.is_mark()
    }

    /// Whether a line whose last piece this is has ended, where `before` says whether it had ended without the piece. A table, story text and blank text leave the line as it was.
    pub(crate) const fn ends_line(&self, before: bool) -> bool {
        match self {
            Self::Text { kind, .. } => match kind {
                TextKind::LineEnd => true,
                TextKind::Blank => before,
                TextKind::Shown => false,
            },
            Self::Story(_) | Self::Table(_) | Self::Tag(_) => before,
            Self::Part(_)
            | Self::ValueOpen
            | Self::ValueClose
            | Self::DirectiveOpen(_)
            | Self::DirectiveClose
            | Self::TagOpen
            | Self::TagClose
            | Self::Capture => false,
        }
    }
}

impl Trace for Piece {
    fn trace(&self, marker: &mut Marker<'_>) {
        match self {
            Self::Text { string, .. } | Self::Tag(string) => marker.string(*string),
            Self::Story(text) => marker.text(*text),
            Self::Table(table) => marker.table(*table),
            Self::Part(_)
            | Self::ValueOpen
            | Self::ValueClose
            | Self::DirectiveOpen(_)
            | Self::DirectiveClose
            | Self::TagOpen
            | Self::TagClose
            | Self::Capture => {}
        }
    }
}

/// The pieces that `text` is written as where a line end stands before or after everything it shows: the blank text before the first line end, one line end for all of them, what it shows, one line end for all of those after it, and the blank text after the last. `None` where `text` neither begins nor ends with a line end, blank text aside, and is one piece.
pub(crate) fn split_line_ends(text: &[u8]) -> Option<Vec<&[u8]>> {
    let is_blank = |byte: &u8| matches!(byte, b' ' | b'\t' | b'\n');
    let is_end = |byte: &u8| *byte == b'\n';
    let head = text.iter().take_while(|byte| is_blank(byte)).count();
    let head = text.get(..head)?;
    let tail = text.iter().rev().take_while(|byte| is_blank(byte)).count();
    let tail_start = text.len().saturating_sub(tail);
    let tail = text.get(tail_start..)?;
    let first = head.iter().position(is_end);
    let last = tail.iter().rposition(is_end);
    if first.is_none() && last.is_none() {
        return None;
    }
    let mut pieces = Vec::new();
    let mut shown_from = 0;
    if let Some(first) = first {
        if first > 0 {
            pieces.push(text.get(..first)?);
        }
        pieces.push(LINE_END);
        shown_from = head.iter().rposition(is_end)?.saturating_add(1);
    }
    if head.len() == text.len() {
        return Some(pieces);
    }
    let ends = tail
        .iter()
        .position(is_end)
        .map(|at| tail_start.saturating_add(at));
    pieces.push(text.get(shown_from..ends.unwrap_or(text.len()))?);
    if let Some(last) = last {
        pieces.push(LINE_END);
        let after = tail.get(last.saturating_add(1)..)?;
        if !after.is_empty() {
            pieces.push(after);
        }
    }
    Some(pieces)
}

/// What a display table holds as its `text`.
fn table_text(table: TableId, heap: &Heap) -> Option<Value> {
    let key = heap.find(TEXT).map(Value::String)?;
    Some(heap.table(table)?.get(key))
}

/// Whether a display table shows any text: a `text` that is neither story text nor a string shows none.
pub(crate) fn table_shows(table: TableId, heap: &Heap) -> bool {
    match table_text(table, heap) {
        Some(Value::Text(text)) => has_content(heap.text(text).unwrap_or_default()),
        Some(Value::String(string)) => !is_blank(heap.string(string).unwrap_or_default()),
        _ => false,
    }
}

/// The story text being read, or the text of one directive in it.
#[derive(Default)]
struct Level {
    /// The directive whose text this is, or `None` for the story text itself.
    directive: Option<Arc<CompiledDirective>>,
    parts: Vec<StoryPart>,
    /// How many printed values are open, one inside another.
    values: usize,
    /// The text of the open values so far.
    value: Buffer,
}

impl Level {
    /// Ends the printed value that is being read, whose text becomes a part that shows it as it is written.
    fn close_value(&mut self) -> Result<(), NoMemory> {
        append_value(&mut self.parts, self.value.bytes())?;
        self.value.clear();
        Ok(())
    }

    /// Adds `parts`, which end the value that is being read.
    fn add(&mut self, parts: &[StoryPart]) -> Result<(), NoMemory> {
        self.close_value()?;
        for part in parts {
            append_part(&mut self.parts, part)?;
        }
        Ok(())
    }

    fn add_text(&mut self, text: &[u8]) -> Result<(), NoMemory> {
        if self.values > 0 {
            self.value.add(text)
        } else {
            append_text(&mut self.parts, text)
        }
    }
}

/// Reads pieces into story text. The level beneath every other is the story text itself, and each open directive has one above it.
struct PartsReader {
    outer: Level,
    open: Vec<Level>,
}

impl PartsReader {
    fn level(&mut self) -> &mut Level {
        self.open.last_mut().unwrap_or(&mut self.outer)
    }

    /// Ends the newest open directive, which becomes a part of what stands around it. Where none is open there is nothing to end.
    fn close_directive(&mut self) -> Result<(), NoMemory> {
        let Some(mut closed) = self.open.pop() else {
            return Ok(());
        };
        closed.close_value()?;
        if let Some(directive) = closed.directive {
            let directive = Arc::new(directive.holding(&closed.parts)?);
            self.level().add(&[StoryPart::Directive { directive }])?;
        }
        Ok(())
    }

    fn read(&mut self, piece: &Piece, heap: &Heap) -> Result<(), NoMemory> {
        match piece {
            Piece::Text { string, .. } => {
                let text = heap.string(*string).unwrap_or_default();
                self.level().add_text(text)?;
            }
            Piece::Story(text) => {
                self.level().add(heap.text(*text).unwrap_or_default())?;
            }
            Piece::Table(table) => {
                let level = self.level();
                level.close_value()?;
                match table_text(*table, heap) {
                    Some(Value::Text(text)) => level.add(heap.text(text).unwrap_or_default())?,
                    Some(Value::String(string)) => {
                        let text = heap.string(string).unwrap_or_default();
                        append_value(&mut level.parts, text)?;
                    }
                    _ => {}
                }
            }
            Piece::Part(part) => self.level().add(slice::from_ref(part))?,
            Piece::ValueOpen => {
                let level = self.level();
                level.values = level.values.saturating_add(1);
            }
            Piece::ValueClose => {
                let level = self.level();
                if level.values == 1 {
                    level.close_value()?;
                }
                level.values = level.values.saturating_sub(1);
            }
            Piece::DirectiveOpen(directive) => {
                self.level().close_value()?;
                self.open.push(Level {
                    directive: Some(Arc::clone(directive)),
                    ..Level::default()
                });
            }
            Piece::DirectiveClose => self.close_directive()?,
            Piece::TagOpen | Piece::TagClose | Piece::Tag(_) | Piece::Capture => {}
        }
        Ok(())
    }
}

/// The story text that `pieces` show, in which the tags of the beat have no part. A directive that no piece closes ends with the pieces.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the text.
pub(crate) fn parts_of<'line>(
    pieces: impl Iterator<Item = &'line Piece>,
    heap: &Heap,
) -> Result<Vec<StoryPart>, NoMemory> {
    let mut reader = PartsReader {
        outer: Level::default(),
        open: Vec::new(),
    };
    for piece in pieces {
        reader.read(piece, heap)?;
    }
    while !reader.open.is_empty() {
        reader.close_directive()?;
    }
    reader.outer.close_value()?;
    Ok(reader.outer.parts)
}

/// The plain text that `pieces` write: text as it is, the text that story text shows, and raw text. A tag, a display table and the text of a directive write none.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the text.
pub(crate) fn text_of(pieces: &[Piece], heap: &Heap) -> Result<Box<[u8]>, NoMemory> {
    let mut texts: Vec<Cow<'_, [u8]>> = Vec::new();
    for piece in outside_directives(pieces) {
        match piece {
            Piece::Text { string, .. } => {
                texts.push(Cow::Borrowed(heap.string(*string).unwrap_or_default()));
            }
            Piece::Story(text) => {
                let shown = shown_text(heap.text(*text).unwrap_or_default())?;
                texts.push(Cow::Owned(shown.into_bytes()));
            }
            Piece::Part(StoryPart::Raw { text }) => texts.push(Cow::Borrowed(text)),
            Piece::Part(
                StoryPart::Text { .. } | StoryPart::Tag { .. } | StoryPart::Directive { .. },
            )
            | Piece::Table(_)
            | Piece::ValueOpen
            | Piece::ValueClose
            | Piece::DirectiveOpen(_)
            | Piece::DirectiveClose
            | Piece::TagOpen
            | Piece::TagClose
            | Piece::Tag(_)
            | Piece::Capture => {}
        }
    }
    let texts: Vec<&[u8]> = texts.iter().rev().map(|text| &**text).collect();
    joined(&texts)
}

/// The pieces that stand in no directive's text, the last one first. An edge that has no other edge to match holds nothing in.
pub(crate) fn outside_directives(pieces: &[Piece]) -> impl Iterator<Item = &Piece> {
    let mut inside = 0_usize;
    pieces.iter().rev().filter(move |piece| match piece {
        Piece::DirectiveClose => {
            inside = inside.saturating_add(1);
            false
        }
        Piece::DirectiveOpen(_) => {
            inside = inside.saturating_sub(1);
            false
        }
        Piece::Text { .. }
        | Piece::Story(_)
        | Piece::Table(_)
        | Piece::Part(_)
        | Piece::ValueOpen
        | Piece::ValueClose
        | Piece::TagOpen
        | Piece::TagClose
        | Piece::Tag(_)
        | Piece::Capture => inside == 0,
    })
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{Piece, TextKind, parts_of, split_line_ends, text_of};
    use crate::heap::Heap;
    use crate::story_part::{CompiledDirective, CompiledTag, StoryPart};
    use crate::value::{SurfaceValue, Value};

    fn text(text: &str) -> StoryPart {
        StoryPart::Text {
            text: text.as_bytes().into(),
        }
    }

    fn raw(text: &str) -> StoryPart {
        StoryPart::Raw {
            text: text.as_bytes().into(),
        }
    }

    fn tag() -> StoryPart {
        StoryPart::Tag {
            tag: Arc::new(CompiledTag::Closing {
                name: b"b"[..].into(),
            }),
        }
    }

    /// A directive of text that is part of the line's, with no text of its own yet.
    fn aside() -> Arc<CompiledDirective> {
        let written = |key: &str, value: SurfaceValue| (key.as_bytes().into(), value);
        let string = |text: &str| SurfaceValue::String(text.as_bytes().into());
        let directive = SurfaceValue::Map(vec![
            written("kind", string("text")),
            written("assets", SurfaceValue::List(Vec::new())),
            written("clauses", SurfaceValue::Map(Vec::new())),
            written("inline", SurfaceValue::Bool(true)),
        ]);
        let part = SurfaceValue::Map(vec![
            written("kind", string("directive")),
            written("directive", directive),
        ]);
        match StoryPart::read(&part) {
            Some(StoryPart::Directive { directive }) => directive,
            other => panic!("{other:?}"),
        }
    }

    fn holding(parts: &[StoryPart]) -> StoryPart {
        StoryPart::Directive {
            directive: Arc::new(aside().holding(parts).unwrap()),
        }
    }

    fn written(heap: &mut Heap, text: &str) -> Piece {
        Piece::Text {
            string: heap.intern(text.as_bytes()),
            kind: TextKind::of(text.as_bytes()),
        }
    }

    fn read(heap: &Heap, pieces: &[Piece]) -> Vec<StoryPart> {
        parts_of(pieces.iter(), heap).unwrap()
    }

    #[test]
    fn text_splits_around_the_line_ends_before_and_after_what_it_shows() {
        let split = |text: &'static str| {
            split_line_ends(text.as_bytes()).map(|pieces| {
                let pieces = pieces.into_iter();
                pieces
                    .map(|piece| core::str::from_utf8(piece).unwrap())
                    .collect::<Vec<_>>()
            })
        };

        assert_eq!(split("a b"), None);
        assert_eq!(split(" a\nb "), None);
        assert_eq!(split(""), None);
        assert_eq!(split("  "), None);
        assert_eq!(split("\n"), Some(vec!["\n"]));
        assert_eq!(split(" \n\t\n  "), Some(vec![" ", "\n"]));
        assert_eq!(split("\n a"), Some(vec!["\n", " a"]));
        assert_eq!(split(" \n\n a\nb"), Some(vec![" ", "\n", " a\nb"]));
        assert_eq!(split("a \n"), Some(vec!["a ", "\n"]));
        assert_eq!(split("a\n \n "), Some(vec!["a", "\n", " "]));
        assert_eq!(split("\na\n"), Some(vec!["\n", "a", "\n"]));
    }

    #[test]
    fn a_printed_value_shows_as_it_is_written_and_text_around_it_reads_its_escapes() {
        let mut heap = Heap::new();
        let pieces = [
            written(&mut heap, r"\a"),
            Piece::ValueOpen,
            Piece::ValueOpen,
            written(&mut heap, r"\b"),
            Piece::ValueClose,
            written(&mut heap, r"\c"),
            Piece::ValueClose,
            Piece::ValueClose,
            written(&mut heap, r"\d"),
        ];

        assert_eq!(read(&heap, &pieces), [text(r"\a\\b\\c\d")]);
        assert_eq!(&*text_of(&pieces, &heap).unwrap(), br"\a\b\c\d");
    }

    #[test]
    fn story_text_a_table_and_a_mark_each_end_the_value_they_stand_in() {
        let mut heap = Heap::new();
        let shown = heap.new_text(vec![text(r"\*"), tag()]);
        let key = Value::String(heap.intern(b"text"));
        let value = Value::String(heap.intern(br"\t"));
        let Value::Table(table) = heap.table_of(vec![(key, value)]) else {
            panic!("a table")
        };
        let pieces = [
            Piece::ValueOpen,
            written(&mut heap, r"\"),
            Piece::Story(shown),
            written(&mut heap, r"\"),
            Piece::Part(raw("r")),
            Piece::ValueClose,
            Piece::Table(table),
        ];

        assert_eq!(
            read(&heap, &pieces),
            [text(r"\\\*"), tag(), text(r"\\"), raw("r"), text(r"\\t")]
        );
        assert_eq!(&*text_of(&pieces, &heap).unwrap(), br"\*\r");
    }

    #[test]
    fn what_stands_between_the_edges_of_a_directive_is_the_directive_s_text() {
        let mut heap = Heap::new();
        let pieces = [
            written(&mut heap, "a"),
            Piece::DirectiveOpen(aside()),
            written(&mut heap, "b"),
            Piece::DirectiveOpen(aside()),
            Piece::ValueOpen,
            written(&mut heap, r"\"),
            Piece::DirectiveClose,
            written(&mut heap, "c"),
            Piece::DirectiveClose,
            Piece::DirectiveClose,
            written(&mut heap, "d"),
        ];

        assert_eq!(
            read(&heap, &pieces),
            [
                text("a"),
                holding(&[text("b"), holding(&[text(r"\\")]), text("c")]),
                text("d")
            ]
        );
        assert_eq!(&*text_of(&pieces[..9], &heap).unwrap(), b"a");
        assert_eq!(&*text_of(&pieces[..3], &heap).unwrap(), b"ab");
        assert_eq!(
            read(&heap, &pieces[..3]),
            [text("a"), holding(&[text("b")])]
        );
    }
}
