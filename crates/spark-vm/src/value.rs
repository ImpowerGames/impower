//! The values a running story computes with.
//!
//! A [`Value`] is small and `Copy`: a string, story text and a table are each an id into the VM's [`Heap`](crate::heap::Heap), so the stack and a table's entries hold values and never the objects themselves. A [`SurfaceValue`] is the other form, plain data that owns everything it holds and leaves the VM.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::{StringId, TableId, TextId};

/// A value on the stack or in a table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Value {
    /// A string.
    String(StringId),
    /// Story text: the parts of what a line shows, which no script can change.
    Text(TextId),
    /// A table.
    Table(TableId),
}

/// One piece of what a line shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StoryPart {
    /// Text the script wrote, as its bytes.
    Text {
        /// The text.
        text: Box<[u8]>,
    },
}

/// Adds `part` to the end of `parts`, where text that follows text joins it and empty text adds nothing.
pub(crate) fn append_part(parts: &mut Vec<StoryPart>, part: &StoryPart) {
    let StoryPart::Text { text } = part;
    match parts.last_mut() {
        _ if text.is_empty() => {}
        Some(StoryPart::Text { text: last }) => {
            *last = [&**last, &**text].concat().into_boxed_slice()
        }
        None => parts.push(part.clone()),
    }
}

/// A value copied out of the VM as plain data.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SurfaceValue {
    /// A string's bytes.
    String(Box<[u8]>),
    /// The values of a list, in order. Story text copies out as the list of its parts, each a map.
    List(Vec<Self>),
    /// A table's entries whose keys are strings, each with the bytes of its key, in the order the table was given them.
    Map(Vec<(Box<[u8]>, Self)>),
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{StoryPart, append_part};

    fn text(text: &[u8]) -> StoryPart {
        StoryPart::Text { text: text.into() }
    }

    #[test]
    fn text_that_follows_text_joins_it() {
        let mut parts = Vec::new();

        append_part(&mut parts, &text(b"Hello world."));
        append_part(&mut parts, &text(b""));
        append_part(&mut parts, &text(b"\n"));

        assert_eq!(parts, [text(b"Hello world.\n")]);
    }
}
