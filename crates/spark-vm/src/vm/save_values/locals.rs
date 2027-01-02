//! The locals of a call stack by their frames, as an editor lists and writes them.
//!
//! The call stack is the one that the story's current thread has, or the one that a save wrote whose values alone were loaded ([`LoadedFrames`]), which stands nowhere in the program.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;

use spark_program::SymbolId;

use super::{FrameLink, SavedFrame, SavedLocal};
use crate::heap::{CellId, Heap, Marker, Trace};
use crate::value::Value;
use crate::vm::Story;
use crate::vm::flow::Position;
use crate::vm::frame::{Captured, Frames, LocalSlot};
use crate::vm::globals::referred;
use crate::vm::land::{flow_symbol, scopes_of_flows};

/// The call stack of a save whose values alone were loaded.
#[derive(Clone, Debug)]
pub(in crate::vm) struct LoadedFrames {
    pub(in crate::vm) frames: Frames,
    /// The name of the flow that each frame stood in, where it stood in one.
    pub(in crate::vm) flows: Vec<Option<Box<[u8]>>>,
}

impl Trace for LoadedFrames {
    fn trace(&self, marker: &mut Marker<'_>) {
        self.frames.trace(marker);
    }
}

/// A local of a call stack: its frame, its scope there and its place in the scope.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct LocalPlace {
    frame: usize,
    scope: usize,
    local: usize,
}

/// The locals of `scope` that a script reads by their names, in the order of the names: of two declarations of one name the newest, and none that the compiler made.
fn readable<'scope>(scope: &'scope [LocalSlot], heap: &Heap) -> Vec<(usize, &'scope LocalSlot)> {
    let mut newest: Vec<(usize, &LocalSlot)> = Vec::new();
    for (place, local) in scope.iter().enumerate() {
        let name = heap.string(local.name).unwrap_or_default();
        if name.contains(&b'$') {
            continue;
        }
        match newest.iter_mut().find(|(_, held)| held.name == local.name) {
            Some(held) if held.1.number < local.number => *held = (place, local),
            Some(_) => {}
            None => newest.push((place, local)),
        }
    }
    newest
}

/// The local that the name `name` reads in the frame numbered `frame` of `frames`: that of the innermost scope which has one.
pub(super) fn local_named(
    frames: &Frames,
    heap: &Heap,
    frame: usize,
    name: &str,
) -> Option<LocalPlace> {
    let name = heap.find(name.as_bytes())?;
    (0..frames.scopes_in(frame)).rev().find_map(|scope| {
        let locals = readable(frames.locals_in(frame, scope), heap);
        let held = locals.into_iter().find(|(_, held)| held.name == name);
        held.map(|(local, _)| LocalPlace {
            frame,
            scope,
            local,
        })
    })
}

/// Gives the local at `place` of `frames` the value `value`, which a variable that the local refers to takes in its place.
pub(super) fn write_local(frames: &mut Frames, heap: &mut Heap, place: LocalPlace, value: Value) {
    let range = frames.range_in(place.frame, place.scope);
    let at = range.start.saturating_add(place.local);
    match frames.at(at).map(|local| local.value) {
        Some(Value::VarPtr(cell)) => {
            heap.set_cell(referred(heap, cell), value);
        }
        Some(_) => frames.set_at(at, value),
        None => {}
    }
}

/// The scope that each captured variable of `frames` is declared in and read by its name from, by the cell it lives in.
fn owners(frames: &Frames, heap: &Heap) -> BTreeMap<CellId, LocalPlace> {
    let mut owners = BTreeMap::new();
    for frame in 0..frames.depth() {
        for scope in 0..frames.scopes_in(frame) {
            for (local, held) in readable(frames.locals_in(frame, scope), heap) {
                if let Some(cell) = held.captured() {
                    let place = LocalPlace {
                        frame,
                        scope,
                        local,
                    };
                    owners.entry(referred(heap, cell)).or_insert(place);
                }
            }
        }
    }
    owners
}

impl Story {
    /// The frames of the story's current thread, the outermost first.
    pub(super) fn listed_frames(&self) -> Vec<SavedFrame> {
        let frames = &self.frames;
        let owners = owners(frames, &self.heap);
        let returns = frames.list().iter().skip(1).map(|frame| frame.return_to);
        let positions = returns.chain([self.position]);
        let listed = (0..frames.depth()).zip(positions);
        listed
            .map(|(place, position)| {
                let chunk = position.and_then(|at| self.chunk(at.sequence(), at.entry()));
                let address = position.zip(chunk);
                let address = address.map(|(at, chunk)| chunk.address(at.instruction()));
                let flow = position.filter(|_| address.is_some());
                let flow = flow.and_then(|at| flow_symbol(&self.program, at.sequence()));
                SavedFrame {
                    flow: flow.and_then(|flow| self.symbol_text(flow)),
                    address,
                    scopes: self.listed_scopes(frames, place),
                    scope_flows: position.map_or_else(Vec::new, |at| self.scope_flows(at)),
                    links: self.links_of(frames, place, &owners),
                }
            })
            .collect()
    }

    /// The frames that `loaded` holds, the outermost first.
    pub(super) fn listed_loaded(&self, loaded: &LoadedFrames) -> Vec<SavedFrame> {
        let listed = loaded.flows.iter().enumerate();
        listed
            .map(|(place, flow)| {
                let position = flow.as_deref().and_then(|flow| self.place_named(flow));
                let position = position.map(|place| place.position);
                SavedFrame {
                    flow: flow
                        .as_deref()
                        .map(|flow| String::from_utf8_lossy(flow).into_owned()),
                    address: None,
                    scopes: self.listed_scopes(&loaded.frames, place),
                    scope_flows: position.map_or_else(Vec::new, |at| self.scope_flows(at)),
                    links: Vec::new(),
                }
            })
            .collect()
    }

    fn symbol_text(&self, symbol: SymbolId) -> Option<String> {
        let name = self.program.symbol_name(symbol)?;
        Some(String::from_utf8_lossy(name).into_owned())
    }

    /// The flows whose parameters the scopes after the first hold of a frame that stands at `position`.
    fn scope_flows(&self, position: Position) -> Vec<String> {
        let flows = scopes_of_flows(&self.program, position.sequence());
        let flows = flows.into_iter().flatten();
        flows.filter_map(|flow| self.symbol_text(flow)).collect()
    }

    /// The locals of each scope of the frame numbered `frame` of `frames`.
    fn listed_scopes(&self, frames: &Frames, frame: usize) -> Vec<Vec<SavedLocal>> {
        let opaque = self.opaque_tables();
        let scopes = (0..frames.scopes_in(frame)).map(|scope| {
            let locals = readable(frames.locals_in(frame, scope), &self.heap).into_iter();
            let locals = locals.map(|(_, local)| {
                let name = self.heap.string(local.name).unwrap_or_default();
                let has_many = matches!(local.value, Value::Tuple(_));
                let value = (!has_many).then(|| self.plain(local.value));
                SavedLocal {
                    name: String::from_utf8_lossy(name).into_owned(),
                    value: value.and_then(|value| self.heap.literal_without(value, &opaque)),
                }
            });
            locals.collect()
        });
        scopes.collect()
    }

    /// The locals of the frame numbered `frame` of `frames` that refer to one of the same name in another frame, whose place `owners` says.
    fn links_of(
        &self,
        frames: &Frames,
        frame: usize,
        owners: &BTreeMap<CellId, LocalPlace>,
    ) -> Vec<FrameLink> {
        let mut seen = Vec::new();
        let mut links = Vec::new();
        for scope in (0..frames.scopes_in(frame)).rev() {
            for (_, local) in readable(frames.locals_in(frame, scope), &self.heap) {
                if seen.contains(&local.name) {
                    continue;
                }
                seen.push(local.name);
                let Value::VarPtr(cell) = local.value else {
                    continue;
                };
                if local.captured != Captured::No {
                    continue;
                }
                let owner = owners.get(&referred(&self.heap, cell));
                let is_named_alike = |owner: &&LocalPlace| {
                    let locals = frames.locals_in(owner.frame, owner.scope);
                    let held = locals.get(owner.local);
                    owner.frame != frame && held.is_some_and(|held| held.name == local.name)
                };
                if let Some(owner) = owner.filter(is_named_alike) {
                    let name = self.heap.string(local.name).unwrap_or_default();
                    links.push(FrameLink {
                        name: String::from_utf8_lossy(name).into_owned(),
                        frame: owner.frame,
                        scope: owner.scope,
                    });
                }
            }
        }
        links
    }
}
