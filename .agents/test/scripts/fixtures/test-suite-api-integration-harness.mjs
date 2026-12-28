import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {processIdentity} from '../../../../scripts/reviewer-slots.mjs';
import {verifyDependencies} from './test-suite-vitest-dependencies.mjs';
import {createReceiptDescriptor,awaitReceiptDisposition,readDurableDisposition} from '../../../../scripts/test-suite-receipt.mjs';
import {machineRoot,read as readReservation,acquire,recoverReservations,reservationState,same,slotFile,slotFiles} from '../../../../scripts/test-suite-process.mjs';

export function assertCoalescedProgress(journal,nativeProgress) {
  const started=Date.parse(journal?.startedAt),ended=Date.parse(journal?.endedAt);
  const elapsedMs=ended-started,sequence=journal?.progress?.sequence,publications=journal?.progressPublications;
  const allowance=Math.ceil(elapsedMs/1000)+1;
  console.log('Task progress batching '+JSON.stringify({sequence,publications,elapsedMs,allowance}));
  assert.ok(typeof journal?.startedAt==='string'&&typeof journal?.endedAt==='string'
    &&Number.isFinite(started)&&Number.isFinite(ended)&&elapsedMs>0,'Measured attempt timestamps are ordered and finite');
  assert.ok(Number.isSafeInteger(sequence)&&sequence>1,'Real native task batches exercised multiple progress events');
  assert.ok(Number.isSafeInteger(publications)&&publications>0,'Shared progress publications are a positive measured count');
  assert.ok(sequence>allowance,'Genuine event density must distinguish batching from publication on every event');
  assert.ok(publications<=allowance,'Shared progress persistence respects its sampling cadence and final flush');
  assert.ok(publications<sequence,'Shared progress persistence coalesces genuine events');
  assert.equal(journal.progress.event,'finished','The terminal genuine event is retained');
  const finished=Date.parse(journal.progress.at);
  assert.ok(typeof journal.progress.at==='string'&&Number.isFinite(finished)&&finished>=started&&finished<=ended,
    'The terminal genuine event timestamp belongs to the measured attempt');
  assert.deepEqual(journal.progress,nativeProgress,'Shared progress retains the exact final native event');
  return {sequence,publications,elapsedMs,allowance};
}

export const waitSeconds='600';
export const serviceHangGuardSeconds=1800;
const runHangGuardMs=2100000;
const reservationAcquired=/^\{"status":"acquired"\}$/m;

export function budgetSeconds({floor,measuredMs,factor,ceiling=Infinity}) {
  assert.ok(Number.isFinite(measuredMs)&&measuredMs>0,'A budget needs a measured duration');
  return Math.min(ceiling,Math.max(floor,Math.ceil(measuredMs*factor/1000)));
}

export const scratch=()=>fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'vitest-integration-control-')));
export const terminalSummary=result=>result.stdout.split(/\r?\n/).flatMap(line=>{
  try{const value=JSON.parse(line);return value.evidence&&typeof value.exit==='number'?[value]:[]}catch{return []}
}).at(-1);

export function fixtureReservations(root) {
  return slotFiles(root).flatMap(file=>{
    try {return [readReservation(file)];}
    catch(error){if(error.code==='ENOENT')return [];throw error;}
  });
}

export const fixtureTokens=records=>new Set(records.flatMap(record=>record?.attempts.map(attempt=>attempt.supervision.reservationToken)??[]));

export function settleFixtureReservation(records,root=machineRoot,options={}) {
  const tokens=fixtureTokens(records);
  const owned=[];
  for(const previous of fixtureReservations(root)) {
    assert.match(previous?.token??'',/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,'Preserve reservation whose ownership token is unavailable');
    if(!tokens.has(previous.token)) {
      assert.ok(['running','interrupted'].includes(reservationState(previous)),'Preserve unknown foreign reservation');
      continue;
    }
    const matched=records.some(record=>same(record.coordinator,previous.owner)&&record.attempts.some(attempt=>{
      const expected=attempt.supervision,actual=previous.supervision;
      return actual&&attempt.id===previous.attempt&&attempt.directory===path.join(previous.run,previous.attempt)
        &&attempt.directory===actual.directory&&expected.reservationToken===previous.token
        &&expected.launchNonce===actual.launchNonce&&expected.proofFile===actual.proofFile
        &&same(expected.launcher,actual.launcher)&&same(expected.helper,actual.helper)
        &&(expected.root===null&&actual.root===null||same(expected.root,actual.root));
    }));
    assert.ok(matched,'Preserve reservation not bound to this authenticated fixture');
    assert.equal(reservationState(previous),'interrupted','Preserve unknown/live reservation and its original proof');
    owned.push(previous);
  }
  if(!owned.length)return;
  recoverReservations({root,...options});
  for(const previous of owned) {
    const recovered=readReservation(path.join(root,'recovered-'+previous.token+'.json'));
    delete recovered.recoveredAt;
    assert.deepEqual(recovered,previous,'Ordinary recovery retains exact prior ownership evidence');
  }
  assert.ok(!fixtureReservations(root).some(record=>tokens.has(record.token)),'Fixture token remains after recovery');
}

export function verifyLaterFixtureSlots(original,receiptSlot,evidence) {
  for(const slot of [2,3]) {
    const root=path.join(evidence,'reservation-slot-'+slot);
    const peers=[];
    try {
      for(let index=1;index<slot;index++) {
        const lease=acquire('already admitted foreign writer '+index,{root,census:()=>[],supervised:true,pool:'writer'});
        peers.push({lease,bytes:fs.readFileSync(lease.file)});
      }
      const file=slotFile(root,slot),archive=path.join(root,'recovered-'+receiptSlot.token+'.json');
      const bytes=JSON.stringify(receiptSlot);
      fs.writeFileSync(file,bytes,{flag:'wx'});
      assert.equal(readReservation(file).token,receiptSlot.token,'Fixture token is present in slot '+slot);
      assert.equal(fs.existsSync(archive),false);
      settleFixtureReservation([original],root,{census:()=>[]});
      assert.equal(fs.existsSync(file),false,'Fixture cleanup must settle its reservation in slot '+slot);
      const {recoveredAt,...recovered}=readReservation(archive);
      assert.ok(Number.isFinite(Date.parse(recoveredAt)));
      assert.deepEqual(recovered,JSON.parse(bytes),'Fixture cleanup preserves the exact record from slot '+slot);
      for(const {lease,bytes} of peers)assert.deepEqual(fs.readFileSync(lease.file),bytes,'Already admitted foreign writer is preserved');
    }finally{for(const {lease} of peers)lease.release();}
  }
}

export async function finishFixtureCleanup(primary,reconcile,persist) {
  let failure;
  try {await reconcile();}catch(error){failure=error;}
  try {persist(failure);}catch(error){failure??=error;}
  if(failure) {
    if(!primary)throw failure;
    primary.cleanupError=failure.message;
    console.error('Fixture cleanup remains incomplete: '+failure.message);
  }
  return !failure;
}

export function retainNativeEvidence(directory,key,disposition) {
  if(!disposition.confirmed||!disposition.record)return;
  assert.match(key,/^[a-zA-Z0-9-]+$/);
  const destination=path.join(directory,'.git','native-evidence',key);
  if(fs.existsSync(path.join(destination,'manifest.json')))return;
  fs.mkdirSync(destination,{recursive:true});
  const manifest=[];
  const copy=(source,label)=>{
    if(!fs.existsSync(source))return;
    const stat=fs.lstatSync(source);assert.equal(stat.isFile(),true,'Evidence is an ordinary authored file');
    assert.equal(stat.isSymbolicLink(),false);assert.ok(stat.size<=8*1024*1024,'Bounded fixture evidence');
    const original=fs.realpathSync.native(source),bytes=fs.readFileSync(original),target=path.join(destination,label);
    fs.writeFileSync(target,bytes,{flag:'wx'});
    manifest.push({original,copy:label,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  };
  const record=disposition.record;
  if(record.runtime)for(const name of ['runtime.json','preparation-request.json','preparation-result.json','capability-result.json','capability-output.log'])
    copy(path.join(record.runtime.directory,name),'runtime-'+name);
  for(const attempt of record.attempts??[]) {
    for(const name of ['tree-proof.json','prepared.json','attempt.json','output.log','progress.json','vitest.json','result.json','selection.json','blob.json'])
      copy(path.join(attempt.directory,name),attempt.id+'-'+name);
  }
  const root=record.runtime&&path.dirname(record.runtime.directory);
  if(root)copy(path.join(root,'aggregate-request.json'),'aggregate-request.json');
  fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify({kind:'confirmed fixture evidence copies',manifest},null,2),{flag:'wx'});
}

export function createOwnershipGuard() {
  let state=null;
  return {
    current:()=>state,
    assertReady(message='A prior incomplete child blocks all later API launches') {
      assert.equal(state,null,state?`${message}: ${state.reason}`:message);
    },
    skipIfPriorFailure(context) {
      if(state?.kind!=='prior-failure')return false;
      context.skip(`Prior test "${state.caseName}" left unconfirmed child ownership: ${state.reason}`);
      return true;
    },
    begin(reason) {
      this.assertReady();
      state={kind:'in-flight',reason};
    },
    clear() {state=null;},
    markUnconfirmed(reason) {state={kind:'in-flight',reason};},
    markPriorFailure(caseName,reason) {state={kind:'prior-failure',caseName,reason};},
  };
}

export function summarizeReceiptEvidence(evidenceDirectory,id) {
  try {
    const names=fs.readdirSync(evidenceDirectory).filter(name=>name.startsWith(id+'-supervision-'));
    if(!names.length)return {id,error:'No supervision directory found'};
    const directory=path.join(evidenceDirectory,names[0]),receiptFile=path.join(directory,'receipt.json');
    if(!fs.existsSync(receiptFile))return {id,directory,error:'receipt.json missing'};
    const record=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
    return {
      id,
      phase:record.phase??null,
      reservationToken:record.reservationToken??null,
      createdAt:record.createdAt??null,
      outcome:record.outcome??null,
      attempts:Array.isArray(record.attempts)?record.attempts.map(attempt=>({
        id:attempt?.id??null,
        mode:attempt?.mode??null,
        phase:attempt?.phase??null,
        terminal:attempt?.terminal??null,
        hasSupervision:Boolean(attempt?.supervision),
        supervisionToken:attempt?.supervision?.reservationToken??null,
        authorizationPhase:attempt?.supervision?.authorizationPhase??null,
        helperLaunchPhase:attempt?.supervision?.helperLaunchPhase??null,
      })):null,
    };
  } catch(error) {return {id,error:error.message};}
}

export const markers=directory=>fs.existsSync(path.join(directory,'.git','markers.jsonl'))?fs.readFileSync(path.join(directory,'.git','markers.jsonl'),'utf8').trim().split('\n'):[];

export function admitDependencies() {
  const dependencies=process.env.IMPOWER_TEST_VITEST_DEPENDENCIES?path.resolve(process.env.IMPOWER_TEST_VITEST_DEPENDENCIES):undefined;
  if(!dependencies) {
    if(process.env.IMPOWER_REQUIRE_VITEST_INTEGRATION==='1') {
      test('required real API admission cannot be absent',()=>assert.fail('Required private Vitest integration admission is missing'));
    } else console.log('SKIP: real repository Vitest integration requires its separately admitted private dependency package');
    return undefined;
  }
  verifyDependencies(dependencies);
  const admittedVersion=JSON.parse(fs.readFileSync(path.join(dependencies,'package.json'),'utf8')).dependencies.vitest;
  if(process.env.IMPOWER_TEST_VITEST_VERSION)assert.equal(admittedVersion,process.env.IMPOWER_TEST_VITEST_VERSION,'Required CI leg must use its authored exact version');
  console.log('Admitted actual Vitest and coverage-v8 version: '+admittedVersion);
  return dependencies;
}

export function createApiIntegrationContext(dependencies) {
  const runner=fileURLToPath(new URL('../../../../scripts/test-suite.mjs',import.meta.url));
  const ownershipGuard=createOwnershipGuard();
  let operationSequence=0;
  function realPackage(name,{include=['src/**/*.test.ts'],exclude=[],coverage=false},files) {
    const directory=fs.mkdtempSync(path.join(dependencies,`case-${name}-`));
    console.log('Private real-Vitest scratch package: '+directory);
    execFileSync('git',['init','--quiet',directory],{windowsHide:true});
    fs.writeFileSync(path.join(directory,'package.json'),JSON.stringify({name:'private-api-case',private:true,type:'module',version:'1.0.0'}));
    fs.writeFileSync(path.join(directory,'.gitignore'),'node_modules/\n');
    const options={include,exclude};
    if(coverage)options.coverage={enabled:true,provider:'v8',reporter:['json'],reportsDirectory:path.join(directory,'.git','coverage')};
    fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:options})+';');
    for(const [file,marker] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(directory,file)),{recursive:true});
      fs.writeFileSync(path.join(directory,file),
        'import {it,expect} from "vitest";import fs from "node:fs";it("'+marker+'",()=>{fs.appendFileSync('+JSON.stringify(path.join(directory,'.git','markers.jsonl'))+','+JSON.stringify(marker+'\n')+');expect(1).toBe(1)});');
    }
    execFileSync('git',['-C',directory,'add','package.json','vitest.config.ts','.gitignore',...Object.keys(files)],{windowsHide:true});
    return directory;
  }
  function guardedTest(name,fn) {
    assert.equal(typeof fn,'function','A guarded case takes no clock limit: ending it early leaves its child running and blocks every later case');
    return test(name,async context=>{
      if(ownershipGuard.skipIfPriorFailure(context))return;
      try {await fn(context);}
      finally {
        const current=ownershipGuard.current();
        if(current?.kind==='in-flight')ownershipGuard.markPriorFailure(name,current.reason);
      }
    });
  }
  function copyOwnedRunner(directory) {
    const hashes=[];
    fs.mkdirSync(path.join(directory,'scripts'));
    for(const name of ['test-suite.mjs','test-suite-process.mjs','test-suite-identity.mjs','suite-engine.mjs','test-suite-aggregate.mjs','test-suite-child.mjs',
      'test-suite-child-windows.cs','test-suite-child-windows.ps1','test-suite-child-linux.py',
      'test-suite-receipt.mjs','reviewer-slots.mjs','detached-launch.mjs']) {
      const bytes=fs.readFileSync(path.join(path.dirname(runner),name)),target=path.join(directory,'scripts',name);
      fs.writeFileSync(target,bytes,{flag:'wx'});
      hashes.push({name,sha256:createHash('sha256').update(bytes).digest('hex')});
      assert.deepEqual(fs.readFileSync(target),bytes,'Scratch runner bytes match the source under test');
    }
    const helper=path.join(directory,'.agents','skills','drive-web-editor');
    fs.mkdirSync(helper,{recursive:true});
    fs.copyFileSync(path.join(path.dirname(runner),'..','.agents','skills','drive-web-editor','worktree-temp.mjs'),path.join(helper,'worktree-temp.mjs'));
    return hashes;
  }
  async function publicRunner(directory,argv,{observe=false,priorAttempts=[]}={}) {
    ownershipGuard.assertReady();
    if(['start','resume'].includes(argv[0]))assert.equal(process.env.CI,'true','Durable package proof is CI-only; local execution uses named public run');
    const evidence='public-run-'+(++operationSequence);
    let authored;
    if(argv[0]==='run') {
      const waitIndex=argv.indexOf('--wait'),budgetIndex=argv.indexOf('--file-timeout');
      const boundary=Math.min(...[waitIndex,budgetIndex].filter(index=>index>=0),argv.length);
      const receiptDirectory=fs.mkdtempSync(path.join(directory,'.git','supervision-'));
      const runnerRoot=path.dirname(path.dirname(runner));
      authored=createReceiptDescriptor({directory:receiptDirectory,operation:evidence,runnerRoot,
        head:execFileSync('git',['rev-parse','HEAD'],{cwd:runnerRoot,windowsHide:true,encoding:'utf8'}).trim(),
        packageRoot:directory,files:argv.slice(2,boundary),waitMs:waitIndex<0?0:Number(argv[waitIndex+1])*1000,
        fileTimeoutMs:budgetIndex<0?1800000:Number(argv[budgetIndex+1])*1000,outerTimeoutMs:runHangGuardMs});
      argv=[...argv,'--internal-receipt',authored.file];
    }
    const began=Date.now();
    ownershipGuard.begin('In-flight authored operation: '+evidence);
    let child;
    try {child=spawn(process.execPath,[runner,...argv],{windowsHide:true,stdio:['ignore','pipe','pipe']});}
    catch(error) {ownershipGuard.clear();throw error;}
    let stdout='',stderr='',launchError=null,outerCutoff=false,coordinator=null,identityError=null,admittedAt=null;
    const completion=new Promise(resolve=>{
      child.once('error',error=>{launchError=error.message;});
      child.once('close',(exit,signal)=>resolve({exit,signal}));
    });
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      stdout+=chunk;
      if(admittedAt===null&&reservationAcquired.test(stdout))admittedAt=Date.now();
    });
    child.stderr.on('data',chunk=>{stderr+=chunk;});
    try {coordinator=processIdentity(child.pid);} catch(error) {identityError=error.message;}
    const observations=[];
    const observer=observe&&authored?setInterval(()=>{
      try {
        const receipt=JSON.parse(fs.readFileSync(authored.descriptor.receiptFile,'utf8'));
        if(receipt.nonce!==authored.descriptor.nonce)return;
        const current=receipt.attempts.at(-1);
        if(current?.mode!=='run-direct')return;
        const journal=JSON.parse(fs.readFileSync(path.join(current.directory,'attempt.json'),'utf8'));
        if(journal.progress)observations.push({observedAt:Date.now(),id:current.id,progress:journal.progress});
      } catch {}
    },200):undefined;
    const timer=setTimeout(()=>{outerCutoff=true;ownershipGuard.markUnconfirmed('Outer coordinator cutoff: owned tree unconfirmed');child.kill();},runHangGuardMs);
    const close=await completion;clearTimeout(timer);clearInterval(observer);
    const sinceAdmissionMs=admittedAt===null?null:Date.now()-admittedAt;
    let disposition;
    if(authored)disposition=await awaitReceiptDisposition(authored,{coordinator});
    else {
      const runRoot=path.join(directory,'.git','test-suites');
      try {
        const names=fs.readdirSync(runRoot);
        assert.equal(names.length,1,'Fresh durable fixture has exactly one authored run');
        disposition=readDurableDisposition(path.join(runRoot,names[0]),{packageRoot:directory,coordinator,priorAttempts});
      } catch(error) {disposition={confirmed:false,error:error.message};}
    }
    if(disposition.confirmed)ownershipGuard.clear();
    else ownershipGuard.markUnconfirmed(disposition.error);
    retainNativeEvidence(directory,evidence,disposition);
    const result={argv,close,launchError,outerCutoff,coordinator,identityError,disposition,observations,sinceAdmissionMs,elapsedMs:Date.now()-began};
    fs.writeFileSync(path.join(directory,'.git',evidence+'.stdout.log'),stdout);
    fs.writeFileSync(path.join(directory,'.git',evidence+'.stderr.log'),stderr);
    fs.writeFileSync(path.join(directory,'.git',evidence+'.json'),JSON.stringify(result));
    fs.writeFileSync(path.join(directory,'.git','public-run.stdout.log'),stdout);
    fs.writeFileSync(path.join(directory,'.git','public-run.stderr.log'),stderr);
    fs.writeFileSync(path.join(directory,'.git','public-run-result.json'),JSON.stringify(result));
    assert.equal(outerCutoff,false,'An outer cutoff is incomplete ownership evidence, never a real-API pass');
    assert.equal(launchError,null);
    assert.equal(disposition.confirmed,true,'Independent owned disposition is required before another fixture: '+disposition.error);
    assert.equal(close.signal,null);
    return {...result,stdout,stderr,authored};
  }
  let pace;
  const machinePace=()=>pace??=(async()=>{
    const directory=realPackage('machine-pace',{coverage:true},{'src/pace.test.ts':'pace'});
    const result=await publicRunner(directory,['run',directory,'src/pace.test.ts','--wait',waitSeconds]);
    assert.equal(result.close.exit,0,result.stderr);
    const unitMs=Math.max(...result.disposition.record.attempts.map(({supervision})=>Date.parse(supervision.finishedAt)-Date.parse(supervision.startedAt)));
    const measured={unitMs,runMs:result.sinceAdmissionMs};
    console.log('Machine pace '+JSON.stringify(measured));
    return measured;
  })();
  const unitBudgetSeconds=async floor=>budgetSeconds({floor,measuredMs:(await machinePace()).unitMs,factor:5});
  const runBudgetSeconds=async floor=>budgetSeconds({floor,measuredMs:(await machinePace()).runMs,factor:3,ceiling:serviceHangGuardSeconds});
  return {
    dependencies,
    runner,
    ownershipGuard,
    guardedTest,
    realPackage,
    copyOwnedRunner,
    publicRunner,
    unitBudgetSeconds,
    runBudgetSeconds,
    getOperationSequence:()=>operationSequence,
  };
}
