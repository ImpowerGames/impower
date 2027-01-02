// Copyright (c) 2019-2025 Roblox Corporation
// Copyright (c) 1994–2019 Lua.org, PUC-Rio.
// The sizing of the two parts and the border search follow VM/src/ltable.cpp of Luau, under the MIT licence in crates/spark-vm/LICENSE-LUAU.txt.

//! A Luau table: an array part, a hash part, a metatable and a frozen mark.
//!
//! A [`Table`] holds a value under each key it was given. A key is any value but nil, NaN and story text, and a number and the string that spells it are two keys. Whoever gives a table a key that can be story text gives it the string that [`Heap::key_of`](super::Heap::key_of) says the text is. What a script can tell of a table is what Luau gives:
//!
//! - The array part has a slot for each of the keys 1 to its size, whether or not the key holds a value, and the hash part holds every other key. A key one past the array part is never in the hash part, so the border [`Table::length`] gives is found in the array part alone.
//! - [`Table::length`] is Luau's search for a border, and keeps the border it found as Luau does, so a table with holes answers as Luau's does.
//! - The parts are sized as Luau sizes them, when a key arrives that neither has room for: the array part takes the largest size of which more than half would hold a value.
//! - [`Table::next`] visits the array part in order and then the hash part. A key whose value was cleared keeps its place until the hash part is next sized, so a traversal goes on from the key it has just cleared.
//!
//! Where Luau's answer depends on how its hash part happens to be laid out, or on when its collector ran, a table gives an answer that depends on nothing but the operations it was given, so that it is the same on every machine and in every run. The hash part is visited in the order its entries came to it. It is sized again when a key arrives and every place has held a key, where Luau may also give the new key the place of a cleared one. A table whose hash part has any place keeps no border, where Luau keeps one in the rare layout that has used up its search for free places. And a cleared string key keeps its place until the hash part is next sized, where Luau's loses it as soon as the collector frees a string that nothing else holds.

use alloc::boxed::Box;
use alloc::vec::Vec;
use core::fmt;
use core::mem;

use super::TableId;
use super::form::Notes;
use super::index::{Index, mix};
use crate::value::{SymbolRef, Value};

/// The most slots an array part has, and the most places a hash part has.
const MAX_SIZE: usize = 1 << 26;

/// How many sizes an array part can be given: one for each power of two up to `MAX_SIZE`.
const SIZES: usize = 27;

/// Why a table takes no value under a key.
///
/// Its `Display` is the message Luau raises for the same assignment.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetError {
    /// The key is nil, or a value that a script can give no table as a key.
    NilKey,
    /// The key is NaN.
    NanKey,
    /// The table would need a part larger than a table can have.
    TooLarge,
    /// The machine has no memory for the part the table would need.
    OutOfMemory,
}

impl fmt::Display for SetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NilKey => f.write_str("table index is nil"),
            Self::NanKey => f.write_str("table index is NaN"),
            Self::TooLarge => GrowError::TooLarge.fmt(f),
            Self::OutOfMemory => GrowError::OutOfMemory.fmt(f),
        }
    }
}

impl core::error::Error for SetError {}

impl From<GrowError> for SetError {
    fn from(error: GrowError) -> Self {
        match error {
            GrowError::TooLarge => Self::TooLarge,
            GrowError::OutOfMemory => Self::OutOfMemory,
        }
    }
}

/// Why a table is not given the size asked for.
///
/// Its `Display` is the message Luau raises for the same request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrowError {
    /// A part would be larger than a table can have, which is 2^26 slots or places.
    TooLarge,
    /// The machine has no memory for the part.
    OutOfMemory,
}

impl fmt::Display for GrowError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge => f.write_str("table overflow"),
            Self::OutOfMemory => f.write_str("not enough memory"),
        }
    }
}

impl core::error::Error for GrowError {}

/// Why a table has no entry to give after a key.
///
/// Its `Display` is the message Luau raises for the same call of `next`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NextError {
    /// The key is none the table has a place for: it was never given, or the hash part was sized again since its value was cleared.
    UnknownKey,
}

impl fmt::Display for NextError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownKey => f.write_str("invalid key to 'next'"),
        }
    }
}

impl core::error::Error for NextError {}

/// One place of the hash part: a key, and the value under it, which is nil once it was cleared.
#[derive(Clone, Copy, Debug)]
struct Node {
    key: Value,
    value: Value,
}

/// Where a table keeps the value under a key.
#[derive(Clone, Copy, Debug)]
enum Place {
    /// A slot of the array part, counted from 0.
    Array(usize),
    /// A place of the hash part, counted from 0.
    Node(usize),
}

/// What a search for a border found: the border, and the border the table keeps from now on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Measure {
    /// The border.
    pub(super) length: usize,
    /// The border to keep, 0 for none.
    pub(super) boundary: usize,
}

/// A table of Luau.
///
/// ```
/// use spark_vm::heap::Table;
/// use spark_vm::value::Value;
///
/// let mut table = Table::new();
/// for number in [10.0, 20.0, 30.0] {
///     let after = table.length() + 1;
///     table.set(Value::Number(after as f64), Value::Number(number))?;
/// }
/// table.set(Value::Bool(true), Value::Number(1.0))?;
///
/// assert_eq!(table.get(Value::Number(2.0)), Value::Number(20.0));
/// assert_eq!(table.get(Value::Number(4.0)), Value::Nil);
/// assert_eq!(table.length(), 3);
/// assert_eq!(table.entries().count(), 4);
/// # Ok::<(), spark_vm::heap::SetError>(())
/// ```
#[derive(Clone, Debug, Default)]
pub struct Table {
    array: Vec<Value>,
    boundary: usize,
    nodes: Vec<Node>,
    room: usize,
    index: Index,
    metatable: Option<TableId>,
    frozen: bool,
    /// What the story notes of the table beside its entries, where it notes anything.
    pub(super) notes: Option<Box<Notes>>,
}

impl Table {
    /// A table that holds nothing.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// A table that holds nothing and has an array part of `array` slots and a hash part with room for `hash` keys, as a table constructor or `table.create` asks for.
    ///
    /// # Errors
    ///
    /// [`GrowError::TooLarge`] when either part would be larger than a table can have, and [`GrowError::OutOfMemory`] when the machine has no memory for them.
    pub fn with_capacity(array: usize, hash: usize) -> Result<Self, GrowError> {
        let mut table = Self::default();
        table.resize(array, hash)?;
        Ok(table)
    }

    /// The value under `key`, which is nil when the table holds none.
    ///
    /// The table's own entry is read: its metatable is not asked.
    #[must_use]
    pub fn get(&self, key: Value) -> Value {
        match self.place_of(key) {
            Some(Place::Array(slot)) => self.array.get(slot).copied().unwrap_or(Value::Nil),
            Some(Place::Node(position)) => {
                let node = self.nodes.get(position);
                node.map_or(Value::Nil, |node| node.value)
            }
            None => Value::Nil,
        }
    }

    /// Puts `value` under `key`, where nil clears what the key held.
    ///
    /// The table's own entry is written: neither its metatable nor its frozen mark is asked, as Luau's raw assignment asks neither. A key the table has no place for is given one even when the value is nil, as Luau gives it one.
    ///
    /// ```
    /// use spark_vm::heap::{SetError, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut table = Table::new();
    ///
    /// assert_eq!(table.set(Value::Nil, Value::Bool(true)), Err(SetError::NilKey));
    /// assert_eq!(table.set(Value::Number(f64::NAN), Value::Bool(true)), Err(SetError::NanKey));
    /// assert_eq!(table.set(Value::Number(0.5), Value::Bool(true)), Ok(()));
    /// assert_eq!(table.get(Value::Number(0.5)), Value::Bool(true));
    /// ```
    ///
    /// # Errors
    ///
    /// [`SetError::NilKey`] and [`SetError::NanKey`] for a key that is nil or NaN and so can be no key, and [`SetError::TooLarge`] and [`SetError::OutOfMemory`] when the table cannot be given the part the new key needs. The table is then as it was.
    pub fn set(&mut self, key: Value, value: Value) -> Result<(), SetError> {
        let place = match self.place_of(key) {
            Some(place) => place,
            None => self.new_key(key)?,
        };
        if let Some(notes) = &mut self.notes {
            notes.cleared.retain(|cleared| *cleared != key);
        }
        self.put(place, value.or_nil());
        Ok(())
    }

    /// The entry [`Table::next`] visits after the one under `key`, or the first entry when `key` is nil. `None` when no entry is left.
    ///
    /// The array part is visited in the order of its keys, and then the hash part in the order its entries came to it. The key may be one whose value was cleared since the traversal reached it.
    ///
    /// ```
    /// use spark_vm::heap::{NextError, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut table = Table::new();
    /// table.set(Value::Number(1.0), Value::Bool(true))?;
    /// table.set(Value::Bool(false), Value::Bool(true))?;
    ///
    /// let mut visited = Vec::new();
    /// let mut key = Value::Nil;
    /// while let Some((next, _)) = table.next(key)? {
    ///     visited.push(next);
    ///     table.set(next, Value::Nil)?;
    ///     key = next;
    /// }
    ///
    /// assert_eq!(visited, [Value::Number(1.0), Value::Bool(false)]);
    /// assert_eq!(table.next(Value::Number(7.0)), Err(NextError::UnknownKey));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    ///
    /// # Errors
    ///
    /// [`NextError::UnknownKey`] when the table has no place for `key`.
    pub fn next(&self, key: Value) -> Result<Option<(Value, Value)>, NextError> {
        let after = if key.or_nil().is_nil() {
            0
        } else {
            match self.place_of(key) {
                Some(Place::Array(slot)) => slot.saturating_add(1),
                Some(Place::Node(position)) => {
                    self.array.len().saturating_add(position).saturating_add(1)
                }
                None => return Err(NextError::UnknownKey),
            }
        };
        Ok(self.entry_from(after))
    }

    /// Every entry the table holds, each a key and its value, in the order [`Table::next`] visits them.
    pub fn entries(&self) -> impl Iterator<Item = (Value, Value)> + '_ {
        let array = self.array.iter().zip(1u32..);
        let array = array.filter(|(value, _)| !value.is_nil());
        let array = array.map(|(value, key)| (Value::Number(f64::from(key)), *value));
        let nodes = self.nodes.iter().filter(|node| !node.value.is_nil());
        array.chain(nodes.map(|node| (node.key, node.value)))
    }

    /// Every place that has a key: each of the array part that holds a value, by its key, and then those of the hash part, as [`Table::places`] gives them.
    pub(crate) fn keyed_places(&self) -> impl Iterator<Item = (Value, Value)> + '_ {
        let array = self.array.iter().zip(1u32..);
        let array = array.filter(|(value, _)| !value.is_nil());
        let array = array.map(|(value, key)| (Value::Number(f64::from(key)), *value));
        array.chain(self.places())
    }

    /// The table's length as `#` gives it: a border, a key that holds a value while the key after it holds none, or 0 when the key 1 holds none.
    ///
    /// A table with holes has several borders, and this gives the one Luau gives. The table keeps the border it found, as Luau does, which is why measuring takes the table to change.
    pub fn length(&mut self) -> usize {
        let measure = self.measure();
        self.boundary = measure.boundary;
        measure.length
    }

    /// Gives the array part at least `size` slots, as Luau does before it fills a run of keys from 1. The array part goes on past `size` while the key after it holds a value.
    ///
    /// # Errors
    ///
    /// [`GrowError::TooLarge`] when the array part would be larger than a table can have, and [`GrowError::OutOfMemory`] when the machine has no memory for it. The table is then as it was.
    pub fn resize_array(&mut self, size: usize) -> Result<(), GrowError> {
        let size = self.past_values(size, None);
        self.resize(size, self.room)
    }

    /// Clears every entry, and keeps the two parts at their sizes, as `table.clear` does.
    pub fn clear(&mut self) {
        self.array.fill(Value::Nil);
        self.boundary = 0;
        self.nodes.clear();
        self.index.clear();
        if let Some(notes) = &mut self.notes {
            notes.cleared.clear();
        }
    }

    /// How many slots the array part has.
    #[must_use]
    pub const fn array_size(&self) -> usize {
        self.array.len()
    }

    /// How many keys the hash part has room for.
    #[must_use]
    pub const fn hash_size(&self) -> usize {
        self.room
    }

    /// The table's metatable, or `None` when it has none.
    #[must_use]
    pub const fn metatable(&self) -> Option<TableId> {
        self.metatable
    }

    /// Gives the table the metatable `metatable`, or none.
    pub const fn set_metatable(&mut self, metatable: Option<TableId>) {
        self.metatable = metatable;
    }

    /// Whether the table is frozen.
    ///
    /// The mark is the heap's to read: [`Heap::table_mut`](super::Heap::table_mut) declines a write of the story's to a frozen table, and the table's own operations do not look at it.
    #[must_use]
    pub const fn is_frozen(&self) -> bool {
        self.frozen
    }

    /// Freezes the table, for good.
    pub const fn freeze(&mut self) {
        self.frozen = true;
    }

    /// Freezes the table, or lets it be written again, as a table that is read from a save was.
    pub(crate) const fn set_frozen(&mut self, frozen: bool) {
        self.frozen = frozen;
    }

    /// A table of the same entries, with no metatable and not frozen. Of what is noted of the table, it has the keys that hold nil of their own alone, which are entries too.
    pub(crate) fn detached(&self) -> Self {
        let mut copy = Self {
            metatable: None,
            frozen: false,
            notes: None,
            ..self.clone()
        };
        if let Some(notes) = &self.notes
            && !notes.cleared.is_empty()
        {
            copy.notes_mut().cleared.clone_from(&notes.cleared);
        }
        copy
    }

    /// How many bytes the table holds, counted towards a heap's debt.
    pub(super) const fn bytes(&self) -> usize {
        size_of::<Self>()
            + self.array.len() * size_of::<Value>()
            + self.room * size_of::<Node>()
            + self.index.bytes()
    }

    /// What every value the table refers to is: each key that holds a value, each value, the metatable, what its notes name, and each string and each symbol that is the key of a cleared entry.
    ///
    /// A cleared entry keeps its place for its key, and a string is its bytes: the same bytes spelled again have to be the same key. So the table keeps the string, and whether a collection ran between the two spellings changes nothing a script can tell. A symbol is the same key wherever it is named, so the table keeps what stands for one that the program dropped. A cleared key of any other kind names an object that nothing can name again once it is freed.
    pub(super) fn references(&self) -> impl Iterator<Item = Value> + '_ {
        let entries = self.entries().flat_map(|(key, value)| [key, value]);
        let cleared = self.nodes.iter().filter(|node| node.value.is_nil());
        let cleared = cleared.map(|node| node.key);
        let cleared = cleared.filter(|key| matches!(key, Value::String(_) | Value::Symbol(_)));
        entries
            .chain(cleared)
            .chain(self.metatable.map(Value::Table))
            .chain(self.notes.iter().flat_map(|notes| notes.references()))
    }

    /// Each slot of the array part, nil where the slot's key holds no value.
    pub(super) fn slots(&self) -> &[Value] {
        &self.array
    }

    /// Each place of the hash part that has held a key, in the order the keys came: the key, and the value under it, which is nil once it was cleared.
    pub(super) fn places(&self) -> impl Iterator<Item = (Value, Value)> {
        self.nodes.iter().map(|node| (node.key, node.value))
    }

    /// How much more room the hash part has than the keys in it ask for, which says when it is next sized: 1 where it is as small as it can be, and otherwise a number that tells one room from another. One more key leaves it as it is where the part is again as small as it can be.
    pub(super) fn spare(&self) -> u64 {
        let spare = if self.nodes.is_empty() {
            self.room.saturating_add(1)
        } else {
            self.room / self.nodes.len().next_power_of_two()
        };
        spare as u64
    }

    /// What a search for a border finds, and the border the table keeps after it.
    pub(super) fn measure(&self) -> Measure {
        let size = self.array.len();
        let held = |length| Measure {
            length,
            boundary: self.boundary,
        };
        let kept = |length| Measure {
            length,
            boundary: if self.room == 0 {
                length
            } else {
                self.boundary
            },
        };
        let guess = if self.boundary > 0 {
            self.boundary
        } else {
            size
        };
        if guess > 0 {
            if self.room == 0 && self.holds(size) {
                return held(size);
            }
            if guess < size && self.holds(guess) && !self.holds(guess.saturating_add(1)) {
                return held(guess);
            }
            if let Some(beside) = self.border_beside(guess) {
                return kept(beside);
            }
        }
        if size == 0 || self.holds(size) {
            return held(size);
        }
        let mut base = 0;
        let mut rest = size;
        while rest > 1 {
            let half = rest / 2;
            if self.holds(base + half + 1) {
                base += half;
            }
            rest -= half;
        }
        kept(base + usize::from(self.holds(base + 1)))
    }

    /// Stores the border a search found, which [`Table::measure`] gave.
    pub(crate) const fn keep_boundary(&mut self, boundary: usize) {
        self.boundary = boundary;
    }

    /// The border the table keeps, 0 for none.
    pub(crate) const fn boundary(&self) -> usize {
        self.boundary
    }

    /// Whether the array part holds a value under the key `key`, which is counted from 1.
    fn holds(&self, key: usize) -> bool {
        let slot = key.checked_sub(1).and_then(|slot| self.array.get(slot));
        slot.is_some_and(|value| !value.is_nil())
    }

    /// The border one key below or above `guess`, when the border has moved there since `guess` was one.
    fn border_beside(&self, guess: usize) -> Option<usize> {
        let size = self.array.len();
        if guess < size && !self.holds(guess) {
            let below = guess.checked_sub(1).filter(|below| *below >= 1)?;
            return self.holds(below).then_some(below);
        }
        let above = guess.saturating_add(1);
        (above < size && self.holds(above) && !self.holds(above.saturating_add(1))).then_some(above)
    }

    /// The first entry at or after `after`, where the slots of the array part are counted from 0 and the places of the hash part follow them.
    fn entry_from(&self, after: usize) -> Option<(Value, Value)> {
        let mut array = self.array.iter().enumerate().skip(after);
        let array = array.find(|(_, value)| !value.is_nil());
        let found = array.map(|(slot, value)| (Value::Number((slot + 1) as f64), *value));
        found.or_else(|| {
            let nodes = self.nodes.iter();
            let mut nodes = nodes.skip(after.saturating_sub(self.array.len()));
            let node = nodes.find(|node| !node.value.is_nil())?;
            Some((node.key, node.value))
        })
    }

    /// Gives each symbol that a key, a value or the notes of the table name the number that `renumber` gives for it. Every entry stays at its place.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        if let Some(notes) = &mut self.notes {
            notes.renumber(renumber);
        }
        for value in &mut self.array {
            *value = value.renumbered(renumber);
        }
        let mut is_filed_anew = false;
        for node in &mut self.nodes {
            let key = node.key.renumbered(renumber);
            is_filed_anew |= key != node.key;
            node.key = key;
            node.value = node.value.renumbered(renumber);
        }
        if is_filed_anew {
            self.index.clear();
            for (position, node) in self.nodes.iter().enumerate() {
                if let Some(hash) = hash_of(node.key) {
                    self.index.insert(hash, position);
                }
            }
        }
    }

    /// Where the table keeps the value under `key`, or `None` when it has no place for the key.
    fn place_of(&self, key: Value) -> Option<Place> {
        if let Some(slot) = self.slot_of(key) {
            return Some(Place::Array(slot));
        }
        let held = |position: usize| self.nodes.get(position).is_some_and(|node| node.key == key);
        self.index.find(hash_of(key)?, held).map(Place::Node)
    }

    /// The slot of the array part that holds `key`, or `None` when the array part has no slot for it.
    fn slot_of(&self, key: Value) -> Option<usize> {
        let Value::Number(number) = key else {
            return None;
        };
        let index = array_index(number).filter(|index| *index <= self.array.len())?;
        index.checked_sub(1)
    }

    fn put(&mut self, place: Place, value: Value) {
        let held = match place {
            Place::Array(slot) => self.array.get_mut(slot),
            Place::Node(position) => self.nodes.get_mut(position).map(|node| &mut node.value),
        };
        if let Some(held) = held {
            *held = value;
        }
    }

    /// Gives `key`, which the table has no place for, a place that holds nil.
    fn new_key(&mut self, key: Value) -> Result<Place, SetError> {
        if let Some(error) = key_error(key) {
            return Err(error);
        }
        let one_past = self.array.len().saturating_add(1);
        if key == Value::Number(one_past as f64) || self.nodes.len() >= self.room {
            self.rehash(key)?;
            if let Some(slot) = self.slot_of(key) {
                return Ok(Place::Array(slot));
            }
        }
        Ok(Place::Node(self.push_node(key, Value::Nil)))
    }

    /// Adds a place to the hash part, which has room for it.
    fn push_node(&mut self, key: Value, value: Value) -> usize {
        let position = self.nodes.len();
        self.nodes.push(Node { key, value });
        if let Some(hash) = hash_of(key) {
            self.index.insert(hash, position);
        }
        position
    }

    /// Sizes both parts for what the table holds and for `extra`, a key it is about to be given.
    fn rehash(&mut self, extra: Value) -> Result<(), GrowError> {
        let mut counts = [0; SIZES];
        let mut whole = self.count_array(&mut counts);
        let mut total = whole;
        for node in self.nodes.iter().filter(|node| !node.value.is_nil()) {
            whole += count_whole(node.key, &mut counts);
            total += 1;
        }
        whole += count_whole(extra, &mut counts);
        total += 1;
        let (mut size, in_array) = best_size(&counts, whole);
        let mut hashed = total.saturating_sub(in_array);
        let past = self.past_values(size, Some(extra));
        let moved = past.saturating_sub(size);
        if moved != 0 {
            hashed = hashed.saturating_sub(moved);
            size = self.past_values(past.saturating_add(moved), Some(extra));
        }
        self.resize(size, hashed)
    }

    /// Counts the values of the array part into `counts`, by the power of two their key is at or below, and gives how many there are.
    fn count_array(&self, counts: &mut [usize; SIZES]) -> usize {
        let mut used = 0;
        let mut key = 1;
        let mut limit = 1;
        for count in counts {
            let last = limit.min(self.array.len());
            if key > last && limit > self.array.len() {
                break;
            }
            let held = (key..=last).filter(|key| self.holds(*key)).count();
            *count += held;
            used += held;
            key = key.max(last + 1);
            limit *= 2;
        }
        used
    }

    /// The size at or above `size` that leaves no value under the key one past the array part, nor `extra` there. A size past what a table can have is given back as it is, since no table is given it.
    fn past_values(&self, size: usize, extra: Option<Value>) -> usize {
        let extra = extra.and_then(|key| {
            if let Value::Number(number) = key {
                whole_index(number)
            } else {
                None
            }
        });
        let mut size = size;
        while size <= MAX_SIZE {
            let next = size.saturating_add(1);
            let taken = !self.get(Value::Number(next as f64)).is_nil();
            if Some(next) != extra && !taken {
                break;
            }
            size = next;
        }
        size
    }

    /// Gives the array part `array` slots and the hash part room for `hash` keys, and puts every value where its key now belongs.
    fn resize(&mut self, array: usize, hash: usize) -> Result<(), GrowError> {
        if array > MAX_SIZE || hash > MAX_SIZE {
            return Err(GrowError::TooLarge);
        }
        let leaving = self.array.iter().skip(array);
        let leaving = leaving.filter(|value| !value.is_nil()).count();
        let staying = self.nodes.iter().filter(|node| {
            !node.value.is_nil() && !matches!(node.key, Value::Number(number) if array_index(number).is_some_and(|index| index <= array))
        });
        let needed = hash.max(leaving.saturating_add(staying.count()));
        let room = if needed == 0 {
            0
        } else {
            needed.next_power_of_two()
        };
        if room > MAX_SIZE {
            return Err(GrowError::TooLarge);
        }
        let mut nodes = Vec::new();
        let index = Index::try_with_room(room).ok_or(GrowError::OutOfMemory)?;
        let grown = array.saturating_sub(self.array.len());
        if nodes.try_reserve_exact(room).is_err() || self.array.try_reserve_exact(grown).is_err() {
            return Err(GrowError::OutOfMemory);
        }
        let old = mem::replace(&mut self.nodes, nodes);
        self.index = index;
        self.room = room;
        self.boundary = 0;
        let left = if array >= self.array.len() {
            self.array.resize(array, Value::Nil);
            Vec::new()
        } else {
            let left = self.array.split_off(array);
            self.array.shrink_to_fit();
            left
        };
        for node in old.into_iter().filter(|node| !node.value.is_nil()) {
            match self.slot_of(node.key) {
                Some(slot) => self.put(Place::Array(slot), node.value),
                None => {
                    self.push_node(node.key, node.value);
                }
            }
        }
        for (value, key) in left.into_iter().zip(array.saturating_add(1)..) {
            if !value.is_nil() {
                self.push_node(Value::Number(key as f64), value);
            }
        }
        Ok(())
    }
}

/// The hash a table files `key` under, or `None` when `key` is nil, NaN or story text, which are no keys.
///
/// It is a function of the key alone. A number is hashed by what it is, so that negative zero and zero are filed together, and every other key by what it names.
fn hash_of(key: Value) -> Option<u64> {
    let (kind, bits): (u64, u64) = match key {
        Value::Nil | Value::Void | Value::Tag(_) | Value::Text(_) => return None,
        Value::Number(number) if number.is_nan() => return None,
        Value::Number(number) => (0, if number == 0.0 { 0 } else { number.to_bits() }),
        Value::Bool(boolean) => (1, u64::from(boolean)),
        Value::String(string) => (2, string.0.to_bits()),
        Value::Table(table) => (3, table.0.to_bits()),
        Value::Closure(closure) => (4, closure.0.to_bits()),
        Value::Tuple(tuple) => (5, tuple.0.to_bits()),
        Value::Symbol(symbol) => {
            let generation = u64::from(symbol.generation()) << 32;
            (6, generation | u64::from(symbol.symbol()))
        }
        Value::Builtin(builtin) => (7, builtin.index() as u64),
        Value::Iterator(iterator) => (8, iterator.0.to_bits()),
        Value::Userdata(userdata) => (9, userdata.0.to_bits()),
        Value::VarPtr(cell) => (10, cell.0.to_bits()),
    };
    Some(mix(bits ^ kind.wrapping_mul(0x9e37_79b9_7f4a_7c15)))
}

/// Why `key` can be the key of no table, or `None` when it can be one.
pub(super) fn key_error(key: Value) -> Option<SetError> {
    if hash_of(key).is_some() {
        None
    } else if matches!(key, Value::Number(_)) {
        Some(SetError::NanKey)
    } else {
        Some(SetError::NilKey)
    }
}

/// The key `number` as a whole number an array part can have a slot for, or `None` when it is none.
fn array_index(number: f64) -> Option<usize> {
    whole_index(number).filter(|index| (1..=MAX_SIZE).contains(index))
}

/// The key `number` as a whole number, or `None` when it is not one that a signed 32-bit integer holds.
fn whole_index(number: f64) -> Option<usize> {
    let index = number as usize;
    (index as f64 == number && index <= i32::MAX as usize).then_some(index)
}

/// Counts `key` into `counts` when it is a key an array part can hold, and gives how many keys were counted.
fn count_whole(key: Value, counts: &mut [usize; SIZES]) -> usize {
    let Value::Number(number) = key else {
        return 0;
    };
    let count = array_index(number).and_then(|index| counts.get_mut(ceil_log2(index)));
    count.map_or(0, |count| {
        *count += 1;
        1
    })
}

/// The least power of two that is no less than `number`, as its exponent. `number` is at least 1.
fn ceil_log2(number: usize) -> usize {
    let below = number.saturating_sub(1).checked_ilog2();
    below.map_or(0, |bits| bits as usize + 1)
}

/// The size of the array part that suits keys counted in `counts`, of which `whole` are whole numbers: the largest power of two of which more than half the keys are present. Gives the size, and how many keys fall in it.
fn best_size(counts: &[usize; SIZES], whole: usize) -> (usize, usize) {
    let (mut below, mut in_array, mut size) = (0, 0, 0);
    let mut power: usize = 1;
    for count in counts {
        if power / 2 >= whole {
            break;
        }
        if *count > 0 {
            below += count;
            if below > power / 2 {
                size = power;
                in_array = below;
            }
        }
        if below == whole {
            break;
        }
        power *= 2;
    }
    (size, in_array)
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{GrowError, MAX_SIZE, NextError, SetError, Table, best_size, ceil_log2};
    use crate::value::Value;

    fn number(number: f64) -> Value {
        Value::Number(number)
    }

    fn list(values: &[f64]) -> Table {
        let mut table = Table::with_capacity(values.len(), 0).unwrap();
        for (value, key) in values.iter().zip(1u32..) {
            table.set(number(f64::from(key)), number(*value)).unwrap();
        }
        table
    }

    fn keys(table: &Table) -> Vec<Value> {
        table.entries().map(|(key, _)| key).collect()
    }

    #[test]
    fn a_key_holds_the_value_it_was_last_given_and_nil_clears_it() {
        let mut table = Table::new();

        table.set(Value::Bool(true), number(1.0)).unwrap();
        table.set(Value::Bool(true), number(2.0)).unwrap();
        assert_eq!(table.get(Value::Bool(true)), number(2.0));

        table.set(Value::Bool(true), Value::Nil).unwrap();
        assert_eq!(table.get(Value::Bool(true)), Value::Nil);
        assert_eq!(table.entries().count(), 0);
    }

    #[test]
    fn negative_zero_and_zero_are_one_key_and_the_key_stays_as_it_was_first_given() {
        let mut table = Table::new();

        table.set(number(-0.0), number(1.0)).unwrap();
        table.set(number(0.0), number(2.0)).unwrap();

        assert_eq!(table.get(number(-0.0)), number(2.0));
        let (key, _) = table.next(Value::Nil).unwrap().unwrap();
        assert!(matches!(key, Value::Number(zero) if zero == 0.0 && zero.is_sign_negative()));
        assert_eq!(table.entries().count(), 1);
    }

    #[test]
    fn nil_and_nan_are_no_keys_and_read_as_nil() {
        let mut table = Table::new();

        assert_eq!(table.set(Value::Nil, Value::Nil), Err(SetError::NilKey));
        assert_eq!(table.set(Value::Void, number(1.0)), Err(SetError::NilKey));
        assert_eq!(
            table.set(number(f64::NAN), Value::Nil),
            Err(SetError::NanKey)
        );
        assert_eq!(table.get(Value::Nil), Value::Nil);
        assert_eq!(table.get(number(f64::NAN)), Value::Nil);
        assert_eq!(table.entries().count(), 0);
    }

    #[test]
    fn a_value_that_is_no_value_is_stored_as_nil() {
        let mut table = list(&[1.0]);

        table.set(number(1.0), Value::Void).unwrap();

        assert_eq!(table.get(number(1.0)), Value::Nil);
        assert_eq!(table.entries().count(), 0);
    }

    #[test]
    fn keys_appended_one_past_the_array_part_grow_it_by_powers_of_two() {
        let mut table = Table::new();
        let mut sizes = Vec::new();

        for key in 1..=9u32 {
            table
                .set(number(f64::from(key)), Value::Bool(true))
                .unwrap();
            sizes.push(table.array_size());
        }

        assert_eq!(sizes, [1, 2, 4, 4, 8, 8, 8, 8, 16]);
        assert_eq!(table.length(), 9);
    }

    #[test]
    fn a_key_past_the_array_part_is_in_the_hash_part_until_more_than_half_the_keys_up_to_it_hold_values()
     {
        let mut table = Table::new();
        table.set(number(1.0), Value::Bool(true)).unwrap();
        table.set(number(4.0), Value::Bool(true)).unwrap();
        assert_eq!((table.array_size(), table.length()), (1, 1));

        table.set(number(3.0), Value::Bool(true)).unwrap();

        assert_eq!((table.array_size(), table.length()), (4, 4));
        assert_eq!(keys(&table), [1.0, 3.0, 4.0].map(number));
    }

    #[test]
    fn the_first_key_of_another_kind_sizes_the_array_part_for_the_values_it_holds() {
        let mut table = Table::with_capacity(8, 0).unwrap();
        table.set(number(1.0), Value::Bool(true)).unwrap();
        table.set(number(5.0), Value::Bool(true)).unwrap();

        table.set(Value::Bool(false), Value::Bool(true)).unwrap();

        assert_eq!(table.array_size(), 1);
        assert_eq!(keys(&table), [number(1.0), number(5.0), Value::Bool(false)]);
        assert_eq!(table.length(), 1);
    }

    #[test]
    fn the_border_of_a_list_with_its_last_slot_filled_is_its_size() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0, 5.0]);

        table.set(number(2.0), Value::Nil).unwrap();

        assert_eq!(table.length(), 5);
    }

    #[test]
    fn the_border_of_a_list_with_an_empty_last_slot_is_found_by_halving() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0, 5.0]);
        let mut borders = Vec::new();

        for cleared in [2.0, 5.0, 4.0, 3.0, 1.0] {
            table.set(number(cleared), Value::Nil).unwrap();
            borders.push(table.length());
        }

        assert_eq!(borders, [5, 4, 3, 1, 0]);
    }

    #[test]
    fn a_table_keeps_the_border_it_found_while_it_is_still_one() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        table.set(number(3.0), Value::Nil).unwrap();
        table.set(number(8.0), Value::Nil).unwrap();
        assert_eq!(table.length(), 7);

        for cleared in [7.0, 6.0, 5.0, 4.0] {
            table.set(number(cleared), Value::Nil).unwrap();
        }
        assert_eq!(table.length(), 2);

        for filled in [4.0, 5.0, 6.0] {
            table.set(number(filled), Value::Bool(true)).unwrap();
        }
        assert_eq!(table.length(), 2);
    }

    #[test]
    fn a_kept_border_follows_a_value_added_or_cleared_beside_it() {
        let mut table = Table::with_capacity(8, 0).unwrap();
        for key in [1.0, 2.0, 3.0] {
            table.set(number(key), Value::Bool(true)).unwrap();
        }
        assert_eq!(table.length(), 3);

        table.set(number(4.0), Value::Bool(true)).unwrap();
        assert_eq!(table.length(), 4);

        table.set(number(4.0), Value::Nil).unwrap();
        assert_eq!(table.length(), 3);
    }

    #[test]
    fn a_table_with_a_hash_part_finds_its_border_afresh_each_time() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        table.set(number(3.0), Value::Nil).unwrap();
        table.set(number(8.0), Value::Nil).unwrap();
        table.resize(8, 1).unwrap();
        assert_eq!(table.length(), 7);

        for cleared in [7.0, 6.0, 5.0, 4.0] {
            table.set(number(cleared), Value::Nil).unwrap();
        }
        assert_eq!(table.length(), 2);

        for filled in [4.0, 5.0, 6.0] {
            table.set(number(filled), Value::Bool(true)).unwrap();
        }
        assert_eq!(table.length(), 6);
    }

    #[test]
    fn next_visits_the_array_part_in_order_and_then_the_hash_part_as_its_entries_came() {
        let mut table = list(&[10.0, 20.0]);
        for key in [
            Value::Bool(true),
            number(0.5),
            number(9.0),
            Value::Bool(false),
        ] {
            table.set(key, Value::Bool(true)).unwrap();
        }

        let mut visited = Vec::new();
        let mut key = Value::Nil;
        while let Some((next, _)) = table.next(key).unwrap() {
            visited.push(next);
            key = next;
        }

        let hash = [
            Value::Bool(true),
            number(0.5),
            number(9.0),
            Value::Bool(false),
        ];
        assert_eq!(visited, [&[number(1.0), number(2.0)][..], &hash].concat());
        assert_eq!(keys(&table), visited);
    }

    #[test]
    fn next_goes_on_from_a_key_whose_value_was_cleared() {
        let mut table = list(&[10.0, 20.0, 30.0]);
        for key in [Value::Bool(true), Value::Bool(false), number(0.5)] {
            table.set(key, Value::Bool(true)).unwrap();
        }

        let mut count = 0;
        let mut key = Value::Nil;
        while let Some((next, _)) = table.next(key).unwrap() {
            table.set(next, Value::Nil).unwrap();
            count += 1;
            key = next;
        }

        assert_eq!(count, 6);
        assert_eq!(table.next(Value::Nil), Ok(None));
    }

    #[test]
    fn next_declines_a_key_the_table_has_no_place_for() {
        let mut table = list(&[1.0, 2.0, 3.0]);

        assert_eq!(table.next(Value::Bool(true)), Err(NextError::UnknownKey));
        assert_eq!(table.next(number(4.0)), Err(NextError::UnknownKey));
        assert_eq!(table.next(number(0.5)), Err(NextError::UnknownKey));
        assert_eq!(table.next(number(3.0)), Ok(None));

        table.set(Value::Bool(true), Value::Nil).unwrap();
        assert_eq!(table.next(Value::Bool(true)), Ok(None));
    }

    #[test]
    fn a_key_given_again_after_its_value_was_cleared_keeps_its_place() {
        let mut table = Table::new();
        for key in [Value::Bool(true), Value::Bool(false)] {
            table.set(key, number(1.0)).unwrap();
        }

        table.set(Value::Bool(true), Value::Nil).unwrap();
        table.set(Value::Bool(true), number(2.0)).unwrap();

        assert_eq!(keys(&table), [Value::Bool(true), Value::Bool(false)]);
    }

    #[test]
    fn a_cleared_key_loses_its_place_when_the_hash_part_is_sized_again() {
        let mut table = Table::new();
        table.set(Value::Bool(true), number(1.0)).unwrap();
        table.set(Value::Bool(true), Value::Nil).unwrap();

        table.set(Value::Bool(false), number(1.0)).unwrap();

        assert_eq!(table.next(Value::Bool(true)), Err(NextError::UnknownKey));
        assert_eq!(keys(&table), [Value::Bool(false)]);
    }

    #[test]
    fn a_key_that_leaves_the_array_part_follows_the_keys_the_hash_part_held() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        table.set(Value::Bool(true), number(1.0)).unwrap();
        for key in [3.0, 4.0, 5.0, 6.0, 8.0] {
            table.set(number(key), Value::Nil).unwrap();
        }

        table.set(Value::Bool(false), number(1.0)).unwrap();

        assert_eq!(table.array_size(), 2);
        let hash = [Value::Bool(true), number(7.0), Value::Bool(false)];
        assert_eq!(
            keys(&table),
            [&[number(1.0), number(2.0)][..], &hash].concat()
        );
    }

    #[test]
    fn a_table_made_with_capacity_has_its_parts_and_holds_nothing() {
        let mut table = Table::with_capacity(5, 3).unwrap();

        assert_eq!(table.array_size(), 5);
        assert_eq!(table.length(), 0);
        assert_eq!(table.entries().count(), 0);
        for key in [0.5, 1.5, 2.5, 3.5] {
            table.set(number(key), Value::Bool(true)).unwrap();
        }
        assert_eq!(table.array_size(), 5);
    }

    #[test]
    fn a_part_larger_than_a_table_can_have_is_declined_and_the_table_is_as_it_was() {
        let mut table = list(&[1.0]);

        assert_eq!(
            Table::with_capacity(MAX_SIZE + 1, 0).err(),
            Some(GrowError::TooLarge)
        );
        assert_eq!(
            Table::with_capacity(0, MAX_SIZE + 1).err(),
            Some(GrowError::TooLarge)
        );
        assert_eq!(table.resize_array(MAX_SIZE + 1), Err(GrowError::TooLarge));

        assert_eq!(table.array_size(), 1);
        assert_eq!(table.get(number(1.0)), number(1.0));
    }

    #[test]
    fn a_size_past_any_table_is_declined_though_a_key_sits_at_the_largest_number() {
        let mut table = Table::new();
        let largest = number(usize::MAX as f64);
        table.set(largest, Value::Bool(true)).unwrap();

        assert_eq!(table.resize_array(usize::MAX), Err(GrowError::TooLarge));

        assert_eq!(table.array_size(), 0);
        assert_eq!(table.get(largest), Value::Bool(true));
    }

    #[test]
    fn a_value_under_the_key_one_past_the_largest_array_part_overflows_the_table_as_in_luau() {
        let mut table = Table::new();
        let past = number((MAX_SIZE + 1) as f64);
        table.set(past, Value::Bool(true)).unwrap();

        assert_eq!(table.resize_array(MAX_SIZE), Err(GrowError::TooLarge));

        assert_eq!(table.array_size(), 0);
        assert_eq!(table.get(past), Value::Bool(true));
    }

    #[test]
    fn resizing_the_array_part_takes_in_the_keys_it_now_has_slots_for() {
        let mut table = Table::new();
        table.set(number(3.0), Value::Bool(true)).unwrap();
        table.set(number(5.0), Value::Bool(true)).unwrap();
        assert_eq!(table.array_size(), 0);

        table.resize_array(4).unwrap();

        assert_eq!(table.array_size(), 5);
        assert_eq!(keys(&table), [number(3.0), number(5.0)]);
        assert_eq!(table.length(), 5);
    }

    #[test]
    fn clearing_keeps_the_parts_and_drops_every_entry_and_the_kept_border() {
        let mut table = list(&[1.0, 2.0, 3.0, 4.0]);
        table.set(number(4.0), Value::Nil).unwrap();
        assert_eq!(table.length(), 3);

        table.clear();

        assert_eq!(table.array_size(), 4);
        assert_eq!(table.length(), 0);
        assert_eq!(table.entries().count(), 0);
        table.set(number(1.0), Value::Bool(true)).unwrap();
        assert_eq!((table.array_size(), table.length()), (4, 1));
    }

    #[test]
    fn a_frozen_mark_and_a_metatable_are_kept_and_copied_with_the_table() {
        let mut table = Table::new();
        assert!(!table.is_frozen());
        assert_eq!(table.metatable(), None);

        table.freeze();
        let copy = table.clone();

        assert!(copy.is_frozen());
        assert_eq!(copy.metatable(), None);
    }

    #[test]
    fn a_table_counts_the_bytes_of_its_parts() {
        let empty = Table::new().bytes();

        assert_eq!(Table::with_capacity(4, 0).unwrap().bytes(), empty + 4 * 16);
        assert_eq!(
            Table::with_capacity(0, 3).unwrap().bytes(),
            empty + 4 * 32 + 8 * 4
        );
    }

    #[test]
    fn the_best_size_is_the_largest_power_of_two_more_than_half_full() {
        let mut counts = [0; super::SIZES];
        counts[0] = 1;
        counts[2] = 1;
        assert_eq!(best_size(&counts, 2), (1, 1));

        counts[1] = 1;
        assert_eq!(best_size(&counts, 3), (4, 3));
        assert_eq!(best_size(&[0; super::SIZES], 0), (0, 0));
        assert_eq!(
            vec![1, 2, 3, 4, 5, 8, 9]
                .into_iter()
                .map(ceil_log2)
                .collect::<Vec<_>>(),
            [0, 1, 2, 2, 3, 3, 4]
        );
    }
}
