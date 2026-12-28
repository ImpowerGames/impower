//! Packed bytes for this crate's tests, written from their parts so that a test states the one part it changes.

use alloc::vec::Vec;

use crate::file::VERSION;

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

/// A list section that holds `entries` after the `base` entries its table holds.
pub(crate) fn appending(base: usize, entries: &[Vec<u8>]) -> Vec<u8> {
    let mut bytes = words(&[base, entries.len()].map(|count| i32::try_from(count).unwrap()));
    bytes.extend(entries.concat());
    bytes
}

/// A list section that holds `entries` from its first entry.
pub(crate) fn entries(entries: &[Vec<u8>]) -> Vec<u8> {
    appending(0, entries)
}

/// A list section that holds `texts` from its first entry.
pub(crate) fn list(texts: &[&[u8]]) -> Vec<u8> {
    entries(&texts.iter().map(|bytes| text(bytes)).collect::<Vec<_>>())
}

/// A keyed section that holds `records`, each a key and a body.
pub(crate) fn keyed(records: &[(u32, Vec<u8>)]) -> Vec<u8> {
    changing(&[], records)
}

/// A keyed section that removes the keys `removed` and holds `records`, each a key and a body.
pub(crate) fn changing(removed: &[u32], records: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut bytes = words(&[removed.len(), records.len()].map(|len| i32::try_from(len).unwrap()));
    bytes.extend(removed.iter().flat_map(|key| key.to_le_bytes()));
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

/// A section that is a count and that many ids.
pub(crate) fn ids(ids: &[i32]) -> Vec<u8> {
    let mut bytes = words(&[i32::try_from(ids.len()).unwrap()]);
    bytes.extend(words(ids));
    bytes
}

/// A sequence's row, which lists `chunks` on the lines 0, 1, 2 and so on of a script named `main`. It is the body of block 0 of the chunk `owner`, or of none for -1.
pub(crate) fn row(flow: i32, kind: i32, owner: i32, chunks: &[u32]) -> Vec<u8> {
    let (block, first_line) = if owner == -1 { (-1, 1) } else { (0, -1) };
    let mut row = words(&[flow, kind, owner, block, first_line, 3]);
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
    chunk_with(id, code, [&[], &[], &[], &[]])
}

/// A chunk with the id `id` that holds `code` and the rows of its four tables: its lines, its exports, its blocks and its references.
pub(crate) fn chunk_with(id: i32, code: &[[i32; 2]], tables: [&[i32]; 4]) -> Vec<u8> {
    let rows = |table: usize, row: usize| i32::try_from(tables[table].len() / row).unwrap();
    let mut chunk = words(&[
        i32::try_from(code.len() * 2).unwrap(),
        rows(0, 6),
        rows(1, 2),
        rows(2, 5),
        rows(3, 2),
        id,
        0,
        0,
        0,
        0,
    ]);
    chunk.extend(words(code.as_flattened()));
    chunk.extend(words(&tables.concat()));
    chunk
}

/// The instruction that stops the flow.
pub(crate) fn done() -> [i32; 2] {
    instruction(13, 0, 0, 0)
}

/// A file, by the fields of its header and its sections. An empty section is one the file does not hold.
#[derive(Clone)]
pub(crate) struct File {
    pub(crate) version: u32,
    pub(crate) generation: u32,
    pub(crate) id: u32,
    pub(crate) since: i32,
    pub(crate) base: i32,
    pub(crate) counted: u32,
    pub(crate) flags: u32,
    pub(crate) strings: Vec<u8>,
    pub(crate) numbers: Vec<u8>,
    pub(crate) symbols: Vec<u8>,
    pub(crate) count_ids: Vec<u8>,
    pub(crate) remaps: Vec<u8>,
    pub(crate) kinds: Vec<u8>,
    pub(crate) labels: Vec<u8>,
    pub(crate) run_files: Vec<u8>,
    pub(crate) sequences: Vec<u8>,
    pub(crate) chunks: Vec<u8>,
    pub(crate) flow_order: Vec<u8>,
    pub(crate) initialization: Vec<u8>,
    pub(crate) constant_names: Vec<u8>,
    pub(crate) struct_definitions: Vec<u8>,
    pub(crate) chunk_parts: Vec<u8>,
    pub(crate) tags: Vec<u8>,
    pub(crate) directives: Vec<u8>,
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
            generation: 0,
            id: 0,
            since: -1,
            base: -1,
            counted: 1,
            flags: 1,
            strings: list(&[b"display", b"text", b"Hi."]),
            numbers: entries(&[]),
            symbols: list(&[b"start"]),
            count_ids: entries(&[words(&[0])]),
            remaps: ids(&[]),
            kinds: keyed(&[]),
            labels: keyed(&[]),
            run_files: keyed(&[]),
            sequences: keyed(&[(0, row(0, 1, -1, &[1, 2]))]),
            chunks: keyed(&[(1, chunk(1, &line)), (2, chunk(2, &[done()]))]),
            flow_order: ids(&[0]),
            initialization: ids(&[]),
            constant_names: ids(&[]),
            struct_definitions: ids(&[]),
            chunk_parts: keyed(&[]),
            tags: entries(&[]),
            directives: entries(&[]),
        }
    }

    /// A story with something in every section.
    ///
    /// The scene `start` (sequence 0) has the statements 1 and 2, and the body of 2 (sequence 3) has the statement 5, which exports the label `start.knock`. The branch `start.inner` (sequence 1) has the statement 3, and the function `f` (sequence 2) the statement 4, which exports it. The script's declarations (sequence 4) are the statement 6. The symbol 4 is a choice, a part of the statement 2.
    pub(crate) fn whole() -> Self {
        let mut choice = words(&[0, 0, 1]);
        choice.extend(text(b"1f"));
        choice.extend(words(&[4, 0, 0]));
        let mut run_file = text(b"main.luau");
        run_file.extend(text(b"main"));
        let mut definitions = words(&[1]);
        definitions.extend(text(b"character"));
        definitions.extend(words(&[0]));
        let mut names = words(&[2]);
        names.extend([text(b"LIMIT"), text(b"NAME")].concat());
        let entry = [instruction(31, 0, 0, 0)];
        let blocks = [3, 2, -1, 0, 1];
        Self {
            counted: 4,
            numbers: entries(&[1.5_f64.to_le_bytes().to_vec()]),
            symbols: list(&[b"start", b"start.inner", b"f", b"start.knock", b"\x004"]),
            count_ids: entries(&[0, 1, -1, 2, 3].map(|id| words(&[id]))),
            generation: 1,
            remaps: words(&[1, 2, 0, -1]),
            kinds: keyed(&[(3, words(&[4])), (4, words(&[6]))]),
            labels: keyed(&[(2, text(b"shown"))]),
            run_files: keyed(&[(2, run_file)]),
            sequences: keyed(&[
                (0, row(0, 1, -1, &[1, 2])),
                (1, row(1, 2, -1, &[3])),
                (2, row(2, 3, -1, &[4])),
                (3, row(0, 1, 2, &[5])),
                (4, row(-1, -1, -1, &[6])),
            ]),
            chunks: keyed(&[
                (1, chunk(1, &[done()])),
                (2, chunk_with(2, &entry, [&[], &[], &blocks, &[]])),
                (3, chunk(3, &[done()])),
                (4, chunk_with(4, &[done()], [&[], &[2, 0], &[], &[]])),
                (5, chunk_with(5, &[done()], [&[], &[3, 0], &[], &[0, 9]])),
                (6, chunk(6, &[done()])),
            ]),
            flow_order: ids(&[0, 1, 2]),
            initialization: ids(&[6]),
            constant_names: names,
            struct_definitions: definitions,
            chunk_parts: keyed(&[(2, choice)]),
            tags: list(&[br#"{"name":"b"}"#]),
            directives: list(&[br#"{"kind":"load","assets":[],"clauses":{}}"#]),
            ..Self::story()
        }
    }

    /// An update of [`File::whole`] that changes nothing but the root's id.
    pub(crate) fn update() -> Self {
        Self {
            version: VERSION,
            generation: 1,
            id: 1,
            since: 0,
            base: 0,
            counted: 4,
            flags: 1,
            strings: Vec::new(),
            numbers: Vec::new(),
            symbols: Vec::new(),
            count_ids: Vec::new(),
            remaps: Vec::new(),
            kinds: Vec::new(),
            labels: Vec::new(),
            run_files: Vec::new(),
            sequences: Vec::new(),
            chunks: Vec::new(),
            flow_order: Vec::new(),
            initialization: Vec::new(),
            constant_names: Vec::new(),
            struct_definitions: Vec::new(),
            chunk_parts: Vec::new(),
            tags: Vec::new(),
            directives: Vec::new(),
        }
    }

    /// The file's bytes: the header, the directory and each section the file holds at the next multiple of eight bytes.
    pub(crate) fn bytes(&self) -> Vec<u8> {
        let mut bytes = b"SPARKPGM".to_vec();
        bytes.extend(self.version.to_le_bytes());
        bytes.extend(self.generation.to_le_bytes());
        bytes.extend(self.id.to_le_bytes());
        bytes.extend(words(&[self.since, self.base]));
        bytes.extend(self.counted.to_le_bytes());
        bytes.extend(self.flags.to_le_bytes());
        let sections = [
            &self.strings,
            &self.numbers,
            &self.symbols,
            &self.count_ids,
            &self.remaps,
            &self.kinds,
            &self.labels,
            &self.run_files,
            &self.sequences,
            &self.chunks,
            &self.flow_order,
            &self.initialization,
            &self.constant_names,
            &self.struct_definitions,
            &self.chunk_parts,
            &self.tags,
            &self.directives,
        ];
        bytes.resize(DIRECTORY + sections.len() * 8, 0);
        for (index, section) in sections.into_iter().enumerate() {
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
