//! The saved form of a place as JSON.
//!
//! A chunk's id and an instruction's offset change whenever the compiler lays a program out differently, so a save names a place by its [`Form`]. A [`FormWriter`] writes the forms of one program's places, and at the end of the save what they refer to. The functions beside it read both back, and [`Finder`](super::placing::Finder) finds the place a form means.

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt::Write as _;

use spark_program::{Address, Place, Program, SymbolId};

use super::json::{Json, Writer};
use crate::heap::NoMemory;
use crate::vm::{
    Anchor, Binding, BodyOf, Bound, Form, Forms, Head, Level, Listing, Offset, Owners, PartKind,
    PartList, PartRef, Position, Print, Role, Source, SymbolForm, Window, binding_of,
};

/// What the name of a flow begins with where it stands for the writes among a script's declarations, before the script's uri, in which each `.` is `%2E`.
const WRITES_PREFIX: &[u8] = b"$include:";

/// A `.` in that uri.
const DOT: &[u8] = b"%2E";

/// The layout of the code that binds the parameters of a flow without any.
const BINDS_NOTHING: &str = "none";

/// The name a save writes a kind of parts by.
const fn name_of(kind: PartKind) -> &'static str {
    match kind {
        PartKind::Function => "functions",
        PartKind::Alternator => "alternators",
        PartKind::Choice => "choices",
        PartKind::Head => "heads",
    }
}

/// The 16 hexadecimal digits of a print.
fn digits_of(print: Print) -> String {
    let mut digits = String::new();
    for word in print {
        if write!(digits, "{:08x}", word.cast_unsigned()).is_err() {
            break;
        }
    }
    digits
}

/// The print that `text` writes as [`digits_of`] does.
pub(super) fn print_in(text: &[u8]) -> Option<Print> {
    let word = |digits: &[u8]| {
        let digits = core::str::from_utf8(digits).ok()?;
        let is_word = digits.len() == 8 && digits.bytes().all(|byte| byte.is_ascii_hexdigit());
        let word = u32::from_str_radix(digits, 16).ok();
        word.filter(|_| is_word).map(u32::cast_signed)
    };
    let (first, second) = text.split_at_checked(8)?;
    Some([word(first)?, word(second)?])
}

/// The layout of the code that binds the parameters of `symbol`, as a save writes it beside a frame that was entered by it. `None` for a symbol that no frame is entered by.
pub(super) fn binding_text(program: &Program, symbol: SymbolId) -> Option<String> {
    binding_of(program, symbol).map(|binding| match binding {
        Binding::Nothing => BINDS_NOTHING.into(),
        Binding::Code(layout) => digits_of(layout),
    })
}

/// Writes the member `name` with the count `value`.
pub(super) fn count(json: &mut Writer, name: &[u8], value: usize) -> Result<(), NoMemory> {
    json.name(name)?;
    json.whole(i64::try_from(value).unwrap_or(i64::MAX))
}

/// Writes the member `name` with the string `value`.
pub(super) fn text(json: &mut Writer, name: &[u8], value: &[u8]) -> Result<(), NoMemory> {
    json.name(name)?;
    json.string(value)
}

/// Writes the member `name` with the list of `values`.
fn names(json: &mut Writer, name: &[u8], values: &[Box<[u8]>]) -> Result<(), NoMemory> {
    json.name(name)?;
    json.open_list()?;
    for value in values {
        json.string(value)?;
    }
    json.close_list()
}

/// Writes the forms of places in one program.
pub(super) struct FormWriter<'program> {
    program: &'program Program,
    forms: Forms<'program>,
    /// What each symbol without a name belongs to, once one was written.
    owners: Option<Owners>,
}

impl<'program> FormWriter<'program> {
    pub(super) const fn new(program: &'program Program) -> Self {
        Self {
            program,
            forms: Forms::new(program),
            owners: None,
        }
    }

    /// Writes `position`, or null for a story that stands nowhere.
    pub(super) fn position(
        &mut self,
        json: &mut Writer,
        position: Option<Position>,
    ) -> Result<(), NoMemory> {
        match position.and_then(|position| self.forms.position(position)) {
            Some(form) => write_form(json, &form),
            None => json.null(),
        }
    }

    /// Writes the choice that the instruction at `address` raises, and says whether it has a form.
    pub(super) fn choice(&mut self, json: &mut Writer, address: Address) -> Result<bool, NoMemory> {
        let form = self.forms.choice(address);
        if let Some(form) = &form {
            write_form(json, form)?;
        }
        Ok(form.is_some())
    }

    /// Writes `symbol` by its name, or by its statement and part where it has none.
    pub(super) fn symbol(&mut self, json: &mut Writer, symbol: SymbolId) -> Result<(), NoMemory> {
        json.open_map()?;
        let owners = self.owners.get_or_insert_with(|| Owners::of(self.program));
        match self.forms.symbol(symbol, owners) {
            Some(SymbolForm::Named(name)) => text(json, b"n", &name)?,
            Some(SymbolForm::Part { levels, part }) => {
                write_levels(json, &levels, None)?;
                text(json, b"k", name_of(part.kind).as_bytes())?;
                count(json, b"i", part.index)?;
                count(json, b"pl", part.list)?;
            }
            None => {
                let label = self.program.symbol_label(symbol);
                text(json, b"gone", &label.unwrap_or_default())?;
            }
        }
        json.close_map()
    }

    /// Writes the instruction at `address` in the compact form, which is found only while its statement reads as it did and stands where it stood: the place of each body's block and of the statement in it, the statement's print and the offset. An address that names no instruction is passed over.
    pub(super) fn address(&self, json: &mut Writer, address: Address) -> Result<(), NoMemory> {
        let program = self.program;
        let mut path = Vec::new();
        let mut held = program.holder(address.chunk());
        let mut top = None;
        while let Some((body, entry)) = held {
            held = if let Place::Block { owner, block, .. } = body.place() {
                path.push((i64::from(block), entry));
                program.holder(owner)
            } else {
                path.push((-1, entry));
                top = Some(body);
                None
            };
        }
        let chunk = program.chunk(address.chunk());
        let (Some(top), Some(chunk)) = (top, chunk) else {
            return Ok(());
        };
        let mut form = Writer::default();
        form.open_map()?;
        form.name(b"l")?;
        form.open_list()?;
        for (block, entry) in path.iter().rev() {
            form.open_list()?;
            form.whole(*block)?;
            form.whole(i64::try_from(*entry).unwrap_or(i64::MAX))?;
            form.close_list()?;
        }
        form.close_list()?;
        text(&mut form, b"p", digits_of(chunk.fingerprint()).as_bytes())?;
        form.name(b"o")?;
        form.whole(address.offset().into())?;
        if let Place::Flow { symbol, .. } = top.place() {
            let name = program.symbol_name(symbol).unwrap_or_default();
            text(&mut form, b"f", name)?;
        } else {
            text(&mut form, b"d", top.script())?;
        }
        form.close_map()?;
        json.string(form.text())
    }

    /// Writes the members `listings` and `parts`, what every form that was written refers to.
    pub(super) fn finish(&self, json: &mut Writer) -> Result<(), NoMemory> {
        let source = self.forms.source();
        json.name(b"listings")?;
        json.open_list()?;
        for listing in &source.listings {
            json.open_map()?;
            count(json, b"n", listing.length)?;
            json.name(b"windows")?;
            json.open_list()?;
            for window in &listing.windows {
                json.open_list()?;
                json.whole(i64::try_from(window.from).unwrap_or(i64::MAX))?;
                for print in &window.prints {
                    json.string(digits_of(*print).as_bytes())?;
                }
                json.close_list()?;
            }
            json.close_list()?;
            json.close_map()?;
        }
        json.close_list()?;
        json.name(b"parts")?;
        json.open_list()?;
        for list in &source.parts {
            json.open_map()?;
            text(json, b"k", name_of(list.kind).as_bytes())?;
            json.name(b"l")?;
            json.open_list()?;
            for print in &list.prints {
                json.string(digits_of(*print).as_bytes())?;
            }
            json.close_list()?;
            json.close_map()?;
        }
        json.close_list()
    }
}

fn write_form(json: &mut Writer, form: &Form) -> Result<(), NoMemory> {
    json.open_map()?;
    write_levels(json, &form.levels, form.bound.as_ref())?;
    json.name(b"a")?;
    let part = match form.anchor {
        Anchor::Start => return finish_form(json, b"start"),
        Anchor::End => return finish_form(json, b"end"),
        Anchor::Done => return finish_form(json, b"done"),
        Anchor::After(part) => (&b"after"[..], part),
        Anchor::Break(part) => (&b"brk"[..], part),
        Anchor::Choice(part) => (&b"ch"[..], part),
        Anchor::Inside(offset, layout) => {
            json.open_list()?;
            json.whole(offset.written.into())?;
            json.string(digits_of(layout).as_bytes())?;
            if offset.unwritten > 0 {
                json.whole(offset.unwritten.into())?;
            }
            json.close_list()?;
            return json.close_map();
        }
    };
    let (name, part) = part;
    json.open_map()?;
    json.name(name)?;
    json.open_list()?;
    json.whole(i64::try_from(part.list).unwrap_or(i64::MAX))?;
    json.string(name_of(part.kind).as_bytes())?;
    json.whole(i64::try_from(part.index).unwrap_or(i64::MAX))?;
    json.close_list()?;
    json.close_map()?;
    json.close_map()
}

/// Writes an anchor that is one word, and closes the form.
fn finish_form(json: &mut Writer, anchor: &[u8]) -> Result<(), NoMemory> {
    json.string(anchor)?;
    json.close_map()
}

/// Writes the member `st`, the bodies `levels` with what the flows around the place bound.
fn write_levels(
    json: &mut Writer,
    levels: &[Level],
    bound: Option<&Bound>,
) -> Result<(), NoMemory> {
    json.name(b"st")?;
    json.open_map()?;
    json.name(b"levels")?;
    json.open_list()?;
    for (depth, level) in levels.iter().enumerate() {
        json.open_map()?;
        count(json, b"s", level.listing)?;
        count(json, b"at", level.entry)?;
        match &level.of {
            BodyOf::Flow(name) => text(json, b"flow", name)?,
            BodyOf::Script(script, Role::Globals) => text(json, b"decl", script)?,
            BodyOf::Script(script, Role::Writes) => {
                let parts = script.split(|byte| *byte == b'.');
                let script = parts.collect::<Vec<_>>().join(DOT);
                json.name(b"flow")?;
                json.strings(&[WRITES_PREFIX, &script])?;
            }
            BodyOf::Block { head, looped } => {
                match head {
                    Head::Part(part) => {
                        count(json, b"p", part.list)?;
                        text(json, b"k", name_of(part.kind).as_bytes())?;
                        count(json, b"i", part.index)?;
                    }
                    Head::Index(block) => count(json, b"block", *block as usize)?,
                }
                if let Some(layout) = looped {
                    text(json, b"loop", digits_of(*layout).as_bytes())?;
                }
            }
        }
        if let Some(bound) = bound.filter(|_| depth == 0) {
            names(json, b"params", &bound.own)?;
            if let Some(scene) = &bound.scene {
                names(json, b"scene", scene)?;
            }
        }
        json.close_map()?;
    }
    json.close_list()?;
    json.close_map()
}

/// The kind of parts that a save names `name`.
fn kind_of(name: &[u8]) -> Option<PartKind> {
    let mut kinds = PartKind::ALL.into_iter();
    kinds.find(|kind| name_of(*kind).as_bytes() == name)
}

/// The part that `list`, `kind` and `index` name.
fn read_part(list: Json<'_>, kind: Json<'_>, index: Json<'_>) -> Option<PartRef> {
    Some(PartRef {
        list: list.index()?,
        kind: kind_of(kind.text()?)?,
        index: index.index()?,
    })
}

/// The bodies that the member `st` of `form` lists.
fn read_levels(form: Json<'_>) -> Option<Vec<Level>> {
    let levels = form.member("st")?.member("levels")?;
    let levels: Vec<Level> = levels.items().map(read_level).collect::<Option<_>>()?;
    (!levels.is_empty()).then_some(levels)
}

fn read_level(level: Json<'_>) -> Option<Level> {
    let of = if let Some(name) = level.member("flow") {
        let name = name.text()?;
        match name.strip_prefix(WRITES_PREFIX) {
            Some(script) => BodyOf::Script(with_dots(script).into(), Role::Writes),
            None => BodyOf::Flow(name.into()),
        }
    } else if let Some(script) = level.member("decl") {
        BodyOf::Script(script.text()?.into(), Role::Globals)
    } else {
        let head = match level.member("p") {
            Some(list) => Head::Part(read_part(list, level.member("k")?, level.member("i")?)?),
            None => Head::Index(u32::try_from(level.member("block")?.index()?).ok()?),
        };
        let looped = match level.member("loop") {
            Some(layout) => Some(print_in(layout.text()?)?),
            None => None,
        };
        BodyOf::Block { head, looped }
    };
    Some(Level {
        listing: level.member("s")?.index()?,
        entry: level.member("at")?.index()?,
        of,
    })
}

/// `script` with each `%2E` read as the `.` it stands for.
fn with_dots(script: &[u8]) -> Vec<u8> {
    let mut read = Vec::with_capacity(script.len());
    let mut left = script;
    while let Some((byte, rest)) = left.split_first() {
        if let Some(rest) = left.strip_prefix(DOT) {
            read.push(b'.');
            left = rest;
        } else {
            read.push(*byte);
            left = rest;
        }
    }
    read
}

/// The form that `form` writes, or `None` where it writes none.
pub(super) fn read_form(form: Json<'_>) -> Option<Form> {
    let levels = read_levels(form)?;
    let anchor = form.member("a")?;
    let first = form.member("st")?.member("levels")?.items().next()?;
    let names = |name: &str| -> Option<Vec<Box<[u8]>>> {
        let names = first.member(name)?.items();
        names.map(|name| name.text().map(Box::from)).collect()
    };
    Some(Form {
        levels,
        anchor: read_anchor(anchor)?,
        bound: names("params").map(|own| Bound {
            own,
            scene: names("scene"),
        }),
    })
}

fn read_anchor(anchor: Json<'_>) -> Option<Anchor> {
    if let Some(word) = anchor.text() {
        return match word {
            b"start" => Some(Anchor::Start),
            b"end" => Some(Anchor::End),
            b"done" => Some(Anchor::Done),
            _ => None,
        };
    }
    if anchor.is_list() {
        let mut items = anchor.items();
        let words = |item: Json<'_>| u32::try_from(item.whole()?).ok();
        let written = words(items.next()?)?;
        let layout = print_in(items.next()?.text()?)?;
        let unwritten = items.next().map_or(Some(0), words)?;
        return Some(Anchor::Inside(Offset { written, unwritten }, layout));
    }
    let (name, part) = anchor.members().next()?;
    let mut part = part.items();
    let part = read_part(part.next()?, part.next()?, part.next()?)?;
    match name {
        b"after" => Some(Anchor::After(part)),
        b"brk" => Some(Anchor::Break(part)),
        b"ch" => Some(Anchor::Choice(part)),
        _ => None,
    }
}

/// The form of a symbol that `form` writes. `None` for one that writes none, as that of a symbol which already named nothing when the save was written.
pub(super) fn read_symbol(form: Json<'_>) -> Option<SymbolForm> {
    if let Some(name) = form.member("n") {
        return Some(SymbolForm::Named(name.text()?.into()));
    }
    Some(SymbolForm::Part {
        levels: read_levels(form)?,
        part: read_part(form.member("pl")?, form.member("k")?, form.member("i")?)?,
    })
}

/// What the forms of the save `save` refer to, or `None` where its listings or its parts are none.
pub(super) fn read_source(save: Json<'_>) -> Option<Source> {
    let prints = |items: &mut dyn Iterator<Item = Json<'_>>| -> Option<Vec<Print>> {
        items.map(|print| print_in(print.text()?)).collect()
    };
    let window = |window: Json<'_>| {
        let mut items = window.items();
        Some(Window {
            from: items.next()?.index()?,
            prints: prints(&mut items)?,
        })
    };
    let listings = save.member("listings")?.items().map(|listing| {
        let windows = listing.member("windows")?.items().map(window);
        Some(Listing {
            length: listing.member("n")?.index()?,
            windows: windows.collect::<Option<_>>()?,
        })
    });
    let parts = save.member("parts")?.items().map(|list| {
        Some(PartList {
            kind: kind_of(list.member("k")?.text()?)?,
            prints: prints(&mut list.member("l")?.items())?,
        })
    });
    Some(Source {
        listings: listings.collect::<Option<_>>()?,
        parts: parts.collect::<Option<_>>()?,
    })
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec::Vec;

    use spark_program::{Address, Program};

    use super::super::json::{Document, Writer};
    use super::super::placing::Finder;
    use super::{FormWriter, read_form, read_source, read_symbol};
    use crate::vm::Position;

    /// Every place of `program`: each instruction of each statement, the end of its code and the end of each body.
    fn places(program: &Program) -> Vec<Position> {
        let mut places = Vec::new();
        for body in program.sequences() {
            for (entry, chunk) in body.chunks().iter().enumerate() {
                let end = u32::try_from(chunk.code().len()).unwrap();
                places.extend((0..=end).map(|at| Position::new(body.id(), entry, at)));
            }
            if !matches!(body.place(), spark_program::Place::Declarations { .. }) {
                places.push(Position::new(body.id(), body.chunks().len(), 0));
            }
        }
        places
    }

    #[test]
    fn every_place_and_every_symbol_of_a_program_is_found_again_by_its_form() {
        let cases = [
            (
                "program-flows",
                "resumes-a-scene-from-a-save-taken-inside-a-thread-it-forked",
            ),
            (
                "saves",
                "is-placed-with-a-warning-after-the-loop-its-newest-position-was-9b0f10db",
            ),
            (
                "packed-luau-values-3220",
                "a-table-of-three-closures-and-a-call-that-pauses",
            ),
        ];
        for (area, name) in cases {
            let program = spark_corpus::program(area, name).unwrap();
            let program = Arc::new(Program::from_bytes(&program).unwrap());
            let places = places(&program);
            let symbols: Vec<_> = (0..program.symbol_count())
                .filter_map(|number| program.symbol(u32::try_from(number).unwrap()))
                .filter(|symbol| program.definition(*symbol).unwrap().kind.is_some())
                .collect();

            let mut writer = FormWriter::new(&program);
            let mut json = Writer::default();
            json.open_map().unwrap();
            json.name(b"places").unwrap();
            json.open_list().unwrap();
            for place in &places {
                writer.position(&mut json, Some(*place)).unwrap();
            }
            json.close_list().unwrap();
            json.name(b"symbols").unwrap();
            json.open_list().unwrap();
            for symbol in &symbols {
                writer.symbol(&mut json, *symbol).unwrap();
            }
            json.close_list().unwrap();
            writer.finish(&mut json).unwrap();
            json.close_map().unwrap();

            let document = Document::read(json.text()).unwrap();
            let save = document.root();
            let source = read_source(save).unwrap();
            let mut finder = Finder::new(&program, &source);
            for (place, form) in places.iter().zip(save.member("places").unwrap().items()) {
                let form = read_form(form).unwrap();
                let found = finder.position(&form).unwrap();
                assert_eq!(found, *place, "{form:?}");
            }
            for (symbol, form) in symbols.iter().zip(save.member("symbols").unwrap().items()) {
                let form = read_symbol(form).unwrap();
                assert_eq!(finder.symbol(&form), Some(*symbol), "{form:?}");
            }
        }
    }

    #[test]
    fn a_choice_is_found_again_at_the_instruction_that_raises_it() {
        let program =
            spark_corpus::program("choices", "sticky-choices-stay-sticky-after-one-is-chosen")
                .unwrap();
        let program = Program::from_bytes(&program).unwrap();
        let mut writer = FormWriter::new(&program);
        let mut raised = Vec::new();
        let mut json = Writer::default();
        json.open_map().unwrap();
        json.name(b"choices").unwrap();
        json.open_list().unwrap();
        for chunk in program.chunks() {
            for (at, instruction) in (0..).zip(chunk.code()) {
                let address: Address = chunk.address(at);
                let raises = matches!(instruction, spark_program::Instruction::Choice { .. });
                assert_eq!(writer.choice(&mut json, address), Ok(raises));
                raised.extend(raises.then_some(address));
            }
        }
        json.close_list().unwrap();
        writer.finish(&mut json).unwrap();
        json.close_map().unwrap();

        let document = Document::read(json.text()).unwrap();
        let source = read_source(document.root()).unwrap();
        let mut finder = Finder::new(&program, &source);
        let forms = document.root().member("choices").unwrap().items();
        let found = forms.map(|form| finder.choice(&read_form(form).unwrap()).unwrap().1);
        assert_eq!(found.collect::<Vec<_>>(), raised);
        assert!(raised.len() > 1);
    }
}
