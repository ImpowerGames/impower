//! The parts of what a line shows: text, raw text, tags and directives.
//!
//! A [`StoryPart`] is one piece of a line and plain data, so story text is a list of them wherever it stands: a value of the script, the text of a display table and what a beat shows. Two text parts that follow each other are one, and so are two raw parts, and neither is ever empty: whatever builds a list adds its parts through [`append_part`], which keeps that. A directive can hold story text of its own, whose directives can hold more. They nest no deeper than [`MOST_NESTED`] inside each other, so reading, comparing and dropping a part follows them without using up a call stack.
//!
//! Outside the VM a part is a map of its kind and what the kind holds, as `docs/engine/vm-surface.md` gives it. [`StoryPart::plain`] writes that map, and [`StoryPart::read`] reads one back.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::sync::Arc;
use alloc::vec::Vec;

use spark_program::{Data, Datum};

use crate::heap::{Buffer, NoMemory, joined, room_for};
use crate::value::SurfaceValue;

/// The most directives inside each other that a part holds, itself the outermost.
pub(crate) const MOST_NESTED: usize = 64;

/// How many lists and maps inside each other the most deeply nested directive is written as: for each directive its own map, the list of its parts and the map of a part, and the lists and maps of its clauses inside the last of them.
pub(crate) const MOST_LEVELS: usize = 3 * MOST_NESTED + 3;

const KIND: &[u8] = b"kind";
const TEXT: &[u8] = b"text";
const RAW: &[u8] = b"raw";
const TAG: &[u8] = b"tag";
const DIRECTIVE: &[u8] = b"directive";
const NAME: &[u8] = b"name";
const CLOSES: &[u8] = b"closes";
const ARGUMENT: &[u8] = b"argument";
const LEVEL: &[u8] = b"level";
const VALUE: &[u8] = b"value";
const CLASS_NAME: &[u8] = b"className";
const LOOK: &[u8] = b"look";
const CONTROL: &[u8] = b"control";
const TARGET: &[u8] = b"target";
const TO: &[u8] = b"to";
const ASSETS: &[u8] = b"assets";
const CLAUSES: &[u8] = b"clauses";
const WITH: &[u8] = b"with";
const INLINE: &[u8] = b"inline";

/// One piece of what a line shows.
#[derive(Clone, Debug, PartialEq)]
pub enum StoryPart {
    /// Text the script wrote or a value it printed, as its bytes. A backslash in it escapes the character after it.
    Text {
        /// The text.
        text: Box<[u8]>,
    },
    /// Text that a raw span wrote, which shows as it is written.
    Raw {
        /// The text.
        text: Box<[u8]>,
    },
    /// A tag, which changes how the text after it shows.
    Tag {
        /// The tag.
        tag: Arc<CompiledTag>,
    },
    /// A directive, which does something beside the text where it stands, as showing an image does.
    Directive {
        /// The directive.
        directive: Arc<CompiledDirective>,
    },
}

/// The style keys of a look, each with its value, in the order they are held.
pub type Styles = Vec<(Box<[u8]>, Box<[u8]>)>;

/// A tag of a line.
#[derive(Clone, Debug, PartialEq)]
pub enum CompiledTag {
    /// The end of what the newest open tag of the name covers.
    Closing {
        /// The tag's name.
        name: Box<[u8]>,
    },
    /// The start of what a tag covers, or a tag that covers nothing, as a wait does.
    Opening {
        /// The tag's name.
        name: Box<[u8]>,
        /// What the tag was given after its name, as it is written.
        argument: Option<Box<[u8]>>,
        /// How strong a stress or an effect is.
        level: Option<f64>,
        /// The number a tag of a speed, a pitch or a wait was given.
        value: Option<f64>,
        /// The style class of a look that has one.
        class_name: Option<Box<[u8]>>,
        /// The style keys that a look without a class adds, each with its value.
        look: Option<Styles>,
    },
}

/// What kind of thing a directive acts on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DirectiveKind {
    /// Images on the screen.
    Image,
    /// A layout of the screen.
    Layout,
    /// Assets to load before they show.
    Load,
    /// A cutscene.
    Cutscene,
    /// Sounds and music.
    Audio,
    /// Text of its own, which the directive holds.
    Text,
}

impl DirectiveKind {
    const ALL: [Self; 6] = [
        Self::Image,
        Self::Layout,
        Self::Load,
        Self::Cutscene,
        Self::Audio,
        Self::Text,
    ];

    /// The kind's name, as a directive's plain form writes it.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Image => "image",
            Self::Layout => "layout",
            Self::Load => "load",
            Self::Cutscene => "cutscene",
            Self::Audio => "audio",
            Self::Text => "text",
        }
    }

    fn named(name: &[u8]) -> Option<Self> {
        let kinds = Self::ALL.into_iter();
        kinds.rev().find(|kind| kind.name().as_bytes() == name)
    }
}

/// The value of a directive's clause.
#[derive(Clone, Debug, PartialEq)]
pub enum ClauseValue {
    /// A text, as it is written.
    Text(Box<[u8]>),
    /// A number, as a time in seconds is.
    Number(f64),
    /// The clause takes no value, and stands in the directive.
    Present,
}

/// The clauses of a directive or of one of its effects, each under its word, in the order they are held.
pub type Clauses = Vec<(Box<[u8]>, ClauseValue)>;

/// An effect that a directive runs with, and the effect's own clauses.
#[derive(Clone, Debug, PartialEq)]
pub struct CompiledWith {
    /// The effect's name.
    pub name: Box<[u8]>,
    /// The effect's clauses.
    pub clauses: Clauses,
}

/// A directive of a line.
#[derive(Clone, Debug, PartialEq)]
pub struct CompiledDirective {
    /// What the directive acts on.
    pub kind: DirectiveKind,
    /// What it does, as `show` does.
    pub control: Option<Box<[u8]>>,
    /// Where it does it.
    pub target: Option<Box<[u8]>>,
    /// The steps of the path it takes, when it was given one.
    pub to: Option<Vec<Box<[u8]>>>,
    /// The names of the assets it was given.
    pub assets: Vec<Box<[u8]>>,
    /// Its clauses.
    pub clauses: Clauses,
    /// The effects it runs with, which are none for a directive that names none.
    pub with: Vec<CompiledWith>,
    /// The story text it holds, when it holds any.
    pub text: Option<Vec<StoryPart>>,
    /// Whether its text is part of the line's.
    pub inline: bool,
    /// How many directives are inside each other here, this one the outermost.
    nesting: usize,
}

impl CompiledDirective {
    /// The same directive, holding the story text `parts`, without the directives of it that already nest [`MOST_NESTED`] deep.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for the text.
    pub(crate) fn holding(&self, parts: &[StoryPart]) -> Result<Self, NoMemory> {
        let mut kept = Vec::new();
        for part in parts {
            if nesting(part) < MOST_NESTED {
                append_part(&mut kept, part)?;
            }
        }
        let nesting = nesting_around(&kept);
        Ok(self.with_parts(kept, nesting))
    }

    /// The same directive, holding the story text `text`, which makes it nest `nesting` deep.
    fn with_parts(&self, text: Vec<StoryPart>, nesting: usize) -> Self {
        Self {
            kind: self.kind,
            control: self.control.clone(),
            target: self.target.clone(),
            to: self.to.clone(),
            assets: self.assets.clone(),
            clauses: self.clauses.clone(),
            with: self.with.clone(),
            text: Some(text),
            inline: self.inline,
            nesting,
        }
    }

    /// The directive as plain data: a map of the fields it has, under the names `docs/engine/vm-surface.md` gives.
    #[must_use]
    pub fn plain(&self) -> SurfaceValue {
        let mut fields = Fields::default();
        fields.add_text(KIND, Some(self.kind.name().as_bytes()));
        fields.add_text(CONTROL, self.control.as_deref());
        fields.add_text(TARGET, self.target.as_deref());
        if let Some(to) = &self.to {
            fields.add(TO, plain_texts(to));
        }
        fields.add(ASSETS, plain_texts(&self.assets));
        fields.add(CLAUSES, plain_clauses(&self.clauses));
        if !self.with.is_empty() {
            let effects = self.with.iter().map(|effect| {
                let mut fields = Fields::default();
                fields.add_text(NAME, Some(&effect.name));
                fields.add(CLAUSES, plain_clauses(&effect.clauses));
                fields.finish()
            });
            fields.add(WITH, SurfaceValue::List(effects.collect()));
        }
        if let Some(text) = &self.text {
            let parts = text.iter().map(StoryPart::plain);
            fields.add(TEXT, SurfaceValue::List(parts.collect()));
        }
        if self.inline {
            fields.add(INLINE, SurfaceValue::Bool(true));
        }
        fields.finish()
    }

    /// The text of a directive whose text is part of the line's.
    fn inline_text(&self) -> Option<&[StoryPart]> {
        let shows = self.kind == DirectiveKind::Text && self.inline;
        self.text.as_deref().filter(|_| shows)
    }
}

/// How many directives are inside each other in `part`, itself the outermost: none for a part that is no directive.
fn nesting(part: &StoryPart) -> usize {
    match part {
        StoryPart::Directive { directive } => directive.nesting,
        StoryPart::Text { .. } | StoryPart::Raw { .. } | StoryPart::Tag { .. } => 0,
    }
}

/// How many directives are inside each other in a directive that holds the story text `parts`.
fn nesting_around(parts: &[StoryPart]) -> usize {
    let inside = parts.iter().map(nesting).max();
    inside.unwrap_or(0).saturating_add(1)
}

/// The tag that `data` is, or `None` where it is not of a tag's shape. A program's reader has held each of its tags to that shape.
pub(crate) fn tag_of(data: &Data) -> Option<CompiledTag> {
    read_tag(&surface_of(data.get(), MOST_LEVELS)?)
}

/// The directive that `data` is, or `None` where it is not of a directive's shape. A program's reader has held each of its directives to that shape. A part of its text that nests past the depth a directive is read to is left out.
pub(crate) fn directive_of(data: &Data) -> Option<CompiledDirective> {
    read_directive(&surface_of(data.get(), MOST_LEVELS)?)
}

/// `datum` as a value, or `None` where it nests more than `levels` lists and maps inside each other. An element of a list that nests too deep is left out of the list, and a map that holds such an entry nests too deep itself.
fn surface_of(datum: Datum<'_>, levels: usize) -> Option<SurfaceValue> {
    Some(match datum {
        Datum::Nil => SurfaceValue::Nil,
        Datum::Bool(value) => SurfaceValue::Bool(value),
        Datum::Number(number) => SurfaceValue::Number(number),
        Datum::Text(text) => SurfaceValue::String(text.into()),
        Datum::List(values) => {
            let inside = levels.checked_sub(1)?;
            let values = values.filter_map(|value| surface_of(value, inside));
            SurfaceValue::List(values.collect())
        }
        Datum::Map(entries) => {
            let inside = levels.checked_sub(1)?;
            let entries =
                entries.map(|(key, value)| Some((key.into(), surface_of(value, inside)?)));
            SurfaceValue::Map(entries.collect::<Option<_>>()?)
        }
    })
}

impl StoryPart {
    /// The part as plain data: a map of `kind` and what the kind holds, under the names `docs/engine/vm-surface.md` gives.
    ///
    /// ```
    /// use spark_vm::{StoryPart, SurfaceValue};
    ///
    /// let part = StoryPart::Raw { text: b"a*b"[..].into() };
    ///
    /// let plain = part.plain();
    /// assert_eq!(
    ///     plain,
    ///     SurfaceValue::Map(vec![
    ///         (b"kind"[..].into(), SurfaceValue::String(b"raw"[..].into())),
    ///         (b"text"[..].into(), SurfaceValue::String(b"a*b"[..].into())),
    ///     ])
    /// );
    /// assert_eq!(StoryPart::read(&plain), Some(part));
    /// ```
    #[must_use]
    pub fn plain(&self) -> SurfaceValue {
        let (kind, held) = match self {
            Self::Text { text } => (TEXT, (TEXT, SurfaceValue::String(text.clone()))),
            Self::Raw { text } => (RAW, (TEXT, SurfaceValue::String(text.clone()))),
            Self::Tag { tag } => (TAG, (TAG, tag.plain())),
            Self::Directive { directive } => (DIRECTIVE, (DIRECTIVE, directive.plain())),
        };
        let (key, value) = held;
        let mut fields = Fields::default();
        fields.add(KIND, SurfaceValue::String(kind.into()));
        fields.add(key, value);
        fields.finish()
    }

    /// The part that `plain` is the plain form of, or `None` where it is the form of none. A field that a part of the kind does not have is passed over. Where a map names a key twice, the later entry stands, and a later nil entry clears the earlier one.
    #[must_use]
    pub fn read(plain: &SurfaceValue) -> Option<Self> {
        read_part(plain, MOST_NESTED)
    }
}

/// An entry of a map: its key and its value.
type Entry = (Box<[u8]>, SurfaceValue);

/// A map as it is written, field by field.
#[derive(Default)]
struct Fields(Vec<Entry>);

impl Fields {
    fn add(&mut self, name: &[u8], value: SurfaceValue) {
        self.0.push((name.into(), value));
    }

    fn add_text(&mut self, name: &[u8], text: Option<&[u8]>) {
        if let Some(text) = text {
            self.add(name, SurfaceValue::String(text.into()));
        }
    }

    fn add_number(&mut self, name: &[u8], number: Option<f64>) {
        if let Some(number) = number {
            self.add(name, SurfaceValue::Number(number));
        }
    }

    fn finish(self) -> SurfaceValue {
        SurfaceValue::Map(self.0)
    }
}

impl CompiledTag {
    /// The tag as plain data: a map of the fields it has, under the names `docs/engine/vm-surface.md` gives.
    #[must_use]
    pub fn plain(&self) -> SurfaceValue {
        let mut fields = Fields::default();
        match self {
            Self::Closing { name } => {
                fields.add_text(NAME, Some(name));
                fields.add(CLOSES, SurfaceValue::Bool(true));
            }
            Self::Opening {
                name,
                argument,
                level,
                value,
                class_name,
                look,
            } => {
                fields.add_text(NAME, Some(name));
                fields.add_text(ARGUMENT, argument.as_deref());
                fields.add_number(LEVEL, *level);
                fields.add_number(VALUE, *value);
                fields.add_text(CLASS_NAME, class_name.as_deref());
                if let Some(look) = look {
                    let mut styles = Fields::default();
                    for (key, style) in look {
                        styles.add_text(key, Some(style));
                    }
                    fields.add(LOOK, styles.finish());
                }
            }
        }
        fields.finish()
    }
}

fn plain_texts(texts: &[Box<[u8]>]) -> SurfaceValue {
    let texts = texts.iter().map(|text| SurfaceValue::String(text.clone()));
    SurfaceValue::List(texts.collect())
}

fn plain_clauses(clauses: &Clauses) -> SurfaceValue {
    let clauses = clauses.iter().map(|(word, value)| {
        let value = match value {
            ClauseValue::Text(text) => SurfaceValue::String(text.clone()),
            ClauseValue::Number(number) => SurfaceValue::Number(*number),
            ClauseValue::Present => SurfaceValue::Bool(true),
        };
        (word.clone(), value)
    });
    SurfaceValue::Map(clauses.collect())
}

/// The entries of a map, where a list of nothing is one with no entry: a script's empty table reads as either.
fn entries_of(value: &SurfaceValue) -> Option<&[Entry]> {
    match value {
        SurfaceValue::Map(entries) => Some(entries),
        SurfaceValue::List(values) if values.is_empty() => Some(&[]),
        SurfaceValue::Nil
        | SurfaceValue::Bool(_)
        | SurfaceValue::Number(_)
        | SurfaceValue::String(_)
        | SurfaceValue::List(_) => None,
    }
}

/// The values of a list, where a map of nothing is one with no value.
fn values_of(value: &SurfaceValue) -> Option<&[SurfaceValue]> {
    match value {
        SurfaceValue::List(values) => Some(values),
        SurfaceValue::Map(entries) if entries.is_empty() => Some(&[]),
        SurfaceValue::Nil
        | SurfaceValue::Bool(_)
        | SurfaceValue::Number(_)
        | SurfaceValue::String(_)
        | SurfaceValue::Map(_) => None,
    }
}

fn text_of(value: &SurfaceValue) -> Option<Box<[u8]>> {
    if let SurfaceValue::String(text) = value {
        Some(text.clone())
    } else {
        None
    }
}

fn number_of(value: &SurfaceValue) -> Option<f64> {
    if let SurfaceValue::Number(number) = value {
        Some(*number).filter(|number| number.is_finite())
    } else {
        None
    }
}

fn texts_of(value: &SurfaceValue) -> Option<Vec<Box<[u8]>>> {
    values_of(value)?.iter().map(text_of).collect()
}

/// The entries of `entries` that stand, in the order of their keys: the last one of each key, unless that is nil.
fn standing(entries: &[Entry]) -> Vec<&Entry> {
    let mut places: BTreeMap<&[u8], usize> = BTreeMap::new();
    let mut kept: Vec<&Entry> = Vec::with_capacity(entries.len());
    for entry in entries {
        let place = places.get(&*entry.0).copied();
        if let Some(held) = place.and_then(|place| kept.get_mut(place)) {
            *held = entry;
        } else {
            places.insert(&entry.0, kept.len());
            kept.push(entry);
        }
    }
    kept.retain(|(_, value)| *value != SurfaceValue::Nil);
    kept
}

/// The field `name` of `fields`, which nil leaves out.
fn field<'plain>(fields: &'plain [Entry], name: &[u8]) -> Option<&'plain SurfaceValue> {
    let held = fields.iter().rev().find(|(key, _)| **key == *name);
    held.map(|(_, value)| value)
        .filter(|value| **value != SurfaceValue::Nil)
}

/// The field `name` of `fields` as `read` reads it: `Some(None)` where there is no such field, and `None` where `read` cannot read it.
fn optional<T>(
    fields: &[Entry],
    name: &[u8],
    read: impl FnOnce(&SurfaceValue) -> Option<T>,
) -> Option<Option<T>> {
    match field(fields, name) {
        None => Some(None),
        Some(value) => read(value).map(Some),
    }
}

/// Reads a part whose directives may nest `depth` deep.
fn read_part(plain: &SurfaceValue, depth: usize) -> Option<StoryPart> {
    let fields = entries_of(plain)?;
    let kind = field(fields, KIND).and_then(text_of)?;
    match &*kind {
        TEXT => Some(StoryPart::Text {
            text: text_of(field(fields, TEXT)?)?,
        }),
        RAW => Some(StoryPart::Raw {
            text: text_of(field(fields, TEXT)?)?,
        }),
        TAG => Some(StoryPart::Tag {
            tag: Arc::new(read_tag(field(fields, TAG)?)?),
        }),
        DIRECTIVE => {
            let directive = field(fields, DIRECTIVE)?;
            Some(StoryPart::Directive {
                directive: Arc::new(read_directive_within(directive, depth)?),
            })
        }
        _ => None,
    }
}

fn read_tag(plain: &SurfaceValue) -> Option<CompiledTag> {
    let fields = entries_of(plain)?;
    let name = text_of(field(fields, NAME)?)?;
    if let Some(closes) = field(fields, CLOSES) {
        let closing = *closes == SurfaceValue::Bool(true);
        return closing.then_some(CompiledTag::Closing { name });
    }
    let read_look = |look: &SurfaceValue| {
        let styles = standing(entries_of(look)?).into_iter();
        styles
            .map(|(key, style)| Some((key.clone(), text_of(style)?)))
            .collect()
    };
    Some(CompiledTag::Opening {
        name,
        argument: optional(fields, ARGUMENT, text_of)?,
        level: optional(fields, LEVEL, number_of)?,
        value: optional(fields, VALUE, number_of)?,
        class_name: optional(fields, CLASS_NAME, text_of)?,
        look: optional(fields, LOOK, read_look)?,
    })
}

fn read_clauses(plain: &SurfaceValue) -> Option<Clauses> {
    let clauses = standing(entries_of(plain)?).into_iter();
    let clauses = clauses.map(|(word, value)| {
        let value = match value {
            SurfaceValue::String(text) => ClauseValue::Text(text.clone()),
            SurfaceValue::Number(_) => ClauseValue::Number(number_of(value)?),
            SurfaceValue::Bool(true) => ClauseValue::Present,
            SurfaceValue::Nil
            | SurfaceValue::Bool(false)
            | SurfaceValue::List(_)
            | SurfaceValue::Map(_) => return None,
        };
        Some((word.clone(), value))
    });
    clauses.collect()
}

fn read_effects(plain: &SurfaceValue) -> Option<Vec<CompiledWith>> {
    let effects = values_of(plain)?.iter();
    let effects = effects.map(|effect| {
        let fields = entries_of(effect)?;
        Some(CompiledWith {
            name: text_of(field(fields, NAME)?)?,
            clauses: read_clauses(field(fields, CLAUSES)?)?,
        })
    });
    let effects: Vec<_> = effects.collect::<Option<_>>()?;
    (!effects.is_empty()).then_some(effects)
}

fn read_directive(plain: &SurfaceValue) -> Option<CompiledDirective> {
    read_directive_within(plain, MOST_NESTED)
}

/// Whether `plain` is the plain form of a directive, by its kind.
fn is_directive(plain: &SurfaceValue) -> bool {
    let kind = entries_of(plain).and_then(|fields| field(fields, KIND));
    kind.is_some_and(|kind| matches!(kind, SurfaceValue::String(kind) if **kind == *DIRECTIVE))
}

/// Reads a directive that may nest `depth` deep, itself the outermost. A directive of its text that nests deeper is left out.
fn read_directive_within(plain: &SurfaceValue, depth: usize) -> Option<CompiledDirective> {
    let inside = depth.checked_sub(1)?;
    let fields = entries_of(plain)?;
    let read_text = |text: &SurfaceValue| {
        let mut parts = Vec::new();
        for part in values_of(text)? {
            if inside > 0 || !is_directive(part) {
                append_part(&mut parts, &read_part(part, inside)?).ok()?;
            }
        }
        Some(parts)
    };
    let read_inline = |inline: &SurfaceValue| (*inline == SurfaceValue::Bool(true)).then_some(true);
    let text = optional(fields, TEXT, read_text)?;
    Some(CompiledDirective {
        kind: DirectiveKind::named(&text_of(field(fields, KIND)?)?)?,
        control: optional(fields, CONTROL, text_of)?,
        target: optional(fields, TARGET, text_of)?,
        to: optional(fields, TO, texts_of)?,
        assets: texts_of(field(fields, ASSETS)?)?,
        clauses: read_clauses(field(fields, CLAUSES)?)?,
        with: optional(fields, WITH, read_effects)?.unwrap_or_default(),
        nesting: nesting_around(text.as_deref().unwrap_or_default()),
        text,
        inline: optional(fields, INLINE, read_inline)?.unwrap_or(false),
    })
}

/// Adds `part` to the end of `parts`, where text that follows text joins it, raw text that follows raw text joins it, and empty text of either kind adds nothing.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the part.
pub(crate) fn append_part(parts: &mut Vec<StoryPart>, part: &StoryPart) -> Result<(), NoMemory> {
    match (parts.last_mut(), part) {
        (_, StoryPart::Text { text }) => append_text(parts, text),
        (_, StoryPart::Raw { text }) if text.is_empty() => Ok(()),
        (Some(StoryPart::Raw { text: last }), StoryPart::Raw { text }) => {
            *last = joined(&[last, text])?;
            Ok(())
        }
        (_, StoryPart::Raw { text }) => {
            let text = joined(&[text])?;
            push_part(parts, StoryPart::Raw { text })
        }
        (_, StoryPart::Tag { .. } | StoryPart::Directive { .. }) => push_part(parts, part.clone()),
    }
}

/// Adds the text `text` to the end of `parts` as [`append_part`] adds a text part.
///
/// # Errors
///
/// Those of [`append_part`].
pub(crate) fn append_text(parts: &mut Vec<StoryPart>, text: &[u8]) -> Result<(), NoMemory> {
    if text.is_empty() {
        return Ok(());
    }
    if let Some(StoryPart::Text { text: last }) = parts.last_mut() {
        *last = joined(&[last, text])?;
        return Ok(());
    }
    let text = joined(&[text])?;
    push_part(parts, StoryPart::Text { text })
}

/// Adds to `parts` the part that shows `text` as it is written: a text part whose backslashes are doubled, so that none of them escapes the byte after it. A value that a line prints, and a string or a number that joins story text, becomes this part.
///
/// # Errors
///
/// Those of [`append_part`].
pub(crate) fn append_value(parts: &mut Vec<StoryPart>, text: &[u8]) -> Result<(), NoMemory> {
    let backslashes = text.iter().filter(|byte| **byte == b'\\').count();
    if backslashes == 0 {
        return append_text(parts, text);
    }
    let mut written = room_for(text.len().saturating_add(backslashes))?;
    for byte in text {
        if *byte == b'\\' {
            written.push(b'\\');
        }
        written.push(*byte);
    }
    append_text(parts, &written)
}

fn push_part(parts: &mut Vec<StoryPart>, part: StoryPart) -> Result<(), NoMemory> {
    parts.try_reserve(1).map_err(|_| NoMemory)?;
    parts.push(part);
    Ok(())
}

/// A copy of `parts`.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the copy.
pub(crate) fn copied(parts: &[StoryPart]) -> Result<Vec<StoryPart>, NoMemory> {
    let mut copy = Vec::new();
    for part in parts {
        append_part(&mut copy, part)?;
    }
    Ok(copy)
}

/// The text a text part shows: its bytes without the backslashes that escape, each of which is taken out with the byte after it kept as it is. A backslash the text ends with shows nothing.
pub(crate) fn unescaped(text: &[u8]) -> Result<Vec<u8>, NoMemory> {
    let mut shown = room_for(text.len())?;
    let mut escaped = false;
    for byte in text {
        if escaped || *byte != b'\\' {
            shown.push(*byte);
            escaped = false;
        } else {
            escaped = true;
        }
    }
    Ok(shown)
}

/// The text that story text shows: each text part with its escapes read, each raw part as it is, and the text of a directive that is part of the line in parentheses, unless it is blank. A tag, and any other directive, shows none.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the text.
pub(crate) fn shown_text(parts: &[StoryPart]) -> Result<Buffer, NoMemory> {
    let mut shown = Buffer::default();
    for part in parts {
        match part {
            StoryPart::Text { text } => shown.add(&unescaped(text)?)?,
            StoryPart::Raw { text } => shown.add(text)?,
            StoryPart::Tag { .. } => {}
            StoryPart::Directive { directive } => {
                let inside = shown_text(directive.inline_text().unwrap_or_default())?;
                if !is_blank(inside.bytes()) {
                    shown.add(b"(")?;
                    shown.add(inside.bytes())?;
                    shown.add(b")")?;
                }
            }
        }
    }
    Ok(shown)
}

/// The parts of story text as they show: text and raw text both as the text they show, which joins the text before it, and every tag and directive as it is. Two story texts whose shown parts are equal show the same.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the parts.
pub(crate) fn shown_parts(parts: &[StoryPart]) -> Result<Vec<StoryPart>, NoMemory> {
    let mut shown = Vec::new();
    for part in parts {
        match part {
            StoryPart::Text { text } => append_text(&mut shown, &unescaped(text)?)?,
            StoryPart::Raw { text } => append_text(&mut shown, text)?,
            StoryPart::Tag { .. } | StoryPart::Directive { .. } => append_part(&mut shown, part)?,
        }
    }
    Ok(shown)
}

/// Whether story text shows anything: a tag, a directive, or text that is not blank.
pub(crate) fn has_content(parts: &[StoryPart]) -> bool {
    parts.iter().any(|part| match part {
        StoryPart::Text { text } | StoryPart::Raw { text } => !is_blank(text),
        StoryPart::Tag { .. } | StoryPart::Directive { .. } => true,
    })
}

/// Whether `text` holds nothing but space, as JavaScript's `\s` counts space.
pub(crate) fn is_blank(text: &[u8]) -> bool {
    let is_space = |character: char| match character {
        '\u{85}' => false,
        '\u{feff}' => true,
        other => other.is_whitespace(),
    };
    text.utf8_chunks()
        .all(|chunk| chunk.invalid().is_empty() && chunk.valid().chars().all(is_space))
}

/// Whether the text of a line has its backslash escapes read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Escapes {
    /// Each text part is the text it shows.
    Read,
    /// Each text part is as it is written.
    Kept,
}

/// Whether the space in a line is collapsed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Space {
    /// A run of spaces and tabs is one space, and none at the start and the end of each of the line's own lines.
    Collapsed,
    /// Every space is as it is written.
    Kept,
}

/// The parts of a finished line, with its escapes read and its space collapsed where `escapes` and `space` say so. Neither changes raw text, and the space around a tag or a directive is collapsed as if the text before it and after it were one.
///
/// # Errors
///
/// [`NoMemory`] where there is none for the parts.
pub(crate) fn cleaned(
    parts: Vec<StoryPart>,
    escapes: Escapes,
    space: Space,
) -> Result<Vec<StoryPart>, NoMemory> {
    let parts = match escapes {
        Escapes::Read => with_escapes_read(&parts)?,
        Escapes::Kept => parts,
    };
    match space {
        Space::Collapsed => with_space_collapsed(&parts),
        Space::Kept => Ok(parts),
    }
}

/// `directive` with its story text as `change` makes it, or as it is where it holds none.
fn with_text(
    directive: &Arc<CompiledDirective>,
    change: impl FnOnce(&[StoryPart]) -> Result<Vec<StoryPart>, NoMemory>,
) -> Result<StoryPart, NoMemory> {
    let directive = match &directive.text {
        Some(text) => Arc::new(directive.with_parts(change(text)?, directive.nesting)),
        None => Arc::clone(directive),
    };
    Ok(StoryPart::Directive { directive })
}

fn with_escapes_read(parts: &[StoryPart]) -> Result<Vec<StoryPart>, NoMemory> {
    let mut read = Vec::new();
    for part in parts {
        match part {
            StoryPart::Text { text } => append_text(&mut read, &unescaped(text)?)?,
            StoryPart::Directive { directive } => {
                push_part(&mut read, with_text(directive, with_escapes_read)?)?;
            }
            StoryPart::Raw { .. } | StoryPart::Tag { .. } => append_part(&mut read, part)?,
        }
    }
    Ok(read)
}

fn with_space_collapsed(parts: &[StoryPart]) -> Result<Vec<StoryPart>, NoMemory> {
    let mut collapsed = Vec::new();
    let mut spaced = false;
    let mut at_line_start = true;
    for part in parts {
        let StoryPart::Text { text } = part else {
            if spaced && !at_line_start {
                append_text(&mut collapsed, b" ")?;
            }
            spaced = false;
            at_line_start = matches!(part, StoryPart::Raw { text } if text.ends_with(b"\n"));
            match part {
                StoryPart::Directive { directive } => {
                    push_part(&mut collapsed, with_text(directive, with_space_collapsed)?)?;
                }
                StoryPart::Text { .. } | StoryPart::Raw { .. } | StoryPart::Tag { .. } => {
                    append_part(&mut collapsed, part)?;
                }
            }
            continue;
        };
        let mut kept = room_for(text.len().saturating_add(usize::from(spaced)))?;
        for byte in text {
            if matches!(byte, b' ' | b'\t') {
                spaced = true;
                continue;
            }
            if spaced && *byte != b'\n' && !at_line_start {
                kept.push(b' ');
            }
            spaced = false;
            kept.push(*byte);
            at_line_start = *byte == b'\n';
        }
        append_text(&mut collapsed, &kept)?;
    }
    Ok(collapsed)
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{
        ClauseValue, CompiledDirective, CompiledTag, CompiledWith, DirectiveKind, Escapes,
        MOST_NESTED, Space, StoryPart, append_part, append_value, cleaned, has_content, nesting,
        shown_parts, shown_text, unescaped,
    };
    use crate::value::SurfaceValue;

    fn text(text: &[u8]) -> StoryPart {
        StoryPart::Text { text: text.into() }
    }

    fn raw(text: &[u8]) -> StoryPart {
        StoryPart::Raw { text: text.into() }
    }

    fn bold() -> StoryPart {
        StoryPart::Tag {
            tag: Arc::new(CompiledTag::Closing {
                name: b"b"[..].into(),
            }),
        }
    }

    fn plain_directive(kind: DirectiveKind) -> CompiledDirective {
        CompiledDirective {
            kind,
            control: None,
            target: None,
            to: None,
            assets: Vec::new(),
            clauses: Vec::new(),
            with: Vec::new(),
            text: None,
            inline: false,
            nesting: 1,
        }
    }

    fn inline(parts: Vec<StoryPart>) -> StoryPart {
        let directive = CompiledDirective {
            inline: true,
            ..plain_directive(DirectiveKind::Text)
                .holding(&parts)
                .unwrap()
        };
        StoryPart::Directive {
            directive: Arc::new(directive),
        }
    }

    fn string(text: &str) -> SurfaceValue {
        SurfaceValue::String(text.as_bytes().into())
    }

    fn map(entries: &[(&str, SurfaceValue)]) -> SurfaceValue {
        let entries = entries.iter().cloned();
        SurfaceValue::Map(
            entries
                .map(|(key, value)| (key.as_bytes().into(), value))
                .collect(),
        )
    }

    #[test]
    fn text_that_follows_text_of_its_kind_joins_it_and_empty_text_is_no_part() {
        let mut parts = Vec::new();

        for part in [
            text(b"Hello "),
            text(b""),
            text(b"world."),
            raw(b"*"),
            raw(b"!"),
            raw(b""),
            text(b"\n"),
            bold(),
            text(b"a"),
        ] {
            append_part(&mut parts, &part).unwrap();
        }

        assert_eq!(
            parts,
            [
                text(b"Hello world."),
                raw(b"*!"),
                text(b"\n"),
                bold(),
                text(b"a")
            ]
        );
    }

    #[test]
    fn a_backslash_shows_the_byte_after_it_and_a_value_part_shows_what_was_written() {
        assert_eq!(unescaped(br"a \* b").unwrap(), b"a * b");
        assert_eq!(unescaped(br"\\").unwrap(), br"\");
        assert_eq!(unescaped(br"end\").unwrap(), b"end");
        assert_eq!(
            unescaped("\\\u{e9}".as_bytes()).unwrap(),
            "\u{e9}".as_bytes()
        );
        let value = |text: &[u8]| {
            let mut parts = Vec::new();
            append_value(&mut parts, text).unwrap();
            parts
        };
        assert_eq!(value(br"a\b"), [text(br"a\\b")]);
        assert_eq!(shown_text(&value(br"\*\")).unwrap().bytes(), br"\*\");
    }

    #[test]
    fn story_text_shows_its_text_and_an_inline_directive_s_in_parentheses() {
        let parts = [
            text(br"a\*"),
            bold(),
            raw(br"\*"),
            inline(vec![text(b"why"), inline(vec![text(b"not")])]),
            inline(vec![text(b" \t")]),
            StoryPart::Directive {
                directive: Arc::new(plain_directive(DirectiveKind::Image)),
            },
        ];

        assert_eq!(shown_text(&parts).unwrap().bytes(), br"a*\*(why(not))");
    }

    #[test]
    fn the_shown_parts_of_story_text_join_what_shows_and_leave_out_what_shows_nothing() {
        let parts = [
            text(br"\a"),
            text(b""),
            raw(b"r"),
            text(br"b\"),
            text(br"\"),
        ];

        assert_eq!(shown_parts(&parts).unwrap(), [text(b"arb")]);
        assert_eq!(shown_parts(&[text(br"\")]).unwrap(), []);
        assert_eq!(
            shown_parts(&[bold(), text(b"a")]).unwrap(),
            [bold(), text(b"a")]
        );
    }

    #[test]
    fn story_text_has_content_where_a_part_is_no_text_or_its_text_is_not_blank() {
        assert!(!has_content(&[]));
        assert!(!has_content(&[
            text(b" \t\n"),
            raw("\u{feff}\u{a0}".as_bytes())
        ]));
        assert!(has_content(&[text(b" a")]));
        assert!(has_content(&[text("\u{85}".as_bytes())]));
        assert!(has_content(&[bold()]));
    }

    #[test]
    fn a_line_s_space_is_collapsed_across_its_parts_and_kept_in_raw_text() {
        let collapsed =
            |parts: &[StoryPart]| cleaned(parts.to_vec(), Escapes::Kept, Space::Collapsed).unwrap();

        assert_eq!(collapsed(&[text(b"  a \t b  \n  c  ")]), [text(b"a b\nc")]);
        assert_eq!(
            collapsed(&[text(b"a "), bold(), text(b" b")]),
            [text(b"a "), bold(), text(b" b")]
        );
        assert_eq!(
            collapsed(&[text(b" "), bold(), text(b"  b")]),
            [bold(), text(b" b")]
        );
        assert_eq!(
            collapsed(&[text(b"a "), raw(b"  r  \n"), text(b"  b")]),
            [text(b"a "), raw(b"  r  \n"), text(b"b")]
        );
        assert_eq!(
            collapsed(&[text(b"a"), inline(vec![text(b"  why  not ")])]),
            [text(b"a"), inline(vec![text(b"why not")])]
        );
    }

    #[test]
    fn each_option_changes_a_line_alone() {
        let line = || {
            vec![
                text(br"a  \*b\\"),
                raw(br"\*"),
                inline(vec![text(br"\*  c")]),
            ]
        };

        assert_eq!(cleaned(line(), Escapes::Kept, Space::Kept).unwrap(), line());
        assert_eq!(
            cleaned(line(), Escapes::Read, Space::Kept).unwrap(),
            [text(br"a  *b\"), raw(br"\*"), inline(vec![text(b"*  c")])]
        );
        assert_eq!(
            cleaned(line(), Escapes::Kept, Space::Collapsed).unwrap(),
            [text(br"a \*b\\"), raw(br"\*"), inline(vec![text(br"\* c")])]
        );
        assert_eq!(
            cleaned(line(), Escapes::Read, Space::Collapsed).unwrap(),
            [text(br"a *b\"), raw(br"\*"), inline(vec![text(b"* c")])]
        );
    }

    #[test]
    fn a_tag_and_a_directive_are_maps_of_the_fields_they_have() {
        let tag = StoryPart::Tag {
            tag: Arc::new(CompiledTag::Opening {
                name: b"size"[..].into(),
                argument: Some(b"2"[..].into()),
                level: Some(1.0),
                value: Some(2.5),
                class_name: Some(b"big"[..].into()),
                look: Some(vec![(b"color"[..].into(), b"red"[..].into())]),
            }),
        };
        let directive = StoryPart::Directive {
            directive: Arc::new(CompiledDirective {
                control: Some(b"show"[..].into()),
                target: Some(b"backdrop"[..].into()),
                to: Some(Vec::new()),
                assets: vec![b"park"[..].into()],
                clauses: vec![
                    (b"over"[..].into(), ClauseValue::Number(1.5)),
                    (b"loop"[..].into(), ClauseValue::Present),
                    (b"ease"[..].into(), ClauseValue::Text(b"in"[..].into())),
                ],
                with: vec![CompiledWith {
                    name: b"fade"[..].into(),
                    clauses: Vec::new(),
                }],
                text: Some(vec![text(b"a")]),
                inline: true,
                ..plain_directive(DirectiveKind::Image)
            }),
        };
        let written_tag = map(&[
            ("kind", string("tag")),
            (
                "tag",
                map(&[
                    ("name", string("size")),
                    ("argument", string("2")),
                    ("level", SurfaceValue::Number(1.0)),
                    ("value", SurfaceValue::Number(2.5)),
                    ("className", string("big")),
                    ("look", map(&[("color", string("red"))])),
                ]),
            ),
        ]);
        let written_directive = map(&[
            ("kind", string("directive")),
            (
                "directive",
                map(&[
                    ("kind", string("image")),
                    ("control", string("show")),
                    ("target", string("backdrop")),
                    ("to", SurfaceValue::List(Vec::new())),
                    ("assets", SurfaceValue::List(vec![string("park")])),
                    (
                        "clauses",
                        map(&[
                            ("over", SurfaceValue::Number(1.5)),
                            ("loop", SurfaceValue::Bool(true)),
                            ("ease", string("in")),
                        ]),
                    ),
                    (
                        "with",
                        SurfaceValue::List(vec![map(&[
                            ("name", string("fade")),
                            ("clauses", map(&[])),
                        ])]),
                    ),
                    (
                        "text",
                        SurfaceValue::List(vec![map(&[
                            ("kind", string("text")),
                            ("text", string("a")),
                        ])]),
                    ),
                    ("inline", SurfaceValue::Bool(true)),
                ]),
            ),
        ]);
        let closing = map(&[
            ("kind", string("tag")),
            (
                "tag",
                map(&[("name", string("b")), ("closes", SurfaceValue::Bool(true))]),
            ),
        ]);

        for (part, written) in [
            (tag, written_tag),
            (directive, written_directive),
            (bold(), closing),
        ] {
            assert_eq!(part.plain(), written);
            assert_eq!(StoryPart::read(&written), Some(part));
        }
    }

    #[test]
    fn a_map_that_is_no_part_s_plain_form_is_read_as_none() {
        let part = |kind: &str, key: &str, held: SurfaceValue| {
            StoryPart::read(&map(&[("kind", string(kind)), (key, held)]))
        };
        let directive = |clauses: SurfaceValue| {
            let fields = [
                ("kind", string("load")),
                ("assets", map(&[])),
                ("clauses", clauses),
            ];
            part("directive", "directive", map(&fields))
        };

        assert!(directive(SurfaceValue::List(Vec::new())).is_some());
        assert_eq!(
            directive(map(&[("over", SurfaceValue::Number(f64::NAN))])),
            None
        );
        assert_eq!(directive(map(&[("over", SurfaceValue::Bool(false))])), None);
        assert_eq!(part("text", "text", SurfaceValue::Number(1.0)), None);
        assert_eq!(part("other", "text", string("a")), None);
        assert_eq!(part("tag", "tag", map(&[])), None);
        let open = [("name", string("b")), ("closes", SurfaceValue::Bool(false))];
        assert_eq!(part("tag", "tag", map(&open)), None);
        assert_eq!(StoryPart::read(&string("a")), None);
    }

    #[test]
    fn the_later_of_two_entries_for_a_key_stands_and_a_nil_one_clears_it() {
        let string = |text: &str| SurfaceValue::String(text.as_bytes().into());
        let map = |entries: &[(&str, SurfaceValue)]| {
            let entries = entries.iter();
            let entries = entries.map(|(key, value)| (key.as_bytes().into(), value.clone()));
            SurfaceValue::Map(entries.collect())
        };
        let (one, two) = (SurfaceValue::Number(1.0), SurfaceValue::Number(2.0));
        let part = |entry| map(&[("kind", string("text")), ("text", string("a")), entry]);
        let tag = |entries: &[(&str, SurfaceValue)]| {
            map(&[("kind", string("tag")), ("tag", map(entries))])
        };
        let load = |clauses: &[(&str, SurfaceValue)]| {
            let assets = ("assets", SurfaceValue::List(Vec::new()));
            let load = [("kind", string("load")), assets, ("clauses", map(clauses))];
            map(&[("kind", string("directive")), ("directive", map(&load))])
        };
        let same = |twice: &SurfaceValue, once: &SurfaceValue| {
            let read = StoryPart::read(once);
            assert!(read.is_some(), "{once:?}");
            assert_eq!(StoryPart::read(twice), read);
        };

        same(
            &part(("text", string("b"))),
            &map(&[("kind", string("text")), ("text", string("b"))]),
        );
        assert_eq!(StoryPart::read(&part(("text", SurfaceValue::Nil))), None);
        let closes = [("name", string("b")), ("closes", SurfaceValue::Bool(true))];
        let [name, closes] = closes;
        let opens = ("closes", SurfaceValue::Bool(false));
        assert_eq!(StoryPart::read(&tag(&[name.clone(), closes, opens])), None);
        let looks = [("x", string("1")), ("y", string("2")), ("x", string("3"))];
        same(
            &tag(&[name.clone(), ("look", map(&looks))]),
            &tag(&[
                name,
                ("look", map(&[("x", string("3")), ("y", string("2"))])),
            ]),
        );
        let cleared = ("on", SurfaceValue::Nil);
        same(
            &load(&[
                ("after", one.clone()),
                ("on", one),
                ("after", two.clone()),
                cleared,
            ]),
            &load(&[("after", two)]),
        );
    }

    #[test]
    fn a_directive_s_text_keeps_no_directive_that_nests_as_deep_as_directives_may() {
        let around = plain_directive(DirectiveKind::Text);
        let mut nested = around.holding(&[text(b"a")]).unwrap();
        for _ in 1..MOST_NESTED {
            let inner = StoryPart::Directive {
                directive: Arc::new(nested),
            };
            nested = around.holding(&[inner]).unwrap();
        }
        let deepest = StoryPart::Directive {
            directive: Arc::new(nested),
        };

        assert_eq!(nesting(&deepest), MOST_NESTED);
        assert_eq!(StoryPart::read(&deepest.plain()), Some(deepest.clone()));
        let past = around
            .holding(&[text(b"b"), deepest.clone(), text(b"c")])
            .unwrap();
        assert_eq!(past.text, Some(vec![text(b"bc")]));

        let mut written = map(&[("kind", string("text"))]);
        let SurfaceValue::Map(fields) = &mut written else {
            panic!("it was made a map");
        };
        fields.extend([
            (b"assets"[..].into(), SurfaceValue::List(Vec::new())),
            (b"clauses"[..].into(), map(&[])),
            (
                b"text"[..].into(),
                SurfaceValue::List(vec![deepest.plain()]),
            ),
        ]);
        let written = map(&[("kind", string("directive")), ("directive", written)]);
        let read = StoryPart::read(&written).unwrap();
        assert_eq!(nesting(&read), MOST_NESTED);
    }
}
