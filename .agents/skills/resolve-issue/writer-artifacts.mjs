import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTreeEntries } from '../../scripts/link-safe-removal.mjs';
import { protectPrivatePath } from '../../scripts/reviewer-security.mjs';
import { scratchRecordOf, ticketFolder } from '../../scripts/writer-job-root.mjs';

const within = (root, file) => {
  const relative = path.relative(root, file);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

const entryAt = file => fs.lstatSync(file, { throwIfNoEntry: false });

function physicalDirectory(directory, what) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || !entryAt(directory)) throw new Error(`${what} must be an existing absolute directory: ${directory}`);
  let current = path.resolve(directory);
  while (true) {
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`${what} has a linked or non-directory ancestor: ${current}`);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return fs.realpathSync.native(directory);
}

function metadataEntry(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error(`Cannot verify linked repository metadata: ${file}`);
    return stat;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Cannot verify repository metadata: ${file}`, { cause: error });
  }
}

function recognizableAdmin(directory, env) {
  const config = path.join(directory, 'config');
  const configStat = metadataEntry(config);
  const objects = metadataEntry(path.join(directory, 'objects'));
  const refs = metadataEntry(path.join(directory, 'refs'));
  if (!objects?.isDirectory() && !refs?.isDirectory()) return false;
  if (['objects/info', 'objects/pack', 'refs/heads', 'refs/tags'].every(name => metadataEntry(path.join(directory, name))?.isDirectory())) return true;
  if (configStat) {
    if (!configStat.isFile()) throw new Error(`Cannot verify repository metadata: ${config}`);
    fs.readFileSync(config);
    const read = (type, key) => {
      const result = spawnSync('git', ['config', '--file', config, '--no-includes', `--type=${type}`, '--get', key], { encoding: 'utf8', windowsHide: true, env });
      if (result.error || result.signal || ![0, 1].includes(result.status) || (result.status === 1 && (result.stdout || result.stderr))) throw new Error(`Cannot verify repository metadata: ${config}`, { cause: result.error });
      return result.status === 0 ? result.stdout.trim() : null;
    };
    if (read('int', 'core.repositoryformatversion') !== null && read('bool', 'core.bare') !== null) return true;
  }
  return false;
}

function outsideRepositories(given, what, checkouts, env) {
  const directory = physicalDirectory(given, what);
  for (const checkout of checkouts) {
    if (fs.existsSync(checkout) && within(fs.realpathSync.native(checkout), directory)) throw new Error(`${what} is inside a checkout: ${checkout}`);
  }
  const probe = spawnSync('git', ['-C', directory, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', windowsHide: true, env });
  if (probe.status === 0) throw new Error(`${what} is inside a Git repository: ${directory}`);
  if (probe.error || probe.status !== 128 || probe.stderr.trim() !== 'fatal: not a git repository (or any of the parent directories): .git') throw new Error(`Cannot verify that this is outside Git repositories: ${what} ${directory}`);
  for (let ancestor = directory; ; ancestor = path.dirname(ancestor)) {
    if (metadataEntry(path.join(ancestor, '.git')) || recognizableAdmin(ancestor, env)) throw new Error(`Cannot verify a directory with repository metadata: ${what} ${ancestor}`);
    if (path.dirname(ancestor) === ancestor) break;
  }
  return directory;
}

function makeWriterDirectory(folder, issue) {
  for (let attempt = 0; ; attempt++) {
    fs.mkdirSync(folder, { recursive: true });
    try {
      return fs.mkdtempSync(path.join(physicalDirectory(folder, 'Ticket folder'), `writer-${issue}-`));
    } catch (error) {
      if (attempt === 4 || entryAt(folder)) throw error;
    }
  }
}

function writeRecord(file, content) {
  fs.writeFileSync(file, JSON.stringify(content, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) !== JSON.stringify(content)) throw new Error(`Artifact ownership read-back failed: ${file}`);
}

export function allocateWriterArtifacts({ issue, writer, session, scratch, worktree = process.cwd() }) {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new Error('A positive issue number is required');
  for (const [name, value] of Object.entries({ writer, session })) {
    if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`A nonempty ${name} identity without control characters is required`);
  }
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_.*|LC_ALL|LANG|LANGUAGE)$/i.test(name)));
  Object.assign(gitEnv, { LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C', GIT_DISCOVERY_ACROSS_FILESYSTEM: '1' });
  const listing = execFileSync('git', ['-C', worktree, 'worktree', 'list', '--porcelain', '-z'], { encoding: 'utf8', windowsHide: true, env: gitEnv });
  const checkouts = listing.split('\0').filter(record => record.startsWith('worktree ')).map(record => record.slice(9));
  const folder = ticketFolder(worktree, issue, gitEnv);
  const root = path.dirname(folder);
  const runnerScratch = scratch === undefined ? null : outsideRepositories(scratch, 'Scratch directory', checkouts, gitEnv);
  if (runnerScratch && within(root, runnerScratch)) throw new Error(`Scratch directory is inside ${root}, where the tickets' own folders are: name the directory your runner gave this session, or leave --scratch out when it gave none`);
  const made = [folder, root].filter(directory => !entryAt(directory));
  outsideRepositories([folder, root].find(entryAt) ?? path.dirname(root), 'Ticket folder', checkouts, gitEnv);
  let artifactDir, scratchRecord;
  try {
    artifactDir = makeWriterDirectory(folder, issue);
    protectPrivatePath(artifactDir);
    const attempt = path.basename(artifactDir), createdAt = new Date().toISOString();
    const result = { artifactDir, commitMessage: path.join(artifactDir, 'commit-msg.txt'), prBody: path.join(artifactDir, 'pr-body.md'), ownerFile: path.join(artifactDir, 'owner.json') };
    writeRecord(result.ownerFile, { issue, writer, session, attempt, worktree: fs.realpathSync.native(worktree), createdAt, ...result });
    fs.writeFileSync(result.commitMessage, '', { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(result.prBody, '', { flag: 'wx', mode: 0o600 });
    if (!runnerScratch) return result;
    scratchRecord = scratchRecordOf(path.dirname(artifactDir), attempt.slice(`writer-${issue}-`.length));
    writeRecord(scratchRecord, { issue, writer, session, attempt, scratch: runnerScratch, createdAt });
    return { ...result, scratchRecord };
  } catch (error) {
    try {
      if (scratchRecord) fs.rmSync(scratchRecord, { force: true });
      if (artifactDir) removeTreeEntries(artifactDir, { delays: [250, 1000], refuseLinks: true, force: true });
    } catch (removal) {
      throw new Error(`${error.message}; the unfinished directory ${artifactDir} could not be removed (${removal.message})`, { cause: error });
    }
    for (const directory of made) {
      try { fs.rmdirSync(directory); } catch { break; }
    }
    throw error;
  }
}

export function main(args = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    if (!['--issue', '--writer', '--session', '--scratch'].includes(name) || options[name.slice(2)] !== undefined || !args[index + 1]) throw new Error("Use --issue <number> --writer <identity> --session <identity> [--scratch <the scratch directory your runner gave this session>]; the directory is made in the ticket's folder beside the main checkout");
    options[name.slice(2)] = name === '--issue' ? Number(args[index + 1]) : args[index + 1];
  }
  return allocateWriterArtifacts(options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(main(), null, 2)); }
  catch (error) { console.error(`writer-artifacts: ${error.message}`); process.exitCode = 1; }
}
