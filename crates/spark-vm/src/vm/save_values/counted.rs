//! The counts of a program by the keys an editor names them with.
//!
//! A scene, a branch and a label are counted under `visits:` and their qualified name. A once-only option and an alternator have no name, so each is counted under `place:` and where it is written: its place, from 0, among those on its line by their columns, the line and the uri of the script. Both follow from the program alone. A `form:` key is the saved form of such a count, which [`crate::save`] writes and reads, and names it in a later version of the program too.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Chunk, Instruction, Program, SymbolId, SymbolKind};

/// What the key of a flow's count begins with.
const FLOW_PREFIX: &str = "visits:";

/// What the key of an option's or an alternator's count begins with.
const PLACE_PREFIX: &str = "place:";

/// Whether `key` names a count by a flow or by a place, whether or not a program has it.
pub(super) fn is_count_key(key: &str) -> bool {
    key.starts_with(FLOW_PREFIX) || is_place_key(key)
}

/// Whether `key` names a count by a place.
pub(super) fn is_place_key(key: &str) -> bool {
    key.starts_with(PLACE_PREFIX)
}

/// A count that a key names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Count {
    /// The symbol that is counted.
    pub(super) symbol: SymbolId,
    /// The number of its count.
    pub(super) id: u32,
}

/// Every count of a program that a key names.
#[derive(Clone, Debug)]
pub(in crate::vm) struct Counted {
    /// The program.
    program: Arc<Program>,
    counts: BTreeMap<String, Count>,
}

/// An option or an alternator, and where it is written.
struct Place<'program> {
    script: &'program [u8],
    line: i64,
    column: i32,
    count: Count,
}

impl Counted {
    /// The counts of `program`.
    pub(super) fn of(program: &Arc<Program>) -> Self {
        let mut counts = BTreeMap::new();
        let symbols = u32::try_from(program.symbol_count()).unwrap_or(u32::MAX);
        for symbol in (0..symbols).filter_map(|number| program.symbol(number)) {
            let kind = program.definition(symbol);
            let is_listed = matches!(
                kind.and_then(|definition| definition.kind),
                Some(SymbolKind::Scene | SymbolKind::Branch | SymbolKind::Label)
            );
            if is_listed
                && let Some(name) = program.symbol_name(symbol)
                && let Some(id) = program.count_id(symbol)
            {
                let key = alloc::format!("{FLOW_PREFIX}{}", String::from_utf8_lossy(name));
                counts.insert(key, Count { symbol, id });
            }
        }
        let mut before: Option<(&[u8], i64)> = None;
        let mut index: usize = 0;
        for place in places_of(program) {
            let line = (place.script, place.line);
            index = if before == Some(line) {
                index.saturating_add(1)
            } else {
                0
            };
            before = Some(line);
            let script = String::from_utf8_lossy(place.script);
            let key = alloc::format!("{PLACE_PREFIX}{index}:{}:{script}", place.line);
            counts.insert(key, place.count);
        }
        Self {
            program: Arc::clone(program),
            counts,
        }
    }

    /// Whether these are the counts of `program`.
    pub(super) fn is_of(&self, program: &Arc<Program>) -> bool {
        Arc::ptr_eq(&self.program, program)
    }

    /// The count that `key` names.
    pub(super) fn get(&self, key: &str) -> Option<Count> {
        self.counts.get(key).copied()
    }

    /// Each key with the count it names.
    pub(super) fn iter(&self) -> impl Iterator<Item = (&String, Count)> {
        self.counts.iter().map(|(key, count)| (key, *count))
    }

    /// The `place:` key of the count of `symbol`.
    pub(super) fn place_of(&self, symbol: SymbolId) -> Option<&str> {
        let id = self.program.count_id(symbol)?;
        let mut places = self.counts.iter();
        let place = places.find(|(key, count)| count.id == id && is_place_key(key))?;
        Some(place.0)
    }
}

/// Each once-only option and each alternator of `program` that is counted, by its script, its line and its column.
fn places_of(program: &Program) -> Vec<Place<'_>> {
    let mut seen = BTreeSet::new();
    let mut places = Vec::new();
    let chunks = program.sequences().flat_map(|body| body.chunks());
    for chunk in chunks {
        for (at, instruction) in (0..).zip(chunk.code()) {
            let Some(symbol) = counted_by(program, chunk, instruction) else {
                continue;
            };
            let Some(id) = program.count_id(symbol).filter(|id| !seen.contains(id)) else {
                continue;
            };
            let Some(location) = program.location_of(chunk.address(at)) else {
                continue;
            };
            seen.insert(id);
            places.push(Place {
                script: location.script,
                line: location.start_line,
                column: location.start_column,
                count: Count { symbol, id },
            });
        }
    }
    places.sort_by_key(|place| (place.script, place.line, place.column));
    places
}

/// The symbol of the once-only option that `instruction` of `chunk` raises, or of the alternator that it counts a visit of.
fn counted_by(program: &Program, chunk: &Chunk, instruction: &Instruction) -> Option<SymbolId> {
    if let Instruction::Choice { to, form } = instruction
        && form.is_once_only()
        && let Some(Instruction::Visit(option)) = chunk.code().get(*to as usize)
    {
        return Some(*option);
    }
    let Instruction::Visit(symbol) = instruction else {
        return None;
    };
    let kind = program.definition(*symbol)?.kind;
    (kind == Some(SymbolKind::Alternator)).then_some(*symbol)
}
