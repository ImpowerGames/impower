//! The lines a story writes, their tags and the beats they form.
//!
//! A [`Line`] is what a story has written since its last line end. A display table written to the line joins the line's tables and shows its `text`, and a line end closes the line. A [`Beat`] is what a line shows, as plain data that a run hands its caller.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::{Heap, TableId};
use crate::value::{StoryPart, SurfaceValue, Value, append_part};

/// The key under which a display table holds the text its line shows.
const TEXT: &[u8] = b"text";

/// What ends a line.
const LINE_END: &[u8] = b"\n";

/// What one line shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Beat {
    /// The line, as its parts.
    pub parts: Vec<StoryPart>,
    /// The line's tags, in the order the line gave them.
    pub tags: Vec<Box<[u8]>>,
    /// A copy of each table the line's `display` calls wrote, in order.
    pub display: Vec<SurfaceValue>,
}

/// The line a story is writing.
#[derive(Clone, Debug, Default)]
pub(crate) struct Line {
    parts: Vec<StoryPart>,
    display: Vec<TableId>,
    ended: bool,
}

impl Line {
    /// Writes a display table: it joins the line's tables, and its `text`, where that is story text, joins the line's text.
    pub(crate) fn show(&mut self, table: TableId, heap: &Heap) {
        self.display.push(table);
        if let Some(Value::Text(text)) = heap.field(table, TEXT) {
            for part in heap.parts(text) {
                append_part(&mut self.parts, part);
            }
        }
    }

    /// Ends the line. A line that shows nothing has no end to write, and a line ends once.
    pub(crate) fn end(&mut self) {
        if !self.display.is_empty() && !self.ended {
            append_part(
                &mut self.parts,
                &StoryPart::Text {
                    text: LINE_END.into(),
                },
            );
            self.ended = true;
        }
    }

    /// Whether the line has ended.
    pub(crate) const fn has_ended(&self) -> bool {
        self.ended
    }

    /// Begins the next line: nothing is written to it yet.
    pub(crate) fn clear(&mut self) {
        *self = Self::default();
    }

    /// What the line shows, or `None` when it shows nothing.
    pub(crate) fn beat(&self, heap: &Heap) -> Option<Beat> {
        let display = self
            .display
            .iter()
            .filter_map(|table| heap.copy_out(Value::Table(*table)));
        let beat = Beat {
            parts: self.parts.clone(),
            tags: Vec::new(),
            display: display.collect(),
        };
        (!beat.parts.is_empty() || !beat.display.is_empty()).then_some(beat)
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::Line;
    use crate::heap::Heap;
    use crate::value::{StoryPart, SurfaceValue, Value};

    fn text(text: &[u8]) -> StoryPart {
        StoryPart::Text { text: text.into() }
    }

    #[test]
    fn a_display_table_shows_its_text_and_a_line_end_closes_the_line() {
        let mut heap = Heap::default();
        let key = Value::String(heap.intern(b"text"));
        let shown = Value::Text(heap.text(vec![text(b"Hello world.")]));
        let table = heap.table([(key, shown)]);
        let mut line = Line::default();

        line.show(table, &heap);
        assert!(!line.has_ended());
        line.end();

        let beat = line.beat(&heap).unwrap();
        assert!(line.has_ended());
        assert_eq!(beat.parts, [text(b"Hello world.\n")]);
        assert_eq!(beat.display, [heap.copy_out(Value::Table(table)).unwrap()]);
        assert!(beat.tags.is_empty());
    }

    #[test]
    fn a_table_with_no_text_still_makes_a_line_that_ends() {
        let mut heap = Heap::default();
        let [key, value] = [&b"body"[..], b"first"].map(|bytes| Value::String(heap.intern(bytes)));
        let table = heap.table([(key, value)]);
        let mut line = Line::default();

        line.show(table, &heap);
        line.end();
        line.end();

        let beat = line.beat(&heap).unwrap();
        assert_eq!(beat.parts, [text(b"\n")]);
        assert_eq!(
            beat.display,
            [SurfaceValue::Map(vec![(
                b"body"[..].into(),
                SurfaceValue::String(b"first"[..].into())
            )])]
        );
    }

    #[test]
    fn a_line_that_shows_nothing_has_no_end_and_no_beat() {
        let mut line = Line::default();

        line.end();

        assert!(!line.has_ended());
        assert_eq!(line.beat(&Heap::default()), None);
    }

    #[test]
    fn the_next_line_begins_with_nothing_written() {
        let mut heap = Heap::default();
        let table = heap.table([]);
        let mut line = Line::default();
        line.show(table, &heap);
        line.end();

        line.clear();

        assert!(!line.has_ended());
        assert_eq!(line.beat(&heap), None);
    }
}
