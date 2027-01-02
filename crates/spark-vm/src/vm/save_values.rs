//! Reading and writing what a story holds by the keys an editor names it with, and starting one from such values.
//!
//! A save of a story is made of values a person can read and change: its seed, its stores, how often each flow, option and alternator was visited, and the locals of its frames. [`Vm::save_values`] lists them as literals, each under a key, and [`Vm::apply_save_values`] writes some of them. [`Vm::load_save_values`] takes the values of a save and no place in the program from it, so a save that an edited script has no place for can still be read and changed. A start with a [`StartPreset`] gives a story such values before it plays.
//!
//! - `stores` has the keys of the stores and of their fields, and where each is.
//! - `counted` has the keys of the counts.
//! - `locals` lists the frames of a call stack and finds a local among them.
//!
//! A change is a write the script could have made, so the next snapshot, the write summary and the changed set hear of it, and a save that is written afterwards holds it.

mod counted;
mod locals;
mod stores;

use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::Address;

use super::count::Visits;
use super::{Declared, Story, Vm};
use crate::heap::{Heap, HoldsTables, TableId};
use crate::host::Host;
use crate::literal::{Literal, TakesLiterals, write_literal};
use crate::save::{Save, SaveReadError, count_form, placed_count};
use crate::value::Value;

use counted::{Count, Counted, is_count_key, is_place_key};
use locals::{local_named, write_local};
use stores::StorePath;

pub(super) use counted::Counted as CountKeys;
pub(super) use locals::LoadedFrames;
pub(super) use stores::{DeclaredStores, Stores};

/// The key of the seed.
const SEED: &str = "seed";

/// What the key of a count by its saved form begins with.
const FORM_PREFIX: &str = "form:";

/// What the key of a local begins with.
const LOCAL_PREFIX: &str = "local:";

/// A value of a story under the key an editor names it with.
///
/// | Key | Names | Takes |
/// | --- | --- | --- |
/// | `seed` | the seed of the random generator | a whole number |
/// | `store:<name>` | a declared global that is no constant | any literal |
/// | `store:<name>.<field>` | a field that the declarations give the table of such a global, and one that the definition or the instance `<name>` stores | any literal, where nil removes the field |
/// | `visits:<flow>` | how often the scene, the branch or the label was visited | a whole number from 0 |
/// | `place:<index>:<line>:<uri>` | how often a once-only option or an alternator was visited | a whole number from 0 |
/// | `form:<saved form>` | such a count by its saved form | a whole number from 0 |
/// | `local:<frame>:<name>` | a local of a frame, the outermost frame being 0 | any literal |
#[derive(Clone, Debug, PartialEq)]
pub struct SaveValue {
    /// The key.
    pub key: String,
    /// The value.
    pub value: Literal,
}

/// A local of a [`SavedFrame`].
#[derive(Clone, Debug, PartialEq)]
pub struct SavedLocal {
    /// Its name.
    pub name: String,
    /// What it holds, or `None` for something with no literal form.
    pub value: Option<Literal>,
}

/// A local that refers to one of the same name in another frame, as that of a scene which a tunnel was entered from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrameLink {
    /// The name of both.
    pub name: String,
    /// The frame that the other is in, counted from the outermost.
    pub frame: usize,
    /// The scope it is in there.
    pub scope: usize,
}

/// A frame of the thread that runs.
#[derive(Clone, Debug, PartialEq)]
pub struct SavedFrame {
    /// The name of the flow it stands in, or `None` where it stands in none.
    pub flow: Option<String>,
    /// Where it stands, or where it goes on once the frame inside it returns. `None` where that is no instruction, and for the frame of a save whose values alone were loaded.
    pub address: Option<Address>,
    /// The locals of each of its scopes, the outermost first.
    pub scopes: Vec<Vec<SavedLocal>>,
    /// The flow whose parameters each scope after the first holds.
    pub scope_flows: Vec<String>,
    /// Its locals that refer to another frame's.
    pub links: Vec<FrameLink>,
}

/// What a story holds, as [`Vm::save_values`] lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct SaveValues {
    /// The seed, every store and every field of one that has a literal form, the visits of every scene, branch and label, and those of each once-only option and alternator that was visited.
    pub values: Vec<SaveValue>,
    /// The frames of the thread that runs, the outermost first.
    pub frames: Vec<SavedFrame>,
    /// The last random draw, which is 0 where nothing was drawn since the seed was set.
    pub draw: u32,
    /// The index of the turn, which is -1 before the first begins.
    pub turn: i64,
    /// The index of the turn of the last visit of each count above 0, by the key it has in `values`.
    pub visited_at: BTreeMap<String, i64>,
}

/// Why a value was not applied.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkipReason {
    /// The key names nothing in the story.
    UnknownKey,
    /// The value is not of the kind that the key takes.
    WrongType,
}

/// A value that was not applied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SkippedValue {
    /// Its key.
    pub key: String,
    /// Why.
    pub reason: SkipReason,
}

/// What a story starts with in the place of what its declarations gave it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct StartPreset {
    /// The seed of its random generator.
    pub seed: i64,
    /// Values under `store:`, `visits:` and `place:` keys.
    pub values: Vec<SaveValue>,
    /// The last random draw, which the next goes on from. Without it the first draw is the seed's first.
    pub draw: Option<u32>,
    /// The index of the turn that the story reads once it is placed.
    pub turn: Option<i64>,
    /// The index of the turn of the last visit of counts that `values` sets, by their keys. Any other count that it sets was visited on the turn before the start.
    pub visited_at: BTreeMap<String, i64>,
}

/// What [`Vm::start`] did beside placing the story.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Started {
    /// What the declarations raised and decided, where a preset had them run again.
    pub declared: Declared,
    /// The values of the preset that were not applied, in their order.
    pub skipped: Vec<SkippedValue>,
}

/// Why [`Vm::reseed`] gave the story no other seed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReseedError {
    /// The story is no longer as its declarations left it.
    Touched,
    /// The declarations drew from the random generator or seeded it, so what they left belongs to the seed they ran under.
    Drawn,
}

impl core::fmt::Display for ReseedError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(match self {
            Self::Touched => "The story is no longer as its declarations left it.",
            Self::Drawn => "The story's declarations used the random generator.",
        })
    }
}

impl core::error::Error for ReseedError {}

impl<H: Host> Vm<H> {
    /// Lists what the story holds under the keys that [`SaveValue`] gives. After [`Vm::load_save_values`] the frames are those of the save.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Literal, RunOptions, SaveValue, SkipReason, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("saves", "continues-to-the-beats-and-state-the-story-had-when-it-was-written")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// vm.run(&RunOptions::default());
    ///
    /// let change = |key: &str, value: Literal| SaveValue { key: key.to_owned(), value };
    /// let changes = [change("store:n", Literal::Number(4.0)), change("store:m", Literal::Nil)];
    /// let skipped = vm.apply_save_values(&changes);
    /// assert_eq!((skipped.len(), skipped[0].reason), (1, SkipReason::UnknownKey));
    ///
    /// let listed = vm.save_values();
    /// assert!(listed.values.contains(&change("store:n", Literal::Number(4.0))));
    /// assert!(listed.values.contains(&change("visits:start", Literal::Number(1.0))));
    /// assert_eq!(listed.frames[0].flow.as_deref(), Some("start"));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn save_values(&mut self) -> SaveValues {
        self.story.list_values()
    }

    /// Writes each of `changes`, held to the story as those before it left it, and gives those that were not written, in their order. Any other is written all the same.
    ///
    /// A seed has the generator begin again from it. A count that was 0 is visited on the turn that is. A local that refers to a variable writes the variable. After [`Vm::load_save_values`] a local is one of the save's frames. Where a change was written the story is no longer untouched, and stands at no snapshot and right after no choice.
    pub fn apply_save_values(&mut self, changes: &[SaveValue]) -> Vec<SkippedValue> {
        let story = &mut self.story;
        let mut skipped = Vec::new();
        for change in changes {
            if let Err(reason) = story.apply(change) {
                let key = change.key.clone();
                skipped.push(SkippedValue { key, reason });
            }
        }
        if skipped.len() < changes.len() {
            story.move_on();
            story.note_changed_by_caller();
        }
        story.collect_when_wanted();
        skipped
    }

    /// Takes what the newest beat of `save` holds by value: the globals with their tables, the counts, the seed, the last draw and the turn. It takes no place from the save, so the program needs none for it. The story is then stopped, with no beat in its history, and no longer untouched. What the save's frames held is kept for [`Vm::save_values`] and for changes of locals, until the story is next started, made anew, given another program, or goes back to a snapshot or loads one or a save.
    ///
    /// # Errors
    ///
    /// [`SaveReadError::Unreadable`] for a save that says what none says and where there is no memory for what it says. The story then stands where it stood.
    pub fn load_save_values(&mut self, save: &Save) -> Result<(), SaveReadError> {
        self.story.load_values(save)
    }

    /// The `form:` key of the count that the `place:` key `key` names, or `None` where it names none and where there is no memory for the key. The form names the count in a later version of the program too.
    pub fn saved_key(&mut self, key: &str) -> Option<String> {
        let story = &mut self.story;
        let count = story.count_keys().get(key).filter(|_| is_place_key(key))?;
        let form = count_form(&story.program, count.symbol).ok()?;
        Some([FORM_PREFIX, &form].concat())
    }

    /// The `place:` key of the count that the `form:` key `key` names, or `None` where the program has no place for the form.
    pub fn place_saved_key(&mut self, key: &str) -> Option<String> {
        let story = &mut self.story;
        let symbol = placed_count(&story.program, key.strip_prefix(FORM_PREFIX)?)?;
        story.count_keys().place_of(symbol).map(String::from)
    }

    /// Gives a story that is as its declarations left it the seed `seed`, without running them again. The story is then what [`Vm::reset`] with that seed would leave, and still untouched.
    ///
    /// The seed that the declarations last ran under, or that was last given this way, is taken whatever they did, and changes nothing.
    ///
    /// # Errors
    ///
    /// [`ReseedError::Touched`] for a story that was run, placed or written to since its declarations ran, and [`ReseedError::Drawn`] for another seed than theirs where they drew from the random generator or seeded it. The story is then as it was.
    pub fn reseed(&mut self, seed: i64) -> Result<(), ReseedError> {
        self.story.reseed(seed)
    }

    /// Gives the story the values of `preset` in the place of what its declarations gave it, before it is placed: the declarations run again where the preset's seed asks for it, as [`Vm::reseed`] says. Gives what they raised, and the values that were not applied.
    pub(super) fn begin_from(&mut self, preset: &StartPreset) -> Started {
        let declared = if self.story.reseed(preset.seed).is_err() {
            self.reset(Some(preset.seed))
        } else {
            Declared::default()
        };
        let skipped = self.story.apply_preset(preset);
        Started { declared, skipped }
    }
}

/// The whole number that `value` is, or the last on its side for one past 64 bits.
fn whole(value: &Literal) -> Option<i64> {
    let Literal::Number(number) = *value else {
        return None;
    };
    (number.is_finite() && libm::trunc(number) == number).then_some(number as i64)
}

/// The count that `value` is, or the largest there is for one past it.
fn whole_count(value: &Literal) -> Option<u32> {
    let count = whole(value).filter(|count| *count >= 0)?;
    Some(u32::try_from(count).unwrap_or(u32::MAX))
}

/// The frame and the name that the key `key` of a local names.
fn local_in(key: &str) -> Option<(usize, &str)> {
    let (frame, name) = key.strip_prefix(LOCAL_PREFIX)?.split_once(':')?;
    let is_number = frame.bytes().all(|byte| byte.is_ascii_digit());
    Some((frame.parse().ok().filter(|_| is_number)?, name))
}

/// How many turns had begun where the index of the turn is `index`.
fn turns_at(index: i64) -> u32 {
    let turns = index.saturating_add(1).max(0);
    u32::try_from(turns).unwrap_or(u32::MAX)
}

impl TakesLiterals for Story {
    fn heap(&mut self) -> &mut Heap {
        &mut self.heap
    }

    fn definition(&mut self, kind: &[u8], name: &[u8]) -> Option<TableId> {
        let kind = self.global_kind(self.heap.find(kind)?)?;
        let key = Value::String(self.heap.find(name)?);
        let held = self.heap.held(kind, key)?;
        held.as_table()
            .filter(|_| self.heap.is_member(kind, held, key))
    }

    fn with_changes(&mut self, definition: TableId, changes: TableId) -> TableId {
        self.changed_as_stated(definition, changes)
    }
}

impl Story {
    /// The value that `literal` writes, as a new value of the story, where a table that names a definition of the story's is that definition.
    pub(super) fn value_of_literal(&mut self, literal: &Literal) -> Value {
        write_literal(self, literal)
    }

    /// The counts of the program by their keys.
    fn count_keys(&mut self) -> Arc<Counted> {
        let held = self.count_keys.take();
        let held = held.filter(|keys| keys.is_of(&self.program));
        let keys = held.unwrap_or_else(|| Arc::new(Counted::of(&self.program)));
        self.count_keys = Some(Arc::clone(&keys));
        keys
    }

    /// The stores that the declarations left, by their keys.
    fn store_keys(&mut self) -> Arc<Stores> {
        let declared = self.initial.stores();
        let heap = &self.heap;
        let keys = self.stores.take();
        let keys = keys.unwrap_or_else(|| Arc::new(declared.keyed(heap)));
        self.stores = Some(Arc::clone(&keys));
        keys
    }

    fn list_values(&mut self) -> SaveValues {
        let counts = self.count_keys();
        let stores = self.store_keys();
        let opaque = self.opaque_tables();
        let (seed, draw) = self.random.state();
        let mut values = Vec::from([SaveValue {
            key: SEED.into(),
            value: Literal::Number(seed as f64),
        }]);
        for (key, path) in stores.iter() {
            let value = self
                .heap
                .literal_without(self.value_of_store(path), &opaque);
            values.extend(value.map(|value| SaveValue {
                key: key.clone(),
                value,
            }));
        }
        let mut visited_at = BTreeMap::new();
        for (key, Count { id, .. }) in counts.iter() {
            let visits = self.counts.visits_of(id);
            if visits.count > 0 {
                let turn = i64::from(visits.turn).saturating_sub(1);
                visited_at.insert(key.clone(), turn);
            }
            if visits.count > 0 || !is_place_key(key) {
                values.push(SaveValue {
                    key: key.clone(),
                    value: Literal::Number(f64::from(visits.count)),
                });
            }
        }
        SaveValues {
            values,
            frames: match &self.loaded {
                Some(loaded) => self.listed_loaded(loaded),
                None => self.listed_frames(),
            },
            draw,
            turn: i64::from(self.turns()).saturating_sub(1),
            visited_at,
        }
    }

    /// Writes `change`, or says why it is not written.
    fn apply(&mut self, change: &SaveValue) -> Result<(), SkipReason> {
        let SaveValue { key, value } = change;
        if key == SEED {
            let seed = whole(value).ok_or(SkipReason::WrongType)?;
            self.random.seed(seed);
            return Ok(());
        }
        if is_count_key(key) || key.starts_with(FORM_PREFIX) {
            let count = self.count_named(key).ok_or(SkipReason::UnknownKey)?;
            let visits = whole_count(value).ok_or(SkipReason::WrongType)?;
            let was = self.counts.visits_of(count);
            let turn = if was.count == 0 {
                self.turns()
            } else {
                was.turn
            };
            self.set_visits(count, visits, turn);
            return Ok(());
        }
        if let Some(path) = self.store_keys().get(key) {
            return self.apply_store(path, value);
        }
        let (frame, name) = local_in(key).ok_or(SkipReason::UnknownKey)?;
        let frames = self.loaded.as_ref().map(|loaded| &loaded.frames);
        let frames = frames.unwrap_or(&self.frames);
        let place = local_named(frames, &self.heap, frame, name).ok_or(SkipReason::UnknownKey)?;
        let value = self.value_of_literal(value);
        let frames = self.loaded.as_mut().map(|loaded| &mut loaded.frames);
        let frames = frames.unwrap_or(&mut self.frames);
        if let Some(cell) = write_local(frames, &mut self.heap, place, value) {
            self.note_written_cell(cell);
        }
        Ok(())
    }

    fn apply_store(&mut self, path: &StorePath, value: &Literal) -> Result<(), SkipReason> {
        if !self.is_store_writable(path) {
            return Err(SkipReason::UnknownKey);
        }
        self.write_store(path, value);
        Ok(())
    }

    /// The number of the count that `key` names.
    fn count_named(&mut self, key: &str) -> Option<u32> {
        if let Some(form) = key.strip_prefix(FORM_PREFIX) {
            let symbol = placed_count(&self.program, form)?;
            return self.program.count_id(symbol);
        }
        self.count_keys().get(key).map(|count| count.id)
    }

    /// Has the symbol of the count `id` be visited `count` times, the last of them when `turn` turns had begun.
    fn set_visits(&mut self, id: u32, count: u32, turn: u32) {
        let visits = if count > 0 {
            Visits { count, turn }
        } else {
            Visits::default()
        };
        let turns = self.turns();
        self.counts.take(turns, [(id, visits)]);
    }

    /// Gives a story whose declarations have just run the values of `preset`, those of the fields of a store after its own, and gives the values that it does not take.
    fn apply_preset(&mut self, preset: &StartPreset) -> Vec<SkippedValue> {
        if let Some(draw) = preset.draw {
            self.random.go_on_from(draw);
        }
        if let Some(turn) = preset.turn {
            self.counts.take(turns_at(turn.saturating_sub(1)), []);
        }
        let reasons = self.apply_preset_values(preset);
        let skipped = preset.values.iter().zip(reasons);
        let skipped = skipped.filter_map(|(value, applied)| {
            let key = value.key.clone();
            let reason = applied.err()?;
            Some(SkippedValue { key, reason })
        });
        skipped.collect()
    }

    /// Whether each value of `preset` was applied.
    fn apply_preset_values(&mut self, preset: &StartPreset) -> Vec<Result<(), SkipReason>> {
        let mut applied = Vec::with_capacity(preset.values.len());
        let keys = self.store_keys();
        let mut stores = Vec::new();
        for (place, SaveValue { key, value }) in preset.values.iter().enumerate() {
            applied.push(Err(SkipReason::UnknownKey));
            if let Some(path) = keys.get(key) {
                stores.push((path, place, value));
            }
        }
        stores.sort_by_key(|(path, ..)| path.is_field());
        for (path, place, value) in stores {
            if let Some(applied) = applied.get_mut(place) {
                *applied = self.apply_store(path, value);
            }
        }
        let counts = preset.values.iter().zip(&mut applied);
        for (SaveValue { key, value }, applied) in
            counts.filter(|(value, _)| is_count_key(&value.key))
        {
            let Some(id) = self.count_named(key) else {
                continue;
            };
            *applied = whole_count(value)
                .map(|count| {
                    let turn = preset.visited_at.get(key);
                    let turn = turn.map_or_else(|| self.turns(), |turn| turns_at(*turn));
                    self.set_visits(id, count, turn);
                })
                .ok_or(SkipReason::WrongType);
        }
        applied
    }

    fn reseed(&mut self, seed: i64) -> Result<(), ReseedError> {
        if !self.untouched {
            return Err(ReseedError::Touched);
        }
        if self.initial.seed() == seed {
            return Ok(());
        }
        if self.initial.used_random() {
            return Err(ReseedError::Drawn);
        }
        self.initial.reseed(seed);
        self.random = super::Random::new(seed);
        self.move_on();
        Ok(())
    }
}

#[cfg(test)]
mod tests;
