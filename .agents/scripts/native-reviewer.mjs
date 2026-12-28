import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {git} from './review-job-store.mjs';
import {assertReviewerDirectory} from './review-job-root.mjs';
import {validateCodexSandboxStorage,validateCodexAuthHome,readCodexAuthSecret,codexReviewMode,isSupportedCodexVersion,minimumCodexVersion,minimumFullAccessCodexVersion} from './reviewer-security.mjs';
import {geminiLinuxFollowUp} from './reviewer-defaults.mjs';
export {geminiLinuxFollowUp,geminiSupervisedFollowUp} from './reviewer-defaults.mjs';

export const minimumAgyVersion='1.5.25';
export const agyEfforts=['low','medium','high','xhigh','max'];
export const agyReviewerArgs=(model,effort)=>['--model',model,'--effort',effort,'--output-format','stream-json','--dangerously-skip-permissions'];
export const agyReportName='report.md';
export const byteOrderMark=new RegExp('^'+String.fromCharCode(0xfeff));
const agyPermissionFields=['sandbox','approvalPolicy','networkAccess','artifactWrites','cwd'];

export const versionProbeTimeoutMs=180000;

function installedVersion(executable,env) {
  try{return execFileSync(executable,['--version'],{encoding:'utf8',windowsHide:true,timeout:versionProbeTimeoutMs,env}).trim();}
  catch(error){
    if(error.code!=='ETIMEDOUT')throw error;
    throw Object.assign(new Error(`Reviewer CLI ${executable} gave no answer to --version within ${versionProbeTimeoutMs/1000} seconds`,{cause:error}),{unansweredExecutable:executable});
  }
}

export function verifyAgyExecutable(review,{platform=process.platform,env=process.env}={}) {
  if(platform==='linux')throw new Error(`A Gemini reviewer has no Linux route yet (${geminiLinuxFollowUp}); launch it on Windows`);
  if(platform!=='win32')throw new Error('A Gemini reviewer is verified on Windows only');
  const version=installedVersion(review.executable,env);
  if(!isSupportedCodexVersion(version,minimumAgyVersion))throw new Error(`The Antigravity CLI reports version ${JSON.stringify(version.slice(0,80))}; a Gemini reviewer needs release ${minimumAgyVersion} or later`);
}

export function verifyReviewerExecutable(review,{platform=process.platform,env=process.env}={}) {
  if(review.transport==='native-agy-stream-json')return verifyAgyExecutable(review,{platform,env});
  if(review.transport!=='native-codex-jsonl')return;
  const fullAccess=codexReviewMode(review)==='full-access';
  if(platform==='linux'&&!fullAccess)throw new Error('The sandboxed native Codex reviewer is verified on Windows only, since it needs the elevated Windows sandbox; on Linux use the full-access grammar');
  if(!['win32','linux'].includes(platform))throw new Error('Automatic native Codex reviewer is verified on Windows and Linux only; use awaited mode');
  const version=installedVersion(review.executable,env);
  const minimum=fullAccess?minimumFullAccessCodexVersion:minimumCodexVersion;
  if(!isSupportedCodexVersion(/^codex-cli (\S+)$/.exec(version)?.[1],minimum))throw new Error(`Native Codex reviewer version is unverified (this route needs ${minimum} or later); use awaited mode`);
}

export const nativeResultType=transport=>{
  if(transport==='native-claude-json')return 'claude-json';
  if(transport==='native-codex-jsonl')return 'codex-jsonl';
  if(transport==='native-agy-stream-json')return 'agy-stream-json';
  throw new Error('Unsupported native reviewer result transport');
};

export const agyTranscript=(appDataDir,conversationId)=>path.join(appDataDir,'brain',conversationId,'.system_generated','logs','transcript.jsonl');
export const agyAppDataDir=(env=process.env)=>env.ANTIGRAVITY_APP_DATA_DIR||path.join(os.homedir(),'.gemini','antigravity-cli');

export function verifyAgyReviewResult(output,{model,effort,appDataDir=agyAppDataDir()}) {
  if(fs.statSync(output).size>16*1024*1024)throw new Error('Native reviewer result exceeds bounded inspection');
  const lines=fs.readFileSync(output,'utf8').replace(byteOrderMark,'').split(/\r?\n/).filter(line=>line.trim());
  let rows;try{rows=lines.map(line=>JSON.parse(line));}catch{throw new Error('Invalid Gemini stream-json output: every line must be one JSON row');}
  const failures=[];
  const inits=rows.filter(row=>row?.event==='init'),results=rows.filter(row=>row?.event==='result');
  if(inits.length!==1)failures.push(`exactly one init row (found ${inits.length})`);
  const init=inits.length===1?inits[0]:undefined;
  if(init&&init.init?.permission_mode!=='always-proceed')failures.push(`permission_mode always-proceed in the init row (found ${JSON.stringify(init.init?.permission_mode)})`);
  if(init&&init.init?.model!==model)failures.push(`the declared model ${model} in the init row (found ${JSON.stringify(init.init?.model)})`);
  const conversationId=init?.conversation_id;
  if(init&&(typeof conversationId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(conversationId)))failures.push('a conversation id in the init row');
  if(!results.length)failures.push('a final result row (found none)');
  else if(results.length>1)failures.push(`one result row (found ${results.length})`);
  else if(rows.at(-1)!==results[0])failures.push(`no row after the result row (found ${rows.length-1-rows.indexOf(results[0])})`);
  const resultRow=results.length===1?results[0]:undefined,result=resultRow?.result;
  if(resultRow&&result?.status!=='SUCCESS')failures.push(`result status SUCCESS (found ${JSON.stringify(result?.status)}${result?.error?`: ${String(result.error).slice(0,300)}`:''})`);
  if(result?.status==='SUCCESS'&&(typeof result.response!=='string'||!result.response.trim()))failures.push('a non-empty response in the result row');
  const effective=`${model}-${effort}`;
  if(!failures.length) {
    const transcript=agyTranscript(appDataDir,conversationId);
    let models;
    try{models=fs.readFileSync(transcript,'utf8').split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line)).filter(row=>row?.type==='PLANNER_RESPONSE').map(row=>row.model);}
    catch(error){throw new Error(`Gemini review effective model unverified: transcript ${transcript} is unreadable (${error.message})`);}
    if(!models.length)failures.push(`a model row in transcript ${transcript}`);
    const other=models.filter(found=>found!==effective);
    if(other.length)failures.push(`the declared model and effort ${effective} in every transcript model row (found ${[...new Set(other)].map(found=>JSON.stringify(found)).join(', ')})`);
  }
  if(failures.length)throw new Error(`Gemini review stream does not verify; it needs ${failures.join('; ')}`);
  return {conversationId,status:'completed',response:result.response,effective,warnings:[]};
}

export function validateAgyReviewer(review,plan) {
  assertAgyReviewerShape(review,plan);
  const root=assertPrivateReviewerDirectory(review.permissions.cwd,plan,'Gemini');
  if(fs.lstatSync(path.join(root,'.agents'),{throwIfNoEntry:false}))throw new Error(`The Gemini reviewer directory ${root} must not already hold .agents: the launcher writes the reviewer hooks there`);
  return root;
}

export function assertAgyReviewerShape(review,plan) {
  const missing=[];
  const need=(ok,label)=>{if(!ok)missing.push(label);};
  const effortValid=agyEfforts.includes(review.effort);
  need(effortValid,`step effort (${agyEfforts.join(', ')})`);
  need(typeof plan.reviewer==='string'&&plan.reviewer.startsWith('gemini-'),'a gemini- reviewer model');
  if(Array.isArray(plan.models)&&typeof plan.reviewer==='string')need(plan.models.includes(plan.reviewer),`a known Gemini model (${plan.models.join(', ')}), not ${plan.reviewer}`);
  const expected=agyReviewerArgs(plan.reviewer,effortValid?review.effort:'<step effort>');
  const args=Array.isArray(review.args)?review.args:[];
  for(let index=0;index<Math.max(expected.length,args.length);index++) {
    if(args[index]===expected[index])continue;
    if(index>=expected.length)missing.push(`no extra argument ${JSON.stringify(args[index])} at position ${index+1}`);
    else missing.push(`${JSON.stringify(expected[index])} at position ${index+1}${args[index]===undefined?'':` in place of ${JSON.stringify(args[index])}`}`);
  }
  const permission=review.permissions??{};
  need(permission.sandbox==='danger-full-access','step permissions.sandbox "danger-full-access"');
  need(permission.approvalPolicy==='never','step permissions.approvalPolicy "never"');
  need(permission.networkAccess===true,'step permissions.networkAccess true');
  need(permission.artifactWrites==='handoff-directory','step permissions.artifactWrites "handoff-directory"');
  need(path.isAbsolute(permission.cwd??''),'step permissions.cwd as an absolute private directory');
  const extra=Object.keys(permission).filter(field=>!agyPermissionFields.includes(field));
  need(!extra.length,`no other step permissions (remove ${extra.join(', ')})`);
  if(missing.length)throw new Error(`Gemini reviewer step must run exactly agy ${expected.join(' ')} with its prompt on standard input; supply: ${missing.join('; ')}`);
}

function assertPrivateReviewerDirectory(directory,plan,label) {
  const root=assertReviewerDirectory(directory),worktree=fs.realpathSync.native(plan.worktree),job=fs.existsSync(plan.jobDir)?fs.realpathSync.native(plan.jobDir):path.join(fs.realpathSync.native(path.dirname(plan.jobDir)),path.basename(plan.jobDir));
  const common=fs.realpathSync.native(git(worktree,['rev-parse','--path-format=absolute','--git-common-dir']));
  if(contains(root,worktree)||contains(worktree,root)||contains(root,common)||contains(common,root))throw new Error(`${label} reviewer writes must exclude repository and supervisor state: reviewer directory ${root}, worktree ${worktree}, common Git directory ${common}`);
  if(contains(root,job)||contains(job,root))throw new Error(`${label} reviewer writes must exclude repository and supervisor state: reviewer directory ${root} conflicts with journal state directory ${job}; put the journal in a sibling state directory such as launch-<reviewer-id>, outside the reviewer directory`);
  return root;
}

export function verifyCodexReviewResult(output) {
  if(fs.statSync(output).size>16*1024*1024)throw new Error('Native reviewer result exceeds bounded inspection');
  const text=fs.readFileSync(output,'utf8');
  if(!text.endsWith('\n'))throw new Error('Incomplete native Codex event stream');
  let rows;try{rows=text.trim().split('\n').map(JSON.parse);}catch{throw new Error('Invalid native Codex JSONL stream');}
  const starts=rows.filter(row=>row.type==='thread.started'),turns=rows.filter(row=>row.type==='turn.started'),done=rows.filter(row=>row.type==='turn.completed');
  if(starts.length!==1||typeof starts[0].thread_id!=='string'||!starts[0].thread_id||turns.length!==1||done.length!==1||rows[0]!==starts[0]||rows.at(-1)!==done[0]||rows.indexOf(turns[0])>rows.indexOf(done[0])||rows.some(row=>row.type==='turn.failed'))throw new Error('Native Codex review failed, interrupted, or incomplete');
  if(!rows.some(row=>row.type==='item.completed'&&row.item?.type==='agent_message'&&typeof row.item.text==='string'&&row.item.text.trim())||!done[0].usage||!['input_tokens','output_tokens','cached_input_tokens'].every(key=>Number.isSafeInteger(done[0].usage[key])&&done[0].usage[key]>=0))throw new Error('Native Codex review lacks a complete response');
  if(rows.some(row=>!['thread.started','turn.started','turn.completed','item.started','item.updated','item.completed','error'].includes(row.type)))throw new Error('Unknown native Codex event type');
  const warnings=rows.filter(row=>row.type==='error').map(row=>String(row.message??'').slice(0,200));
  return {threadId:starts[0].thread_id,status:'completed',warnings};
}

const contains=(parent,child)=>{const rel=path.relative(parent,child);return rel===''||(!rel.startsWith(`..${path.sep}`)&&rel!=='..'&&!path.isAbsolute(rel));};

export function validateCodexReviewer(review,plan) {
  const args=review.args,values=new Map(),config=new Map(),disabled=new Set();
  if(args[0]!=='exec'||args.at(-1)!=='-')throw new Error('Native Codex review requires exec with its prompt on stdin');
  const aliases={'-m':'--model','-C':'--cd','-s':'--sandbox','-o':'--output-last-message','--config':'-c'};
  for(let index=1;index<args.length-1;index++) {
    const flag=aliases[args[index]]??args[index];
    if(flag==='--disable') {
      const feature=args[++index];
      if(!['multi_agent','multi_agent_v2'].includes(feature)||disabled.has(feature))throw new Error('Unsupported or duplicate Codex feature override');
      disabled.add(feature);continue;
    }
    if(['--json','--skip-git-repo-check','--ignore-user-config','--ignore-rules','--strict-config','--dangerously-bypass-hook-trust'].includes(flag)) {
      if(values.has(flag))throw new Error('Duplicate Codex reviewer flag');values.set(flag,true);continue;
    }
    if(!['--model','--cd','--sandbox','--output-last-message','-c'].includes(flag)||index+1>=args.length-1)throw new Error('Unsupported or ambiguous Codex reviewer argument');
    const value=args[++index];
    if(flag==='-c') {
      const match=/^(model_reasoning_effort|approval_policy|model_provider|windows\.sandbox|sandbox_workspace_write\.(?:network_access|writable_roots|exclude_tmpdir_env_var|exclude_slash_tmp))=(.+)$/.exec(value);
      if(!match||config.has(match[1]))throw new Error('Unsupported or duplicate Codex reviewer configuration');
      let parsed;try{parsed=JSON.parse(match[2]);}catch{throw new Error('Codex reviewer config values must be explicit JSON/TOML literals');}
      config.set(match[1],parsed);
    } else {if(values.has(flag))throw new Error('Duplicate Codex reviewer flag');values.set(flag,value);}
  }
  const permission=review.permissions??{};
  const missing=[];
  const need=(ok,label)=>{if(!ok)missing.push(label);};
  const fullAccess=codexReviewMode(review)==='full-access';
  for(const flag of ['--ignore-user-config','--ignore-rules','--strict-config','--json','--skip-git-repo-check'])need(values.get(flag),flag);
  need(config.get('model_provider')==='openai','-c model_provider="openai"');
  for(const feature of ['multi_agent','multi_agent_v2'])need(disabled.has(feature),`--disable ${feature}`);
  const sandboxKeys=['windows.sandbox','sandbox_workspace_write.network_access','sandbox_workspace_write.writable_roots','sandbox_workspace_write.exclude_tmpdir_env_var','sandbox_workspace_write.exclude_slash_tmp'];
  if(fullAccess) {
    need(values.get('--dangerously-bypass-hook-trust'),'--dangerously-bypass-hook-trust (the launcher installs the repository hooks in the reviewer home)');
    for(const key of sandboxKeys)need(!config.has(key),`no -c ${key} (sandbox settings do not apply to danger-full-access)`);
    for(const field of ['windowsSandbox','sandboxStateHome'])need(permission[field]===undefined,`no step permissions.${field} (sandbox settings do not apply to danger-full-access)`);
    if(permission.codexAuthEnv===undefined)need(path.isAbsolute(permission.codexHome??''),'step permissions.codexHome as the absolute existing Codex home holding auth.json, or step permissions.codexAuthEnv naming the environment secret that holds its contents');
    else need(permission.codexHome===undefined,'step permissions.codexHome or step permissions.codexAuthEnv, not both');
    need(permission.codexAuthProxied===undefined||(permission.codexAuthProxied===true&&permission.codexAuthEnv!==undefined),'step permissions.codexAuthProxied only as true, with step permissions.codexAuthEnv naming the template');
  } else {
    need(!values.has('--dangerously-bypass-hook-trust'),'no --dangerously-bypass-hook-trust (the sandboxed route installs no hooks)');
    need(permission.codexAuthEnv===undefined&&permission.codexAuthProxied===undefined,'no step permissions.codexAuthEnv or codexAuthProxied (the sandboxed route copies its declared setup home)');
    need(config.get('windows.sandbox')==='elevated','-c windows.sandbox="elevated"');
    need(JSON.stringify(config.get('sandbox_workspace_write.writable_roots'))==='[]','-c sandbox_workspace_write.writable_roots=[]');
    need(config.get('sandbox_workspace_write.exclude_tmpdir_env_var')===true,'-c sandbox_workspace_write.exclude_tmpdir_env_var=true');
    need(config.get('sandbox_workspace_write.exclude_slash_tmp')===true,'-c sandbox_workspace_write.exclude_slash_tmp=true');
  }
  const effortValid=['low','medium','high','xhigh','max','ultra'].includes(review.effort);
  need(values.get('--model')===plan.reviewer,`--model ${plan.reviewer}`);
  need(effortValid,'step effort (low, medium, high, xhigh, max or ultra) on a step with an explicit reviewer');
  need(effortValid&&config.get('model_reasoning_effort')===review.effort,`-c model_reasoning_effort="${effortValid?review.effort:'<step effort>'}"`);
  const sandbox=fullAccess?'danger-full-access':'workspace-write';
  need(permission.sandbox===sandbox,`step permissions.sandbox "${sandbox}"`);
  need(permission.approvalPolicy==='never','step permissions.approvalPolicy "never"');
  need(permission.networkAccess===true,'step permissions.networkAccess true');
  need(permission.artifactWrites==='handoff-directory','step permissions.artifactWrites "handoff-directory"');
  need(values.get('--sandbox')===sandbox&&values.get('--sandbox')===permission.sandbox,`--sandbox ${sandbox}`);
  need(config.get('approval_policy')==='never'&&config.get('approval_policy')===permission.approvalPolicy,'-c approval_policy="never"');
  if(!fullAccess)need(config.get('sandbox_workspace_write.network_access')===true&&config.get('sandbox_workspace_write.network_access')===permission.networkAccess,'-c sandbox_workspace_write.network_access=true');
  need(path.isAbsolute(permission.cwd??''),'step permissions.cwd as an absolute private directory');
  need(values.has('--cd')&&values.get('--cd')===permission.cwd,'--cd <step permissions.cwd>');
  need(values.has('--output-last-message'),'--output-last-message <fresh report in step permissions.cwd>');
  if(missing.length)throw new Error(`Codex reviewer step lacks its isolated effective configuration; supply: ${missing.join('; ')}`);
  const root=assertPrivateReviewerDirectory(permission.cwd,plan,'Codex'),worktree=fs.realpathSync.native(plan.worktree),job=fs.existsSync(plan.jobDir)?fs.realpathSync.native(plan.jobDir):path.join(fs.realpathSync.native(path.dirname(plan.jobDir)),path.basename(plan.jobDir));
  if(fullAccess&&permission.codexAuthEnv!==undefined)readCodexAuthSecret(permission,plan.secretSource??process.env);
  else if(fullAccess)validateCodexAuthHome(permission,worktree);
  else validateCodexSandboxStorage(permission,job,worktree);
  const report=values.get('--output-last-message');
  if(!path.isAbsolute(report??'')||fs.existsSync(report)||fs.realpathSync.native(path.dirname(report))!==root)throw new Error('A fresh final report inside the private reviewer directory is required');
}
