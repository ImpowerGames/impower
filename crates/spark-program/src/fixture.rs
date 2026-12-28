//! Packed bytes for this crate's tests, written from their parts so that a test states the one part it changes.

use alloc::vec::Vec;

use crate::program::VERSION;

/// The byte of a file at which its directory begins.
pub(crate) const DIRECTORY: usize = 36;

/// The mark, in a string's length, of a byte string.
const BYTE_STRING: u32 = 1 << 31;

/// The bytes of `words`, each least significant byte first.
pub(crate) fn words(words: &[i32]) -> Vec<u8> {
    words.iter().flat_map(|word| word.to_le_bytes()).collect()
}

/// The two words of an instruction.
pub(crate) fn instruction(opcode: u8, flags: u8, aux: u16, arg: i32) -> [i32; 2] {
    let [low, high] = aux.to_le_bytes();
    [i32::from_le_bytes([opcode, flags, low, high]), arg]
}

/// A text: its length, its bytes and the padding after them.
pub(crate) fn text(bytes: &[u8]) -> Vec<u8> {
    string(u32::try_from(bytes.len()).unwrap(), bytes)
}

/// A byte string: its length with the mark of a byte string, its bytes and the padding after them.
pub(crate) fn byte_string(bytes: &[u8]) -> Vec<u8> {
    string(u32::try_from(bytes.len()).unwrap() | BYTE_STRING, bytes)
}

fn string(length: u32, bytes: &[u8]) -> Vec<u8> {
    let mut string = length.to_le_bytes().to_vec();
    string.extend(bytes);
    string.resize(string.len().next_multiple_of(4), 0);
    string
}

/// A list section that holds `entries` from its first entry.
pub(crate) fn entries(entries: &[Vec<u8>]) -> Vec<u8> {
    let mut bytes = words(&[0, i32::try_from(entries.len()).unwrap()]);
    bytes.extend(entries.concat());
    bytes
}

/// A list section that holds `texts` from its first entry.
pub(crate) fn list(texts: &[&[u8]]) -> Vec<u8> {
    entries(&texts.iter().map(|bytes| text(bytes)).collect::<Vec<_>>())
}

/// A keyed section that holds `records`, each a key and a body.
pub(crate) fn keyed(records: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut bytes = words(&[0, i32::try_from(records.len()).unwrap()]);
    for (key, body) in records {
        bytes.extend(key.to_le_bytes());
        bytes.extend(u32::try_from(body.len()).unwrap().to_le_bytes());
    }
    for (_, body) in records {
        bytes.extend(body);
        bytes.resize(bytes.len().next_multiple_of(4), 0);
    }
    bytes
}

/// A sequence's row, which lists `chunks` on the lines 0, 1, 2 and so on of a script named `main`.
pub(crate) fn row(flow: i32, kind: i32, owner: i32, chunks: &[u32]) -> Vec<u8> {
    let mut row = words(&[flow, kind, owner, -1, 1, 3]);
    row.extend(text(b"main"));
    row.extend(u32::try_from(chunks.len()).unwrap().to_le_bytes());
    for (line, chunk) in (0_u32..).zip(chunks) {
        row.extend(chunk.to_le_bytes());
        row.extend(line.to_le_bytes());
    }
    row
}

/// A chunk with the id `id` that holds `code` and no table.
pub(crate) fn chunk(id: i32, code: &[[i32; 2]]) -> Vec<u8> {
    let mut chunk = words(&[
        i32::try_from(code.len() * 2).unwrap(),
        0,
        0,
        0,
        0,
        id,
        0,
        0,
        0,
        0,
    ]);
    chunk.extend(words(code.as_flattened()));
    chunk
}

/// A file, by the fields of its header and its sections: the five this crate reads, and what each of the other twelve holds.
pub(crate) struct File {
    pub(crate) version: u32,
    pub(crate) id: u32,
    pub(crate) since: i32,
    pub(crate) base: i32,
    pub(crate) flags: u32,
    pub(crate) strings: Vec<u8>,
    pub(crate) symbols: Vec<u8>,
    pub(crate) sequences: Vec<u8>,
    pub(crate) chunks: Vec<u8>,
    pub(crate) initialization: Vec<u8>,
    pub(crate) unread: Vec<u8>,
}

impl File {
    /// A story of one scene, `start`, whose first statement shows the line `Hi.` and whose second ends it.
    pub(crate) fn story() -> Self {
        let line = [
            instruction(1, 0, 0, 0),
            instruction(6, 0, 0, 1),
            instruction(6, 1, 0, 2),
            instruction(10, 0, 0, 1),
            instruction(12, 1, 1, 0),
        ];
        Self {
            version: VERSION,
            id: 0,
            since: -1,
            base: -1,
            flags: 1,
            strings: list(&[b"display", b"text", b"Hi."]),
            symbols: list(&[b"start"]),
            sequences: keyed(&[(0, row(0, 1, -1, &[1, 2]))]),
            chunks: keyed(&[
                (1, chunk(1, &line)),
                (2, chunk(2, &[instruction(13, 0, 0, 0)])),
            ]),
            initialization: words(&[0]),
            unread: words(&[0, 0]),
        }
    }

    /// The file's bytes: the header, the directory and each of the seventeen sections at the next multiple of eight bytes.
    pub(crate) fn bytes(&self) -> Vec<u8> {
        let mut bytes = b"SPARKPGM".to_vec();
        bytes.extend(self.version.to_le_bytes());
        bytes.extend(0_u32.to_le_bytes());
        bytes.extend(self.id.to_le_bytes());
        bytes.extend(words(&[self.since, self.base, 1]));
        bytes.extend(self.flags.to_le_bytes());
        bytes.resize(DIRECTORY + 17 * 8, 0);
        for index in 0..17 {
            let section = match index {
                0 => &self.strings,
                2 => &self.symbols,
                8 => &self.sequences,
                9 => &self.chunks,
                11 => &self.initialization,
                _ => &self.unread,
            };
            if section.is_empty() {
                continue;
            }
            bytes.resize(bytes.len().next_multiple_of(8), 0);
            let place = [
                u32::try_from(bytes.len()).unwrap(),
                u32::try_from(section.len()).unwrap(),
            ];
            let entry = DIRECTORY + index * 8;
            bytes[entry..entry + 8].copy_from_slice(&place.map(u32::to_le_bytes).concat());
            bytes.extend(section);
        }
        bytes
    }

    /// The byte of the file's bytes at which the directory places the section `index`.
    pub(crate) fn offset_of(bytes: &[u8], index: usize) -> usize {
        let entry = DIRECTORY + index * 8;
        u32::from_le_bytes(bytes[entry..entry + 4].try_into().unwrap()) as usize
    }
}
