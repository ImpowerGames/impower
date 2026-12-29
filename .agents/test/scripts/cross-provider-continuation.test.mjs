// agent-tooling-timeout-ms: 900000
import "./fixtures/own-temp.mjs";
import "./fixtures/ready-pull.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import {validateReviewPlan as actualValidate,createReviewJob as actualCreate,advanceReviewJob,claimReviewJob,cancelReviewJob,jobStatus} from '../../scripts/review-supervisor.mjs';
import {verifyNativeReviewResult,runHandoff as actualRunHandoff} from '../../scripts/agent-handoff.mjs';
import {readRepos} from '../../repos.mjs';
import {processIdentity} from '../../../scripts/reviewer-slots.mjs';
import {appendEvent,withJob,readEvents,readJson,worktreePaths} from '../../scripts/review-job-store.mjs';
import {continuationHost,continuationClaimIdentity} from '../../scripts/continuation-host.mjs';
import {claudeContinuationHost,claudeReceiptMarker,sendClaudeFrame,readClaudeRows,verifyClaudeClaimConfiguration} from '../../scripts/claude-continuation-host.mjs';
import {recordClaudeHook,appendClaudeReceipt} from '../../scripts/claude-continuation-hook.mjs';
import {verifyReviewerExecutable} from '../../scripts/native-reviewer.mjs';
import {protectPrivatePath,reviewerEnvironment,nativeReviewerEnvironment,discardReviewerState,isSupportedCodexVersion,minimumFullAccessCodexVersion,reviewerHookEntry} from '../../scripts/reviewer-security.mjs';
import {claudeClaimArgv,renderClaudeClaimCommand} from '../../scripts/claude-claim-proof.mjs';
import {testShell} from '../../skills/drive-web-editor/redgreen.mjs';
import {removeProbeCheckouts} from '../../scripts/reviewer-probe-cleanup.mjs';
import {removeScratch} from '../../scripts/remove-scratch.mjs';
import {testScratch} from '../../scripts/review-job-root.mjs';

const scratch=testScratch('cross-provider',path.dirname(fileURLToPath(import.meta.url)));
const probeCleanup=(directory,options)=>removeProbeCheckouts(directory,{...options,reservationRoot:path.join(scratch,'cleanup-reservations')});
const committed=readRepos();
const pinRepos=cutover=>{fs.mkdirSync(scratch,{recursive:true});const file=path.join(scratch,`repos-${cutover?'on':'off'}.json`);fs.writeFileSync(file,JSON.stringify({...committed,cutover}));return readRepos(file);};
const OFF=pinRepos(false),ON=pinRepos(true);
const validateReviewPlan=input=>actualValidate(input,{jobRoot:scratch,repos:OFF});
const createReviewJob=(input,host,options={})=>actualCreate(input,host,{repos:OFF,...options});
const runHandoff=(file,options={})=>actualRunHandoff(file,{repos:OFF,...options});
let receivedServer;
console.log(`Scratch repository: ${scratch}`);
try {
const repo=path.join(scratch,'repo');fs.mkdirSync(repo);
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true});
git('init','--quiet');git('-c','user.name=test','-c','user.email=test@example.invalid','commit','--allow-empty','-qm','fixture');
const head=git('rev-parse','HEAD').trim(),privateDir=path.join(scratch,'review');fs.mkdirSync(privateDir);
const prompt=path.join(privateDir,'prompt.txt');fs.writeFileSync(prompt,'Review the frozen repository, publish the full report, and write the completion artifact.');
const sourceHome=path.join(scratch,'source-home');fs.mkdirSync(sourceHome);fs.mkdirSync(path.join(sourceHome,'.sandbox'));fs.mkdirSync(path.join(sourceHome,'.sandbox-secrets'));
for(const name of ['auth.json','.sandbox/setup_marker.json','.sandbox-secrets/sandbox_users.json'])fs.writeFileSync(path.join(sourceHome,name),'{}');
const plan={worktree:repo,jobDir:path.join(scratch,'job'),head,base:head,pr:548,writer:'claude-opus-5',writerEffort:'high',permissions:{permissionMode:'dontAsk'},reviewer:'gpt-6.2-astra',round:1,completedReviewRound:0,destination:{host:'claude-cli-windows',threadId:'origin',turnId:'prior-turn',cwd:repo},reviews:[{id:'correctness',transport:'native-codex-jsonl',executable:process.execPath,prompt,effort:'medium',permissions:{sandbox:'workspace-write',approvalPolicy:'never',networkAccess:true,cwd:privateDir},args:['exec','--model','gpt-6.2-astra','-c','model_reasoning_effort="medium"','-c','approval_policy="never"','--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=true','--cd',privateDir,'--skip-git-repo-check','--json','--output-last-message',path.join(privateDir,'report.md'),'-']}]};
  const echo=path.join(privateDir,'quote-proof.mjs');fs.writeFileSync(echo,'console.log(JSON.stringify({args:process.argv.slice(2),id:process.env.IMPOWER_CLAUDE_CLAIM_ID}));');
  const literal="space ' quote $() ; & literal",quoted=renderClaudeClaimCommand([process.execPath,echo,literal]);
  assert.deepEqual(JSON.parse(execFileSync(process.env.AGENT_TOOLING_BASH||(process.platform==='win32'?testShell():'bash'),['-c',quoted],{encoding:'utf8',windowsHide:true})),{args:[literal],id:literal});
  plan.reviews[0].args.splice(-1,0,'--disable','multi_agent','--disable','multi_agent_v2');
  plan.reviews[0].args.splice(-1,0,'--ignore-user-config','--ignore-rules','--strict-config','-c','model_provider="openai"','-c','sandbox_workspace_write.writable_roots=[]','-c','sandbox_workspace_write.exclude_tmpdir_env_var=true','-c','sandbox_workspace_write.exclude_slash_tmp=true');
  plan.reviews[0].permissions.artifactWrites='handoff-directory';
  Object.assign(plan.reviews[0].permissions,{windowsSandbox:'elevated',sandboxStateHome:sourceHome});
  plan.reviews[0].args.splice(-1,0,'-c','windows.sandbox="elevated"');
  const missingBackend=structuredClone(plan);
  const backendAt=missingBackend.reviews[0].args.indexOf('windows.sandbox="elevated"');if(backendAt>=0)missingBackend.reviews[0].args.splice(backendAt-1,2);
  assert.throws(()=>validateReviewPlan(missingBackend),/Windows.*sandbox|elevated/,'declared workspace-write without an effective Windows backend must refuse');
  const tempHome=structuredClone(plan);tempHome.jobDir=path.join(os.tmpdir(),randomUUID());assert.throws(()=>validateReviewPlan(tempHome),/outside TEMP/);
  for(const changed of [{windowsSandbox:'unelevated'},{sandboxStateHome:privateDir}]){const invalid=structuredClone(plan);Object.assign(invalid.reviews[0].permissions,changed);assert.throws(()=>validateReviewPlan(invalid));}
  assert.doesNotThrow(()=>validateReviewPlan(plan),'explicit Codex reviewer transport must be supported without Claude-only flags');
  console.log('PASS: explicit Codex reviewer route passes the shared plan gate');
  for(const extra of [['--add-dir',repo],['-c','sandbox_workspace_write.writable_roots=["/tmp"]'],['--dangerously-bypass-approvals-and-sandbox'],['--profile','other'],['--model=gpt-6.2-astra'],['--sandbox','danger-full-access']]) {
    const invalid=structuredClone(plan);invalid.reviews[0].args.splice(-1,0,...extra);assert.throws(()=>validateReviewPlan(invalid));
  }
  for(const cwd of [repo,scratch]) {
    const invalid=structuredClone(plan);invalid.reviews[0].permissions.cwd=cwd;invalid.reviews[0].args[invalid.reviews[0].args.indexOf('--cd')+1]=cwd;
    assert.throws(()=>validateReviewPlan(invalid),/writes must exclude/);
  }
  const denied=structuredClone(plan);denied.reviews[0].permissions.networkAccess=false;assert.throws(()=>validateReviewPlan(denied),/permissions/);
  const shared=structuredClone(plan);shared.reviews.push({...structuredClone(shared.reviews[0]),id:'second'});assert.throws(()=>validateReviewPlan(shared),/disjoint/);
  for(const flag of ['--ignore-user-config','--ignore-rules','--strict-config']) {const invalid=structuredClone(plan);invalid.reviews[0].args.splice(invalid.reviews[0].args.indexOf(flag),1);assert.throws(()=>validateReviewPlan(invalid),/isolated effective/);}
  assert.throws(()=>continuationHost({}),/Originating destination identity required/);
  assert.throws(()=>verifyReviewerExecutable({transport:'native-codex-jsonl',executable:process.execPath}),/version is unverified|Windows only/);
  if(process.env.IMPOWER_TEST_CODEX_EXECUTABLE)verifyReviewerExecutable({transport:'native-codex-jsonl',executable:process.env.IMPOWER_TEST_CODEX_EXECUTABLE});
  else console.log('SKIP: installed Codex executable probe requires IMPOWER_TEST_CODEX_EXECUTABLE; version mismatch refusal ran');
  assert.deepEqual(reviewerEnvironment({CLAUDE_CODE_MESSAGING_TOKEN:'sentinel',CLAUDE_CODE_MESSAGING_SOCKET:'sentinel',CODEX_APP_TOOLS_PIPE_PATH:'sentinel',CODEX_THREAD_ID:'sentinel',claude_pid:'1',GIT_DIR:'bad',PATH:'keep'}),{PATH:'keep'});
  assert.deepEqual(nativeReviewerEnvironment({model:'claude-sonnet-5',args:['-p']},privateDir,{PATH:'keep'}),{PATH:'keep',GIT_OPTIONAL_LOCKS:'0',IMPOWER_TEST_POOL:'reviewer'},'non-Codex awaited reviewers remain credential-free and queue in the reviewer pool');
  assert.deepEqual(nativeReviewerEnvironment({model:'claude-sonnet-5',args:['exec']},privateDir,{PATH:'keep'}),{PATH:'keep',GIT_OPTIONAL_LOCKS:'0',IMPOWER_TEST_POOL:'reviewer'},'a Claude route with Codex-shaped arguments remains credential-free');
  const originalReviewerExec=childProcess.execFileSync;
  try {
    childProcess.execFileSync=(executable,args,options)=>{
      assert.equal(executable,'gh');assert.deepEqual(args,['auth','token','--hostname','github.com']);assert.equal(options.env.GH_TOKEN,'inherited-token');
      return 'fixture-awaited-token';
    };
    syncBuiltinESMExports();
    const awaitedDirectory=path.join(scratch,'awaited-review');fs.mkdirSync(awaitedDirectory);
    const awaited=nativeReviewerEnvironment({model:'gpt-5.6-sol',args:['exec']},awaitedDirectory, {PATH:process.env.PATH,GH_TOKEN:'inherited-token',GH_HOST:'inherited-host',GH_FAKE:'inherited-gh-variable',GITHUB_TOKEN:'inherited-github-token'});
    assert.equal(awaited.GH_TOKEN,'fixture-awaited-token');assert.equal(awaited.GH_HOST,'github.com');assert.equal(awaited.GH_FAKE,undefined);assert.equal(awaited.GITHUB_TOKEN,undefined);
    assert.equal(path.dirname(awaited.GH_CONFIG_DIR),awaitedDirectory);assert.deepEqual(fs.readdirSync(awaited.GH_CONFIG_DIR),[]);
    assert.equal(JSON.stringify(awaited).includes('inherited-token'),false);assert.equal(JSON.stringify(awaited).includes('inherited-gh-variable'),false);assert.equal(JSON.stringify(awaited).includes('inherited-github-token'),false);
  } finally {childProcess.execFileSync=originalReviewerExec;syncBuiltinESMExports();}
  console.log('PASS: awaited reviewer environment delegates only the in-memory GitHub token with a fresh empty config directory');
  for(const extra of [['--enable','multi_agent'],['--disable','multi_agent'],['--disable','multi_agent_v2'],['-c','features.multi_agent=true'],['--disable','unknown']]) {
    const invalid=structuredClone(plan);invalid.reviews[0].args.splice(-1,0,...extra);assert.throws(()=>validateReviewPlan(invalid));
  }
  for(const feature of ['multi_agent','multi_agent_v2']) {
    const invalid=structuredClone(plan);invalid.reviews[0].args.splice(invalid.reviews[0].args.indexOf(feature)-1,2);assert.throws(()=>validateReviewPlan(invalid),new RegExp(`--disable ${feature}(;|$)`));
  }
  const alias=path.join(scratch,'review-alias');fs.symlinkSync(privateDir,alias,process.platform==='win32'?'junction':'dir');
  const aliased=structuredClone(plan);aliased.jobDir=path.join(alias,'job');assert.throws(()=>validateReviewPlan(aliased),/writes must exclude/);
  console.log('PASS: declared reviewer arguments reject alternate roots/configuration, shared private directories, missing feature disables and mismatched versions');

  const authHome=path.join(scratch,'auth-home');fs.mkdirSync(authHome);fs.writeFileSync(path.join(authHome,'auth.json'),'{"fixture":true}');fs.writeFileSync(path.join(authHome,'config.toml'),'model_provider="unwanted"');
  const fullAccess=structuredClone(plan),fullReview=fullAccess.reviews[0];
  fullReview.permissions={sandbox:'danger-full-access',approvalPolicy:'never',networkAccess:true,cwd:privateDir,artifactWrites:'handoff-directory',codexHome:authHome};
  fullReview.args=['exec','--model','gpt-6.2-astra','-c','model_reasoning_effort="medium"','-c','approval_policy="never"','--sandbox','danger-full-access','-c','model_provider="openai"','--cd',privateDir,'--skip-git-repo-check','--ignore-user-config','--ignore-rules','--strict-config','--json','--disable','multi_agent','--disable','multi_agent_v2','--dangerously-bypass-hook-trust','--output-last-message',path.join(privateDir,'report.md'),'-'];
  assert.doesNotThrow(()=>validateReviewPlan(fullAccess),'the supervised route accepts the full-access Codex grammar');
  for(const extra of [['-c','sandbox_workspace_write.network_access=true'],['--dangerously-bypass-approvals-and-sandbox'],['--add-dir',repo],['--sandbox','workspace-write']]){const invalid=structuredClone(fullAccess);invalid.reviews[0].args.splice(-1,0,...extra);assert.throws(()=>validateReviewPlan(invalid));}
  assert.equal(isSupportedCodexVersion('0.158.0',minimumFullAccessCodexVersion),false,'the full-access route needs the build its hook loading was observed on');
  assert.equal(isSupportedCodexVersion(minimumFullAccessCodexVersion,minimumFullAccessCodexVersion),true);
  const originalFullExec=childProcess.execFileSync;
  const originalSystemTemp=process.env.IMPOWER_SYSTEM_TMPDIR;
  const fullStep={...fullReview,nativeResult:'codex-jsonl'};
  let fullEnvironment;
  try {
    childProcess.execFileSync=(executable,args,options)=>{
      if(executable==='gh')return 'fixture-full-access-token';
      assert.notEqual(args?.[0],'doctor','the full-access route runs no sandbox provisioning check');
      return originalFullExec(executable,args,options);
    };
    syncBuiltinESMExports();
    const fullDirectory=path.join(scratch,'full-access-artifacts');fs.mkdirSync(fullDirectory);
    process.env.IMPOWER_SYSTEM_TMPDIR=scratch;
    fullEnvironment=nativeReviewerEnvironment(fullStep,fullDirectory,{PATH:process.env.PATH,CODEX_HOME:authHome,OPENAI_API_KEY:'fixture-key'},{worktree:repo});
    const env=fullEnvironment;
    assert.deepEqual(fs.readdirSync(env.CODEX_HOME).sort(),['auth.json','hooks.json'],'the fresh home holds only the authentication copy and the hooks');
    assert.equal(fs.readFileSync(path.join(env.CODEX_HOME,'auth.json'),'utf8'),'{"fixture":true}');
    protectPrivatePath(path.join(env.CODEX_HOME,'auth.json'),{verifyOnly:true});
    assert.ok(fs.readFileSync(path.join(env.CODEX_HOME,'hooks.json'),'utf8').includes(JSON.stringify(reviewerHookEntry).slice(1,-1)),'the hooks run the launcher checkout\'s shared entry point');
    assert.equal(env.OPENAI_API_KEY,undefined);assert.equal(env.GH_TOKEN,'fixture-full-access-token');assert.equal(env.GIT_CONFIG_KEY_0,'safe.directory');
  } finally {
    try {discardReviewerState(fullStep,fullEnvironment);}
    finally {
      if(originalSystemTemp===undefined)delete process.env.IMPOWER_SYSTEM_TMPDIR;
      else process.env.IMPOWER_SYSTEM_TMPDIR=originalSystemTemp;
      childProcess.execFileSync=originalFullExec;syncBuiltinESMExports();
    }
  }
  assert.equal(fs.existsSync(fullEnvironment.CODEX_HOME),false,'the direct full-access fixture removes its owned authentication home');
  assert.equal(fs.readFileSync(path.join(authHome,'auth.json'),'utf8'),'{"fixture":true}','the source authentication remains unchanged');
  console.log('PASS: the full-access Codex route passes the supervised plan gate and receives only its authentication copy, repository hooks and delegated report access');

  const stream=[{type:'thread.started',thread_id:randomUUID()},{type:'turn.started'},{type:'item.completed',item:{id:'answer',type:'agent_message',text:'Full review posted and completion written.'}},{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,output_tokens:2}}];
  const output=path.join(privateDir,'stdout.jsonl');
  const writeStream=rows=>fs.writeFileSync(output,rows.map(JSON.stringify).join('\n')+'\n');
  writeStream(stream);assert.equal(verifyNativeReviewResult(output,'codex-jsonl').status,'completed');
  for(const invalid of [stream.slice(0,-1),[...stream,{type:'error',message:'failed'}],[...stream.slice(0,-1),{type:'turn.failed',error:{message:'failed'}}],[...stream,stream.at(-1)],[stream[0],...stream],stream.filter(row=>row.type!=='item.completed'),[{type:'result',subtype:'success',is_error:false,stop_reason:'end_turn'}]]) {
    writeStream(invalid);assert.throws(()=>verifyNativeReviewResult(output,'codex-jsonl'));
  }
  fs.writeFileSync(output,JSON.stringify(stream[0]));assert.throws(()=>verifyNativeReviewResult(output,'codex-jsonl'),/Incomplete/);
  writeStream(stream);assert.throws(()=>verifyNativeReviewResult(output,'claude-json'));
  console.log('PASS: Codex completion is distinct from errors, interruption, partial streams, duplicate terminal events, and Claude results');

  const hookDir=path.join(scratch,'hook');fs.mkdirSync(hookDir);
  const transcript=path.join(hookDir,'transcript.jsonl'),modelRow=JSON.stringify({type:'assistant',message:{model:plan.writer}})+'\n';fs.writeFileSync(transcript,modelRow);
  const sessionId=randomUUID(),turnId=randomUUID(),promptId=randomUUID();
  const env={CLAUDE_CODE_MESSAGING_SOCKET:'uds:fixture-socket',CLAUDE_CODE_MESSAGING_TOKEN:'private-fixture-token'};
  const identity=processIdentity(process.pid);
  const hookConfig={directory:hookDir,executable:process.execPath};
  const messageId=randomUUID();
  const record=(event)=>recordClaudeHook(hookConfig,{session_id:sessionId,cwd:repo,prompt_id:promptId,message_id:messageId,...event},{env,ancestor:()=>identity,version:()=> '2.1.270 (Claude Code)'});
  assert.throws(()=>recordClaudeHook(hookConfig,{hook_event_name:'SessionStart',session_id:sessionId,cwd:repo},{env,ancestor:()=>identity,version:()=> '2.1.220 (Claude Code)'}),/version/);
  record({hook_event_name:'SessionStart',model:plan.writer,transcript_path:transcript});
  record({hook_event_name:'UserPromptSubmit',permission_mode:'dontAsk'});
  record({hook_event_name:'MessageDisplay',turn_id:turnId,final:true,delta:'Ready'});
  record({hook_event_name:'Stop',effort:{level:'high'},permission_mode:'dontAsk'});
  const registration=path.join(hookDir,'registration.json'),registered=readJson(registration),receipts=registered.receipts;
  assert.equal(fs.readFileSync(receipts,'utf8').includes(env.CLAUDE_CODE_MESSAGING_TOKEN),false);
  record({hook_event_name:'SessionStart',model:plan.writer,transcript_path:transcript});assert.equal(readJson(registration).registrationId,registered.registrationId,'repeat native SessionStart preserves registration generation');
  assert.throws(()=>record({hook_event_name:'SessionStart',session_id:randomUUID(),model:plan.writer,transcript_path:transcript}),/another session generation/);
  const claudePlan={...plan,destination:{host:'claude-cli-windows',threadId:sessionId,turnId,cwd:repo,registration,registrationId:registered.registrationId}};
  const adapter=()=>continuationHost(claudePlan,{platform:'win32',env});
  assert.equal((await adapter().preflight(claudePlan.destination,claudePlan)).supported,true);
  if(process.platform==='win32')assert.equal((await adapter().preflight({...claudePlan.destination,cwd:repo.toUpperCase()},claudePlan)).supported,true,'Windows case aliases retain native directory identity');
  assert.deepEqual(await adapter().inspect(claudePlan.destination,claudePlan),{state:'idle'});
  protectPrivatePath(registration,{verifyOnly:true});
  if(process.platform==='win32') {
    const aclEnv={...process.env,IMPOWER_TEST_ACL:registration};for(const key of Object.keys(aclEnv))if(key.toUpperCase()==='PSMODULEPATH')delete aclEnv[key];
    const acl=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$a=Get-Acl -LiteralPath $env:IMPOWER_TEST_ACL; $s=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $r=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])); @{protected=$a.AreAccessRulesProtected;ownerOnly=($r.Count -eq 1 -and $r[0].IdentityReference.Value -eq $s)} | ConvertTo-Json -Compress"],{env:aclEnv,encoding:'utf8',windowsHide:true}));
    assert.deepEqual(acl,{protected:true,ownerOnly:true},'independent Windows ACL readback excludes sandbox groups');
  }
  assert.equal(continuationClaimIdentity(claudePlan,{env}),sessionId);
  assert.throws(()=>continuationClaimIdentity(claudePlan,{env:{}}),/registered/);
  await assert.rejects(claudeContinuationHost({plan:claudePlan,env,platform:'linux'}).preflight(claudePlan.destination),/awaited/);
  await assert.rejects(claudeContinuationHost({plan:claudePlan,env:{},platform:'win32'}).preflight(claudePlan.destination),/registered/);
  await assert.rejects(adapter().preflight({...claudePlan.destination,threadId:randomUUID()}),/registration/);
  await assert.rejects(adapter().preflight({...claudePlan.destination,registrationId:randomUUID()}),/registration/);
  await assert.rejects(adapter().preflight(claudePlan.destination,{...claudePlan,writerEffort:'medium'}),/permissions/);
  const newerPrompt=randomUUID();record({hook_event_name:'UserPromptSubmit',prompt_id:newerPrompt});
  record({hook_event_name:'MessageDisplay',prompt_id:newerPrompt,turn_id:randomUUID(),final:true,delta:'I will submit now.'});
  await assert.doesNotReject(adapter().preflight(claudePlan.destination),'completed anchor admits a narrated active submitting turn');
  assert.deepEqual(await adapter().inspect(claudePlan.destination),{state:'unknown'});
  record({hook_event_name:'Stop',prompt_id:newerPrompt,effort:{level:'high'},permission_mode:'dontAsk'});
  assert.deepEqual(await adapter().inspect(claudePlan.destination),{state:'idle'});
  fs.appendFileSync(transcript,JSON.stringify({type:'user',interruptedMessageId:'interrupted',timestamp:'2999-01-01T00:00:00Z'})+'\n');
  assert.deepEqual(await adapter().inspect(claudePlan.destination),{state:'unknown'});fs.writeFileSync(transcript,modelRow);
  const originalReceipts=fs.readFileSync(receipts);
  record({hook_event_name:'SessionEnd'});assert.deepEqual(await adapter().inspect(claudePlan.destination),{state:'disconnected'});await assert.rejects(adapter().preflight(claudePlan.destination),/lifecycle/);fs.writeFileSync(receipts,originalReceipts);
  fs.appendFileSync(receipts,'{corrupt}\n');const unreadable=await adapter().inspect(claudePlan.destination);assert.equal(unreadable.state,'unknown');assert.match(unreadable.reason,/complete row/);fs.writeFileSync(receipts,originalReceipts);
  for(const directory of [repo,path.join(repo,'.git')]) {
    const copy=path.join(directory,'private-registration.json');fs.copyFileSync(registration,copy);
    const badPlan={...claudePlan,destination:{...claudePlan.destination,registration:copy}};
    await assert.rejects(claudeContinuationHost({plan:badPlan,env,platform:'win32'}).reconcile({}),/outside|administrative/);fs.unlinkSync(copy);
  }
  const linked=path.join(scratch,'linked-review');git('worktree','add','--detach',linked,'HEAD');
  for(const [location,cwd] of [[linked,repo],[path.join(repo,'.git'),linked]]) {
    const copy=path.join(location,'private-linked-registration.json');fs.writeFileSync(copy,JSON.stringify({...registered,cwd}));
    const badPlan={...claudePlan,worktree:linked,destination:{...claudePlan.destination,cwd,registration:copy}};
    await assert.rejects(claudeContinuationHost({plan:badPlan,env,platform:'win32'}).reconcile({}),/outside|administrative/);fs.unlinkSync(copy);
  }
  console.log('PASS: session/version/credential mismatch, active-turn admission, SessionEnd, containment and recoverable corrupt receipts are asserted; Linux automatic refuses');

  const envelope={version:1,jobId:randomUUID(),continuationId:randomUUID(),destination:{threadId:sessionId,turnId,cwd:repo},head,base:head,round:1,coverage:['correctness'],reports:[],authorizedAction:'adjudicate',claimCommand:['node','claim']};
  assert.deepEqual(await adapter().reconcile(envelope),{status:'uncertain'});
  const marker=claudeReceiptMarker(envelope.continuationId);
  const arrival={type:'attachment',attachment:{type:'queued_command',prompt:marker},timestamp:new Date().toISOString()};
  fs.appendFileSync(transcript,JSON.stringify(arrival)+'\n');
  record({hook_event_name:'MessageDisplay',turn_id:turnId,index:1,final:true,delta:''});
  record({hook_event_name:'MessageDisplay',turn_id:turnId,index:0,final:false,delta:marker+'\n'});
  record({hook_event_name:'MessageDisplay',turn_id:turnId,index:1,final:true,delta:''});
  fs.appendFileSync(receipts,'{"partial":');
  assert.deepEqual(await adapter().reconcile(envelope),{status:'accepted',turnId});
  const completed=fs.readFileSync(receipts,'utf8');fs.writeFileSync(receipts,completed.slice(0,completed.lastIndexOf('\n')+1));
  assert.ok(readClaudeRows(receipts).length>0);
  record({hook_event_name:'MessageDisplay',turn_id:randomUUID(),final:true,delta:marker});
  assert.deepEqual(await adapter().reconcile(envelope),{status:'uncertain'},'multiple native turns require manual reconciliation');
  assert.deepEqual(await adapter().retract(envelope),{status:'unsupported'});
  assert.deepEqual(await adapter().cancelTurn(envelope.destination),{status:'unsupported'});
  console.log('PASS: same-turn native receipts reconcile duplicate/out-of-order hooks and partial tails without accepting ambiguous turns');

  const socketPath=process.platform==='win32'?`\\\\.\\pipe\\impower-claude-${randomUUID()}`:path.join(scratch,'inbox.sock');
  let frames,terminalFrames,connection=0,resolveTerminal;
  const receivedTerminal=new Promise(resolve=>{resolveTerminal=resolve;});
  const received=new Promise(resolve=>{
    const server=net.createServer(socket=>{
      const current=connection++;let buffer='';socket.on('data',chunk=>{buffer+=chunk;const lines=buffer.trim().split('\n');if(lines.length===2){if(current===0){frames=lines.map(JSON.parse);resolve();}else{terminalFrames=lines.map(JSON.parse);resolveTerminal();}}});
    });
    server.listen(socketPath);server.on('error',error=>{throw error;});
    receivedServer=server;
  });
  await new Promise(resolve=>receivedServer.listening?resolve():receivedServer.once('listening',resolve));
  assert.equal((await sendClaudeFrame({...registered,socket:socketPath},envelope)).status,'written-awaiting-native-receipt');
  await received;
  assert.deepEqual(frames[0],{type:'auth',token:env.CLAUDE_CODE_MESSAGING_TOKEN});
  assert.equal(frames[1].session_id,sessionId);assert.equal(frames[1].uuid,envelope.continuationId);assert.equal(frames[1].msg_id,envelope.continuationId);assert.equal(frames[1].priority,'next');
  assert.ok(frames[1].message.content.includes(marker));assert.equal(frames[1].message.content.includes(env.CLAUDE_CODE_MESSAGING_TOKEN),false);
  const terminalEnvelope={...envelope,continuationId:randomUUID(),authorizedAction:'inspect-blocked-review',state:'review-failed',reason:'fixture launch failure',journal:path.join(scratch,'handoff.jsonl'),jobDir:scratch,nextRequiredAction:'Inspect the journal without launching a duplicate reviewer.'};delete terminalEnvelope.claimCommand;
  assert.equal((await sendClaudeFrame({...registered,socket:socketPath},terminalEnvelope)).status,'written-awaiting-native-receipt');await receivedTerminal;
  const terminalMarker=claudeReceiptMarker(terminalEnvelope.continuationId);
  assert.ok(terminalFrames[1].message.content.includes(terminalMarker));assert.equal(JSON.parse(terminalFrames[1].message.content.trim().split('\n').at(-1)).journal,terminalEnvelope.journal);assert.doesNotMatch(terminalFrames[1].message.content,/For the claim|invoke Bash/);
  fs.appendFileSync(transcript,JSON.stringify({type:'attachment',attachment:{type:'queued_command',prompt:terminalMarker}})+'\n');record({hook_event_name:'MessageDisplay',turn_id:turnId,final:false,delta:terminalMarker});record({hook_event_name:'MessageDisplay',turn_id:turnId,final:true,delta:''});
  assert.deepEqual(await adapter().reconcile(terminalEnvelope),{status:'accepted',turnId},'terminal delivery uses the same durable native receipt without a claim command');
  await new Promise(resolve=>receivedServer.close(resolve));
  assert.equal((await sendClaudeFrame({...registered,socket:socketPath},envelope)).status,'not-sent');
  const malformedSocket=new (await import('node:events')).EventEmitter();malformedSocket.destroy=()=>{};malformedSocket.write=()=>assert.fail('a malformed frame must be refused before write');
  const malformed=sendClaudeFrame(registered,{...envelope,claimCommand:undefined},{connect:()=>{queueMicrotask(()=>malformedSocket.emit('connect'));return malformedSocket;}});
  const malformedReceipt=await malformed;assert.equal(malformedReceipt.status,'not-sent');assert.match(malformedReceipt.reason,/undefined|claim/i,'a known pre-write construction failure preserves its cause without becoming uncertain');
  const failedWrite=new (await import('node:events')).EventEmitter();failedWrite.destroy=()=>{};failedWrite.write=(_frame,done)=>done(new Error('write result lost'));
  const uncertain=sendClaudeFrame(registered,envelope,{connect:()=>{queueMicrotask(()=>failedWrite.emit('connect'));return failedWrite;}});await assert.rejects(uncertain,/uncertain/);
  console.log('PASS: actual local socket sends one authenticated exact-session frame; closed endpoint never creates a replacement');

  if(process.platform==='win32') {
    const module=pathToFileURL(path.resolve('.agents/scripts/claude-continuation-hook.mjs')).href;
    const actual=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`import {claudeAncestor} from ${JSON.stringify(module)};console.log(JSON.stringify(claudeAncestor(process.execPath)));`],{encoding:'utf8',windowsHide:true}));
    assert.deepEqual(actual,identity,'native ancestor walker binds a real parent Node process');
  }else console.log('SKIP: Windows native ancestor walker; simulated session identity fixtures ran');
  const compact=path.join(hookDir,'compact.jsonl');
  for(let i=0;i<530;i++)appendClaudeReceipt(compact,{hook_event_name:'MessageDisplay',turn_id:turnId,final:true,delta:'',index:i});
  assert.equal(readClaudeRows(compact).length,512);assert.ok(fs.statSync(compact).size<150000);
  const history=path.join(hookDir,'marker-history.jsonl');
  const historical=[{hook_event_name:'SessionStart'},{hook_event_name:'MessageDisplay',session_id:sessionId,prompt_id:promptId,turn_id:turnId,message_id:messageId,delta:marker,final:false},{hook_event_name:'MessageDisplay',session_id:sessionId,prompt_id:promptId,turn_id:turnId,message_id:messageId,delta:'',final:true},{hook_event_name:'Stop',prompt_id:promptId}];
  for(let order=0;order<604;order++)appendClaudeReceipt(history,{...(historical[order]??{hook_event_name:'PostToolUse',tool_use_id:String(order)}),order});
  const retainedHistory=readClaudeRows(history);
  assert.deepEqual(retainedHistory.map(row=>row.order),retainedHistory.map(row=>row.order).sort((a,b)=>a-b),'compaction must preserve append order for an aged marker');
  assert.ok(retainedHistory.some(row=>row.order===2),'aged marker keeps its separate closing final');
  assert.ok(retainedHistory.some(row=>row.order===3),'aged marker cannot outlive its ending boundary');
  const saturated=path.join(hookDir,'saturated.jsonl');
  const outstanding=Array.from({length:4096},(_,i)=>({hook_event_name:'PreToolUse',tool_use_id:'open-'+i}));
  fs.writeFileSync(saturated,outstanding.map(JSON.stringify).join('\n')+'\n');const saturatedBefore=fs.readFileSync(saturated);
  assert.throws(()=>appendClaudeReceipt(saturated,{hook_event_name:'PreToolUse',tool_use_id:'one-more'}),/count exceeds/);
  assert.deepEqual(fs.readFileSync(saturated),saturatedBefore,'capacity refusal preserves prior evidence atomically');
  const contended=path.join(hookDir,'contended.jsonl'),realMkdir=fs.mkdirSync;
  const scriptedMkdir=(codes)=>{fs.mkdirSync=(target,...rest)=>{const code=target===contended+'.lock'?codes.shift():undefined;if(code)throw Object.assign(new Error(code),{code});return realMkdir(target,...rest);};};
  try{
    const pending=['EPERM','EEXIST','EPERM'];scriptedMkdir(pending);
    appendClaudeReceipt(contended,{id:'after-pending-removal',hook_event_name:'Stop'});
    assert.deepEqual(pending,[],'every scripted refusal was retried');
    assert.deepEqual(readClaudeRows(contended).map(row=>row.id),['after-pending-removal']);
    scriptedMkdir(['EACCES']);
    assert.throws(()=>appendClaudeReceipt(contended,{id:'denied',hook_event_name:'Stop'}),/busy \(EACCES\)/,'a refusal that is not contention fails at once');
    scriptedMkdir(Array(1000).fill('EPERM'));
    assert.throws(()=>appendClaudeReceipt(contended,{id:'never-released',hook_event_name:'Stop'},{lockTimeout:50}),/busy \(EPERM\)/,'a lock that is never released fails at its deadline');
  }finally{fs.mkdirSync=realMkdir;}
  assert.deepEqual(readClaudeRows(contended).map(row=>row.id),['after-pending-removal'],'refused appends leave prior rows intact');
  assert.equal(fs.existsSync(contended+'.lock'),false);
  const held=path.join(hookDir,'held-scratch');fs.mkdirSync(held);fs.writeFileSync(path.join(held,'file'),'');
  const refusals=['EACCES','EBUSY'],warnings=[];
  const scriptedRm=(target,options)=>{const code=refusals.shift();if(code)throw Object.assign(new Error(code),{code});fs.rmSync(target,options);};
  assert.equal(removeScratch(held,{delay:1,rm:scriptedRm,warn:text=>warnings.push(text)}),true);
  assert.equal(fs.existsSync(held),false,'cleanup retries a transient refusal until the folder is gone');assert.deepEqual(warnings,[]);
  let calls=0;const alwaysHeld=()=>{calls++;throw Object.assign(new Error('EACCES'),{code:'EACCES'});};
  assert.equal(removeScratch(hookDir,{attempts:3,delay:1,rm:alwaysHeld,warn:text=>warnings.push(text)}),false,'an exhausted cleanup reports instead of replacing the verdict');
  assert.equal(calls,3);assert.equal(warnings.length,1);assert.ok(warnings[0].includes('EACCES')&&warnings[0].includes(hookDir));
  calls=0;assert.equal(removeScratch(hookDir,{delay:1,rm:()=>{calls++;throw Object.assign(new Error('EINVAL'),{code:'EINVAL'});},warn:text=>warnings.push(text)}),false);
  assert.equal(calls,1,'a refusal that is not transient is not retried');
  const concurrent=path.join(hookDir,'concurrent.jsonl'),hookModule=pathToFileURL(path.resolve('.agents/scripts/claude-continuation-hook.mjs')).href;
  await Promise.all(Array.from({length:4},(_,id)=>new Promise((resolve,reject)=>{
    const child=childProcess.spawn(process.execPath,['--input-type=module','-e',`import {appendClaudeReceipt} from ${JSON.stringify(hookModule)};for(let i=0;i<10;i++)appendClaudeReceipt(${JSON.stringify(concurrent)},{id:${id}+'-'+i,hook_event_name:'Stop'});`],{windowsHide:true,stdio:['ignore','ignore','pipe']});
    let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk;});
    child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(`Concurrent hook child ${id} exited ${code}: ${stderr}`)));
  })));
  assert.equal(new Set(readClaudeRows(concurrent).map(row=>row.id)).size,40,'concurrent compact writers preserve every completed row');
  console.log('PASS: compact receipt retention is bounded; native ancestor process is checked on Windows');

  if(process.platform==='win32') {
    const child=path.join(scratch,'native-review-child.mjs'),capture=path.join(scratch,'launch-capture.json');
    fs.writeFileSync(path.join(sourceHome,'auth.json'),'{}');fs.writeFileSync(path.join(sourceHome,'config.toml'),'model_provider="unwanted"');
    fs.writeFileSync(child,`import fs from 'node:fs';let text='';for await(const c of process.stdin)text+=c; if(text.startsWith('Reviewer route probe')){console.log('OK');process.exit(0);}const completion=/Write (.*?) with the editor tool/.exec(text)[1];fs.writeFileSync(completion,JSON.stringify({head:${JSON.stringify(head)},next:null,commentIds:[101],summary:'fixture report'}));fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({argv:JSON.parse(process.env.FIXTURE_ARGV),token:process.env.CLAUDE_CODE_MESSAGING_TOKEN??null,pipe:process.env.CODEX_APP_TOOLS_PIPE_PATH??null,thread:process.env.CODEX_THREAD_ID??null,home:process.env.CODEX_HOME,gitCount:process.env.GIT_CONFIG_COUNT,gitKey:process.env.GIT_CONFIG_KEY_0,gitValue:process.env.GIT_CONFIG_VALUE_0,config:fs.existsSync(process.env.CODEX_HOME+'/config.toml')}));for(const row of ${JSON.stringify(stream)})console.log(JSON.stringify(row));console.error('diagnostic after terminal result');`);
    const launchDir=path.join(scratch,'launch-job');fs.mkdirSync(launchDir);
    const handoffReview=structuredClone(plan.reviews[0]);
    delete handoffReview.id;
    delete handoffReview.transport;
    const config={worktree:repo,journal:path.join(launchDir,'handoff.jsonl'),pr:548,ticket:12,writer:plan.writer,writerEffort:plan.writerEffort,reviewer:plan.reviewer,completedReviewRound:0,maxSteps:1,first:'check',steps:{check:{...handoffReview,role:'review',round:1,model:plan.reviewer,nativeResult:'codex-jsonl',next:[null]}}};
    const physicalCwd=fs.realpathSync.native(config.steps.check.permissions.cwd);
    config.steps.check.permissions.cwd=physicalCwd.toLowerCase();
    config.steps.check.args=config.steps.check.args.map((arg,index,args)=>['--cd','-C','--output-last-message','-o'].includes(args[index-1])?arg.toLowerCase():arg);
    const configFile=path.join(scratch,'launch.json');fs.writeFileSync(configFile,JSON.stringify(config));
    const retryJournal=path.join(launchDir,'retry.jsonl');
    const retryFile=path.join(scratch,'retry.json');
    const originalExec=childProcess.execFileSync,originalSpawn=childProcess.spawn,previous={};
    for(const [key,value] of Object.entries({CODEX_HOME:sourceHome,CLAUDE_CODE_MESSAGING_TOKEN:'fixture-token',CODEX_APP_TOOLS_PIPE_PATH:'fixture-pipe',CODEX_THREAD_ID:'fixture-thread',OPENAI_API_KEY:'fixture-key',OpenAi_Base_Url:'https://fixture.invalid',OPENAI_ORG_ID:'fixture-org'})){previous[key]=process.env[key];process.env[key]=value;}
    let doctorMode='complete',doctorCalls=0,authUnavailable=false,authCalls=0;const reportReads=[];
    childProcess.execFileSync=(exe,args,options)=>{
      if(exe==='gh'&&args[0]==='auth'){authCalls++;assert.deepEqual(args,['auth','token','--hostname','github.com']);if(authUnavailable)throw new Error('fixture missing auth');return 'fixture-delegated-token';}
      if(exe===process.execPath&&args[0]==='--version')return 'codex-cli 0.154.0';
      if(exe===process.execPath&&args[0]==='doctor'){
        doctorCalls++;assert.deepEqual(args,['doctor','--json','-c','windows.sandbox="elevated"']);
        assert.equal(options.env.GIT_CONFIG_COUNT,'1');assert.equal(options.env.GIT_CONFIG_KEY_0,'safe.directory');assert.equal(options.env.GIT_CONFIG_VALUE_0,fs.realpathSync.native(repo).replaceAll('\\','/'));
        for(const name of ['auth.json','.sandbox/setup_marker.json','.sandbox-secrets/sandbox_users.json']){assert.deepEqual(fs.readFileSync(path.join(options.env.CODEX_HOME,name)),fs.readFileSync(path.join(sourceHome,name)));protectPrivatePath(path.join(options.env.CODEX_HOME,name),{verifyOnly:true});}
        assert.equal(fs.existsSync(path.join(options.env.CODEX_HOME,'config.toml')),false);
        if(doctorMode==='malformed')return '{}';
        return JSON.stringify({codexVersion:doctorMode==='stale-build'?'0.154.0-alpha.6.2':'0.154.0',checks:{'sandbox.helpers':{status:'ok',details:{'sandbox backend':'elevated','sandbox provisioning':doctorMode}}}});
      }
      if(exe==='gh'&&args[0]==='pr')return originalExec(exe,args,options);if(exe==='gh')reportReads.push(args[1]);
      return exe==='gh'?JSON.stringify({issue_url:`https://api.github.com/repos/${ON.internal}/issues/12`,body:`Fixture full report ${head}`}):originalExec(exe,args,options);
    };
    childProcess.spawn=(exe,args,options)=>{
      if(exe!==process.execPath||args[0]!=='exec')return originalSpawn(exe,args,options);
      assert.deepEqual(JSON.parse(originalExec(process.execPath,['-p','JSON.stringify(Object.keys(process.env).filter(key=>/^OPENAI_/i.test(key)))'],{env:options.env,encoding:'utf8',windowsHide:true})),[],'actual child receives no ambient OpenAI account or endpoint variables');
      assert.equal(options.env.GH_TOKEN,'fixture-delegated-token');assert.equal(options.env.GH_HOST,'github.com');
      assert.equal(path.dirname(options.env.GH_CONFIG_DIR),physicalCwd);assert.deepEqual(fs.readdirSync(options.env.GH_CONFIG_DIR),[]);
      assert.equal(JSON.stringify(args).includes('fixture-delegated-token'),false);
      return originalSpawn(exe,[child],{...options,env:{...options.env,FIXTURE_ARGV:JSON.stringify(args)}});
    };
    syncBuiltinESMExports();
    try{
      for(const mode of ['incomplete','malformed','stale-build']){doctorMode=mode;assert.throws(()=>nativeReviewerEnvironment(config.steps.check,launchDir,process.env,{worktree:repo}),/provisioning/);assert.equal(fs.existsSync(capture),false,'failed setup proof never reaches reviewer execution');}
      doctorMode='complete';authUnavailable=true;assert.throws(()=>nativeReviewerEnvironment(config.steps.check,launchDir,process.env,{worktree:repo}),/GitHub authentication/,'missing parent authentication refuses before native reviewer launch');authUnavailable=false;
      await runHandoff(configFile,{probeCleanup,jobRoot:scratch,slotRoot:path.join(scratch,'launcher-slots'),repos:ON});assert.equal(doctorCalls,5);assert.equal(authCalls,2);
      assert.deepEqual(reportReads,[`repos/${ON.internal}/issues/comments/101`],'the report is read by id from the internal repository');
      const retry=structuredClone(config);
      retry.journal=retryJournal;
      const reportIndex=retry.steps.check.args.indexOf('--output-last-message');
      retry.steps.check.args[reportIndex+1]=path.join(path.dirname(retry.steps.check.args[reportIndex+1]),'retry-report.md');
      fs.writeFileSync(retryFile,JSON.stringify(retry));
      await runHandoff(retryFile,{probeCleanup,jobRoot:scratch,slotRoot:path.join(scratch,'launcher-slots'),repos:ON});
    }
    finally{childProcess.execFileSync=originalExec;childProcess.spawn=originalSpawn;syncBuiltinESMExports();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
    const journal=readClaudeRows(config.journal),launch=journal.find(row=>row.event==='launching'),observed=readJson(capture);
    assert.equal(journal.at(-1).event,'finished');assert.ok(journal.findIndex(row=>row.event==='exited')<journal.findIndex(row=>row.event==='completed'));
    assert.equal(observed.token,null);assert.equal(observed.pipe,null);assert.equal(observed.thread,null);assert.equal(observed.config,false);assert.notEqual(observed.home,sourceHome);assert.equal(observed.gitCount,'1');assert.equal(observed.gitKey,'safe.directory');assert.equal(observed.gitValue,fs.realpathSync.native(repo).replaceAll('\\','/'));
    const retryRows=readClaudeRows(retryJournal),retryLaunch=retryRows.find(row=>row.event==='launching');
    assert.equal(retryRows.at(-1).event,'finished');
    assert.equal(observed.argv.at(-1),'-');assert.deepEqual(observed.argv,retryLaunch.args);assert.equal(observed.argv[observed.argv.findIndex(arg=>['--cd','-C'].includes(arg))+1],physicalCwd,'native launch uses the validated physical directory, not an alias');assert.equal(path.dirname(observed.argv[observed.argv.indexOf('--output-last-message')+1]),physicalCwd);assert.equal(observed.argv.at(-3),'--add-dir');
    assert.equal(path.dirname(launch.completion),physicalCwd,'the completion artifact is inside the physical reviewer workspace');
    assert.equal(observed.argv.at(-2),physicalCwd,'the native launch grants no separate completion directory');
    assert.notEqual(path.dirname(launch.output),path.dirname(launch.completion));assert.notEqual(path.dirname(launch.diagnostics),path.dirname(launch.completion));
    assert.equal(readJson(launch.completion).head,head,'completion evidence remains readable after probe cleanup');
    assert.notEqual(retryLaunch.completion,launch.completion,'a new attempt cannot reuse a previous completion artifact');
    assert.equal(path.dirname(retryLaunch.completion),physicalCwd);
    assert.equal(readJson(retryLaunch.completion).head,head);
    assert.ok(!journal.some(row=>row.event==='completion-artifact-missing')&&!retryRows.some(row=>row.event==='completion-artifact-missing'));
    assert.match(fs.readFileSync(launch.diagnostics,'utf8'),/diagnostic after terminal/);assert.doesNotMatch(fs.readFileSync(launch.output,'utf8'),/diagnostic after terminal/);verifyNativeReviewResult(launch.output,'codex-jsonl');
    protectPrivatePath(path.dirname(launch.output),{verifyOnly:true});
    console.log('PASS: actual launcher child receives exact narrow argv, isolated credentials/config home and separate protected native evidence; real exit precedes completion');
  }else console.log('SKIP: automatic Codex launcher is Windows-only; shared argument and environment fixtures ran');

  const idleRows=readClaudeRows(receipts).filter(row=>row.hook_event_name!=='UserPromptSubmit'||row.prompt_id===promptId).filter(row=>row.hook_event_name!=='Stop'||row.prompt_id===promptId).filter(row=>row.hook_event_name!=='MessageDisplay'||(!row.delta&&row.turn_id===turnId));
  fs.writeFileSync(receipts,idleRows.map(JSON.stringify).join('\n')+'\n');
  let jobIndex=0;
  const fixture=async()=>{
    const freeze=worktreePaths(repo).freeze;if(fs.existsSync(freeze))fs.unlinkSync(freeze);
    const input={...claudePlan,jobDir:path.join(scratch,`cross-job-${jobIndex++}`)};let sends=0,live=true;
    const host=claudeContinuationHost({plan:input,platform:'win32',env,identify:()=>live?identity:null,send:async(_record,message)=>{
      sends++;const receipt=claudeReceiptMarker(message.continuationId);
      fs.appendFileSync(transcript,JSON.stringify({type:'user',uuid:message.continuationId,message:{content:receipt}})+'\n');
      record({hook_event_name:'MessageDisplay',turn_id:turnId,final:false,delta:receipt});
      record({hook_event_name:'MessageDisplay',turn_id:turnId,final:true,delta:''});
      throw new Error('Acknowledgment lost');
    }});
    const original=fs.readFileSync(receipts,'utf8');
    await createReviewJob(input,host,{verifyExecutable:()=>{},jobRoot:scratch});
    const saved=readJson(path.join(input.jobDir,'plan.json'));
    const complete=()=>{
      withJob(input.jobDir,()=>{appendEvent(input.jobDir,'worker-launch-intent');appendEvent(input.jobDir,'worker-started',{identity});appendEvent(input.jobDir,'worker-finished',{ok:true});});
      const result=path.join(input.jobDir,'review.jsonl');fs.writeFileSync(result,stream.map(JSON.stringify).join('\n')+'\n');
      fs.writeFileSync(path.join(input.jobDir,'handoff.jsonl'),[{event:'launching',step:'correctness',completion:'full-report.json',output:result},{event:'exited',step:'correctness',code:0},{event:'completed',step:'correctness',head,completedRound:1,commentIds:[101]},{event:'finished'}].map(JSON.stringify).join('\n')+'\n');
    };
    return{host,input,saved,complete,restore(){fs.writeFileSync(receipts,original);fs.writeFileSync(transcript,modelRow);},get sends(){return sends;},disconnect(){live=false;},reconnect(){live=true;}};
  };
  {
    const f=await fixture();f.complete();
    await advanceReviewJob(f.input.jobDir,f.host);assert.equal(f.sends,0,'reviewer process remains owned until exit');
    f.disconnect();await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,0);
    f.reconnect();await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,1);assert.equal(jobStatus(f.input.jobDir).state,'continuation-accepted');
    await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,1);
    const publicEvent=readEvents(f.input.jobDir).find(row=>row.event==='continuation-pending');assert.equal(JSON.stringify(publicEvent).includes('registration'),false);
    const beforeClaim=fs.readFileSync(receipts,'utf8');
    record({hook_event_name:'UserPromptSubmit',prompt_id:randomUUID(),permission_mode:'default'});
    assert.throws(()=>verifyClaudeClaimConfiguration(f.saved.destination,f.saved,{env:{...env,CLAUDE_EFFORT:'low'},identify:()=>identity}),/claim.*(?:proof|configuration)|receiving/i,'a newer receiving turn cannot borrow prior Stop configuration');
    fs.writeFileSync(receipts,beforeClaim);
    const claimArgv=claudeClaimArgv(f.saved),command=renderClaudeClaimCommand(claimArgv),toolId=randomUUID();
    const currentExecutable=process.execPath;
    try{process.execPath=path.join(scratch,'other-node.exe');assert.deepEqual(claudeClaimArgv(f.saved),claimArgv,'claim invocation must retain the exact durable envelope executable');}
    finally{process.execPath=currentExecutable;}
    const claimEnv={...env,CLAUDE_EFFORT:'high',IMPOWER_CLAUDE_CLAIM_ID:f.saved.continuationId};
    const check=(extra={})=>verifyClaudeClaimConfiguration(f.saved.destination,f.saved,{env:claimEnv,argv:claimArgv,identify:()=>identity,...extra});
    assert.throws(()=>check(),/claim proof/,'prior incidental hooks cannot satisfy a fresh claim');
    record({hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:toolId,tool_input:{command},permission_mode:'dontAsk',effort:{level:'high'}});
    const proof=fs.readFileSync(receipts,'utf8');
    assert.equal(check().turnId,turnId);
    const age=()=>{for(let i=0;i<600;i++)appendClaudeReceipt(receipts,{hook_event_name:'PostToolUse',session_id:sessionId,prompt_id:promptId,tool_use_id:'closed-unrelated-'+i});};
    age();assert.equal(check().turnId,turnId,'current long-turn claim retains its own unended admission and paired final');
    assert.deepEqual(await f.host.reconcile(readEvents(f.input.jobDir).find(row=>row.event==='continuation-pending').envelope),{status:'accepted',turnId},'compacted receipt remains independently reconcilable');
    for(const boundary of [{hook_event_name:'Stop'},{hook_event_name:'SessionEnd'},{hook_event_name:'UserPromptSubmit',prompt_id:randomUUID()}]){
      fs.writeFileSync(receipts,beforeClaim);record(boundary);age();
      record({hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:toolId,tool_input:{command},permission_mode:'dontAsk',effort:{level:'high'}});
      assert.throws(()=>check(),/claim proof/,'aged terminal/new-prompt evidence must still refuse a stale claim');
    }
    fs.writeFileSync(receipts,proof);
    const concurrent=readClaudeRows(receipts),admission=concurrent.pop();
    const markerIndex=concurrent.findIndex(row=>row.hook_event_name==='MessageDisplay'&&row.delta?.includes(f.saved.continuationId));
    concurrent.splice(markerIndex,0,admission);fs.writeFileSync(receipts,concurrent.map(JSON.stringify).join('\n')+'\n');
    assert.equal(check().turnId,turnId,'concurrent native marker receipt may follow tool admission before claim');
    fs.writeFileSync(receipts,proof);
    fs.writeFileSync(receipts,beforeClaim);record({hook_event_name:'Stop'});record({hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:toolId,tool_input:{command},permission_mode:'dontAsk',effort:{level:'high'}});
    assert.throws(()=>check(),/claim proof/,'an ended receiving prompt cannot admit another claim');fs.writeFileSync(receipts,proof);
    for(const event of [
      {hook_event_name:'PostToolUse',tool_name:'Bash',tool_use_id:toolId},
      {hook_event_name:'PostToolUseFailure',tool_name:'Bash',tool_use_id:toolId},
      {hook_event_name:'Stop'},
      {hook_event_name:'UserPromptSubmit',prompt_id:randomUUID()},
      {hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:randomUUID(),tool_input:{command:'echo incidental'},permission_mode:'dontAsk',effort:{level:'high'}},
      {hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:randomUUID(),tool_input:{command},permission_mode:'dontAsk',effort:{level:'high'}}
    ]){record(event);assert.throws(()=>check(),/claim proof/);fs.writeFileSync(receipts,proof);}
    for(const changed of [{CLAUDE_EFFORT:'low'},{CLAUDE_EFFORT:undefined},{IMPOWER_CLAUDE_CLAIM_ID:'other'}])assert.throws(()=>check({env:{...claimEnv,...changed}}),/claim proof/);
    assert.throws(()=>check({argv:[...claimArgv,'extra']}),/claim proof/);
    for(const changed of [{permission_mode:'default'},{effort:{level:'low'}},{prompt_id:randomUUID()},{tool_input:{command:command+' '}}]){
      fs.writeFileSync(receipts,beforeClaim);record({hook_event_name:'PreToolUse',tool_name:'Bash',tool_use_id:toolId,tool_input:{command},permission_mode:'dontAsk',effort:{level:'high'},...changed});assert.throws(()=>check(),/claim proof/);
    }
    fs.writeFileSync(receipts,proof);
    assert.equal(claimReviewJob(f.input.jobDir,f.saved.continuationId,{threadId:sessionId,identify:()=>null,verifyConfiguration:()=>check()}).claimed,true);f.restore();
    console.log('PASS: claim requires current native effort, permission, receiving prompt and exact unended Bash command proof; stale, closed, duplicate and mismatched proofs refuse');
  }
  {
    const f=await fixture();f.complete();const submit=f.host.submit;let refused=true;
    f.host.submit=envelope=>refused?Promise.resolve({status:'not-sent',reason:'proven pre-send refusal'}):submit(envelope);
    await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,0);assert.equal(jobStatus(f.input.jobDir).state,'continuation-pending');
    assert.throws(()=>claimReviewJob(f.input.jobDir,f.saved.continuationId,{threadId:sessionId,identify:()=>null,verifyConfiguration:()=>{}}),/identity\/state/);
    refused=false;await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,1);assert.equal(jobStatus(f.input.jobDir).state,'continuation-accepted');
    assert.equal(readEvents(f.input.jobDir).filter(row=>row.event==='dispatch-refused').length,1);f.restore();
  }
  {
    const f=await fixture();f.complete();f.host.inspect=async()=>({state:'unknown'});let retracts=0;f.host.retract=async()=>{retracts++;return{status:'unsupported'};};
    await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});await cancelReviewJob(f.input.jobDir,f.host);await advanceReviewJob(f.input.jobDir,f.host,{identify:()=>null});assert.equal(f.sends,0);assert.equal(retracts,1);
    assert.deepEqual(readEvents(f.input.jobDir).at(-1).clear,{status:'unsupported'});f.restore();
  }
  console.log('PASS: Claude adapter shares worker-exit, disconnect/reconnect, uncertain acknowledgment, idempotent reconciliation, claim, and workflow cancellation gates');
} finally {removeScratch(scratch);}
