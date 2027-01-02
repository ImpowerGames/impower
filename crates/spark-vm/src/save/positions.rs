//! Naming one place of a program in text, for a caller that finds it again in a later version.
//!
//! An instruction has a compact form: the way down to its statement by the place of each body and of each statement in it, the print of the statement and the instruction's offset. It is found only while the statement reads as it did and stands where it stood, which a lookup for each body tells. A statement has the form that a save gives a position, with the listings and the parts it refers to beside it, so it is found wherever a save's position would be. Both read nothing but the program.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Address, Chunk, Place, Program, SequenceId};

use super::MATCHES;
use super::form::{
    digits_of, print_in, read_levels, read_source, text, write_levels, write_source,
};
use super::json::{Document, Json, Writer};
use crate::heap::NoMemory;
use crate::host::Host;
use crate::vm::{Forms, Placer, Position, Vm};

/// The place of a flow's or a script's own body, which is the block of no statement, among the blocks that a compact form goes through.
const NO_BLOCK: i64 = -1;

/// Whether an instruction of `chunk` stands at `offset`.
fn is_instruction(chunk: &Chunk, offset: u32) -> bool {
    offset.is_multiple_of(2) && ((offset / 2) as usize) < chunk.code().len()
}

/// The body of the flow named `name`.
fn flow_named(program: &Program, name: &[u8]) -> Option<SequenceId> {
    let mut flows = program.flows().iter().copied();
    flows.find(|flow| {
        let place = program.sequence(*flow).map(spark_program::Sequence::place);
        matches!(place, Some(Place::Flow { symbol, .. }) if program.symbol_name(symbol) == Some(name))
    })
}

/// The place of each block and of the statement in it on the way from the flow or the script down to the instruction at `address`, and the body that the way begins in. `None` for an address that names no instruction of the program.
fn way_to(program: &Program, address: Address) -> Option<(Vec<(i64, usize)>, SequenceId)> {
    let chunk = program.chunk(address.chunk())?;
    if !is_instruction(chunk, address.offset()) {
        return None;
    }
    let mut way = Vec::new();
    let (mut body, mut entry) = program.holder(chunk.id())?;
    while let Place::Block { owner, block, .. } = body.place() {
        way.push((i64::from(block), entry));
        (body, entry) = program.holder(owner)?;
    }
    way.push((NO_BLOCK, entry));
    way.reverse();
    Some((way, body.id()))
}

/// The compact form of the instruction at `address`, or `None` where the program has none there.
pub(super) fn instruction_text(
    program: &Program,
    address: Address,
) -> Result<Option<Writer>, NoMemory> {
    let found = way_to(program, address).zip(program.chunk(address.chunk()));
    let Some(((way, body), chunk)) = found else {
        return Ok(None);
    };
    let Some(body) = program.sequence(body) else {
        return Ok(None);
    };
    let mut form = Writer::default();
    form.open_map()?;
    form.name(b"l")?;
    form.open_list()?;
    for (block, entry) in way {
        form.open_list()?;
        form.whole(block)?;
        form.whole(i64::try_from(entry).unwrap_or(i64::MAX))?;
        form.close_list()?;
    }
    form.close_list()?;
    text(&mut form, b"p", digits_of(chunk.fingerprint()).as_bytes())?;
    form.name(b"o")?;
    form.whole(address.offset().into())?;
    if let Place::Flow { symbol, .. } = body.place() {
        let name = program.symbol_name(symbol).unwrap_or_default();
        text(&mut form, b"f", name)?;
    } else {
        text(&mut form, b"d", body.script())?;
    }
    form.close_map()?;
    Ok(Some(form))
}

/// The instruction that the compact form `form` names.
pub(super) fn instruction_in(program: &Program, form: Json<'_>) -> Option<Address> {
    let mut body = match form.member("f") {
        Some(flow) => flow_named(program, flow.text()?)?,
        None => {
            let script = form.member("d")?.text()?;
            let mut scripts = program.declarations();
            scripts.find(|body| body.script() == script)?.id()
        }
    };
    let mut chunk: Option<&Chunk> = None;
    for level in form.member("l")?.items() {
        let mut level = level.items();
        let (block, entry) = (level.next()?.whole()?, level.next()?.index()?);
        match chunk {
            Some(owner) => body = owner.blocks().get(usize::try_from(block).ok()?)?.body,
            None if block != NO_BLOCK => return None,
            None => {}
        }
        chunk = Some(program.sequence(body)?.chunks().get(entry)?);
    }
    let print = print_in(form.member("p")?.text()?)?;
    let chunk = chunk.filter(|chunk| chunk.fingerprint() == print)?;
    let offset = u32::try_from(form.member("o")?.whole()?).ok()?;
    is_instruction(chunk, offset).then(|| Address::new(chunk.id(), offset))
}

/// The form of the statement that holds the instruction or the end of the code at `address`, or `None` where the program has no such statement.
fn statement_text(program: &Program, address: Address) -> Result<Option<Writer>, NoMemory> {
    let mut forms = Forms::new(program);
    let held = program.holder(address.chunk());
    let position = held.map(|(body, entry)| Position::new(body.id(), entry, 0));
    let Some(form) = position.and_then(|position| forms.position(position)) else {
        return Ok(None);
    };
    let mut json = Writer::default();
    json.open_map()?;
    write_levels(&mut json, &form.levels, None)?;
    write_source(&mut json, &forms.source())?;
    json.close_map()?;
    Ok(Some(json))
}

/// The start of the statement that `text`, a form of one, names in `program`.
fn statement_in(program: &Program, text: &str) -> Option<Address> {
    let document = Document::read(text.as_bytes()).ok()?;
    let levels = read_levels(document.root())?;
    let source = read_source(document.root())?;
    let mut placer = Placer::new(program, &source, MATCHES);
    let statement = placer.statements(&levels).pop()??;
    let chunks = program.sequence(statement.sequence())?.chunks();
    Some(chunks.get(statement.entry())?.address(0))
}

/// The text that `form` is, or `None` where there is none and where there is no memory for it.
fn text_of(form: Result<Option<Writer>, NoMemory>) -> Option<String> {
    form.ok()??.finish().ok()
}

impl<H: Host> Vm<H> {
    /// The saved form of the instruction at `address`, or `None` where the program has none there and where there is no memory for the text. It is short, and it names the instruction only while its statement reads as it did and stands where it stood.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::{Vm, VmOptions};
    ///
    /// let area = "program-updates";
    /// let case = "lets-a-save-written-before-it-load-after-it-placed-exactly";
    /// let program = Arc::new(Program::from_bytes(&spark_corpus::program(area, case)?)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    /// let address = vm.standing().at.ok_or("the story stands at its beginning")?;
    ///
    /// let instruction = vm.saved_instruction(address).ok_or("it is an instruction")?;
    /// let statement = vm.saved_statement(address).ok_or("it is in a statement")?;
    /// assert_eq!(vm.place_saved_instruction(&instruction), Some(address));
    /// assert_eq!(vm.place_saved_statement(&statement), Some(address));
    /// assert_eq!(vm.placed_instructions(&[address]), [address]);
    ///
    /// let edited = &spark_corpus::updates(area, case)?[0].update;
    /// vm.set_program(edited)?;
    /// assert!(vm.place_saved_statement(&statement).is_some());
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    #[must_use]
    pub fn saved_instruction(&self, address: Address) -> Option<String> {
        text_of(instruction_text(self.program(), address))
    }

    /// The instruction that `saved`, which [`Vm::saved_instruction`] gave, names in the program, or `None` where the program has it no longer and for a text that is none of those.
    #[must_use]
    pub fn place_saved_instruction(&self, saved: &str) -> Option<Address> {
        let form = Document::read(saved.as_bytes()).ok()?;
        instruction_in(self.program(), form.root())
    }

    /// Those of `addresses` that name an instruction of the program, which are the ones that a saved form would be given back as, in their order. It builds no form.
    #[must_use]
    pub fn placed_instructions(&self, addresses: &[Address]) -> Vec<Address> {
        let addresses = addresses.iter().copied();
        addresses
            .filter(|address| way_to(self.program(), *address).is_some())
            .collect()
    }

    /// The saved form of the statement that the instruction at `address` is in, or `None` where the program has no such statement and where there is no memory for the text. It names the statement by its source and the ones around it, so edits around it leave it where it can be found.
    #[must_use]
    pub fn saved_statement(&self, address: Address) -> Option<String> {
        text_of(statement_text(self.program(), address))
    }

    /// The start of the statement that `saved`, which [`Vm::saved_statement`] gave, names in the program, found as the positions of a save are. `None` where the program has no place for it and for a text that is none of those.
    #[must_use]
    pub fn place_saved_statement(&self, saved: &str) -> Option<Address> {
        statement_in(self.program(), saved)
    }
}
