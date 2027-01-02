//! The JSON text a save is written in, read and written for a text of any size and any shape.
//!
//! A [`Document`] is a text that was read: its values stand in one list, each after the container it is in, and a [`Json`] names one of them. Nothing here calls itself, so a text that nests a million deep takes memory for a million values and no call stack. Everything whose size the text decides asks the machine for its memory first.
//!
//! A string of a story is bytes, and JSON text is Unicode. A byte that is no part of UTF-8 is written as the escape of the lone surrogate U+DC00 plus the byte, and that escape is read as the byte, so every string comes back as it was. Any other lone surrogate stands for no byte and is read as U+FFFD.

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt::Write as _;
use core::ops::Range;

use crate::heap::{Buffer, NoMemory};
use crate::num::number_text;

/// The first lone surrogate that stands for a byte, that of the byte 0.
const FIRST_BYTE: u32 = 0xDC00;

/// Why a text was not read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum JsonError {
    /// It is no JSON.
    Malformed,
    /// There is no memory for what it holds.
    NoMemory,
}

impl From<NoMemory> for JsonError {
    fn from(_: NoMemory) -> Self {
        Self::NoMemory
    }
}

/// What one value of a text is.
#[derive(Clone, Debug)]
enum Kind {
    Null,
    Bool(bool),
    /// A number that is written as a whole one and that 64 bits hold.
    Whole(i64),
    Number(f64),
    /// The bytes of a string, among the document's.
    Text(Range<usize>),
    /// The place of the first value inside, or `None` for an empty list.
    List(Option<usize>),
    /// The place of the first member's value, or `None` for an empty object.
    Map(Option<usize>),
}

/// One value: what it is, the name of the member it is, and the place of the value after it in the same container.
#[derive(Clone, Debug)]
struct Node {
    kind: Kind,
    name: Range<usize>,
    next: Option<usize>,
}

/// A JSON text that was read.
#[derive(Clone, Debug, Default)]
pub(super) struct Document {
    nodes: Vec<Node>,
    bytes: Vec<u8>,
}

/// A container that is not closed yet: whether it is an object, and the place of the last value in it.
struct Open {
    is_map: bool,
    last: Option<usize>,
}

impl Document {
    /// Reads `text`.
    ///
    /// # Errors
    ///
    /// [`JsonError::Malformed`] for a text that is no JSON, and [`JsonError::NoMemory`] where there is none for its values.
    pub(super) fn read(text: &[u8]) -> Result<Self, JsonError> {
        let mut document = Self::default();
        let mut scan = Scan { text, at: 0 };
        let mut open: Vec<Open> = Vec::new();
        loop {
            let name = match open.last() {
                Some(container) if container.is_map => {
                    let name = scan.string(&mut document.bytes)?;
                    scan.expect(b':')?;
                    name
                }
                Some(_) | None => 0..0,
            };
            let entered = document.value(&mut scan, name, &mut open)?;
            if !entered && !close(&mut scan, &mut open)? {
                break;
            }
        }
        scan.space();
        if scan.at < text.len() {
            return Err(JsonError::Malformed);
        }
        Ok(document)
    }

    /// How many bytes the document takes: those of its names and its strings, and those of its values.
    pub(super) const fn size(&self) -> usize {
        let values = self.nodes.len().saturating_mul(size_of::<Node>());
        self.bytes.len().saturating_add(values)
    }

    /// Reads one value, which is the member `name` where it stands in an object, and links it to the value before it. The answer is whether it is a container with something in it, whose first value is read next.
    fn value(
        &mut self,
        scan: &mut Scan<'_>,
        name: Range<usize>,
        open: &mut Vec<Open>,
    ) -> Result<bool, JsonError> {
        let place = self.nodes.len();
        let first = Some(place.saturating_add(1));
        let kind = match scan.next().ok_or(JsonError::Malformed)? {
            b'{' => Kind::Map(first.filter(|_| !scan.take(b'}'))),
            b'[' => Kind::List(first.filter(|_| !scan.take(b']'))),
            b'"' => {
                scan.at = scan.at.saturating_sub(1);
                Kind::Text(scan.string(&mut self.bytes)?)
            }
            b't' => scan.word(b"rue", Kind::Bool(true))?,
            b'f' => scan.word(b"alse", Kind::Bool(false))?,
            b'n' => scan.word(b"ull", Kind::Null)?,
            _ => {
                scan.at = scan.at.saturating_sub(1);
                scan.number()?
            }
        };
        let entered = match kind {
            Kind::Map(Some(_)) => Some(true),
            Kind::List(Some(_)) => Some(false),
            Kind::Null
            | Kind::Bool(_)
            | Kind::Whole(_)
            | Kind::Number(_)
            | Kind::Text(_)
            | Kind::List(None)
            | Kind::Map(None) => None,
        };
        self.nodes.try_reserve(1).map_err(|_| JsonError::NoMemory)?;
        self.nodes.push(Node {
            kind,
            name,
            next: None,
        });
        if let Some(container) = open.last_mut() {
            let before = container.last.replace(place);
            if let Some(before) = before.and_then(|before| self.nodes.get_mut(before)) {
                before.next = Some(place);
            }
        }
        if let Some(is_map) = entered {
            open.try_reserve(1).map_err(|_| JsonError::NoMemory)?;
            open.push(Open { is_map, last: None });
        }
        Ok(entered.is_some())
    }

    /// The value the text is.
    pub(super) const fn root(&self) -> Json<'_> {
        Json {
            document: self,
            place: 0,
        }
    }
}

/// Closes each container that ends after the value that was read last, and says whether another value follows.
fn close(scan: &mut Scan<'_>, open: &mut Vec<Open>) -> Result<bool, JsonError> {
    while let Some(container) = open.last() {
        if scan.take(b',') {
            return Ok(true);
        }
        scan.expect(if container.is_map { b'}' } else { b']' })?;
        open.pop();
    }
    Ok(false)
}

/// One value of a document.
#[derive(Clone, Copy, Debug)]
pub(super) struct Json<'document> {
    document: &'document Document,
    place: usize,
}

impl<'document> Json<'document> {
    fn node(self) -> Option<&'document Node> {
        self.document.nodes.get(self.place)
    }

    fn kind(self) -> &'document Kind {
        self.node().map_or(&Kind::Null, |node| &node.kind)
    }

    /// Whether the value is null.
    pub(super) fn is_null(self) -> bool {
        matches!(self.kind(), Kind::Null)
    }

    /// Whether the value is an object.
    pub(super) fn is_map(self) -> bool {
        matches!(self.kind(), Kind::Map(_))
    }

    /// Whether the value is a list.
    pub(super) fn is_list(self) -> bool {
        matches!(self.kind(), Kind::List(_))
    }

    /// The boolean the value is.
    pub(super) fn bool(self) -> Option<bool> {
        if let Kind::Bool(value) = self.kind() {
            Some(*value)
        } else {
            None
        }
    }

    /// The number the value is.
    pub(super) fn number(self) -> Option<f64> {
        match self.kind() {
            Kind::Whole(number) => Some(*number as f64),
            Kind::Number(number) => Some(*number),
            Kind::Null | Kind::Bool(_) | Kind::Text(_) | Kind::List(_) | Kind::Map(_) => None,
        }
    }

    /// The whole number of 64 bits the value is, whether or not it is written as one.
    pub(super) fn whole(self) -> Option<i64> {
        match self.kind() {
            Kind::Whole(number) => Some(*number),
            Kind::Number(number) => {
                let whole = *number as i64;
                (whole as f64 == *number && whole < i64::MAX).then_some(whole)
            }
            Kind::Null | Kind::Bool(_) | Kind::Text(_) | Kind::List(_) | Kind::Map(_) => None,
        }
    }

    /// The whole number from 0 up that the value is, where a `usize` holds it.
    pub(super) fn index(self) -> Option<usize> {
        usize::try_from(self.whole()?).ok()
    }

    /// The bytes of the string the value is.
    pub(super) fn text(self) -> Option<&'document [u8]> {
        if let Kind::Text(range) = self.kind() {
            self.document.bytes.get(range.clone())
        } else {
            None
        }
    }

    /// The values of the list the value is, and none for a value that is no list.
    pub(super) fn items(self) -> impl Iterator<Item = Self> + 'document {
        let first = if let Kind::List(first) = self.kind() {
            *first
        } else {
            None
        };
        self.from(first)
    }

    /// The members of the object the value is, each by its name, in the order they are written, and none for a value that is no object.
    pub(super) fn members(self) -> impl Iterator<Item = (&'document [u8], Self)> + 'document {
        let first = if let Kind::Map(first) = self.kind() {
            *first
        } else {
            None
        };
        self.from(first).map(|member| {
            let name = member.node().map_or(0..0, |node| node.name.clone());
            let name = member.document.bytes.get(name);
            (name.unwrap_or_default(), member)
        })
    }

    /// The member `name` of the object the value is. The last one stands where several bear the name, as in JavaScript.
    pub(super) fn member(self, name: &str) -> Option<Self> {
        let named = self
            .members()
            .filter(|(held, _)| *held == name.as_bytes())
            .last();
        named.map(|(_, member)| member)
    }

    /// The value at `first` and each one after it in the same container.
    fn from(self, first: Option<usize>) -> impl Iterator<Item = Self> + 'document {
        let document = self.document;
        let next = |place: &usize| document.nodes.get(*place)?.next;
        core::iter::successors(first, next).map(move |place| Self { document, place })
    }
}

/// A text, and how far it was read.
struct Scan<'text> {
    text: &'text [u8],
    at: usize,
}

impl Scan<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.get(self.at).copied()
    }

    fn space(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.at = self.at.saturating_add(1);
        }
    }

    /// The next byte that is no space.
    fn next(&mut self) -> Option<u8> {
        self.space();
        let byte = self.peek()?;
        self.at = self.at.saturating_add(1);
        Some(byte)
    }

    /// Passes over `byte` where it comes next, and says whether it did.
    fn take(&mut self, byte: u8) -> bool {
        self.space();
        let is_next = self.peek() == Some(byte);
        if is_next {
            self.at = self.at.saturating_add(1);
        }
        is_next
    }

    fn expect(&mut self, byte: u8) -> Result<(), JsonError> {
        self.take(byte).then_some(()).ok_or(JsonError::Malformed)
    }

    /// The value `kind`, whose word goes on with `rest`.
    fn word(&mut self, rest: &[u8], kind: Kind) -> Result<Kind, JsonError> {
        let after = self.text.get(self.at..).unwrap_or_default();
        if !after.starts_with(rest) {
            return Err(JsonError::Malformed);
        }
        self.at = self.at.saturating_add(rest.len());
        Ok(kind)
    }

    /// Passes over the byte that comes next where it is one of `bytes`, and says whether it is.
    fn take_one(&mut self, bytes: &[u8]) -> bool {
        let is_next = self.peek().is_some_and(|byte| bytes.contains(&byte));
        if is_next {
            self.at = self.at.saturating_add(1);
        }
        is_next
    }

    /// Passes over digits, and says how many there were.
    fn digits(&mut self) -> usize {
        let from = self.at;
        while self.peek().is_some_and(|byte| byte.is_ascii_digit()) {
            self.at = self.at.saturating_add(1);
        }
        self.at.saturating_sub(from)
    }

    fn number(&mut self) -> Result<Kind, JsonError> {
        let from = self.at;
        self.take_one(b"-");
        let leads_with_zero = self.take_one(b"0");
        let more = self.digits();
        let mut is_number = leads_with_zero != (more > 0);
        let mut is_whole = true;
        if self.take_one(b".") {
            is_number &= self.digits() > 0;
            is_whole = false;
        }
        if self.take_one(b"eE") {
            self.take_one(b"+-");
            is_number &= self.digits() > 0;
            is_whole = false;
        }
        let written = self.text.get(from..self.at).unwrap_or_default();
        let written = core::str::from_utf8(written).ok().filter(|_| is_number);
        let written = written.ok_or(JsonError::Malformed)?;
        if is_whole
            && written != "-0"
            && let Ok(whole) = written.parse()
        {
            return Ok(Kind::Whole(whole));
        }
        written
            .parse()
            .map(Kind::Number)
            .map_err(|_| JsonError::Malformed)
    }

    /// Reads a string into `bytes`, and gives its range there.
    fn string(&mut self, bytes: &mut Vec<u8>) -> Result<Range<usize>, JsonError> {
        self.expect(b'"')?;
        let from = bytes.len();
        loop {
            let rest = self.text.get(self.at..).unwrap_or_default();
            let is_edge = |byte: &u8| matches!(byte, b'"' | b'\\' | 0..=0x1F);
            let edge = rest.iter().position(is_edge).ok_or(JsonError::Malformed)?;
            let plain = rest.get(..edge).unwrap_or_default();
            bytes
                .try_reserve(plain.len().saturating_add(4))
                .map_err(|_| JsonError::NoMemory)?;
            bytes.extend_from_slice(plain);
            self.at = self.at.saturating_add(edge).saturating_add(1);
            match rest.get(edge) {
                Some(b'"') => return Ok(from..bytes.len()),
                Some(b'\\') => self.escape(bytes)?,
                Some(_) | None => return Err(JsonError::Malformed),
            }
        }
    }

    /// Reads what follows a backslash, and adds the bytes it stands for to `bytes`, which has room for them.
    fn escape(&mut self, bytes: &mut Vec<u8>) -> Result<(), JsonError> {
        let escaped = self.peek().ok_or(JsonError::Malformed)?;
        self.at = self.at.saturating_add(1);
        let character = match escaped {
            b'"' | b'\\' | b'/' => char::from(escaped),
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                let unit = self.unit()?;
                if let Some(byte) = byte_of(unit) {
                    bytes.push(byte);
                    return Ok(());
                }
                self.character(unit)?
            }
            _ => return Err(JsonError::Malformed),
        };
        bytes.extend_from_slice(character.encode_utf8(&mut [0; 4]).as_bytes());
        Ok(())
    }

    /// The character that the escape of the UTF-16 unit `unit` begins, with the escape after it where the two are a pair of surrogates.
    fn character(&mut self, unit: u32) -> Result<char, JsonError> {
        if (0xD800..0xDC00).contains(&unit) {
            let before = self.at;
            let rest = self.text.get(self.at..).unwrap_or_default();
            if rest.starts_with(b"\\u") {
                self.at = self.at.saturating_add(2);
                let low = self.unit()?;
                if (0xDC00..0xE000).contains(&low) {
                    let pair = ((unit - 0xD800) << 10) + (low - 0xDC00) + 0x1_0000;
                    return Ok(char::from_u32(pair).unwrap_or(char::REPLACEMENT_CHARACTER));
                }
                self.at = before;
            }
        }
        Ok(char::from_u32(unit).unwrap_or(char::REPLACEMENT_CHARACTER))
    }

    /// The UTF-16 unit that four hexadecimal digits write.
    fn unit(&mut self) -> Result<u32, JsonError> {
        let end = self.at.saturating_add(4);
        let digits = self.text.get(self.at..end).ok_or(JsonError::Malformed)?;
        self.at = end;
        digits.iter().try_fold(0, |unit, digit| {
            let digit = char::from(*digit).to_digit(16);
            digit
                .map(|digit| unit * 16 + digit)
                .ok_or(JsonError::Malformed)
        })
    }
}

/// The byte that the lone surrogate `unit` stands for, or `None` for a unit that stands for none.
fn byte_of(unit: u32) -> Option<u8> {
    let byte = unit.checked_sub(FIRST_BYTE)?;
    u8::try_from(byte).ok().filter(|byte| *byte >= 0x80)
}

/// A JSON text that is being written, one value after another.
#[derive(Debug, Default)]
pub(super) struct Writer {
    text: Buffer,
    /// Whether what is written next stands after another value of the same container.
    follows: bool,
}

impl Writer {
    /// Writes what stands before a value or a member, where one stands before it.
    fn begin(&mut self) -> Result<(), NoMemory> {
        if self.follows {
            self.text.add(b",")?;
        }
        self.follows = true;
        Ok(())
    }

    fn open(&mut self, bracket: &[u8]) -> Result<(), NoMemory> {
        self.begin()?;
        self.follows = false;
        self.text.add(bracket)
    }

    fn close(&mut self, bracket: &[u8]) -> Result<(), NoMemory> {
        self.follows = true;
        self.text.add(bracket)
    }

    pub(super) fn open_map(&mut self) -> Result<(), NoMemory> {
        self.open(b"{")
    }

    pub(super) fn close_map(&mut self) -> Result<(), NoMemory> {
        self.close(b"}")
    }

    pub(super) fn open_list(&mut self) -> Result<(), NoMemory> {
        self.open(b"[")
    }

    pub(super) fn close_list(&mut self) -> Result<(), NoMemory> {
        self.close(b"]")
    }

    /// Writes the name of a member, whose value is written next.
    pub(super) fn name(&mut self, name: &[u8]) -> Result<(), NoMemory> {
        self.begin()?;
        self.quoted(&[name])?;
        self.follows = false;
        self.text.add(b":")
    }

    pub(super) fn null(&mut self) -> Result<(), NoMemory> {
        self.begin()?;
        self.text.add(b"null")
    }

    pub(super) fn bool(&mut self, value: bool) -> Result<(), NoMemory> {
        self.begin()?;
        self.text.add(if value { b"true" } else { b"false" })
    }

    pub(super) fn whole(&mut self, number: i64) -> Result<(), NoMemory> {
        self.begin()?;
        write!(self.text, "{number}").map_err(|_| NoMemory)
    }

    /// Writes a number that is finite, in the shortest decimal that reads back as it.
    pub(super) fn number(&mut self, number: f64) -> Result<(), NoMemory> {
        self.begin()?;
        self.text.add(number_text(number).as_bytes())
    }

    pub(super) fn string(&mut self, bytes: &[u8]) -> Result<(), NoMemory> {
        self.strings(&[bytes])
    }

    /// Writes the string that `pieces` are together.
    pub(super) fn strings(&mut self, pieces: &[&[u8]]) -> Result<(), NoMemory> {
        self.begin()?;
        self.quoted(pieces)
    }

    fn quoted(&mut self, pieces: &[&[u8]]) -> Result<(), NoMemory> {
        self.text.add(b"\"")?;
        for piece in pieces {
            for chunk in piece.utf8_chunks() {
                self.escaped(chunk.valid())?;
                for byte in chunk.invalid() {
                    write!(self.text, "\\u{:04x}", FIRST_BYTE + u32::from(*byte))
                        .map_err(|_| NoMemory)?;
                }
            }
        }
        self.text.add(b"\"")
    }

    /// Writes `text` with an escape for each character that JSON takes none of in a string.
    fn escaped(&mut self, text: &str) -> Result<(), NoMemory> {
        let is_edge = |byte: char| matches!(byte, '"' | '\\' | '\0'..='\u{1F}');
        for piece in text.split_inclusive(is_edge) {
            let mut plain = piece.chars();
            let Some(edge) = plain.next_back().filter(|last| is_edge(*last)) else {
                self.text.add(piece.as_bytes())?;
                continue;
            };
            self.text.add(plain.as_str().as_bytes())?;
            match edge {
                '"' => self.text.add(b"\\\"")?,
                '\\' => self.text.add(b"\\\\")?,
                '\n' => self.text.add(b"\\n")?,
                control => {
                    write!(self.text, "\\u{:04x}", u32::from(control)).map_err(|_| NoMemory)?;
                }
            }
        }
        Ok(())
    }

    /// The text that was written.
    pub(super) fn text(&self) -> &[u8] {
        self.text.bytes()
    }

    /// The text that was written, as a string.
    pub(super) fn finish(self) -> Result<String, NoMemory> {
        String::from_utf8(self.text.into_bytes()).map_err(|_| NoMemory)
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Document, Json, JsonError, Writer};

    fn read(text: &str) -> Result<Document, JsonError> {
        Document::read(text.as_bytes())
    }

    /// `value` written again.
    fn again(value: Json<'_>, writer: &mut Writer) {
        if value.is_map() {
            writer.open_map().unwrap();
            for (name, member) in value.members() {
                writer.name(name).unwrap();
                again(member, writer);
            }
            writer.close_map().unwrap();
        } else if value.is_list() {
            writer.open_list().unwrap();
            value.items().for_each(|item| again(item, writer));
            writer.close_list().unwrap();
        } else if let Some(text) = value.text() {
            writer.string(text).unwrap();
        } else if let Some(boolean) = value.bool() {
            writer.bool(boolean).unwrap();
        } else if let Some(number) = value.number() {
            writer.number(number).unwrap();
        } else {
            writer.null().unwrap();
        }
    }

    #[test]
    fn a_text_is_read_as_its_values_in_their_order_and_written_as_it_was() {
        let text =
            r#"{"a":[1,-2.5,1e300,[],{}],"b":{"c":null,"d":[true,false]},"":"x\"\\\n\u0001"}"#;

        let document = read(text).unwrap();
        let mut writer = Writer::default();
        again(document.root(), &mut writer);

        assert_eq!(
            writer.finish().unwrap(),
            text.replace("1e300", "1e+300"),
            "a number is written as Luau writes it, which JSON reads"
        );
        let spaced = read(" { \"a\" : [ 1 , 2 ] } ").unwrap();
        let items = spaced.root().member("a").unwrap().items();
        let items: Vec<_> = items.map(|item| item.whole().unwrap()).collect();
        assert_eq!(items, [1, 2]);
    }

    #[test]
    fn a_whole_number_of_64_bits_is_read_exactly_and_a_minus_zero_keeps_its_sign() {
        let document = read("[9007199254740993,-9223372036854775808,3.0,1e3,-0,2.5,1e40]").unwrap();
        let items: Vec<_> = document.root().items().collect();

        let whole: Vec<_> = items.iter().map(|item| item.whole()).collect();
        let expected = [
            Some(9_007_199_254_740_993),
            Some(i64::MIN),
            Some(3),
            Some(1000),
            Some(0),
            None,
            None,
        ];
        assert_eq!(whole, expected);
        assert!(items[4].number().unwrap().is_sign_negative());
        assert_eq!(items[1].index(), None);
    }

    #[test]
    fn the_last_of_two_members_of_one_name_stands() {
        let document = read(r#"{"a":1,"b":2,"a":3}"#).unwrap();

        let held = document.root().member("a").and_then(Json::whole);
        assert_eq!(held, Some(3));
        assert!(document.root().member("c").is_none());
    }

    #[test]
    fn every_string_of_bytes_comes_back_as_it_was() {
        let strings: [&[u8]; 6] = [
            b"",
            "é → \u{1F600}\u{2028}".as_bytes(),
            b"\xFF\x80\xC3",
            b"\xED\xB2\x80",
            b"\xF0\x9F\x98 a \"\\\0\x7F",
            b"\xC0\xAF",
        ];
        for string in strings {
            let mut writer = Writer::default();
            writer.string(string).unwrap();
            let mut nested = Writer::default();
            nested.string(writer.text()).unwrap();

            let outer = read(core::str::from_utf8(nested.text()).unwrap()).unwrap();
            let inner = Document::read(outer.root().text().unwrap()).unwrap();
            assert_eq!(inner.root().text(), Some(string));
        }
    }

    #[test]
    fn a_surrogate_is_read_with_its_pair_or_as_the_byte_it_stands_for_or_as_no_character() {
        let texts = [
            (r#""\ud83d\ude00""#, "\u{1F600}".as_bytes()),
            (r#""\udc80\udcff""#, b"\x80\xFF"),
            (r#""\udc7f""#, "\u{FFFD}".as_bytes()),
            (r#""\ud83d\udcff""#, "\u{1F4FF}".as_bytes()),
            (r#""\ud83dx""#, "\u{FFFD}x".as_bytes()),
            (r#""\ud83d\u0041""#, "\u{FFFD}A".as_bytes()),
        ];
        for (text, bytes) in texts {
            let document = read(text).unwrap();
            assert_eq!(document.root().text(), Some(bytes), "{text}");
        }
    }

    #[test]
    fn a_text_that_is_no_json_is_refused() {
        let texts = [
            "",
            " ",
            "{",
            "[1,]",
            "[,1]",
            "{\"a\"}",
            "{\"a\":}",
            "{\"a\":1,}",
            "{a:1}",
            "[1 2]",
            "[1]]",
            "[1}",
            "01",
            "-",
            "1.",
            ".5",
            "1e",
            "+1",
            "tru",
            "nul",
            "\"a",
            "\"\\x\"",
            "\"\\u12\"",
            "\"\\u12g4\"",
            "\"\n\"",
            "1 1",
        ];
        for text in texts {
            assert_eq!(read(text).err(), Some(JsonError::Malformed), "{text}");
        }
    }

    fn first_of<'document>(list: &Json<'document>) -> Option<Json<'document>> {
        list.items().next()
    }

    #[test]
    fn a_text_that_nests_a_million_deep_is_read() {
        let deep = "[".repeat(1_000_000) + &"]".repeat(1_000_000);
        let document = read(&deep).unwrap();

        let depth = core::iter::successors(Some(document.root()), first_of).count();
        assert_eq!(depth, 1_000_000);
        let unclosed = "[".repeat(1_000_000);
        assert_eq!(read(&unclosed).err(), Some(JsonError::Malformed));
    }
}
