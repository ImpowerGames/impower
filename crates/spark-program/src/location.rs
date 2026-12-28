//! Where in a script an address was compiled from.
//!
//! A chunk's rows count lines from the start of its statement, a statement's from the start of its body, and a body's from the owner above it, so that an edit moves what is below it without changing it. [`locate`] adds them up from the statement to the top of its script.

use crate::address::Address;
use crate::chunk::Chunk;
use crate::contents::Contents;
use crate::decode::INSTRUCTION_WORDS;
use crate::sequence::{Place, Sequence};
use crate::validate::{Held, Index};

/// A stretch of a script.
///
/// Lines and columns are counted from 0, and a column in UTF-16 units.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SourceLocation<'program> {
    /// The script's uri: UTF-8, in which a lone surrogate takes the three bytes of its code point.
    pub script: &'program [u8],
    /// The line the stretch starts on.
    pub start_line: i64,
    /// The column it starts at.
    pub start_column: i32,
    /// The line it ends on.
    pub end_line: i64,
    /// The column it ends at.
    pub end_column: i32,
}

/// The stretch of a script that the instruction at `address` was compiled from: that of the line row that covers it, or the first line of its statement where none does. The address just past a chunk's last instruction is one, and any other that names no instruction of the program gives `None`.
pub(crate) fn locate<'program>(
    contents: &'program Contents,
    index: &Index,
    address: Address,
) -> Option<SourceLocation<'program>> {
    let held = index.held(address.chunk())?;
    let (sequence, chunk) = statement(contents, held)?;
    let at = address.offset() / INSTRUCTION_WORDS;
    let aligned = address.offset().is_multiple_of(INSTRUCTION_WORDS);
    if !aligned || at as usize > chunk.code().len() {
        return None;
    }
    let first = first_line(contents, index, held)?;
    let script = sequence.script();
    let past = chunk.lines().partition_point(|row| row.from <= at);
    let row = past.checked_sub(1).and_then(|row| chunk.lines().get(row));
    let Some(row) = row else {
        return Some(SourceLocation {
            script,
            start_line: first,
            start_column: 0,
            end_line: first,
            end_column: 0,
        });
    };
    let anchor = match row.anchor {
        None => first,
        Some(block) => first
            .saturating_add(lines_to(contents, chunk, block))
            .saturating_add(span(contents, chunk, block)),
    };
    Some(SourceLocation {
        script,
        start_line: anchor.saturating_add(i64::from(row.first_line)),
        start_column: row.start_column,
        end_line: anchor.saturating_add(i64::from(row.last_line)),
        end_column: row.end_column,
    })
}

/// The sequence and the chunk of the statement that stands at `held`.
fn statement(contents: &Contents, held: Held) -> Option<(&Sequence, &Chunk)> {
    let sequence = contents.sequences.at(held.sequence)?;
    let chunk = sequence.chunks().get(held.entry)?;
    Some((sequence, chunk))
}

/// The line of its script that the statement at `held` starts on.
fn first_line(contents: &Contents, index: &Index, mut held: Held) -> Option<i64> {
    let mut line: i64 = 0;
    loop {
        let sequence = contents.sequences.at(held.sequence)?;
        let start = sequence.line_starts().get(held.entry)?;
        line = line.saturating_add(i64::from(*start));
        match sequence.place() {
            Place::Flow { first_line, .. } | Place::Declarations { first_line } => {
                return Some(line.saturating_add(i64::from(first_line)));
            }
            Place::Block { owner, block, .. } => {
                held = index.held(owner)?;
                let (_, owner) = statement(contents, held)?;
                line = line.saturating_add(lines_to(contents, owner, block));
            }
        }
    }
}

/// How many lines stand between the first line of the statement of `chunk` and the body of its block `block`.
fn lines_to(contents: &Contents, chunk: &Chunk, block: u32) -> i64 {
    let above = (0..block).fold(0_i64, |lines, block| {
        lines.saturating_add(span(contents, chunk, block))
    });
    chunk
        .blocks()
        .iter()
        .take((block as usize).saturating_add(1))
        .fold(above, |lines, block| {
            lines.saturating_add(i64::from(block.head_lines))
        })
}

/// How many lines the body of the block `block` of `chunk` spans.
fn span(contents: &Contents, chunk: &Chunk, block: u32) -> i64 {
    let body = chunk.blocks().get(block as usize);
    body.and_then(|block| contents.sequences.get(block.body.get()))
        .map_or(0, |body| i64::from(body.span()))
}
