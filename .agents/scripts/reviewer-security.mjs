import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {checkProxyAuthTemplate} from './codex-proxy-auth.mjs';
import {removeTreeEntries} from './link-safe-removal.mjs';
import {systemTemp} from '../skills/drive-web-editor/worktree-temp.mjs';
import {geminiLinuxFollowUp} from './reviewer-defaults.mjs';
import {isProcessId,processIdentity} from '../../scripts/reviewer-slots.mjs';

export const minimumCodexVersion='0.154.0';
export const minimumFullAccessCodexVersion='0.159.0';

export function isSupportedCodexVersion(version,minimumVersion=minimumCodexVersion) {
  const parse=value=>/^(\d+)\.(\d+)\.(\d+)$/.exec(String(value??'').trim())?.slice(1).map(Number);
  const actual=parse(version),minimum=parse(minimumVersion);
  if(!actual)return false;
  for(let i=0;i<3;i++)if(actual[i]!==minimum[i])return actual[i]>minimum[i];
  return true;
}

export function reviewerEnvironment(source=process.env) {
  return Object.fromEntries(Object.entries(source).filter(([name])=>!(/^(?:CLAUDE_|CLAUDECODE$|CODEX_|NODE_REPL_|CUA_|GIT_)/i.test(name))));
}

const within=(parent,child)=>{const rel=path.relative(parent,child);return !rel||(!rel.startsWith(`..${path.sep}`)&&rel!=='..'&&!path.isAbsolute(rel));};
const privateInputs=['auth.json','.sandbox/setup_marker.json','.sandbox-secrets/sandbox_users.json'];
export function validateCodexSandboxStorage(permission,privateDirectory,worktree) {
  if(permission?.windowsSandbox!=='elevated'||!path.isAbsolute(permission.sandboxStateHome??''))throw new Error('Explicit elevated Windows sandbox and existing private setup home required');
  const sourceHome=fs.realpathSync.native(permission.sandboxStateHome),storage=fs.existsSync(privateDirectory)?fs.realpathSync.native(privateDirectory):path.join(fs.realpathSync.native(path.dirname(privateDirectory)),path.basename(privateDirectory)),temp=fs.realpathSync.native(os.tmpdir());
  if(within(temp,storage))throw new Error('Native Codex private home must be outside TEMP');
  for(const root of [fs.realpathSync.native(permission.cwd),storage,fs.realpathSync.native(worktree)])if(within(root,sourceHome)||within(sourceHome,root))throw new Error('Existing sandbox credentials must be separate from review and job roots');
  for(const name of privateInputs){const file=path.join(sourceHome,name),stat=fs.statSync(file);if(!stat.isFile()||stat.size>1024*1024||!within(sourceHome,fs.realpathSync.native(file)))throw new Error('Existing private sandbox state unavailable or outside its declared home');}
  return sourceHome;
}

export function codexReviewMode(step) {
  const args=step?.args??[];
  for(let index=1;index<args.length-1;index++)if(['--sandbox','-s'].includes(args[index])&&args[index+1]==='danger-full-access')return 'full-access';
  return 'sandboxed';
}

const codexAuthVariable=/^[A-Z][A-Z0-9_]{0,63}$/;
export function readCodexAuthSecret(permission,source=process.env) {
  const name=permission?.codexAuthEnv;
  if(typeof name!=='string'||!codexAuthVariable.test(name))throw new Error('step permissions.codexAuthEnv must name an upper-case environment variable');
  const value=source[name];
  if(typeof value!=='string'||!value.trim())throw new Error(`Codex authentication secret ${name} is not set in the launcher's environment`);
  if(Buffer.byteLength(value)>1024*1024)throw new Error(`Codex authentication secret ${name} exceeds 1 MiB`);
  let parsed;try{parsed=JSON.parse(value);}catch{parsed=undefined;}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error(`Codex authentication secret ${name} must hold the JSON object from auth.json`);
  if(permission.codexAuthProxied!==true)return Buffer.from(value);
  checkProxyAuthTemplate(parsed);
  return Buffer.from(JSON.stringify({...parsed,last_refresh:new Date().toISOString()}));
}

const secretHomePrefix='impower-codex-home-';
const startMark=start=>createHash('sha256').update(start).digest('hex').slice(0,16);
export const isSecretCodexHomeName=name=>name.startsWith(secretHomePrefix);
export function secretCodexHomePrefix(launcher=processIdentity(process.pid)) {
  if(!launcher)throw new Error('Launcher process identity unavailable; no Codex home created');
  return `${secretHomePrefix}${launcher.pid}-${startMark(launcher.start)}-`;
}
export function secretCodexHomeLauncher(name) {
  const match=/^(\d+)-([0-9a-f]{16})-[^-]+$/.exec(isSecretCodexHomeName(name)?name.slice(secretHomePrefix.length):'');
  const pid=Number(match?.[1]);
  return match&&isProcessId(pid)?{pid,isIdentity:identity=>identity?.pid===pid&&startMark(identity.start)===match[2]}:null;
}
const ownedCodexHomes=new WeakMap();
export function removeSecretCodexHome(home,root=systemTemp()) {
  const resolved=typeof home==='string'?path.resolve(home):'';
  const name=path.basename(resolved);
  let parent='';
  try {parent=resolved?fs.realpathSync.native(path.dirname(resolved)):'';} catch {parent='';}
  if(!resolved||!parent||parent!==fs.realpathSync.native(root)||!name.startsWith(secretHomePrefix)||name.length===secretHomePrefix.length||/[\\/]/.test(name))throw new Error(`Refusing to remove ${home}: not a secret route Codex home`);
  removeTreeEntries(resolved,{delays:[250,1000,3000],force:true});
}
const ownedAgyHooks=new WeakMap();
export function discardReviewerState(_step,env) {
  const hooks=ownedAgyHooks.get(env);
  if(hooks){
    ownedAgyHooks.delete(env);
    const now=fs.lstatSync(hooks.folder,{bigint:true,throwIfNoEntry:false});
    if(now&&(!now.isDirectory()||now.isSymbolicLink()||now.dev!==hooks.dev||now.ino!==hooks.ino))throw new Error(`Reviewer hooks directory ${hooks.folder} is no longer the directory the launcher created; nothing was removed through it`);
    if(now){
      fs.rmSync(hooks.file,{force:true});
      try{fs.rmdirSync(hooks.folder);}catch(error){if(!['ENOENT','ENOTEMPTY'].includes(error.code))throw error;}
    }
  }
  const home=ownedCodexHomes.get(env);
  if(!home)return;
  removeSecretCodexHome(home);
  ownedCodexHomes.delete(env);
}

export function validateCodexAuthHome(permission,worktree) {
  if(!path.isAbsolute(permission?.codexHome??''))throw new Error('Existing Codex home with auth.json required as step permissions.codexHome');
  const sourceHome=fs.realpathSync.native(permission.codexHome);
  for(const root of [fs.realpathSync.native(permission.cwd),fs.realpathSync.native(worktree)])if(within(root,sourceHome)||within(sourceHome,root))throw new Error('Existing Codex credentials must be separate from review and repository roots');
  const file=path.join(sourceHome,'auth.json'),stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>1024*1024||!within(sourceHome,fs.realpathSync.native(file)))throw new Error('Existing Codex authentication unavailable or outside its declared home');
  return sourceHome;
}

export const reviewerHookEntry=path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))),'hooks','pre-tool-use.mjs');

export function installReviewerHooks(home,{node=process.execPath,entry=reviewerHookEntry}={}) {
  if(!fs.statSync(entry,{throwIfNoEntry:false})?.isFile())throw new Error(`Repository hook entry point missing at ${entry}; reviewer not launched`);
  const posix=value=>"'"+value.replaceAll("'","'\"'\"'")+"'",powershell=value=>"'"+value.replace(/['‘’‚‛]/g,'$&$&')+"'";
  const hook={type:'command',timeout:90,
    command:`${posix(node)} ${posix(entry)} codex || { printf "%s\\n" "Repository hook: Node policy check failed." >&2; exit 2; }`,
    commandWindows:`$ErrorActionPreference = "Stop"; try { & ${powershell(node)} ${powershell(entry)} codex; if ($LASTEXITCODE -ne 0) { throw "Node policy check failed." } } catch { [Console]::Error.WriteLine("Repository hook: " + $_.Exception.Message); exit 2 }`};
  const file=path.join(home,'hooks.json');
  fs.writeFileSync(file,JSON.stringify({hooks:{PreToolUse:[{matcher:'^(Bash|apply_patch|Write|Edit)$',hooks:[hook]}]}},null,2),{flag:'wx'});
  return file;
}

export const agyHookDenyFallback='{"decision":"deny","reason":"Repository hook: node could not run the reviewer policy entry, so this call is refused."}';

export function agyReviewerHookCommand(entry=reviewerHookEntry) {
  if(!path.isAbsolute(entry)||/["%!^&|<>\r\n]/.test(entry))throw new Error(`Reviewer hook entry ${entry} must be an absolute path holding no character cmd.exe interprets; reviewer not launched`);
  return `node "${entry.replaceAll('\\','/')}" antigravity --reviewer || echo ${agyHookDenyFallback}`;
}

const nodeOnPath=(env)=>{
  const key=Object.keys(env).find(name=>name.toUpperCase()==='PATH');
  return String(key?env[key]:'').split(path.delimiter).filter(Boolean).some(dir=>{try{return fs.statSync(path.join(dir,process.platform==='win32'?'node.exe':'node')).isFile();}catch{return false;}});
};

export function installAgyReviewerHooks(directory,{entry=reviewerHookEntry,env=process.env}={}) {
  if(!fs.statSync(entry,{throwIfNoEntry:false})?.isFile())throw new Error(`Repository hook entry point missing at ${entry}; reviewer not launched`);
  if(!nodeOnPath(env))throw new Error('node is not on the Gemini reviewer\'s PATH, so its hooks could not run; reviewer not launched');
  const command=agyReviewerHookCommand(entry);
  const folder=path.join(directory,'.agents');
  fs.mkdirSync(folder);
  const file=path.join(folder,'hooks.json');
  fs.writeFileSync(file,JSON.stringify({'impower-reviewer':{PreToolUse:[{matcher:'',hooks:[{type:'command',command,timeout:90}]}]}},null,2),{flag:'wx'});
  return file;
}

const agyProfileVariables=new Set(['systemroot','systemdrive','windir','comspec','path','pathext','temp','tmp','userprofile','homedrive','homepath','appdata','localappdata','programdata','programfiles','programfiles(x86)','programw6432','commonprogramfiles','commonprogramfiles(x86)','commonprogramw6432','username','userdomain','computername','os','number_of_processors','processor_architecture','psmodulepath','antigravity_app_data_dir']);
export function agyProfileEnvironment(source=process.env) {
  const env=Object.fromEntries(Object.entries(source).filter(([key])=>agyProfileVariables.has(key.toLowerCase())));
  env.AGY_CLI_DISABLE_AUTO_UPDATE='true';
  return env;
}

export function nativeReviewerEnvironment(step,privateDirectory,source=process.env,options={}) {
  const env=reviewerEnvironment(source);
  try{return buildNativeReviewerEnvironment(step,privateDirectory,source,options,env);}
  catch(error){discardReviewerState(step,env);throw error;}
}

function buildNativeReviewerEnvironment(step,privateDirectory,source,{worktree,reportPosting},env) {
  const agyReview=step.nativeResult==='agy-stream-json';
  if(agyReview) {
    if(reportPosting==='coordinator')throw new Error(`A Gemini reviewer posts its own report; a coordinator-posted report has no Gemini route yet (${geminiLinuxFollowUp})`);
    const profile=agyProfileEnvironment(env);
    for(const key of Object.keys(env))delete env[key];
    Object.assign(env,profile);
  }
  env.GIT_OPTIONAL_LOCKS='0';
  env.IMPOWER_TEST_POOL='reviewer';
  const codexReview=step.nativeResult==='codex-jsonl'||(step.model?.startsWith('gpt-')&&step.args?.[0]==='exec');
  if(!codexReview&&!agyReview)return env;
  if(agyReview){
    const file=installAgyReviewerHooks(fs.realpathSync.native(step.permissions.cwd),{env});
    const folder=path.dirname(file);
    const {dev,ino}=fs.lstatSync(folder,{bigint:true});
    ownedAgyHooks.set(env,{file,folder,dev,ino});
  }
  else if(step.nativeResult==='codex-jsonl'&&codexReviewMode(step)==='full-access') {
    const secret=step.permissions?.codexAuthEnv!==undefined;
    const auth=secret?readCodexAuthSecret(step.permissions,source):fs.readFileSync(path.join(validateCodexAuthHome(step.permissions,worktree),'auth.json'));
    const home=fs.mkdtempSync(path.join(fs.realpathSync.native(systemTemp()),secretCodexHomePrefix()));
    ownedCodexHomes.set(env,home);
    protectPrivatePath(home);
    const fd=fs.openSync(path.join(home,'auth.json'),'wx',0o600);
    try{protectPrivatePath(path.join(home,'auth.json'));fs.writeFileSync(fd,auth);}finally{fs.closeSync(fd);}
    if(secret)delete env[step.permissions.codexAuthEnv];
    installReviewerHooks(home);
    for(const key of Object.keys(env))if(/^(?:CODEX_|OPENAI_)/i.test(key))delete env[key];
    env.CODEX_HOME=home;
    env.GIT_CONFIG_COUNT='1';env.GIT_CONFIG_KEY_0='safe.directory';env.GIT_CONFIG_VALUE_0=fs.realpathSync.native(worktree).replaceAll('\\','/');
  } else if(step.nativeResult==='codex-jsonl') {
    const sourceHome=validateCodexSandboxStorage(step.permissions,privateDirectory,worktree);
    const home=fs.realpathSync.native(fs.mkdtempSync(path.join(privateDirectory,'codex-home-')));
    protectPrivatePath(home);
    for(const name of privateInputs){
      const target=path.join(home,name),directory=path.dirname(target);
      if(directory!==home){fs.mkdirSync(directory);protectPrivatePath(directory);}
      const fd=fs.openSync(target,'wx',0o600);
      try{protectPrivatePath(target);fs.writeFileSync(fd,fs.readFileSync(path.join(sourceHome,name)));}finally{fs.closeSync(fd);}
    }
    for(const key of Object.keys(env))if(/^(?:CODEX_|OPENAI_)/i.test(key))delete env[key];
    env.CODEX_HOME=home;
    env.GIT_CONFIG_COUNT='1';env.GIT_CONFIG_KEY_0='safe.directory';env.GIT_CONFIG_VALUE_0=fs.realpathSync.native(worktree).replaceAll('\\','/');
    let output;
    try{output=execFileSync(step.executable,['doctor','--json','-c','windows.sandbox="elevated"'],{cwd:fs.realpathSync.native(step.permissions.cwd),env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});}
    catch(error){output=error.stdout;}
    let report;try{report=JSON.parse(output);}catch{throw new Error('Native Codex sandbox provisioning could not be verified; no setup is performed');}
    const sandbox=report.checks?.['sandbox.helpers'];
    if(!isSupportedCodexVersion(report.codexVersion)||sandbox?.status!=='ok'||sandbox.details?.['sandbox backend']!=='elevated'||sandbox.details?.['sandbox provisioning']!=='complete')throw new Error('Existing elevated sandbox provisioning unavailable; no setup is performed');
  }
  for(const key of Object.keys(env))if(/^GH_|^GITHUB_TOKEN$/i.test(key))delete env[key];
  if(reportPosting==='coordinator')return env;
  let token;
  const helperSource={...source};
  if(step.permissions?.codexAuthEnv!==undefined)delete helperSource[step.permissions.codexAuthEnv];
  try{token=execFileSync('gh',['auth','token','--hostname','github.com'],{env:helperSource,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:16384,stdio:['ignore','pipe','pipe']}).trim();}
  catch{throw new Error('Existing GitHub authentication unavailable; reviewer not launched (a cloud container without a gh login sets the plan\'s reportPosting to "coordinator")');}
  if(!token||/[\r\n]/.test(token))throw new Error('Existing GitHub authentication invalid; reviewer not launched');
  env.GH_HOST='github.com';env.GH_TOKEN=token;
  env.GH_CONFIG_DIR=fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(step.nativeResult==='codex-jsonl'?step.permissions.cwd:privateDirectory),'gh-config-')));
  return env;
}

export function nativeCodexArgs(step,writable) {
  const root=fs.realpathSync.native(step.permissions.cwd),args=[...step.args];
  for(let index=1;index<args.length-1;index++) {
    if(['--cd','-C'].includes(args[index])) {
      if(fs.realpathSync.native(args[index+1])!==root)throw new Error('Native reviewer directory identity changed');
      args[++index]=root;
    } else if(['--output-last-message','-o'].includes(args[index])) {
      const file=args[++index];
      if(fs.existsSync(file)||fs.realpathSync.native(path.dirname(file))!==root)throw new Error('Native report directory identity changed');
      args[index]=path.join(root,path.basename(file));
    }
  }
  return [...args.slice(0,-1),'--add-dir',fs.realpathSync.native(writable),args.at(-1)];
}

const aclTimeout=15000,aclAttempts=2;
export function protectPrivatePath(file,{verifyOnly=false}={}) {
  if(process.platform!=='win32') {
    if(!verifyOnly)fs.chmodSync(file,fs.statSync(file).isDirectory()?0o700:0o600);
    if(fs.statSync(file).mode&0o077)throw new Error('Private path has non-owner permissions');
    return;
  }
  const script=`$ErrorActionPreference='Stop'; $p=$env:IMPOWER_PRIVATE_ACL_PATH; $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $directory=(Get-Item -LiteralPath $p).PSIsContainer; if($env:IMPOWER_PRIVATE_ACL_VERIFY -ne '1') { if($directory){$acl=[System.Security.AccessControl.DirectorySecurity]::new();$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')}else{$acl=[System.Security.AccessControl.FileSecurity]::new();$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow')}; $acl.SetAccessRuleProtection($true,$false); $acl.SetOwner($sid); $acl.AddAccessRule($rule); if($directory){[System.IO.Directory]::SetAccessControl($p,$acl)}else{[System.IO.File]::SetAccessControl($p,$acl)} }; $acl=Get-Acl -LiteralPath $p; if(!$acl.AreAccessRulesProtected){throw 'Inherited ACL'}; if($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value){throw 'Unexpected owner'}; $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])); if($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].AccessControlType -ne 'Allow' -or (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl)){throw 'Non-owner access'}; Write-Output 'owner-only'`;
  const env={...process.env,IMPOWER_PRIVATE_ACL_PATH:file,IMPOWER_PRIVATE_ACL_VERIFY:verifyOnly?'1':'0'};
  for(const key of Object.keys(env))if(key.toUpperCase()==='PSMODULEPATH')delete env[key];
  for(let attempt=1;;attempt++){
    let result;
    try{result=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:aclTimeout,stdio:['ignore','pipe','pipe'],env}).trim();}
    catch(error){
      if(error.code==='ETIMEDOUT'){
        if(attempt<aclAttempts)continue;
        throw new Error(`PowerShell timed out after ${aclTimeout/1000} seconds on each of ${aclAttempts} attempts, so owner-only access to private storage was not confirmed; the machine may be overloaded`,{cause:error});
      }
      const reported=String(error.stderr??'').split(/\r?\n/).map(line=>line.trim()).find(Boolean);
      throw new Error(`Cannot establish owner-only private storage ACL: ${reported??error.code??`PowerShell exited with ${error.status??error.signal}`}`,{cause:error});
    }
    if(result!=='owner-only')throw new Error('Cannot establish owner-only private storage ACL: PowerShell did not confirm it');
    return;
  }
}
