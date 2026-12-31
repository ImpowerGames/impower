// agent-tooling-timeout-ms: 600000
import "./fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ChildProcess,spawn,execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {processExists,processIdentity} from '../../../scripts/reviewer-slots.mjs';
import {spawnDetached} from '../../../scripts/detached-launch.mjs';
import {readTreeProof,runOwnedChild,prepareOwnedChild,prepareOwnedRuntime,assertAttemptBinding} from '../../../scripts/test-suite-child.mjs';
import {reservationState,acquire,read} from '../../../scripts/test-suite-process.mjs';

const here=fileURLToPath(new URL("../../../scripts", import.meta.url));
const fixture=fileURLToPath(new URL('fixtures/test-suite-child-fixture.mjs', import.meta.url));
const supported=['win32','linux'].includes(process.platform);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const startupLimit=60000,engineLimit=60000,stuckWait=120000,stuckCase=300000;
const controlledClock=()=>{
  let skipped=0;
  const waits=new Set(),now=()=>performance.now()+skipped;
  return {now,after(ms,callback) {
    const wait={due:now()+ms},cancel=()=>{clearTimeout(timer);waits.delete(wait);};
    wait.fire=()=>{cancel();callback();};
    const timer=setTimeout(wait.fire,ms);
    waits.add(wait);
    return cancel;
  },endStartup() {
    skipped+=startupLimit+1000;
    for(const wait of [...waits])if(wait.due<=now())wait.fire();
  }};
};
const nativeHelper=(directory,{windows,linux})=>{
  const edit=(name,[needle,replacement])=>{
    const source=fs.readFileSync(path.join(here,name),'utf8');
    assert.equal(source.split(needle).length,2,'The native fixture must change exactly one place in '+name);
    fs.writeFileSync(path.join(directory,name),source.replace(needle,()=>replacement));
    return path.join(directory,name);
  };
  if(process.platform==='linux')return edit('test-suite-child-linux.py',linux);
  edit('test-suite-child-windows.cs',windows);
  const script=path.join(directory,'test-suite-child-windows.ps1');
  fs.copyFileSync(path.join(here,'test-suite-child-windows.ps1'),script);
  return script;
};
const engineLimitSignal='engine-limit-reached';
const engineLimitOnSignal={
  windows:['      for(;;) {','      for(;;) {\n        if(File.Exists(Path.Combine(cwd,"'+engineLimitSignal+'")))timeoutMs=0;'],
  linux:['    while True:\n        try:\n            exec_error +=','    while True:\n        if os.path.exists(os.path.join(request["cwd"], "'+engineLimitSignal+'")):\n            deadline = time.monotonic()\n        try:\n            exec_error +='],
};
const reachEngineLimit=directory=>fs.writeFileSync(path.join(directory,engineLimitSignal),'');
const controlOwned=async request=>{
  const prepared=await prepareOwnedChild(request);
  return prepared.status==='prepared'?runOwnedChild({...request,prepared}):prepared;
};
const scratch=()=>fs.mkdtempSync(path.join(os.tmpdir(),'test-suite-child-'));

test('legacy recovery preserves a live or unreadable recorded child',()=>{
  const child=processIdentity(process.pid),record={owner:{pid:800004,start:'gone-owner'},phase:'exited',child};
  assert.ok(child);
  assert.equal(reservationState(record,pid=>pid===child.pid?child:null),'running');
  assert.equal(reservationState(record,pid=>pid===child.pid?undefined:null),'unknown');
  const unavailable=pid=>{if(pid===child.pid)throw new Error('identity unavailable');return null;};
  assert.equal(reservationState(record,unavailable),'unknown');
  assert.equal(reservationState({...record,version:2,phase:'reserved'},unavailable),'unknown');
  assert.equal(reservationState(record,pid=>pid===child.pid?{...child,start:'reused'}:null),'interrupted');
  assert.equal(reservationState({...record,child:null,root:child},pid=>pid===child.pid?child:null),'running');
  assert.equal(reservationState({...record,version:2,phase:'reserved'},pid=>pid===child.pid?child:null),'running');
  assert.equal(reservationState({...record,version:99},()=>null),'unknown');
});

test('same-boot Windows helper death recovers its bound job without a terminal proof',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const run=fs.realpathSync.native(scratch()),id=randomUUID(),directory=path.join(run,id);
  fs.mkdirSync(directory);
  console.log('Missing-proof recovery scratch: '+run);
  const producer=path.join(run,'creator-checkout-scripts');fs.mkdirSync(producer);
  for(const name of ['test-suite-child-windows.ps1','test-suite-child-windows.cs'])
    fs.copyFileSync(path.join(here,name),path.join(producer,name));
  const inventory=path.join(directory,'pids.jsonl'),token=randomUUID();
  const prepared=await prepareOwnedChild({directory,attemptId:id,command:process.execPath,
    args:[fixture,'detach-held',inventory],cwd:run,timeoutMs:engineLimit,
    helperScript:path.join(producer,'test-suite-child-windows.ps1')});
  assert.equal(prepared.status,'prepared');
  let expected,killed=false;
  const result=await runOwnedChild({prepared,reservationToken:token,onStarted(value){expected={...value};},
    onPoll(){
      if(!killed&&expected&&fs.existsSync(inventory)&&fs.readFileSync(inventory,'utf8').trim().split('\n').length>=3){
        killed=true;process.kill(expected.helper.pid);
      }
    }});
  assert.equal(killed,true,'Kill the actual helper only after detached descendants exist');
  assert.equal(result.exitConfirmed,false);
  assert.equal(fs.existsSync(expected.proofFile),false,'Abrupt helper death never wrote terminal proof');
  await absence(inventory);
  await waitForAbsence([expected.launcher,expected.helper]);
  const record={version:2,run,owner:{pid:800004,start:'gone-owner'},phase:'running',exit:0,
    attempt:id,token,supervision:expected};
  assert.equal(reservationState(record,pid=>pid===800004?null:processIdentity(pid)),'interrupted',
    'A bound kill-on-close job with all original identities gone must not lock out later suites');
  assert.equal(reservationState(record,pid=>({pid,start:'reused'})),'interrupted','PID reuse is confirmed original absence');
  for(const original of [record.owner,expected.launcher,expected.helper,expected.root]) {
    assert.equal(reservationState(record,pid=>pid===original.pid?original:null),'running','Every live original stays protected');
    assert.equal(reservationState(record,pid=>pid===original.pid?undefined:null),'unknown','Unavailable identity stays protected');
  }
  assert.equal(reservationState({...record,attempt:randomUUID()},()=>null),'unknown');
  assert.equal(reservationState({...record,run:undefined},()=>null),'unknown','A missing enclosing run cannot borrow attempt evidence');
  assert.equal(reservationState({...record,child:{pid:800005,start:'foreign-root'}},()=>null),'unknown');
  assert.equal(reservationState({...record,supervision:{...expected,root:{pid:expected.root.pid,start:12}}},()=>null),'unknown');
  const requestFile=path.join(directory,'child-request.json'),requestBytes=fs.readFileSync(requestFile);
  fs.writeFileSync(requestFile,JSON.stringify({...JSON.parse(requestBytes),launchNonce:randomUUID()}));
  assert.equal(reservationState(record,()=>null),'unknown','A changed request cannot borrow job containment');
  fs.writeFileSync(requestFile,requestBytes);
  const sourceFile=path.join(producer,'test-suite-child-windows.cs'),sourceBytes=fs.readFileSync(sourceFile);
  fs.appendFileSync(sourceFile,'\n');
  assert.equal(reservationState(record,()=>null),'unknown','Changed creator-checkout artifacts stay protected');
  fs.writeFileSync(sourceFile,sourceBytes);
  fs.writeFileSync(expected.proofFile,'{');
  assert.equal(reservationState(record,()=>null),'unknown','Malformed terminal proof is never replaced by job-death inference');
  fs.unlinkSync(expected.proofFile);
  const store=path.join(run,'store');fs.mkdirSync(store);
  fs.writeFileSync(path.join(store,'reservation.json'),JSON.stringify(record));
  const next=acquire('next run',{root:store,memory:()=>65536,census:()=>[],
    identify:pid=>pid===800004?null:processIdentity(pid)});
  assert.equal(read(path.join(store,`recovered-${token}.json`)).token,token);
  next.release();
});

test('Linux subreaper death leaves a record that holds while the census finds its orphans and is recovered once the census is empty',{skip:process.platform!=='linux',timeout:stuckCase},async()=>{
  const run=fs.realpathSync.native(scratch()),id=randomUUID(),directory=path.join(run,id);fs.mkdirSync(directory);
  console.log('Linux orphan recovery scratch: '+run);
  const inventory=path.join(directory,'pids.jsonl'),token=randomUUID();
  const prepared=await prepareOwnedChild({directory,attemptId:id,command:process.execPath,
    args:[fixture,'detach-held',inventory],cwd:run,timeoutMs:engineLimit});
  assert.equal(prepared.status,'prepared');
  let expected,killed=false;
  try {
    const result=await runOwnedChild({prepared,reservationToken:token,onStarted(value){expected={...value};},onPoll(){
      if(!killed&&expected&&fs.existsSync(inventory)&&records(inventory).length>=3){
        killed=true;process.kill(expected.helper.pid,'SIGKILL');
      }
    }});
    assert.equal(killed,true);assert.equal(result.exitConfirmed,false);
    assert.ok(records(inventory).some(row=>processIdentity(row.pid)?.start===row.start),'Subreaper death leaves ordinary Node descendants alive');
    const record={version:2,run,owner:{pid:800004,start:'gone-owner'},phase:'running',exit:0,attempt:id,token,supervision:expected};
    assert.equal(reservationState(record,()=>null),'unknown','Even claiming all recorded PIDs absent cannot prove Linux ancestry empty');
    const store=path.join(run,'store');fs.mkdirSync(store);const file=path.join(store,'reservation.json');
    const bytes=JSON.stringify(record);fs.writeFileSync(file,bytes);
    const orphans=records(inventory).filter(row=>processIdentity(row.pid)?.start===row.start).map(row=>row.pid);
    const next=census=>acquire('next',{root:store,memory:()=>65536,census,identify:pid=>pid===process.pid?processIdentity(pid):null});
    assert.throws(()=>next(()=>orphans),/Vitest processes still present/,'A census that finds the orphans keeps the record');
    assert.equal(fs.readFileSync(file,'utf8'),bytes);
    next(()=>[]).release();
    assert.equal(JSON.parse(fs.readFileSync(path.join(store,'recovered-'+token+'.json'),'utf8')).token,token,
      'A record whose named processes are gone is recovered once the census finds no stray process');
  } finally {
    for(const row of fs.existsSync(inventory)?records(inventory):[])
      if(processIdentity(row.pid)?.start===row.start)process.kill(row.pid,'SIGKILL');
  }
});
test('Linux required children interface refuses before capability acknowledgement',{skip:process.platform!=='linux',timeout:stuckCase},async()=>{
  const parent=scratch(),source=fs.readFileSync(path.join(here,'test-suite-child-linux.py'),'utf8');
  console.log('Linux children admission scratch: '+parent);
  const admission='    if child_pids():\n        raise RuntimeError("Fresh supervisor unexpectedly already owns children")';
  assert.ok(source.includes(admission),'Sensitivity removes only the reached children admission check');
  for(const kind of ['missing','unreadable','malformed','sensitivity']) {
    const directory=path.join(parent,kind);fs.mkdirSync(directory);
    const marker=path.join(directory,'interface-reached.json'),script=path.join(directory,'helper.py');
    const injection=kind==='unreadable'?'raise PermissionError(13, "Injected children interface unreadable", location)':
      kind==='malformed'?'return io.StringIO("invalid-pid")':'raise FileNotFoundError(2, "Injected children interface missing", location)';
    const prefix=`import builtins, io\n_original_open = builtins.open\ndef _interface_open(location, *args, **kwargs):\n    if location == f"/proc/{os.getpid()}/task/{os.getpid()}/children":\n        with _original_open(${JSON.stringify(marker)}, "w") as reached:\n            json.dump(dict(path=location, pid=os.getpid()), reached)\n        ${injection}\n    return _original_open(location, *args, **kwargs)\nbuiltins.open = _interface_open\n`;
    const body=kind==='sensitivity'?source.replace(admission,'    # Private no-fork sensitivity: omit only children admission.'):source;
    fs.writeFileSync(script,prefix+body);
    console.log(JSON.stringify({childrenSource:{kind,productionSha256:createHash('sha256').update(source).digest('hex'),
      helperSha256:createHash('sha256').update(prefix+body).digest('hex'),script}}));
    let acknowledged=false;
    const result=await prepareOwnedRuntime({directory,helperScript:script,
      onPreparation(){acknowledged=true;}});
    fs.writeFileSync(path.join(directory,'control-result.json'),JSON.stringify({kind,acknowledged,result},null,2));
    console.log(JSON.stringify({childrenAdmission:{kind,acknowledged,result}}));
    const disposition=JSON.parse(fs.readFileSync(path.join(directory,'preparation-result.json'),'utf8'));
    assert.ok(disposition.preparationClose,'Retain actual original capability-process close');
    assert.equal(disposition.preparationClose.signal,null);
    if(kind==='sensitivity') {
      assert.equal(result.status,'prepared');assert.equal(acknowledged,true);
      assert.equal(disposition.preparationClose.exit,0);
      assert.equal(fs.existsSync(marker),false,'Original admission never reads the required interface');
      assert.throws(()=>assert.equal(result.status,'not-run'),/prepared/,'Same refusal assertion is RED without admission');
      console.log('RED sensitivity: missing children interface was admitted; no engine can launch in --check');
    } else {
      const reached=JSON.parse(fs.readFileSync(marker,'utf8'));
      assert.equal(reached.path,`/proc/${reached.pid}/task/${reached.pid}/children`);
      assert.equal(result.status,'not-run');assert.equal(result.exitConfirmed,true);
      assert.notEqual(disposition.preparationClose.exit,0);
      assert.equal(result.launchAuthorized,false);assert.equal(acknowledged,false);
      assert.match(result.diagnostics,kind==='malformed'?/Malformed required children interface/:/Injected children interface (?:missing|unreadable)/);
      assert.equal(processIdentity(reached.pid),null,'Original capability helper has actually exited');
      assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false,'No engine attempt authorized');
    }
  }
});
test('Windows proof publication fits an otherwise usable long attempt path',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const parent=fs.realpathSync.native(scratch()),runtimeDirectory=path.join(parent,'runtime');fs.mkdirSync(runtimeDirectory);
  console.log('Windows proof path scratch: '+parent);
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory});
  assert.equal(runtime.status,'prepared');
  for(const kind of ['short','long']) {
    const directory=path.join(parent,kind==='short'?'short':'x'.repeat(215-parent.length-1));fs.mkdirSync(directory);
    const prepared=await prepareOwnedChild({runtime,directory,command:process.execPath,
      args:['-e','console.log("finite-child-completed")'],cwd:parent,timeoutMs:engineLimit});
    const result=await runOwnedChild({prepared,reservationToken:randomUUID()});
    console.log(JSON.stringify({proofPath:{kind,directory,requestLength:path.join(directory,'child-request.json').length,
      proofLength:path.join(directory,'tree-proof.json').length,result}}));
    assert.equal(result.status,'exited',
      `Expected ${kind} proof-path child to exit (status=${result.status}, coordinationError=${result.coordinationError??'none'}, protocolError=${result.protocolError??'none'})`);
    assert.equal(fs.readFileSync(path.join(directory,'output.log'),'utf8').trim(),'finite-child-completed');
    assert.equal(result.exitConfirmed,true,'Completed native child needs authenticated proof at both usable paths');
    assert.equal(result.exit,0);assert.equal(readTreeProof(result,{close:result.launcherClose}).tree.empty,true);
  }
  const stale=path.join(parent,'stale');fs.mkdirSync(stale);
  const partial=path.join(stale,'tree-proof.tmp');fs.writeFileSync(partial,'retained partial proof',{flag:'wx'});
  const prepared=await prepareOwnedChild({runtime,directory:stale,command:process.execPath,
    args:['-e','console.log("finite-child-completed")'],cwd:parent,timeoutMs:engineLimit});
  const refused=await runOwnedChild({prepared,reservationToken:randomUUID()});
  assert.equal(refused.status,'unknown',
    `Expected stale proof-path child to fail proof publication (status=${refused.status}, coordinationError=${refused.coordinationError??'none'}, protocolError=${refused.protocolError??'none'})`);
  assert.equal(refused.exitConfirmed,false);
  assert.equal(fs.readFileSync(partial,'utf8'),'retained partial proof','Never overwrite an existing temporary proof');
  assert.equal(fs.existsSync(path.join(stale,'tree-proof.json')),false);
  assert.match(refused.diagnostics,/IOException/);
});
test('native output-log open refusal has authenticated no-launch proof',{skip:!supported,timeout:stuckCase},async()=>{
  const runtimeDirectory=scratch(),directory=scratch(),marker=path.join(directory,'engine-marker');
  console.log('Native log refusal scratch: '+directory);
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory});
  assert.equal(runtime.status,'prepared','Real preparation must reach the native log admission boundary');
  const prepared=await prepareOwnedChild({runtime,directory,attemptId:randomUUID(),command:process.execPath,
    args:['-e','require("node:fs").writeFileSync(process.argv[1],"started")',marker],cwd:directory,timeoutMs:engineLimit});
  fs.mkdirSync(path.join(directory,'output.log'));
  let ready=false,authorized=false;
  const result=await runOwnedChild({prepared,reservationToken:randomUUID(),onReady:()=>{ready=true;},onAuthorize:()=>{authorized=true;}});
  console.log(JSON.stringify({nativeLogRefusal:{ready,authorized,result}}));
  assert.match(result.diagnostics,/Create output|(?:IsADirectoryError|FileExistsError):.*output\.log/,'Actual authored native log open failed');
  assert.equal(fs.existsSync(marker),false);
  assert.equal(result.exitConfirmed,true,'Native pre-root refusal must retain authenticated absence');
  const proof=readTreeProof(result,{close:result.launcherClose});
  assert.equal(proof.root,null);assert.equal(proof.status,'not-run');
  assert.equal(proof.tree.observation,'no-launch');assert.ok(proof.launchError);
  assert.equal(proof.interrupted,false,'Ordinary log refusal does not manufacture a disconnect');
  assert.equal(ready,true);assert.equal(authorized,true,'The already-bound helper owns the native setup refusal');
});
function records(file) {
  return fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(row=>JSON.parse(row)):[];
}
async function until(predicate,run) {
  let ended;
  run?.then(result=>{ended={result};},error=>{ended={error:error.message};});
  const end=Date.now()+stuckWait;
  while(Date.now()<end) {
    if(predicate())return;
    assert.equal(ended,undefined,'The run under test ended before its fixture reached its observable state');
    await delay(25);
  }
  assert.fail('Fixture did not reach its observable state');
}
async function absence(file,ms=stuckWait) {
  for(const row of records(file)) {
    try {await waitForAbsence([row],ms);} catch(error) {assert.fail(`Fixture PID ${row.pid} remained live: ${error.message}`);}
  }
}
async function waitForAbsence(originals,ms=stuckWait,inspect=processIdentity) {
  for(const original of originals)assert.ok(Number.isSafeInteger(original?.pid)&&original.pid>0,'Owned fixture PID is required');
  const end=Date.now()+ms;let uncertainty;
  while(Date.now()<end) {
    let absent=true;
    for(const original of originals) {
      let current;
      try {current=inspect(original.pid);} catch(error) {uncertainty=error;absent=false;continue;}
      if(current!==null)absent=false;
    }
    if(absent)return;
    await delay(25);
  }
  throw new Error('Fixture process absence was not confirmed within its bounded deadline',{cause:uncertainty});
}
test('fixture exit polling retries only inspection uncertainty and requires confirmed absence',async()=>{
  const original={pid:1,start:'fixture-start'},unknown=new Error('Controlled unavailable start identity');
  let calls=0;
  await waitForAbsence([original],stuckWait,()=>{if(++calls===1)throw unknown;return null;});
  assert.equal(calls,2,'Transient inspection uncertainty is followed by confirmed absence');
  await assert.rejects(waitForAbsence([original],35,()=>original),/absence was not confirmed/);
  await assert.rejects(waitForAbsence([original],35,()=>{throw unknown;}),error=>error.cause===unknown);
});
test('fixture absence waits for a recorded process that is still exiting and fails one that stays live',{timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const live=()=>{
    const child=spawn(process.execPath,['-e','process.stdin.resume()'],{stdio:['pipe','ignore','ignore'],windowsHide:true});
    fs.appendFileSync(inventory,JSON.stringify({pid:child.pid})+'\n');
    return {child,close:new Promise(resolve=>child.once('close',resolve))};
  };
  const exiting=live();
  try {
    assert.ok(processIdentity(exiting.child.pid),'The recorded fixture is still live when absence is checked');
    const absent=absence(inventory);
    exiting.child.stdin.end();
    await absent;
  } finally {exiting.child.kill();await exiting.close;}
  fs.rmSync(inventory);
  const stuck=live();
  try {
    await assert.rejects(absence(inventory,300),new RegExp(`Fixture PID ${stuck.child.pid} remained live`));
  } finally {stuck.child.kill();await stuck.close;}
});
function expectedProof(directory=scratch()) {
  const requestedDirectory=directory;
  directory=fs.realpathSync.native(directory);
  if(directory!==requestedDirectory)console.log('Synthetic proof path alias: '+JSON.stringify({requestedDirectory,directory}));
  const expected={directory,proofFile:path.join(directory,'tree-proof.json'),platform:process.platform,
    attemptId:randomUUID(),reservationToken:randomUUID(),launchNonce:randomUUID(),
    helper:{pid:800001,start:'helper'},root:{pid:800002,start:'root'},
    launcher:process.platform==='linux'?{pid:800001,start:'helper'}:{pid:800003,start:'launcher'}};
  const proof={version:1,...expected,status:'exited',exit:0,signal:null,timedOut:false,interrupted:false,
    startedAt:'2026-01-01T00:00:00Z',finishedAt:'2026-01-01T00:00:01Z',
    tree:{mechanism:process.platform==='win32'?'windows-job':'linux-subreaper',empty:true,
      observation:process.platform==='win32'?'active-processes-zero':'ECHILD',activeProcesses:0,observedAt:'2026-01-01T00:00:01Z'}};
  return {expected,proof};
}

test('tree proof requires matching identities, terminal evidence, and actual helper exit',{skip:!supported},()=>{
  const {expected,proof}=expectedProof();
  const write=value=>fs.writeFileSync(expected.proofFile,JSON.stringify(value));
  write(proof);
  assert.equal(readTreeProof(expected,{identify:()=>null,close:{exit:0,signal:null}}).exit,0);
  assert.throws(()=>readTreeProof(expected,{identify:pid=>pid===expected.helper.pid?expected.helper:null}),/still running/);
  assert.throws(()=>readTreeProof({...expected,launcher:undefined},{identify:()=>null}),/launcher identity is missing/);
  assert.throws(()=>readTreeProof(expected,{identify:pid=>pid===expected.launcher.pid?expected.launcher:null}),/still running/);
  assert.throws(()=>readTreeProof(expected,{identify:pid=>pid===expected.launcher.pid?undefined:null}),/inspection is unknown/);
  assert.throws(()=>readTreeProof(expected,{identify:()=>undefined}),/inspection is unknown/);
  assert.throws(()=>readTreeProof(expected,{identify:()=>null,close:{exit:1,signal:null}}),/contradicts/);
  for(const replacement of [
    {...proof,reservationToken:randomUUID()},
    {...proof,tree:{...proof.tree,empty:false}},
    {...proof,exit:null},
    {...proof,root:null,status:'not-run',tree:{...proof.tree,observation:'no-launch'}},
  ]) { write(replacement);assert.throws(()=>readTreeProof(expected,{identify:()=>null})); }
});

test('persisted no-launch authority and confirmed terminal evidence survive interrupted publication',{skip:!supported},()=>{
  const run=fs.realpathSync.native(scratch()),id=randomUUID(),directory=path.join(run,id);fs.mkdirSync(directory);
  console.log('Interrupted publication scratch: '+run);
  const {expected,proof}=expectedProof(directory);expected.attemptId=proof.attemptId=id;
  const base={version:2,run,owner:{pid:800004,start:'coordinator'},phase:'launching',attempt:id,
    token:expected.reservationToken};
  const noLaunch={...expected,version:1,authorizationPhase:'no-launch',root:null};
  for(const identities of [{launcher:undefined,helper:undefined},{launcher:expected.launcher,helper:undefined},{}]) {
    const record={...base,supervision:{...noLaunch,...identities}};
    assert.equal(reservationState(record,()=>null),'interrupted','An owner cannot authorize a child without first persisting may-launch');
    assert.equal(reservationState({...record,supervision:{...record.supervision,authorizationPhase:'may-launch'}},()=>null),'unknown');
    assert.equal(reservationState({...record,supervision:{...record.supervision,platform:undefined}},()=>null),'unknown');
  }
  const record={...base,phase:'exited',supervision:{...expected,...proof,exitConfirmed:true,launchAuthorized:true,
    helperExitEvidence:{observation:'original-identity-absent',identity:expected.helper}}};
  assert.equal(fs.existsSync(expected.proofFile),false);
  assert.equal(reservationState(record,()=>null),'interrupted','Already authenticated complete proof can survive loss of the attempt directory');
  fs.renameSync(directory,path.join(run,'retained-attempt'));
  assert.equal(reservationState(record,()=>null),'interrupted','Persisted terminal evidence survives an absent original directory');
  fs.renameSync(path.join(run,'retained-attempt'),directory);
  assert.equal(reservationState({...record,supervision:{...record.supervision,tree:{...proof.tree,empty:false}}},()=>null),'unknown');
  assert.equal(reservationState({...record,supervision:{...record.supervision,exitConfirmed:false}},()=>null),'unknown');
  fs.writeFileSync(expected.proofFile,'{');
  assert.equal(reservationState(record,()=>null),'unknown','An existing malformed proof remains protected');
});

test('enclosing attempt and reservation cannot borrow another valid proof',{skip:!supported},()=>{
  const run=fs.realpathSync.native(scratch()),id=randomUUID(),directory=path.join(run,id);
  fs.mkdirSync(directory);
  const {expected,proof}=expectedProof(directory);
  expected.attemptId=proof.attemptId=id;
  fs.writeFileSync(expected.proofFile,JSON.stringify(proof));
  const attempt={id:expected.attemptId,directory:expected.directory};
  assert.doesNotThrow(()=>assertAttemptBinding(expected,attempt));
  assert.throws(()=>assertAttemptBinding(expected,{...attempt,id:randomUUID()}),/enclosing attempt/);
  assert.throws(()=>assertAttemptBinding(expected,{...attempt,directory:path.join(expected.directory,'other')}),/enclosing attempt/);
  const record={version:2,run,owner:{pid:800004,start:'coordinator'},phase:'running',
    attempt:attempt.id,token:expected.reservationToken,supervision:expected};
  assert.equal(reservationState(record,()=>null),'interrupted');
  assert.equal(reservationState({...record,attempt:randomUUID()},()=>null),'unknown');
  assert.equal(reservationState({...record,run:path.join(run,'foreign-run')},()=>null),'unknown');
});

test('tree proof refuses a replaced physical attempt root',{skip:!supported},()=>{
  const repository=fs.realpathSync.native(scratch());
  console.log('Physical-root recovery scratch repository: '+repository);
  execFileSync('git',['init','--quiet',repository],{windowsHide:true});
  const directory=path.join(repository,'attempt'),copy=path.join(repository,'copied-attempt');
  fs.mkdirSync(directory);fs.mkdirSync(copy);
  const {expected,proof}=expectedProof(directory);
  fs.writeFileSync(expected.proofFile,JSON.stringify(proof));
  assert.equal(readTreeProof(expected,{identify:()=>null}).exit,0);
  fs.copyFileSync(expected.proofFile,path.join(copy,'tree-proof.json'));
  fs.renameSync(directory,path.join(repository,'original-attempt'));
  fs.symlinkSync(copy,directory,process.platform==='win32'?'junction':'dir');
  assert.equal(fs.realpathSync.native(directory),copy,'Exercise a real redirected attempt root');
  assert.throws(()=>readTreeProof(expected,{identify:()=>null}),/attempt directory changed/);
});

test('native supervisor owns normal exits, timeouts, and fast detached descendants',{skip:!supported,timeout:stuckCase},async()=>{
  const sentinelDirectory=scratch(),sentinelInventory=path.join(sentinelDirectory,'sentinel.jsonl');
  const sentinel=spawn(process.execPath,[fixture,'sentinel',sentinelInventory],{stdio:['pipe','ignore','ignore'],windowsHide:true});
  const sentinelClosed=new Promise(resolve=>sentinel.once('close',resolve));
  try {
    await until(()=>records(sentinelInventory).length===1);
    const sentinelIdentity=processIdentity(sentinel.pid);
    for(const mode of ['exit0','exit7','loop','leak','detach']) {
      const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
      const recorded=mode==='detach'?3:mode==='leak'?2:1,leaves=mode==='leak'||mode==='detach';
      let rootExited=false;
      const result=await controlOwned({directory,command:process.execPath,args:[fixture,mode,inventory],
        cwd:directory,timeoutMs:mode==='loop'?1500:engineLimit,reservationToken:randomUUID(),
        helperScript:leaves?nativeHelper(directory,engineLimitOnSignal):undefined,
        onEvent(row) {if(row.event==='root-exit')rootExited=true;},
        onPoll() {if(leaves&&rootExited&&records(inventory).length===recorded)reachEngineLimit(directory);}});
      assert.equal(result.exitConfirmed,true,JSON.stringify(result));
      assert.equal(result.status,['exit0','exit7'].includes(mode)?'exited':'timed-out',JSON.stringify(result));
      if(mode==='exit0'||mode==='exit7')assert.equal(result.exit,mode==='exit0'?0:7);
      if(leaves)assert.equal(result.exit,0,'Root success survives descendant timeout');
      if(mode!=='loop')assert.equal(records(inventory).length,recorded);
      assert.notDeepEqual(processIdentity(result.root.pid),result.root,'The recorded root exited');
      await absence(inventory);
      assert.deepEqual(processIdentity(sentinel.pid),sentinelIdentity,'Unrelated exact PID/start sentinel survived');
    }
  } finally {sentinel.kill();await sentinelClosed;}
});

test('reached authorization refusal never starts an engine',{skip:!supported,timeout:stuckCase},async()=>{
  const runtimeDirectory=scratch();
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory});
  assert.equal(runtime.status,'prepared',JSON.stringify(runtime));
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  let readyCalls=0,authorizationCalls=0,originals;
  const result=await controlOwned({directory,command:process.execPath,args:[fixture,'loop',inventory],
    cwd:directory,timeoutMs:1000,startupMs:60000,cleanupMs:10000,
    runtime,reservationToken:randomUUID(),
    onReady(value){readyCalls++;originals={launcher:value.launcher,helper:value.helper};},
    onAuthorize(){authorizationCalls++;throw new Error('Durable authorization refused');}});
  assert.equal(readyCalls,1,'Exercise validated helper readiness before the explicit refusal');
  assert.equal(authorizationCalls,1,'Exercise the explicit authorization refusal');
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true);
  assert.equal(result.launchAuthorized,false);
  assert.ok(result.launcherClose,'Original launcher actually closed');
  for(const name of ['launcher','helper']) {
    assert.ok(originals[name]?.start,'Capture original '+name+' identity');
    assert.deepEqual(result[name],originals[name]);
    assert.notDeepEqual(processIdentity(originals[name].pid),originals[name],'Original identity absent; PID reuse is allowed');
  }
  assert.equal(records(inventory).length,0);
});

test('compile failure/timeout retains partial output and never authorizes a helper',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  for(const timeout of [false,true]) {
    const directory=scratch(),inventory=path.join(directory,'pids.jsonl'),script=path.join(directory,'compile.ps1');
    fs.writeFileSync(script,[
      'param([string]$Configuration)',
      '[System.IO.File]::WriteAllText((Join-Path (Split-Path -Parent $Configuration) "test-suite-child-windows.exe"), "partial")',
      timeout?'Start-Sleep -Seconds 300':'exit 7',
    ].join('\n'));
    const clock=controlledClock(),partial=path.join(directory,'test-suite-child-windows.exe');
    const running=controlOwned({directory,command:process.execPath,args:[fixture,'loop',inventory],
      cwd:directory,timeoutMs:1500,clock,
      reservationToken:randomUUID(),helperScript:script});
    if(timeout) {
      await until(()=>fs.existsSync(partial)&&fs.readFileSync(partial,'utf8')==='partial',running);
      clock.endStartup();
    }
    const result=await running;
    assert.equal(result.preparationTimedOut,timeout);
    assert.equal(result.launchAuthorized,false);
    assert.equal(result.status,'unknown');
    assert.equal(result.exitConfirmed,false);
    assert.equal(result.compilerTreeConfirmed,false);
    assert.equal(fs.readFileSync(partial,'utf8'),'partial');
    assert.equal(records(inventory).length,0);
    assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
    assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false,'No reservation-stage launch request after failed preparation');
  }
});

test('blocked preparation publication preserves live pipe-holder uncertainty',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl'),script=path.join(directory,'compile.ps1');
  fs.mkdirSync(path.join(directory,'preparation-result.json'));
  const literal=value=>"'"+value.replaceAll("'","''")+"'";
  fs.writeFileSync(script,[
    'param([string]$Configuration)',
    `$worker = Start-Process -FilePath ${literal(process.execPath)} -ArgumentList ${literal('"'+fixture+'"')}, 'held', ${literal('"'+inventory+'"')} -NoNewWindow -PassThru`,
    'Start-Sleep -Seconds 300',
  ].join('\n'));
  const clock=controlledClock();
  let owned;
  const running=prepareOwnedRuntime({directory,helperScript:script,cleanupMs:100,clock});
  try {
    await until(()=>records(inventory).length===1,running);owned=processIdentity(records(inventory)[0].pid);
    assert.ok(owned,'Pin the live bounded fixture identity');
    fs.writeFileSync(path.join(directory,'publication-fixture-identity.json'),JSON.stringify(owned),{flag:'wx'});
    clock.endStartup();
    const result=await running;
    fs.writeFileSync(path.join(directory,'publication-observation.json'),JSON.stringify({result,liveHolder:processIdentity(owned.pid)}),{flag:'wx'});
    assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(result.exitConfirmed,false);
    assert.equal(result.preparationClose,null,'Inherited pipe remains open beyond direct helper exit');
    await waitForAbsence([result.preparationProcess]);
    assert.equal(typeof result.preparationPublicationError,'string');
    assert.deepEqual(processIdentity(owned.pid),owned,'Publication failure does not manufacture descendant exit');
    assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
  } finally {fs.writeFileSync(inventory+'.release','');await running;if(owned)await waitForAbsence([owned]);}
});

test('blocked capability publication preserves live pipe-holder uncertainty',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl'),script=path.join(directory,'test-suite-child-windows.ps1');
  fs.mkdirSync(path.join(directory,'capability-result.json'));
  fs.copyFileSync(path.join(here,'test-suite-child-windows.ps1'),script);
  const source=fs.readFileSync(path.join(here,'test-suite-child-windows.cs'),'utf8');
  const marker='Event("{\\"event\\":\\"capable\\"}");';
  assert.ok(source.includes(marker));
  const child=`var fixtureChild=new Process();fixtureChild.StartInfo=new ProcessStartInfo(${JSON.stringify(process.execPath)});fixtureChild.StartInfo.UseShellExecute=false;fixtureChild.StartInfo.CreateNoWindow=true;fixtureChild.StartInfo.Arguments=Quote(${JSON.stringify(fixture)})+" held "+Quote(${JSON.stringify(inventory)});fixtureChild.Start();`;
  fs.writeFileSync(path.join(directory,'test-suite-child-windows.cs'),source.replace(marker,child+marker+'Thread.Sleep(300000);'));
  const clock=controlledClock();
  let owned,probeIdentified=false;
  const running=prepareOwnedRuntime({directory,helperScript:script,cleanupMs:100,clock,
    onLifecycle(row) {if(row.kind==='windows-capability'&&row.phase==='identity')probeIdentified=true;}});
  try {
    await until(()=>records(inventory).length===1&&probeIdentified,running);owned=processIdentity(records(inventory)[0].pid);
    assert.ok(owned,'Pin the live bounded fixture identity');
    fs.writeFileSync(path.join(directory,'publication-fixture-identity.json'),JSON.stringify(owned),{flag:'wx'});
    clock.endStartup();
    const result=await running;
    fs.writeFileSync(path.join(directory,'publication-observation.json'),JSON.stringify({result,liveHolder:processIdentity(owned.pid)}),{flag:'wx'});
    assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(result.exitConfirmed,false);
    assert.equal(result.probeClose,null,'Inherited pipe remains open beyond direct helper exit');
    await waitForAbsence([result.probeIdentity]);
    assert.equal(typeof result.capabilityPublicationError,'string');
    assert.deepEqual(processIdentity(owned.pid),owned,'Publication failure does not manufacture descendant exit');
    assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
  } finally {fs.writeFileSync(inventory+'.release','');await running;if(owned)await waitForAbsence([owned]);}
});

const identifyAfterCompilerWork=(finished,observation)=>pid=>{
  if(observation.compiler)return processIdentity(pid);
  const pause=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
  const workDeadline=Date.now()+startupLimit;
  while(!finished()&&processExists(pid)) {
    assert.ok(Date.now()<workDeadline,'The compiler must finish its work within the fixture bound');
    pause();
  }
  const exitDeadline=Date.now()+3000;
  while(processExists(pid)&&Date.now()<exitDeadline)pause();
  observation.compiler={pid,existed:processExists(pid)};
  return processIdentity(pid);
};

test('a compiler that finishes before its identity lookup is still identified',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  for(const compiler of ['success','refusal']) {
    const directory=scratch(),finishedFile=path.join(directory,'finished'),observation={};
    const helperScript=path.join(directory,"compiler's ‘own’ $name.ps1");
    fs.writeFileSync(helperScript,[
      'param([string]$Configuration)',
      ...(compiler==='success'?[`& '${path.join(here,'test-suite-child-windows.ps1').replaceAll("'","''")}' $Configuration`]:[]),
      '[System.IO.File]::WriteAllText((Join-Path (Split-Path -Parent $Configuration) "finished"), "")',
      `exit ${compiler==='success'?0:7}`,
    ].join('\n'));
    const result=await prepareOwnedRuntime({directory,helperScript,
      identify:identifyAfterCompilerWork(()=>fs.existsSync(finishedFile),observation)});
    const evidence=JSON.parse(fs.readFileSync(path.join(directory,'preparation-result.json'),'utf8'));
    console.log('Finished compiler identity evidence: '+JSON.stringify({compiler,observation,evidence}));
    assert.equal(evidence.preparationProcess?.pid,observation.compiler.pid,JSON.stringify(result));
    assert.ok(evidence.preparationProcess.start);
    assert.deepEqual(evidence.preparationClose,{exit:compiler==='success'?0:7,signal:null});
    assert.equal(evidence.launchError,undefined);
    assert.equal(result.status,compiler==='success'?'prepared':'unknown',JSON.stringify(result));
    assert.equal(fs.existsSync(path.join(directory,'runtime.json')),compiler==='success');
    assert.notDeepEqual(processIdentity(evidence.preparationProcess.pid),evidence.preparationProcess,'The identified compiler exited');
  }
});

test('a compiler that dies before its identity lookup is refused even when it exits 0',{skip:process.platform!=='win32',timeout:stuckCase},async context=>{
  const directory=scratch(),helperScript=path.join(directory,'compile.ps1'),observation={};
  fs.writeFileSync(helperScript,'[System.Environment]::Exit(0)');
  const stop=context.mock.method(ChildProcess.prototype,'kill');
  const result=await prepareOwnedRuntime({directory,helperScript,identify:identifyAfterCompilerWork(()=>false,observation)});
  assert.equal(observation.compiler.existed,false);
  assert.equal(result.status,'unknown',JSON.stringify(result));
  assert.equal(result.launchError,'Preparation process identity unavailable');
  assert.equal(result.preparationProcess,null);
  assert.equal(stop.mock.callCount(),0,'A compiler that already ended is not stopped, so its own exit is recorded');
  assert.deepEqual(result.preparationClose,{exit:0,signal:null});
  assert.equal(result.launchAuthorized,false);
  assert.equal(result.exitConfirmed,false);
  for(const file of ['capability-request.json','runtime.json'])assert.equal(fs.existsSync(path.join(directory,file)),false);
});

test('a compiler still running when its identity is unavailable is stopped and refused',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),helperScript=path.join(directory,'compile.ps1');
  fs.writeFileSync(helperScript,'Start-Sleep -Seconds 45');
  let running;
  const result=await prepareOwnedRuntime({directory,helperScript,identify(pid) {running=processExists(pid);return null;}});
  assert.equal(running,true);
  assert.equal(result.status,'unknown',JSON.stringify(result));
  assert.equal(result.launchError,'Preparation process identity unavailable');
  assert.equal(result.preparationTimedOut,false);
  assert.deepEqual(result.preparationClose,{exit:null,signal:'SIGTERM'});
  assert.equal(result.launchAuthorized,false);
  assert.equal(result.exitConfirmed,false);
});

test('preparation deadline includes forced synchronous identity capture',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),script=path.join(directory,'compile.ps1'),clock=controlledClock();
  let identityCaptures=0,capturedOriginal;
  fs.writeFileSync(script,'exit 0');
  const result=await prepareOwnedRuntime({directory,helperScript:script,clock,
    identify(pid) {
      identityCaptures++;
      const original=capturedOriginal=processIdentity(pid);
      assert.ok(original?.start,'Capture the actual original compiler identity before delaying');
      clock.endStartup();
      return original;
    }});
  console.log('Forced identity deadline evidence: '+JSON.stringify({identityCaptures,result}));
  assert.equal(identityCaptures,1,'Exercise post-launch identity work rather than a prelaunch filesystem cutoff');
  assert.equal(result.status,'unknown');
  assert.equal(result.preparationTimedOut,true,'Elapsed startup must not restart after synchronous capture');
  assert.equal(result.compilerTreeConfirmed,false);
  assert.ok(result.preparationClose,'Await the original preparation child close');
  assert.deepEqual(result.preparationProcess,capturedOriginal);
  assert.notDeepEqual(processIdentity(capturedOriginal.pid),capturedOriginal,'Original compiler identity is absent after actual close');
  assert.equal(result.launchAuthorized,false);
  assert.equal(fs.existsSync(path.join(directory,'capability-request.json')),false);
  assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
});

test('Linux exit before readiness retains the confirmed helper identity for recovery',{skip:process.platform!=='linux',timeout:stuckCase},async()=>{
  const run=fs.realpathSync.native(scratch()),attempt=randomUUID(),directory=path.join(run,attempt);
  const inventory=path.join(run,'pids.jsonl'),token=randomUUID();
  console.log('Linux pre-ready exit scratch: '+run);
  fs.mkdirSync(directory);
  const prepared=await prepareOwnedChild({directory,attemptId:attempt,command:process.execPath,
    args:[fixture,'exit0',inventory],cwd:run,timeoutMs:2000});
  assert.equal(prepared.status,'prepared',JSON.stringify(prepared));
  let preReady;
  const result=await runOwnedChild({prepared,reservationToken:token,onPreparing(value) {
    if(!value.launcher)return;
    preReady={...value};
    throw new Error('Fixture stopped publication before readiness');
  }});
  assert.ok(preReady?.launcher,'Observed the real launcher before readiness');
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true,JSON.stringify(result));
  assert.equal(result.launchAuthorized,false);
  assert.deepEqual(result.helper,preReady.launcher,'The confirmed pre-ready helper is the Linux launcher');
  assert.equal(records(inventory).length,0);
  const record={version:2,run,attempt,token,owner:{pid:800004,start:'gone-owner'},phase:'exited',child:null,
    supervision:{...result,authorizationPhase:'no-launch'}};
  const identify=pid=>pid===800004?null:processIdentity(pid);
  assert.equal(reservationState(record,identify),'interrupted',
    'A valid unauthorized terminal Linux exit remains recoverable');
  assert.equal(read(preReady.proofFile).status,'not-run');
  assert.equal(reservationState({...record,phase:'launching',supervision:{...preReady,authorizationPhase:'no-launch'}},identify),
    'interrupted','The actual proof also settles the unchanged pre-readiness publication');
});

for(const phase of ['ready','authorize'])test('attempt startup refuses late '+phase+' persistence',{skip:!supported,timeout:stuckCase},async()=>{
  const clock=controlledClock();
  const runtimeDirectory=scratch();
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory});
  assert.equal(runtime.status,'prepared',JSON.stringify(runtime));
    const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
    const prepared=await prepareOwnedChild({directory,runtime,command:process.execPath,args:[fixture,'exit0',inventory],
      cwd:directory,timeoutMs:2000});
    let readyCalls=0,authorizeCalls=0,expected;
    const result=await runOwnedChild({prepared,clock,reservationToken:randomUUID(),
      onReady(value) {
        expected=value;readyCalls++;
        if(phase==='ready')clock.endStartup();
      },onAuthorize(value) {
        expected={...value,mayLaunchPersisted:true};authorizeCalls++;
        if(phase==='authorize')clock.endStartup();
      }});
    console.log('Attempt callback deadline evidence: '+JSON.stringify({phase,readyCalls,authorizeCalls,result}));
    assert.equal(readyCalls,1,'Exercise the callback boundary, not earlier startup refusal');
    assert.equal(result.status,'not-run',JSON.stringify(result));
    assert.equal(result.exitConfirmed,true,JSON.stringify(result));
    assert.ok(result.launcherClose,'Original launcher actually closed');
    for(const original of [result.launcher,result.helper]) {
      assert.ok(original?.start);
      assert.notDeepEqual(processIdentity(original.pid),original,'Original identity absent; PID reuse is allowed');
    }
    assert.equal(records(inventory).length,0,'Late callbacks cannot authorize the engine');
    if(phase==='ready')assert.equal(authorizeCalls,0,'No may-launch callback after startup expiry');
    else {
      assert.equal(authorizeCalls,1);
      const proof=readTreeProof(expected,{close:result.launcherClose});
      assert.equal(proof.root,null,'Persisted may-launch needs fresh helper-owned no-launch proof');
      assert.equal(proof.status,'not-run');
    }
    assert.equal(result.launchAuthorized,false,'No nonce sent after callback consumed the deadline');
});

test('native final admission refuses an already queued nonce once setup has used up its startup limit',{skip:!supported,timeout:stuckCase},async()=>{
  const runtimeDirectory=scratch(),pause=JSON.stringify(JSON.stringify({event:'fixture-admission-pause'}));
  const windowsNeedle='      if(!authorizationRead.WaitOne(remaining)',linuxNeedle='    os.set_blocking(0, True)';
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory,helperScript:nativeHelper(runtimeDirectory,{
    windows:[windowsNeedle,'      Event('+pause+');authorizationRead.WaitOne();request.startupMs=0;\n'+windowsNeedle],
    linux:[linuxNeedle,linuxNeedle+'\n    emit("fixture-admission-pause")\n    admission_deadline = time.monotonic()'],
  })});
  assert.equal(runtime.status,'prepared',JSON.stringify(runtime));
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const prepared=await prepareOwnedChild({directory,runtime,command:process.execPath,args:[fixture,'exit0',inventory],
    cwd:directory,timeoutMs:2000});
  let pauseReached=false;
  const result=await runOwnedChild({prepared,reservationToken:randomUUID(),onEvent(row) {if(row.event==='fixture-admission-pause')pauseReached=true;}});
  console.log('Native paused admission evidence: '+JSON.stringify({pauseReached,result}));
  assert.equal(pauseReached,true,'Exercise native paused setup, not an earlier refusal');
  assert.equal(result.launchAuthorized,true,'Coordinator sent the nonce within its own admission budget');
  assert.equal(result.exitConfirmed,true,JSON.stringify(result));
  assert.ok(result.launcherClose);
  for(const original of [result.launcher,result.helper]) {
    assert.ok(original?.start);assert.notDeepEqual(processIdentity(original.pid),original);
  }
  assert.equal(result.status,'not-run','Native setup cannot consume the deadline and still start an engine');
  assert.equal(result.root,null);
  assert.equal(records(inventory).length,0);
  assert.equal(readTreeProof(result,{close:result.launcherClose}).tree.observation,'no-launch');
});

test('real C# compilation refusal never enters reservation-stage launch',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),script=path.join(directory,'test-suite-child-windows.ps1');
  fs.copyFileSync(path.join(here,'test-suite-child-windows.ps1'),script);
  const source=fs.readFileSync(path.join(here,'test-suite-child-windows.cs'),'utf8');
  const changed=source.replace('public static int Main(string[] args)','public static invalid syntax Main(string[] args)');
  assert.notEqual(changed,source,'Real compiler refusal must mutate the C# syntax');
  fs.writeFileSync(path.join(directory,'test-suite-child-windows.cs'),changed);
  const result=await prepareOwnedRuntime({directory,helperScript:script});
  console.log('Real compiler admission evidence: '+JSON.stringify({result}));
  assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(result.launchAuthorized,false);
  assert.equal(result.compilerTreeConfirmed,false);assert.equal(result.preparationTimedOut,false);
  assert.ok(result.preparationProcess?.start,'Retain the real original compiler identity');
  assert.deepEqual(result.preparationClose,{exit:1,signal:null});
  assert.notDeepEqual(processIdentity(result.preparationProcess.pid),result.preparationProcess);
  assert.match(result.diagnostics,/Add-Type|Compiler|CS\d+/);
  assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
  assert.equal(fs.existsSync(path.join(directory,'runtime.json')),false);
  assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
});

test('reached preparation deadline before launch is a confirmed no-process refusal',{skip:!supported,timeout:15000},async()=>{
  const directory=scratch(),request=path.join(fs.realpathSync.native(directory),'preparation-request.json');
  const originalWrite=fs.writeFileSync;
  let writeReached=false,lifecycleCalls=0,preparationCalls=0,result;
  try {
    fs.writeFileSync=function(file,...args) {
      const returned=originalWrite.call(this,file,...args);
      if(file===request) {
        writeReached=true;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,250);
      }
      return returned;
    };
    result=await prepareOwnedRuntime({directory,startupMs:100,cleanupMs:1000,
      onLifecycle(){lifecycleCalls++;},onPreparation(){preparationCalls++;}});
  } finally {fs.writeFileSync=originalWrite;}
  console.log('Reached prelaunch deadline evidence: '+JSON.stringify({writeReached,lifecycleCalls,preparationCalls,result}));
  assert.equal(writeReached,true);assert.equal(lifecycleCalls,0);assert.equal(preparationCalls,0);
  assert.equal(result.status,'not-run');assert.equal(result.exitConfirmed,true);
  assert.equal(result.launchAuthorized,false);assert.equal(result.preparationTimedOut,true);
  assert.equal(result.launchError,'Preparation deadline expired before process launch');
  assert.equal(Object.hasOwn(result,'preparationProcess'),false);
  assert.equal(Object.hasOwn(result,'preparationClose'),false);
  for(const file of ['preparation-result.json','capability-request.json','runtime.json','child-request.json','tree-proof.json'])
    assert.equal(fs.existsSync(path.join(directory,file)),false,file+' cannot exist before process launch');
});

test('compile success without a fresh executable is refused before helper launch',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),script=path.join(directory,'compile.ps1');
  let observed=0;
  fs.writeFileSync(script,'exit 0');
  const result=await controlOwned({directory,command:process.execPath,args:[],cwd:directory,
    timeoutMs:1500,reservationToken:randomUUID(),helperScript:script,onPreparation(value) {
      assert.deepEqual(processIdentity(value.preparationProcess.pid),value.preparationProcess);
      observed++;
    }});
  assert.equal(observed,1,'The live compiler was observed before it could exit');
  assert.equal(result.launchAuthorized,false);
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true);
  assert.match(result.launchError,/ENOENT/);
});

test('one invocation prepares once; fresh attempts share immutable bytes but never authorization state',{skip:!supported,timeout:stuckCase},async()=>{
  const runtimeDirectory=scratch();let preparations=0;
  const runtime=await prepareOwnedRuntime({directory:runtimeDirectory,onPreparation(){preparations++;}});
  assert.equal(runtime.status,'prepared',JSON.stringify(runtime));
  for(const bounds of [{startupMs:99},{startupMs:60001},{cleanupMs:99},{cleanupMs:10001}]) {
    const directory=scratch();
    await assert.rejects(prepareOwnedChild({runtime,directory,command:process.execPath,args:[],cwd:directory,timeoutMs:1500,...bounds}),/startup\/cleanup bounds/);
    assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
  }
  const attempts=[];
  for(let index=0;index<2;index++) {
    const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
    const prepared=await prepareOwnedChild({runtime,directory,command:process.execPath,args:[fixture,'exit0',inventory],cwd:directory,timeoutMs:engineLimit});
    const result=await runOwnedChild({prepared,reservationToken:randomUUID()});
    assert.equal(result.status,'exited',JSON.stringify(result));assert.equal(result.exitConfirmed,true);
    assert.equal(result.exit,0);await absence(inventory);attempts.push(prepared);
    assert.equal(fs.existsSync(path.join(directory,'preparation-request.json')),false,'No later compilation/probe during reserved attempt');
    await assert.rejects(runOwnedChild({prepared,reservationToken:randomUUID()}),/already consumed/);
  }
  assert.equal(preparations,1);assert.equal(attempts[0].executable,attempts[1].executable);
  assert.notEqual(attempts[0].attemptId,attempts[1].attemptId);assert.notEqual(attempts[0].launchNonce,attempts[1].launchNonce);
  const manifest=path.join(runtimeDirectory,'runtime.json');
  fs.writeFileSync(manifest,JSON.stringify({...runtime,invocationId:randomUUID()}));
  await assert.rejects(prepareOwnedChild({runtime,directory:scratch(),command:process.execPath,args:[],cwd:runtimeDirectory,timeoutMs:1500}),/runtime descriptor changed/);
});

test('Windows capability failure/timeout stays outside reservation and cannot launch an engine',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  for(const stalled of [false,true]) {
    const clock=controlledClock(),directory=scratch(),reached=path.join(directory,'capability-stalled'),source=fs.readFileSync(path.join(here,'test-suite-child-windows.cs'),'utf8');
    fs.copyFileSync(path.join(here,'test-suite-child-windows.ps1'),path.join(directory,'test-suite-child-windows.ps1'));
    const changed=stalled?source.replace('if(request.capabilityOnly) {','if(request.capabilityOnly) { File.WriteAllText(Path.Combine(Path.GetDirectoryName(log),"capability-stalled"),"");Thread.Sleep(300000);')
      :source.replace('new UIntPtr(0x2000d)','new UIntPtr(0x200ff)');
    assert.notEqual(changed,source,'The negative control must change its intended capability path');
    fs.writeFileSync(path.join(directory,'test-suite-child-windows.cs'),changed);
    const running=prepareOwnedRuntime({directory,clock,helperScript:path.join(directory,'test-suite-child-windows.ps1')});
    if(stalled) {
      await until(()=>fs.existsSync(reached),running);
      clock.endStartup();
    }
    const result=await running;
    assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(result.launchAuthorized,false);
    assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
    assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
    assert.equal(fs.existsSync(path.join(directory,'runtime.json')),false);
    assert.equal(result.probeTimedOut,stalled);assert.equal(result.probeClose.signal,stalled?'SIGTERM':null);
    if(!stalled)assert.equal(result.probeClose.exit,1);
  }
});

test('changed prepared descriptor/environment and one-use replay refuse before helper launch',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const prepared=await prepareOwnedChild({directory,command:process.execPath,args:[fixture,'exit0',inventory],
    cwd:directory,timeoutMs:engineLimit});
  assert.equal(prepared.status,'prepared',JSON.stringify(prepared));
  assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
  await assert.rejects(runOwnedChild({prepared:{...prepared,attemptId:randomUUID()},reservationToken:randomUUID()}),/descriptor changed/);
  await assert.rejects(runOwnedChild({prepared,reservationToken:randomUUID(),env:{...process.env,IMPOWER_PREPARED_CHANGE:'changed'}}),/binding is invalid/);
  const result=await runOwnedChild({prepared,reservationToken:randomUUID()});
  assert.equal(result.status,'exited',JSON.stringify(result));
  await assert.rejects(runOwnedChild({prepared,reservationToken:randomUUID()}),/already consumed/);
  await absence(inventory);
});

test('changed prepared assembly is refused before helper launch',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch();
  const prepared=await prepareOwnedChild({directory,command:process.execPath,args:[],cwd:directory,timeoutMs:1500});
  assert.equal(prepared.status,'prepared',JSON.stringify(prepared));
  fs.appendFileSync(prepared.executable,'changed');
  await assert.rejects(runOwnedChild({prepared,reservationToken:randomUUID()}),/artifact changed/);
  assert.equal(fs.existsSync(path.join(directory,'child-request.json')),false);
});

test('prepared binding is checked again after ready and before authorization',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const prepared=await prepareOwnedChild({directory,command:process.execPath,args:[fixture,'loop',inventory],
    cwd:directory,timeoutMs:1500});
  let authorized=false;
  const result=await runOwnedChild({prepared,reservationToken:randomUUID(),onReady() {
    fs.writeFileSync(path.join(directory,'prepared.json'),JSON.stringify({...prepared,attemptId:randomUUID()}));
  },onAuthorize(){authorized=true;}});
  assert.equal(authorized,false);
  assert.equal(result.launchAuthorized,false);
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true);
  assert.match(result.coordinationError,/descriptor changed/);
  assert.equal(records(inventory).length,0);
});

test('helper independently refuses nonce after a stalled synchronous coordinator callback',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const clock=controlledClock(),stalled=path.join(directory,'coordinator-stalled'),proofFile=path.join(directory,'tree-proof.json');
  const windowsNeedle='      int remaining=(int)Math.Max(',linuxNeedle='    while b"\\n" not in authorization and';
  const helperScript=nativeHelper(directory,{
    windows:[windowsNeedle,'      while(!File.Exists(Path.Combine(cwd,"coordinator-stalled")))Thread.Sleep(20);\n      request.startupMs=(int)admission.ElapsedMilliseconds+200;\n'+windowsNeedle],
    linux:[linuxNeedle,'    while not os.path.exists(os.path.join(request["cwd"], "coordinator-stalled")):\n        time.sleep(0.02)\n    admission_deadline = time.monotonic() + 0.2\n'+linuxNeedle],
  });
  let readyCalls=0,refusedDuringStall=false;
  const result=await controlOwned({directory,command:process.execPath,args:[fixture,'loop',inventory],
    cwd:directory,timeoutMs:1500,helperScript,clock,reservationToken:randomUUID(),onReady() {
      readyCalls++;
      fs.writeFileSync(stalled,'');
      const end=Date.now()+startupLimit/2;
      while(!fs.existsSync(proofFile)&&Date.now()<end)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
      refusedDuringStall=fs.existsSync(proofFile);
      clock.endStartup();
    }});
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true);
  assert.equal(readyCalls,1,'The synchronous callback actually stalled');
  assert.equal(refusedDuringStall,true,'The helper refused by its own limit while the coordinator was stalled');
  assert.equal(result.launchAuthorized,false,'Coordinator never sends the expired nonce');
  const proof=readTreeProof(result,{close:result.launcherClose});
  assert.equal(proof.root,null);
  assert.equal(proof.tree.observation,'no-launch');
  for(const original of [result.launcher,result.helper])assert.notDeepEqual(processIdentity(original.pid),original);
  assert.equal(records(inventory).length,0);
});

test('exec refusal is explicit not-run with actual terminal ancestry',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch();
  const result=await controlOwned({directory,command:path.join(directory,'absent-executable'),args:[],
    cwd:directory,timeoutMs:engineLimit,reservationToken:randomUUID()});
  assert.equal(result.status,'not-run',JSON.stringify(result));
  assert.equal(result.exitConfirmed,true);
  assert.equal(typeof result.launchError,'string');
});

test('actual coordinator death closes both pipes and leaves independently recoverable proof',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const coordinator=spawn(process.execPath,[fixture,'coordinator-death',inventory],{stdio:['ignore','ignore','pipe'],windowsHide:true});
  let diagnostics='';
  coordinator.stderr.setEncoding('utf8');
  coordinator.stderr.on('data',chunk=>{diagnostics+=chunk;});
  const exit=await new Promise(resolve=>coordinator.once('close',resolve));
  fs.writeFileSync(path.join(directory,'coordinator-stderr.log'),diagnostics);
  assert.equal(exit,29,diagnostics);
  const expected=JSON.parse(fs.readFileSync(path.join(directory,'expected.json'),'utf8'));
  await waitForAbsence([expected.helper,expected.launcher]);
  const proof=readTreeProof(expected);
  assert.equal(proof.status,'interrupted');
  assert.equal(proof.timedOut,false);
  assert.equal(records(inventory).length,3);
  await absence(inventory);
});

test('Linux coordinator process-group death leaves the independently detached subreaper to prove exit',{skip:process.platform!=='linux',timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const coordinator=spawnDetached(process.execPath,[fixture,'coordinator-held',inventory],{stdio:['ignore','ignore','pipe']});
  const close=new Promise(resolve=>coordinator.once('close',(exit,signal)=>resolve({exit,signal})));
  let diagnostics='';coordinator.stderr.setEncoding('utf8');coordinator.stderr.on('data',chunk=>{diagnostics+=chunk;});
  const coordinatorIdentity=processIdentity(coordinator.pid);
  let expected;
  try {
    await until(()=>records(inventory).length===3&&fs.existsSync(path.join(directory,'expected.json')));
    expected=JSON.parse(fs.readFileSync(path.join(directory,'expected.json'),'utf8'));
    const stat=fs.readFileSync(`/proc/${expected.helper.pid}/stat`,'utf8');
    const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');
    assert.equal(Number(fields[2]),expected.helper.pid,'Supervisor owns a separate process group');
    assert.notEqual(expected.helper.pid,coordinator.pid);
    assert.deepEqual(processIdentity(coordinator.pid),coordinatorIdentity,'Kill only the still-owned fixture group');
    process.kill(-coordinator.pid,'SIGKILL');
    assert.deepEqual(await close,{exit:null,signal:'SIGKILL'});
    await until(()=>processIdentity(expected.helper.pid)===null&&processIdentity(expected.launcher.pid)===null);
    assert.equal(readTreeProof(expected).status,'interrupted');await absence(inventory);
  } finally {
    if(coordinator.exitCode===null&&coordinator.signalCode===null)coordinator.kill('SIGKILL');
    await close;
    if(expected)await until(()=>processIdentity(expected.helper.pid)===null);
    fs.writeFileSync(path.join(directory,'coordinator-stderr.log'),diagnostics);
  }
});

test('partially persisted authorization requires fresh proof even when no nonce was sent',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const result=await controlOwned({directory,command:process.execPath,args:[fixture,'loop',inventory],cwd:directory,
    timeoutMs:1500,reservationToken:randomUUID(),onAuthorize(expected) {
      fs.writeFileSync(path.join(directory,'may-launch.json'),JSON.stringify(expected),{flag:'wx'});
      assert.deepEqual(processIdentity(expected.helper.pid),expected.helper);
      process.kill(expected.helper.pid,'SIGKILL');
      throw new Error('Persistence failed after may-launch was written');
    }});
  assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(result.exitConfirmed,false);
  assert.equal(result.launchAuthorized,false);assert.equal(records(inventory).length,0);
  assert.equal(fs.existsSync(path.join(directory,'may-launch.json')),true);
  assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
  assert.equal(processIdentity(result.helper.pid),null);assert.equal(processIdentity(result.launcher.pid),null);
});

test('async persistence callback refusal observes rejection and never authorizes launch',{skip:!supported,timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  const result=await controlOwned({directory,command:process.execPath,args:[fixture,'loop',inventory],
    cwd:directory,timeoutMs:1500,reservationToken:randomUUID(),
    onAuthorize(){return Promise.reject(new Error('Asynchronous journal failure'));}});
  assert.equal(result.launchAuthorized,false);
  assert.equal(result.exitConfirmed,true);
  assert.match(result.coordinationError,/synchronously/);
  assert.equal(records(inventory).length,0);
});

test('helper death after authorization never substitutes for a final proof',{skip:process.platform!=='win32',timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  let helper;
  const result=await controlOwned({directory,command:process.execPath,args:[fixture,'detach',inventory],
    cwd:directory,timeoutMs:engineLimit,reservationToken:randomUUID(),onReady(value){helper=value.helper;},
    onStarted() {
      const watch=setInterval(()=>{
        if(records(inventory).length===3) {
          clearInterval(watch);
          process.kill(helper.pid,'SIGKILL');
        }
      },10);
    }});
  assert.equal(result.status,'unknown',JSON.stringify(result));
  assert.equal(result.exitConfirmed,false);
  assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
  await waitForAbsence(records(inventory));
  await absence(inventory);
});

test('Linux helper loss is unknown; fixture cleanup uses pre-pinned exact identities',{skip:process.platform!=='linux',timeout:stuckCase},async()=>{
  const directory=scratch(),inventory=path.join(directory,'pids.jsonl');
  let helper,control,controlClose,controlError='',trigger;
  const began=new Promise(resolve=>{trigger=resolve;});
  const run=controlOwned({directory,command:process.execPath,args:[fixture,'detach-held',inventory],
    cwd:directory,timeoutMs:engineLimit,reservationToken:randomUUID(),onReady(value){helper=value.helper;},onStarted(){trigger();}});
  await began;
  await until(()=>records(inventory).length===3);
  const code=[
    'import json,os,select,signal,sys,time',
    'rows=json.loads(sys.argv[1]); handles=[]',
    'def start(pid):',
    '    stat=open(f"/proc/{pid}/stat").read(); fields=stat[stat.rfind(")")+2:].split()',
    '    return open("/proc/sys/kernel/random/boot_id").read().strip()+":"+fields[19]',
    'def pin(row):',
    '    fd=os.pidfd_open(row["pid"])',
    '    try:',
    '        assert start(row["pid"])==row["start"], "fixture identity changed"',
    '        info=open(f"/proc/self/fdinfo/{fd}").read()',
    '        assert int(next(line for line in info.splitlines() if line.startswith("Pid:")).split()[1])==row["pid"], "pinned identity already exited"',
    '        signal.pidfd_send_signal(fd,0)',
    '        return fd',
    '    except BaseException:',
    '        os.close(fd); raise',
    'try:',
    '    for row in rows[:-1]: handles.append(pin(row))',
    '    helper=pin(rows[-1])',
    '    try: signal.pidfd_send_signal(helper,signal.SIGKILL)',
    '    finally: os.close(helper)',
    '    print("helper-killed",flush=True)',
    '    sys.stdin.readline()',
    'finally:',
    '    for fd in handles:',
    '        try: signal.pidfd_send_signal(fd,signal.SIGKILL)',
    '        except ProcessLookupError: pass',
    '    deadline=time.monotonic()+10',
    '    for fd in handles:',
    '        assert select.select([fd],[],[],max(0,deadline-time.monotonic()))[0], "fixture exit unconfirmed"',
    '        os.close(fd)',
  ].join('\n');
  try {
    control=spawn('python3',['-c',code,JSON.stringify([...records(inventory),helper])],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    control.stderr.setEncoding('utf8');control.stderr.on('data',chunk=>{controlError+=chunk;});
    controlClose=new Promise(resolve=>control.once('close',resolve));
    const result=await run;
    assert.equal(result.status,'unknown',JSON.stringify(result));
    assert.equal(result.exitConfirmed,false);
    assert.equal(fs.existsSync(path.join(directory,'tree-proof.json')),false);
  } finally {
    if(control){control.stdin.end('cleanup\n');assert.equal(await controlClose,0,controlError);}
  }
  await absence(inventory);
});

function compileVisibilityFixture() {
  const probeDirectory=scratch(),executable=path.join(probeDirectory,'visibility.exe');
  const source=[
    'using System; using System.IO; using System.Text; using System.Diagnostics; using System.Threading; using System.Runtime.InteropServices; using System.Web.Script.Serialization;',
    'public static class VisibilityFixture {',
    '[DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();',
    'delegate bool Visitor(IntPtr window,IntPtr argument);',
    '[DllImport("user32.dll")] static extern bool EnumWindows(Visitor visitor,IntPtr argument);',
    '[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);',
    '[DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);',
    '[StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup { public int cb; public string reserved,desktop,title; public int x,y,width,height,charsX,charsY,fill,flags; public short show,reservedSize; public IntPtr reservedBytes,input,output,error; }',
    '[StructLayout(LayoutKind.Sequential)] struct Child { public IntPtr process,thread; public int pid,tid; }',
    '[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr processSecurity,IntPtr threadSecurity,bool inherit,int flags,IntPtr environment,string cwd,ref Startup startup,out Child child);',
    '[DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);',
    '[DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);',
    '[DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process,out uint code);',
    '[DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr process,out long creation,out long exit,out long kernel,out long user);',
    '[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);',
    'public class Observation { public bool observed,exists,visible; }',
    'static Observation Observe(long wanted) { bool observed=false; EnumWindows((window,argument)=>{if(window.ToInt64()==wanted)observed=true;return true;},IntPtr.Zero); return new Observation {observed=observed,exists=IsWindow(new IntPtr(wanted)),visible=IsWindowVisible(new IntPtr(wanted))}; }',
    'public static int Main(string[] args) {',
    'var json=new JavaScriptSerializer();',
    'if(args[0]=="record") { var process=Process.GetCurrentProcess(); var temporary=args[1]+".tmp"; File.WriteAllText(temporary,json.Serialize(new {pid=process.Id,start=process.StartTime.ToUniversalTime().Ticks.ToString(),handle=GetConsoleWindow().ToInt64()})); File.Move(temporary,args[1]); Thread.Sleep(300000); return 0; }',
    'if(args[0]=="calibrate") {',
    'var startup=new Startup {cb=Marshal.SizeOf(typeof(Startup)),flags=1,show=5}; Child child;',
    'var executable=Process.GetCurrentProcess().MainModule.FileName; var quote=((char)34).ToString();',
    'var command=new StringBuilder(quote+executable+quote+" record "+quote+args[1]+quote);',
    'if(!CreateProcess(executable,command,IntPtr.Zero,IntPtr.Zero,false,16,IntPtr.Zero,null,ref startup,out child))throw new Exception("Visible control create failed: "+Marshal.GetLastWin32Error());',
    'object marker=null; Observation observation=null; uint exitCode=259;',
    'try {',
    'var deadline=Stopwatch.StartNew(); while(!File.Exists(args[1])&&deadline.ElapsedMilliseconds<60000)Thread.Sleep(25);',
    'if(!File.Exists(args[1]))throw new Exception("Visible control marker missing");',
    'var row=json.DeserializeObject(File.ReadAllText(args[1])) as System.Collections.Generic.Dictionary<string,object>;',
    'long creation,exited,kernel,user;',
    'if(Convert.ToInt32(row["pid"])!=child.pid||!GetProcessTimes(child.process,out creation,out exited,out kernel,out user)||DateTime.FromFileTimeUtc(creation).Ticks.ToString()!=Convert.ToString(row["start"])||WaitForSingleObject(child.process,0)!=258)throw new Exception("Visible control identity/execution changed");',
    'marker=row; var settle=Stopwatch.StartNew();',
    'do {',
    'if(WaitForSingleObject(child.process,0)!=258)throw new Exception("Visible control exited before observation");',
    'observation=Observe(Convert.ToInt64(row["handle"])); if(observation.exists&&observation.observed&&observation.visible)break;',
    'Thread.Sleep(25);',
    '} while(settle.ElapsedMilliseconds<2000);',
    '} finally {',
    'try {',
    'if(WaitForSingleObject(child.process,0)==258&&!TerminateProcess(child.process,0))throw new Exception("Visible control termination refused");',
    'if(WaitForSingleObject(child.process,60000)!=0||!GetExitCodeProcess(child.process,out exitCode)||exitCode==259)throw new Exception("Visible control actual exit unconfirmed");',
    '} finally {CloseHandle(child.thread);CloseHandle(child.process);}',
    '}',
    'Console.WriteLine(json.Serialize(new {marker,observation,childExitConfirmed=true,exitCode})); return 0;',
    '}',
    'Console.WriteLine(json.Serialize(Observe(long.Parse(args[1])))); return 0;',
    '} }',
  ].join('\n');
  fs.writeFileSync(path.join(probeDirectory,'visibility.cs'),source);
  const build=path.join(probeDirectory,'build.ps1');
  fs.writeFileSync(build,[
    "$ErrorActionPreference='Stop'",
    'Add-Type -Path (Join-Path $PSScriptRoot "visibility.cs") -ReferencedAssemblies "System.Web.Extensions.dll" -OutputAssembly (Join-Path $PSScriptRoot "visibility.exe") -OutputType ConsoleApplication',
  ].join('\n'));
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',build],{windowsHide:true,timeout:stuckWait});
  return {probeDirectory,executable};
}

test('Windows visibility fixture compiles without launching a console control',{skip:process.platform!=='win32',timeout:stuckCase},()=>{
  const {executable}=compileVisibilityFixture();
  assert.equal(fs.readFileSync(executable).subarray(0,2).toString('ascii'),'MZ');
});

test('Windows CI visibility observer calibrates with a retained native visible-child handle',
  {skip:process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true',timeout:stuckCase},async t=>{
  const {probeDirectory,executable}=compileVisibilityFixture();
  const markerFile=path.join(probeDirectory,'calibration-marker.json');
  const result=JSON.parse(execFileSync(executable,['calibrate',markerFile],{windowsHide:true,encoding:'utf8',timeout:stuckWait+60000}));
  fs.writeFileSync(path.join(probeDirectory,'calibration-observation.json'),JSON.stringify(result));
  console.log('Independent CI visible observer calibration: '+JSON.stringify(result));
  assert.equal(result.childExitConfirmed,true,'Retained native child handle must reach actual exit');
  const original={pid:result.marker.pid,start:result.marker.start},current=processIdentity(original.pid);
  assert.ok(current===null||current&&Number.isSafeInteger(current.pid)&&typeof current.start==='string','Inspect original calibration identity independently');
  assert.notDeepEqual(current,original,'The original calibration child has exited; numeric PID reuse is allowed');
  if(!result.observation.exists||!result.observation.observed||!result.observation.visible) {
    t.skip('Hosted desktop cannot observe the explicit visible control; visibility remains unverified');return;
  }
  assert.ok(result.marker.handle!==0);
  assert.deepEqual(result.observation,{observed:true,exists:true,visible:true});
});

test('Windows inherited hidden console survives an ordinary console grandchild; same old flags reproduce visible control',
  {skip:process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true',timeout:stuckCase},async t=>{
  const {executable}=compileVisibilityFixture();
  const observations=[];
  for(const control of [true,false]) {
    const directory=scratch(),inventory=path.join(directory,'pids.jsonl'),windows=path.join(directory,'window.json');
    const helperScript=nativeHelper(directory,engineLimitOnSignal);
    if(control) {
      const helperFile=path.join(directory,'test-suite-child-windows.cs'),helperSource=fs.readFileSync(helperFile,'utf8');
      const current='true,0x00080000,IntPtr.Zero,cwd';
      assert.ok(helperSource.includes(current),'Visibility control must replace the actual process flags');
      fs.writeFileSync(helperFile,helperSource.replace(current,'true,0x08080000,IntPtr.Zero,cwd'));
    }
    const prepared=await prepareOwnedChild({directory,command:process.execPath,
      args:[fixture,'console-grandchild',inventory,executable,windows],cwd:directory,timeoutMs:engineLimit,helperScript});
    assert.equal(prepared.status,'prepared',JSON.stringify(prepared));
    const running=runOwnedChild({prepared,reservationToken:randomUUID()});
    let observed;
    try {
      await until(()=>fs.existsSync(windows),running);
      const marker=JSON.parse(fs.readFileSync(windows,'utf8'));
      assert.deepEqual(processIdentity(marker.pid),{pid:marker.pid,start:marker.start},'Observe the actual still-live grandchild');
      const visibility=JSON.parse(execFileSync(executable,['inspect',String(marker.handle)],
        {windowsHide:true,encoding:'utf8',timeout:stuckWait}));
      observed={control,marker,...visibility};
      observations.push(observed);
      fs.writeFileSync(path.join(directory,'visibility-observation.json'),JSON.stringify(observed));
    } finally {
      reachEngineLimit(directory);
      const result=await running;
      assert.equal(result.status,'timed-out',JSON.stringify(result));
      assert.equal(result.exitConfirmed,true);
      await absence(inventory);
    }
  }
  console.log('Windows console visibility observations: '+JSON.stringify(observations));
  const [before,after]=observations;
  if(!before.exists||!before.observed||!before.visible) {
    console.log('SKIP: hosted Windows desktop could not observe the deliberately visible old-flags console control');
    t.skip('Visibility remains unverified because the positive control was not observable');return;
  }
  const hidden=value=>assert.equal(value.visible,false,'Ordinary console grandchild must inherit a hidden console');
  assert.throws(()=>hidden(before),/inherit a hidden console/,'Same hidden-console assertion is red with old flags');
  assert.ok(after.exists&&after.observed,'New hidden console must still be an observable actual window');
  hidden(after);
});
