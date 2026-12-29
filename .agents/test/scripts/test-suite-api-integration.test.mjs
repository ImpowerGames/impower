// agent-tooling-timeout-ms: 3600000
// agent-tooling-serial: shares machine-wide Vitest reservation with sibling API integration checks
import "./fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {processIdentity} from '../../../scripts/reviewer-slots.mjs';
import {runPrivateInstaller} from './fixtures/test-suite-vitest-dependencies.mjs';
import {readReceiptDisposition} from '../../../scripts/test-suite-receipt.mjs';
import {startExecutionService} from '../../scripts/reviewer-execution.mjs';
import {requestExecution} from '../../scripts/reviewer-execution-client.mjs';
import {machineRoot,read as readReservation,acquire,supervisorPublication} from '../../../scripts/test-suite-process.mjs';
import {admitDependencies,assertCoalescedProgress,budgetSeconds,createApiIntegrationContext,createOwnershipGuard,finishFixtureCleanup,fixtureReservations,fixtureTokens,markers,retainNativeEvidence,scratch,serviceHangGuardSeconds,settleFixtureReservation,summarizeReceiptEvidence,terminalSummary,verifyLaterFixtureSlots,waitSeconds} from './fixtures/test-suite-api-integration-harness.mjs';

const waitForAck='const fs=require("node:fs");const until=Date.now()+10000;const t=setInterval(()=>{if(fs.existsSync(process.argv[1])){clearInterval(t);process.exit(0)}else if(Date.now()>until)process.exit(2)},10)';

const admissionControls=[];
admissionControls.push(test('measured progress cadence requires genuine density and the exact terminal event',()=>{
  const progress={version:1,mode:'run-direct',file:'/private/src/tasks.test.ts',sequence:104,event:'finished',at:'2026-10-10T20:15:02.159Z'};
  const measured={startedAt:'2026-10-10T20:14:09.631Z',endedAt:'2026-10-10T20:15:06.597Z',progress,progressPublications:26};
  assert.deepEqual(assertCoalescedProgress(measured,progress),{sequence:104,publications:26,elapsedMs:56966,allowance:58});
  const nominal={...measured,endedAt:'2026-10-10T20:14:20.631Z',progressPublications:12,
    progress:{...progress,at:'2026-10-10T20:14:20.159Z'}};
  assert.equal(assertCoalescedProgress(nominal,nominal.progress).allowance,12);
  const loaded29Progress={...progress,sequence:29,at:'2026-10-10T20:14:29.100Z'};
  const loaded29={startedAt:'2026-10-10T20:14:09.631Z',endedAt:'2026-10-10T20:14:29.478Z',progress:loaded29Progress,progressPublications:9};
  assert.deepEqual(assertCoalescedProgress(loaded29,loaded29Progress),{sequence:29,publications:9,elapsedMs:19847,allowance:21});
  assert.throws(()=>assertCoalescedProgress({...loaded29,progressPublications:29},loaded29Progress),/sampling cadence/);
  const loaded48Progress={...progress,sequence:48,at:'2026-10-10T20:14:23.400Z'};
  const loaded48={startedAt:'2026-10-10T20:14:09.631Z',endedAt:'2026-10-10T20:14:23.692Z',progress:loaded48Progress,progressPublications:12};
  assert.deepEqual(assertCoalescedProgress(loaded48,loaded48Progress),{sequence:48,publications:12,elapsedMs:14061,allowance:16});
  assert.throws(()=>assertCoalescedProgress({...loaded48,progressPublications:48},loaded48Progress),/sampling cadence/);
  assert.throws(()=>assertCoalescedProgress({...loaded29,progress:{...loaded29Progress,sequence:21}},{...loaded29Progress,sequence:21}),/event density/);
  assert.throws(()=>assertCoalescedProgress({...measured,progressPublications:104},progress),/sampling cadence/);
  assert.throws(()=>assertCoalescedProgress({...nominal,progressPublications:13},progress),/sampling cadence/);
  assert.throws(()=>assertCoalescedProgress({...measured,endedAt:'2026-10-10T20:15:52.631Z'},progress),/event density/);
  for(const sequence of [1,0,-1,1.5,NaN,Infinity,undefined]) {
    assert.throws(()=>assertCoalescedProgress({...measured,progress:{...progress,sequence}},progress),/multiple progress events/);
  }
  for(const value of [0,-1,1.5,NaN,Infinity,undefined]) {
    assert.throws(()=>assertCoalescedProgress({...measured,progressPublications:value},progress),/positive measured count/);
  }
  for(const times of [{startedAt:'invalid'},{endedAt:undefined},{endedAt:measured.startedAt},{endedAt:'2026-10-10T20:14:08.631Z'}]) {
    assert.throws(()=>assertCoalescedProgress({...measured,...times},progress),/timestamps/);
  }
  assert.throws(()=>assertCoalescedProgress({...measured,progress:{...progress,event:'task-update'}},progress),/terminal genuine event/);
  for(const at of ['invalid',undefined,'2026-10-10T20:14:08.631Z','2026-10-10T20:15:07.597Z']) {
    const final={...progress,at};
    assert.throws(()=>assertCoalescedProgress({...measured,progress:final},final),/timestamp belongs/);
  }
  for(const final of [undefined,{...progress,sequence:103},{...progress,at:'2026-10-10T20:15:01.159Z'},
    {...progress,file:'/private/src/other.test.ts'}]) {
    assert.throws(()=>assertCoalescedProgress(measured,final),/exact final native event/);
  }
}));
admissionControls.push(test('fixture cleanup preserves primary failures across reconciliation and evidence errors',async()=>{
  for(const boundary of ['reconcile','persist']) {
    const primary=new Error('Original fixture assertion'),secondary=new Error('Reached cleanup '+boundary);
    let persisted=false;
    const reconcile=async()=>{if(boundary==='reconcile')throw secondary;};
    const persist=failure=>{persisted=true;if(boundary==='persist')throw secondary;assert.equal(failure,secondary);};
    assert.equal(await finishFixtureCleanup(primary,reconcile,persist),false);
    assert.equal(persisted,true);assert.equal(primary.message,'Original fixture assertion');
    assert.equal(primary.cleanupError,secondary.message);
    await assert.rejects(finishFixtureCleanup(null,reconcile,persist),error=>error===secondary);
  }
}));
admissionControls.push(test('ownership guard blocks same-case unconfirmed launches and skips later independent cases naming the first failure',()=>{
  const guard=createOwnershipGuard();
  guard.begin('in-flight op');
  assert.throws(()=>guard.assertReady(),/A prior incomplete child blocks all later API launches: in-flight op/);
  guard.markUnconfirmed('Attempt authorization is unresolved');
  assert.throws(()=>guard.begin('dependent op'),/A prior incomplete child blocks all later API launches: Attempt authorization is unresolved/);
  guard.markPriorFailure('first failing case','Attempt authorization is unresolved');
  const skipped=[];
  assert.equal(guard.skipIfPriorFailure({skip:message=>skipped.push(message)}),true);
  assert.equal(skipped.length,1);
  assert.match(skipped[0],/first failing case/);
  assert.match(skipped[0],/Attempt authorization is unresolved/);
  guard.clear();
  assert.equal(guard.skipIfPriorFailure({skip:()=>assert.fail('must not skip after clear')}),false);
  assert.doesNotThrow(()=>guard.assertReady());
}));
admissionControls.push(test('a guarded case takes no clock limit, so a slow case cannot end with its child running',()=>{
  const {guardedTest}=createApiIntegrationContext(scratch());
  assert.throws(()=>guardedTest('limited case',{timeout:120000},async()=>{}),/takes no clock limit/);
}));
admissionControls.push(test('a budget keeps its floor on a usual machine and follows the measured duration on a slow one',()=>{
  assert.equal(budgetSeconds({floor:5,measuredMs:951,factor:5}),5);
  assert.equal(budgetSeconds({floor:5,measuredMs:10702,factor:5}),54);
  assert.equal(budgetSeconds({floor:45,measuredMs:7864,factor:3}),45);
  assert.equal(budgetSeconds({floor:45,measuredMs:113269,factor:3}),340);
  assert.equal(budgetSeconds({floor:45,measuredMs:603000,factor:3,ceiling:serviceHangGuardSeconds}),1800);
  for(const measuredMs of [NaN,0,-1,undefined,Infinity])assert.throws(()=>budgetSeconds({floor:5,measuredMs,factor:5}),/measured duration/);
}));
admissionControls.push(test('receipt failure summary captures pre-supervision attempts and token mismatches without throwing',()=>{
  const directory=scratch();
  const supervision=path.join(directory,'hang-supervision-test');
  fs.mkdirSync(supervision);
  const receiptFile=path.join(supervision,'receipt.json');
  fs.writeFileSync(receiptFile,JSON.stringify({
    phase:'attempt',
    reservationToken:'expected-token',
    createdAt:'2026-12-14T00:00:00.000Z',
    attempts:[
      {id:'a1',mode:'select',phase:'no-helper-yet',terminal:true,supervision:{reservationToken:'expected-token',authorizationPhase:'may-launch',helperLaunchPhase:'may-start'}},
      {id:'a2',mode:'run-direct',phase:'no-helper-yet'},
    ],
  }));
  const summary=summarizeReceiptEvidence(directory,'hang');
  assert.equal(summary.phase,'attempt');
  assert.equal(summary.reservationToken,'expected-token');
  assert.equal(summary.attempts.length,2);
  assert.equal(summary.attempts[0].hasSupervision,true);
  assert.equal(summary.attempts[0].supervisionToken,'expected-token');
  assert.equal(summary.attempts[1].mode,'run-direct');
  assert.equal(summary.attempts[1].phase,'no-helper-yet');
  assert.equal(summary.attempts[1].hasSupervision,false);
  assert.equal(summary.attempts[1].supervisionToken,null);
  assert.match(summarizeReceiptEvidence(directory,'missing').error,/No supervision directory/);
}));
admissionControls.push(test('private dependency log admission failure launches no installer',async()=>{
  const directory=scratch();
  fs.mkdirSync(path.join(directory,'install.stderr.log'));
  let launches=0;
  const result=await runPrivateInstaller({directory,args:[],launch(){launches++;throw new Error('Must not launch');}});
  assert.equal(launches,0);
  assert.match(result.logSetupError,/EEXIST/);
  assert.equal(result.pid,null);assert.equal(result.close,null);
}));

admissionControls.push(test('post-spawn identity/publication failures retain owned installer close',async()=>{
  for(const failure of ['identity','owner','result']) {
    const directory=scratch(),ack=path.join(directory,'observed.json');
    if(failure!=='identity')fs.mkdirSync(path.join(directory,`install-${failure}.json`));
    let child,original,close;
    try {
      const result=await runPrivateInstaller({directory,args:['-e',waitForAck,ack],timeoutMs:5000,
        launch(command,args,options) {
          child=spawn(command,args,{...options,windowsHide:true});
          close=new Promise(resolve=>child.once('close',(exit,signal)=>resolve({exit,signal})));
          original=processIdentity(child.pid);
          assert.ok(original&&original.start);
          fs.writeFileSync(path.join(directory,'fixture-identity.json'),JSON.stringify(original));
          return child;
        },identify(pid) {
          if(failure==='identity')throw new Error('Owned identity inspection refused');
          const identity=processIdentity(pid);
          if(failure==='result')fs.writeFileSync(ack,'observed');
          return identity;
        }});
      assert.ok(result.close,'Actual original child close must survive later failures');
      assert.deepEqual(result.close,await close);
      assert.equal(result.pid,original.pid);
      assert.notDeepEqual(processIdentity(original.pid),original,'Original identity is absent, regardless of PID reuse');
      if(failure==='identity')assert.match(result.identityError,/inspection refused/);
      else assert.ok(result.publicationErrors.some(row=>row.name===`install-${failure}.json`));
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'install-close.json'),'utf8')).close,result.close);
      assert.equal(result.compilerOrInstallDescendantExitClaim,false);
    } finally {
      if(child&&child.exitCode===null&&child.signalCode===null)child.kill();
      if(close)await close;
    }
  }
}));

admissionControls.push(test('private installer timeout retains actual owned close without a descendant claim',async()=>{
  const directory=scratch();
  const result=await runPrivateInstaller({directory,args:['-e','setTimeout(()=>{},10000)'],timeoutMs:100});
  assert.equal(result.timedOut,true);
  assert.ok(result.identity&&result.close);
  assert.equal(result.compilerOrInstallDescendantExitClaim,false);
  assert.notDeepEqual(processIdentity(result.pid),result.identity);
}));

await Promise.all(admissionControls);
const dependencies=admitDependencies();
if(dependencies) {
  const {ownershipGuard,guardedTest,realPackage,copyOwnedRunner,publicRunner,runBudgetSeconds,getOperationSequence}=createApiIntegrationContext(dependencies);
  if(process.platform==='linux'&&(process.env.CI==='true'||process.argv.includes('--preparation-refusal'))) {
    guardedTest('real Linux capability refusal confirms receipt, permits service successor and closes',async()=>{
      ownershipGuard.begin('In-flight Linux preparation refusal service');
      const directory=realPackage('linux-preparation',{}, {});
      const evidence=path.join(directory,'.git','execution');fs.mkdirSync(evidence);
      const packageRoot=path.join(directory,'packages','example');fs.mkdirSync(path.join(packageRoot,'src'),{recursive:true});
      fs.writeFileSync(path.join(packageRoot,'package.json'),'{"type":"module"}');
      fs.copyFileSync(path.join(directory,'vitest.config.ts'),path.join(packageRoot,'vitest.config.ts'));
      fs.writeFileSync(path.join(packageRoot,'src','one.test.ts'),'import {it,expect} from "vitest";import fs from "node:fs";it("successor",()=>{fs.appendFileSync('+JSON.stringify(path.join(directory,'.git','markers.jsonl'))+',"successor\\n");expect(1).toBe(1)});');
      const hashes=copyOwnedRunner(directory),helper=path.join(directory,'scripts','test-suite-child-linux.py');
      const originalHelper=fs.readFileSync(helper,'utf8'),marker=path.join(evidence,'children-refusal-reached.json');
      const prefix=`import builtins\n_original_open = builtins.open\ndef _refusal_open(location, *args, **kwargs):\n    if location == f"/proc/{os.getpid()}/task/{os.getpid()}/children" and not os.path.exists(${JSON.stringify(marker)}):\n        with _original_open(${JSON.stringify(marker)}, "w") as reached:\n            json.dump(dict(path=location, process=identity(os.getpid())), reached)\n        raise FileNotFoundError(2, "Reached service children prerequisite refusal", location)\n    return _original_open(location, *args, **kwargs)\nbuiltins.open = _refusal_open\n`;
      fs.writeFileSync(helper,prefix+originalHelper);
      const sourceEvidence=(name,original,bytes)=>{
        const file=path.join(evidence,name);fs.writeFileSync(file,bytes,{flag:'wx'});fs.chmodSync(file,0o444);
        return {file,original,sha256:createHash('sha256').update(bytes).digest('hex'),length:Buffer.byteLength(bytes)};
      };
      const retainedSources=[sourceEvidence('linux-helper-original.py.txt',helper,originalHelper),
        sourceEvidence('linux-helper-injected.py.txt',helper,prefix+originalHelper)];
      const git=args=>execFileSync('git',args,{cwd:directory,windowsHide:true,encoding:'utf8',
        env:{...process.env,GIT_AUTHOR_NAME:'fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
      git(['add','.']);git(['commit','--quiet','-m','owned Linux prerequisite refusal fixture']);
      const head=git(['rev-parse','HEAD']);assert.equal(git(['status','--porcelain']),'');
      fs.writeFileSync(path.join(evidence,'source-bindings.json'),JSON.stringify({directory,head,hashes,
        injection:{file:helper,sha256:createHash('sha256').update(prefix+originalHelper).digest('hex')}}));
      const operations=['refused','successor'].map(id=>({id,kind:'vitest',package:'packages/example',files:['src/one.test.ts'],timeoutSeconds:serviceHangGuardSeconds,waitSeconds:Number(waitSeconds)}));
      const outcomes=[];let service,primary;
      const reconcile=result=>{
        const names=fs.readdirSync(evidence).filter(name=>name.startsWith(result.id+'-supervision-'));assert.equal(names.length,1);
        const file=fs.realpathSync.native(path.join(evidence,names[0],'descriptor.json')),bytes=fs.readFileSync(file);
        const authored={file,descriptor:JSON.parse(bytes),binding:{file,sha256:createHash('sha256').update(bytes).digest('hex')}};
        const disposition=readReceiptDisposition(authored,{coordinator:result.coordinator});
        retainNativeEvidence(directory,result.id,disposition);return {authored,disposition};
      };
      try {
        service=await startExecutionService({operations,root:directory,directory:evidence,head});
        const refused=await requestExecution('refused',{env:service.environment,pollMs:100});outcomes.push(refused);
        const {authored,disposition}=reconcile(refused);
        assert.equal(refused.exit,75);assert.equal(refused.notRun,true);assert.equal(refused.containmentConfirmed,true);
        assert.equal(disposition.confirmed,true,disposition.error);assert.equal(disposition.record.phase,'preparation-refused');
        const reached=JSON.parse(fs.readFileSync(marker,'utf8'));
        assert.deepEqual(disposition.record.preparation[0].process,reached.process);
        assert.equal(disposition.record.preparation[0].close.exit,1);assert.notDeepEqual(processIdentity(reached.process.pid),reached.process);
        assert.deepEqual(markers(directory),[]);assert.equal(Object.hasOwn(disposition.record,'reservationToken'),false);
        const target=authored.descriptor.receiptFile,receiptBytes=fs.readFileSync(target),record=disposition.record;
        try {
          for(const patch of [{phase:'preparing'},{reservationToken:null},{attempts:[{id:'later-launch'}]},
            {preparation:[]},{preparation:[{...record.preparation[0],phase:'launch-may-start'}]},
            {preparation:[{...record.preparation[0],process:{...reached.process,start:'wrong'}}]},
            ...[{status:'unknown'},{platform:'win32'},{launchAuthorized:true},{exitConfirmed:false},{preparationTimedOut:true},
              {preparationClose:{exit:null,signal:'SIGTERM'}},{preparationPublicationError:'failure'},
              {root:{pid:800002,start:'possible-engine'}},{engineAuthorized:true},{authorizationPhase:'may-launch'}].map(patch=>({runtime:{...record.runtime,...patch}}))]) {
            fs.writeFileSync(target,JSON.stringify({...record,...patch}));
            assert.equal(readReceiptDisposition(authored,{coordinator:refused.coordinator}).confirmed,false,'Partial/later-launch refusal must remain unknown');
          }
        } finally {fs.writeFileSync(target,receiptBytes);}
        const control=path.join(directory,'.git','receipt-sensitivity');fs.mkdirSync(control);copyOwnedRunner(control);
        const receiptModule=path.join(control,'scripts','test-suite-receipt.mjs'),receiptSource=fs.readFileSync(receiptModule,'utf8');
        const needle='if (record.phase === "preparation-refused") {';assert.ok(receiptSource.includes(needle));
        const mutant=receiptSource.replace(needle,'if (false && record.phase === "preparation-refused") {');fs.writeFileSync(receiptModule,mutant);
        retainedSources.push(sourceEvidence('receipt-source.mjs.txt',receiptModule,receiptSource),
          sourceEvidence('receipt-mutant.mjs.txt',receiptModule,mutant));
        fs.writeFileSync(path.join(evidence,'retained-source-manifest.json'),JSON.stringify(retainedSources));
        const validator=await import(pathToFileURL(receiptModule).href),red=validator.readReceiptDisposition(authored,{coordinator:refused.coordinator});
        assert.equal(red.confirmed,false);assert.match(red.error,/Preparation admission remains unresolved/);
        assert.throws(()=>assert.equal(red.confirmed,true),/false/,'SAME native receipt assertion is RED with correction removed');
        fs.writeFileSync(path.join(evidence,'receipt-sensitivity.json'),JSON.stringify({red,sourceSha256:createHash('sha256').update(receiptSource).digest('hex'),mutantSha256:createHash('sha256').update(mutant).digest('hex')}));
        console.log('RED native receipt sensitivity: safely refused capability is unresolved with correction removed');
        const successor=await requestExecution('successor',{env:service.environment,pollMs:100});outcomes.push(successor);
        assert.equal(successor.passed,true,JSON.stringify(successor));assert.equal(reconcile(successor).disposition.confirmed,true);
        assert.deepEqual(markers(directory),['successor']);await service.close();
        console.log(JSON.stringify({nativeLinuxPreparationRefusal:refused,successor,cleanClose:true}));
      } catch(error) {primary=error;throw error;} finally {
        await finishFixtureCleanup(primary,async()=>{
          if(service)await service.close();
          const admitted=fs.readdirSync(evidence).filter(name=>/-supervision-/.test(name)).map(name=>name.split('-supervision-')[0]);
          for(const id of admitted)if(!outcomes.some(result=>result.id===id)) {
            try{const result=JSON.parse(fs.readFileSync(path.join(evidence,id+'.json'),'utf8'));if(result.id===id)outcomes.push(result);}catch{}
          }
          assert.ok(admitted.every(id=>{const result=outcomes.find(row=>row.id===id);return result&&reconcile(result).disposition.confirmed;}),'Every admitted original operation must reconcile');
          ownershipGuard.clear();
        },failure=>fs.writeFileSync(path.join(evidence,'preparation-cleanup.json'),JSON.stringify({outcomes,confirmed:ownershipGuard.current()===null,error:failure?.message})));
      }
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--preflight-refusal')) {
    guardedTest('same execution service accepts a definite version refusal then a real successor and closes cleanly',async()=>{
      ownershipGuard.begin('In-flight real preflight service control');
      const directory=realPackage('version-service',{},{}),evidence=path.join(directory,'.git','execution');
      fs.mkdirSync(evidence);
      for(const name of ['refused','successor']) {
        const packageRoot=path.join(directory,'packages',name);
        fs.mkdirSync(path.join(packageRoot,'src'),{recursive:true});
        fs.writeFileSync(path.join(packageRoot,'package.json'),'{"type":"module"}');
        fs.writeFileSync(path.join(packageRoot,'vitest.config.ts'),'export default {test:{include:["src/**/*.test.ts"]}};');
        fs.writeFileSync(path.join(packageRoot,'src','one.test.ts'),'import {it,expect} from "vitest";import fs from "node:fs";it("real service",()=>{fs.appendFileSync('+JSON.stringify(path.join(directory,'.git','markers.jsonl'))+','+JSON.stringify(name+'\n')+');expect(1).toBe(1)});');
      }
      const moduleDirectory=path.join(directory,'packages','refused','node_modules','vitest');
      fs.mkdirSync(moduleDirectory,{recursive:true});
      fs.writeFileSync(path.join(moduleDirectory,'package.json'),JSON.stringify({name:'vitest',version:'0.0.0',exports:{'./package.json':'./package.json'}}));
      const hashes=copyOwnedRunner(directory);
      const git=args=>execFileSync('git',args,{cwd:directory,windowsHide:true,encoding:'utf8',
        env:{...process.env,GIT_AUTHOR_NAME:'fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
      git(['add','.']);git(['commit','--quiet','-m','owned preflight service fixture']);
      const head=git(['rev-parse','HEAD']);assert.equal(git(['status','--porcelain']),'');
      fs.writeFileSync(path.join(evidence,'source-bindings.json'),JSON.stringify({directory,head,hashes}));
      const operations=['refused','successor'].map(id=>({id,kind:'vitest',package:'packages/'+id,files:['src/one.test.ts'],timeoutSeconds:serviceHangGuardSeconds,waitSeconds:Number(waitSeconds)}));
      let service,originalFailure;const outcomes=[];
      const reconcile=result=>{
        const names=fs.readdirSync(evidence).filter(name=>name.startsWith(result.id+'-supervision-'));
        assert.equal(names.length,1);
        const file=fs.realpathSync.native(path.join(evidence,names[0],'descriptor.json')),bytes=fs.readFileSync(file);
        const authored={file,descriptor:JSON.parse(bytes),binding:{file,sha256:createHash('sha256').update(bytes).digest('hex')}};
        const disposition=readReceiptDisposition(authored,{coordinator:result.coordinator});
        retainNativeEvidence(directory,result.id,disposition);return disposition;
      };
      try {
        service=await startExecutionService({operations,root:directory,directory:evidence,head});
        const refused=await requestExecution('refused',{env:service.environment,pollMs:100});outcomes.push(refused);
        assert.equal(refused.exit,75);assert.equal(refused.notRun,true);assert.equal(refused.containmentConfirmed,true);
        const disposition=reconcile(refused);assert.equal(disposition.confirmed,true,disposition.error);
        assert.equal(disposition.record.phase,'preflight-refused');assert.deepEqual(markers(directory),[]);
        const successor=await requestExecution('successor',{env:service.environment,pollMs:100});outcomes.push(successor);
        assert.equal(successor.passed,true,JSON.stringify(successor));assert.equal(reconcile(successor).confirmed,true);
        assert.deepEqual(markers(directory),['successor']);
        await service.close();
        console.log(JSON.stringify({realServicePreflight:refused,realServiceSuccessor:successor,cleanClose:true}));
      } catch(error) {originalFailure=error;throw error;} finally {
        if(service)try {await service.close();} catch(error) {if(!originalFailure)throw error;}
        const admitted=fs.readdirSync(evidence).filter(name=>/-supervision-/.test(name)).map(name=>name.split('-supervision-')[0]);
        for(const id of admitted)if(!outcomes.some(result=>result.id===id)) {
          try {const result=JSON.parse(fs.readFileSync(path.join(evidence,id+'.json'),'utf8'));if(result.id===id)outcomes.push(result);}catch{}
        }
        const confirmed=admitted.every(id=>{const result=outcomes.find(value=>value.id===id);if(!result)return false;try{return reconcile(result).confirmed;}catch{return false;}});
        if(confirmed)ownershipGuard.clear();
        else ownershipGuard.markUnconfirmed('Service preflight control has unresolved original disposition');
        fs.writeFileSync(path.join(evidence,'preflight-cleanup.json'),JSON.stringify({admitted,outcomes,confirmed,error:originalFailure?.message}));
      }
    });
    guardedTest('definite version preflight refusal authenticates no launch; partial or later launch state stays unknown',async()=>{
      const directory=realPackage('version-refusal',{}, {'src/one.test.ts':'one'});
      const moduleDirectory=path.join(directory,'node_modules','vitest');
      fs.mkdirSync(moduleDirectory,{recursive:true});
      fs.writeFileSync(path.join(moduleDirectory,'package.json'),JSON.stringify({name:'vitest',version:'0.0.0',exports:{'./package.json':'./package.json'}}));
      const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
      assert.equal(result.close.exit,75);assert.match(result.stderr,/2\.1\.9 or 3\.2\.6/);
      assert.deepEqual(markers(directory),[]);
      const record=result.disposition.record;
      assert.equal(record.phase,'preflight-refused');assert.deepEqual(record.preparation,[]);assert.deepEqual(record.attempts,[]);
      assert.equal(record.runtime,undefined);assert.equal(record.reservationToken,undefined);
      const target=result.authored.descriptor.receiptFile,original=fs.readFileSync(target);
      try {
        for(const patch of [{phase:'preparing'},{preparation:[{kind:'compiler',phase:'launch-may-start'}]},
          {attempts:[{id:'possibly-launched'}]},{runtime:{status:'prepared'}},{reservationToken:'later-launch'},
          ...[null,false,''].flatMap(value=>[{runtime:value},{reservationToken:value}]),
          {preflight:{launchPossible:true,reason:'not safe'}}]) {
          fs.writeFileSync(target,JSON.stringify({...record,...patch}));
          assert.equal(readReceiptDisposition(result.authored,{coordinator:result.coordinator}).confirmed,false);
        }
      } finally {fs.writeFileSync(target,original);}
      assert.equal(readReceiptDisposition(result.authored,{coordinator:result.coordinator}).confirmed,true);
      assert.equal(readReceiptDisposition(result.authored,{coordinator:{...result.coordinator,start:'wrong'}}).confirmed,false);
      assert.equal(readReceiptDisposition(result.authored,{coordinator:result.coordinator,identify:()=>result.coordinator}).confirmed,false,'Live original coordinator cannot release');
      const successor=realPackage('version-successor',{}, {'src/one.test.ts':'one'});
      const green=await publicRunner(successor,['run',successor,'src/one.test.ts','--wait',waitSeconds]);
      assert.equal(green.close.exit,0);assert.deepEqual(markers(successor),['one']);
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--progress-publication')) {
    guardedTest('permanent task-progress publication refusal remains a confirmed failed result',async()=>{
      const directory=realPackage('progress-permanent',{}, {'src/one.test.ts':'one'});
      const marker=path.join(directory,'.git','permanent-refusal-reached');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),
        'import fs from "node:fs";const rename=fs.renameSync;let reached=false;fs.renameSync=function(source,target){'+
        'if(target.endsWith("progress.json")&&JSON.parse(fs.readFileSync(source,"utf8")).event==="task-update"){'+
        'if(!reached)fs.appendFileSync('+JSON.stringify(marker)+',process.argv[2]+"\\n");reached=true;'+
        'throw Object.assign(new Error("Reached permanent progress replacement refusal"),{code:"EPERM"});}'+
        'return rename.apply(this,arguments)};export default {test:{include:["src/**/*.test.ts"]}};');
      const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
      assert.ok(fs.readFileSync(marker,'utf8').split('\n').includes('run-direct'));
      assert.equal(result.close.exit,1);assert.match(result.stdout+result.stderr,/Reached permanent progress replacement refusal/);
      assert.equal(result.disposition.confirmed,true);assert.equal(terminalSummary(result).status,'failed');
      assert.deepEqual(markers(directory),['one']);
    });
    guardedTest('genuine task progress survives one bounded Windows replacement refusal',async()=>{
      const directory=realPackage('progress-replacement',{}, {'src/one.test.ts':'one'});
      const marker=path.join(directory,'.git','progress-refusal-reached');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),
        'import fs from "node:fs";const rename=fs.renameSync;let refused=false;fs.renameSync=function(source,target){'+
        'if(!refused&&target.endsWith("progress.json")&&JSON.parse(fs.readFileSync(source,"utf8")).event==="task-update"){'+
        'refused=true;fs.appendFileSync('+JSON.stringify(marker)+',process.argv[2]+"\\n");'+
        'if(process.platform==="win32")throw Object.assign(new Error("Reached transient progress replacement refusal"),{code:"EPERM"});}'+
        'return rename.apply(this,arguments)};export default {test:{include:["src/**/*.test.ts"]}};');
      const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
      assert.ok(fs.readFileSync(marker,'utf8').split('\n').includes('run-direct'),'Actual native task-update replacement boundary reached');
      assert.equal(result.close.exit,0,result.stdout+result.stderr);
      assert.deepEqual(markers(directory),['one']);
      assert.equal(result.disposition.confirmed,true);
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--cancellation')) {
    guardedTest('in-flight authored public operation blocks a second launch until independent disposition',async()=>{
      const directory=realPackage('in-flight',{}, {'src/one.test.ts':'one'});
      const first=publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
      const admittedSequence=getOperationSequence();
      let original;
      try {
        await assert.rejects(publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]),/prior incomplete child/);
        assert.equal(getOperationSequence(),admittedSequence,'Refused successor never creates another authored descriptor or child');
      } finally {original=await first;}
      assert.equal(original.close.exit,0);assert.equal(original.disposition.confirmed,true);
      assert.equal(ownershipGuard.current(),null);
    });
    guardedTest('real outer cancellation confirms ancestry before successor; receipt read failure freezes the service',async()=>{
      const outerTimeoutSeconds=await runBudgetSeconds(process.platform==='win32'?45:20);
      ownershipGuard.begin('In-flight real reviewer cancellation controls');
      const directory=realPackage('reviewer-cancellation',{},{}),evidence=path.join(directory,'.git','execution');
      fs.mkdirSync(evidence);
      const packageRoot=path.join(directory,'packages','example'),marker=path.join(evidence,'hang-entered');
      fs.mkdirSync(path.join(packageRoot,'src'),{recursive:true});
      fs.writeFileSync(path.join(packageRoot,'package.json'),'{"type":"module"}');
      fs.writeFileSync(path.join(packageRoot,'vitest.config.ts'),'export default {test:{include:["src/**/*.test.ts"],testTimeout:0}};');
      fs.writeFileSync(path.join(packageRoot,'src','hang.test.ts'),'import {it} from "vitest";import fs from "node:fs";it("real cancellation",async()=>{fs.appendFileSync('+JSON.stringify(marker)+',"entered\\n");await new Promise(()=>{})});');
      fs.writeFileSync(path.join(packageRoot,'src','pass.test.ts'),'import {it,expect} from "vitest";it("real successor",()=>expect(1).toBe(1));');
      const hashes=copyOwnedRunner(directory);
      const git=args=>execFileSync('git',args,{cwd:directory,windowsHide:true,encoding:'utf8',
        env:{...process.env,GIT_AUTHOR_NAME:'fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
      git(['add','.']);git(['commit','--quiet','-m','owned cancellation fixture']);
      const head=git(['rev-parse','HEAD']);assert.equal(git(['status','--porcelain']),'');
      fs.writeFileSync(path.join(evidence,'source-bindings.json'),JSON.stringify({directory,head,hashes,outerTimeoutSeconds}));
      const operations=['hang','successor','fault','blocked'].map(id=>({id,kind:'vitest',package:'packages/example',
        files:[id==='successor'||id==='blocked'?'src/pass.test.ts':'src/hang.test.ts'],timeoutSeconds:id==='successor'||id==='blocked'?serviceHangGuardSeconds:outerTimeoutSeconds,waitSeconds:Number(waitSeconds)}));
      const read=fs.readFileSync;
      let service,readFaultReached=0,negative,positive,successor,authoredNegative;
      const authored=id=>{
        const names=fs.readdirSync(evidence).filter(name=>name.startsWith(id+'-supervision-'));
        assert.equal(names.length,1,'One fresh caller-authored operation descriptor');
        const file=fs.realpathSync.native(path.join(evidence,names[0],'descriptor.json')),bytes=read(file);
        return {file,descriptor:JSON.parse(bytes),binding:{file,sha256:createHash('sha256').update(bytes).digest('hex')}};
      };
      const nativeDisposition=result=>{
        const value=readReceiptDisposition(authored(result.id),{coordinator:result.coordinator});
        retainNativeEvidence(directory,result.id,value);return value;
      };
      let cleanupConfirmed=false,originalFailure;
      try {
        service=await startExecutionService({operations,root:directory,directory:evidence,head});
        positive=await requestExecution('hang',{env:service.environment,pollMs:100});
        const positiveDiagnostics=()=>JSON.stringify({operation:positive,receipt:summarizeReceiptEvidence(evidence,'hang')});
        assert.equal(positive.timedOut,true,'Expected outer timeout on hang: '+positiveDiagnostics());
        assert.equal(positive.containmentConfirmed,true,(positive.containmentError||'Unconfirmed containment')+'; '+positiveDiagnostics());
        assert.equal(fs.readFileSync(marker,'utf8'),'entered\n','The hanging Vitest test entered before the actual outer cutoff');
        const disposition=nativeDisposition(positive);assert.equal(disposition.confirmed,true,disposition.error);
        assert.notDeepEqual(processIdentity(positive.coordinator.pid),positive.coordinator);
        const owned=disposition.record.attempts.find(row=>row.mode==='run-direct');
        const proof=JSON.parse(read(owned.supervision.proofFile,'utf8'));
        assert.equal(proof.interrupted,true);assert.equal(proof.tree.empty,true);
        successor=await requestExecution('successor',{env:service.environment,pollMs:100});
        assert.equal(successor.passed,true,JSON.stringify(successor));
        assert.equal(nativeDisposition(successor).confirmed,true);
        fs.readFileSync=function(file,...args) {
          const bytes=read(file,...args);
          if(typeof file==='string'&&path.basename(file)==='receipt.json'&&path.basename(path.dirname(file)).startsWith('fault-supervision-')) {
            readFaultReached++;
            const value=JSON.parse(bytes);value.nonce='caller-read-fault';
            return typeof bytes==='string'?JSON.stringify(value):Buffer.from(JSON.stringify(value));
          }
          return bytes;
        };
        try {negative=await requestExecution('fault',{env:service.environment,pollMs:100});}
        finally {fs.readFileSync=read;}
        assert.ok(readFaultReached,'The intended production receipt-read boundary was reached');
        assert.equal(negative.timedOut,true);assert.equal(negative.containmentConfirmed,false);
        assert.match(negative.containmentError,/binding or lifecycle/);
        assert.equal(fs.readFileSync(marker,'utf8'),'entered\nentered\n','Both real cancellation markers were reached');
        authoredNegative=authored('fault');
        const untouched=readReceiptDisposition(authoredNegative,{coordinator:negative.coordinator});
        assert.equal(untouched.confirmed,true,untouched.error);cleanupConfirmed=true;
        await assert.rejects(requestExecution('blocked',{env:service.environment,pollMs:100}),/binding or lifecycle/);
        await assert.rejects(service.close(),/binding or lifecycle/);
        assert.equal(fs.existsSync(path.join(evidence,'blocked.started.json')),false);
        const receiptFile=authoredNegative.descriptor.receiptFile,bytes=read(receiptFile);
        for(const kind of ['missing','partial','coordinator','attempt-id','attempt-directory','borrowed-supervision']) {
          const saved=receiptFile+'.saved-'+kind;
          try {
            if(kind==='missing')fs.renameSync(receiptFile,saved);
            else if(kind==='partial')fs.writeFileSync(receiptFile,'{');
            else {const value=JSON.parse(bytes);
              if(kind==='coordinator')value.coordinator.start+='-changed';
              else if(kind==='attempt-id')value.attempts.at(-1).id=randomUUID();
              else if(kind==='attempt-directory')value.attempts.at(-1).directory=path.join(value.attempts.at(-1).directory,'foreign-attempt');
              else value.attempts.at(-1).supervision=structuredClone(value.attempts[0].supervision);
              fs.writeFileSync(receiptFile,JSON.stringify(value));}
            const refused=readReceiptDisposition(authoredNegative,{coordinator:negative.coordinator});
            assert.equal(refused.confirmed,false,kind);
            console.log(JSON.stringify({receiptNegative:kind,error:refused.error}));
          } finally {if(kind==='missing')fs.renameSync(saved,receiptFile);else fs.writeFileSync(receiptFile,bytes);}
        }
        assert.equal(readReceiptDisposition(authoredNegative,{coordinator:negative.coordinator}).confirmed,true);
        console.log(JSON.stringify({realCancellation:positive,realSuccessor:successor,receiptReadFault:negative,readFaultReached}));
      } catch(error) {originalFailure=error;throw error;} finally {
        fs.readFileSync=read;
        let admitted=[],outcomes=[],lastCleanupError;
        const completed=await finishFixtureCleanup(originalFailure,async()=>{
          if(service)try{await service.close();}catch(error){if(!negative&&!originalFailure)throw error;}
          admitted=fs.readdirSync(evidence).filter(name=>/-supervision-/.test(name)).map(name=>name.split('-supervision-')[0]);
          outcomes=[positive,successor,negative].filter(Boolean);
          for(const id of admitted)if(!outcomes.some(result=>result.id===id)) {
            try {const result=JSON.parse(read(path.join(evidence,id+'.json'),'utf8'));if(result.id===id)outcomes.push(result);}catch{}
          }
          const dispositions=outcomes.map(result=>nativeDisposition(result));
          cleanupConfirmed=admitted.length>0&&outcomes.length===admitted.length
            &&admitted.every(id=>outcomes.filter(result=>result.id===id).length===1)
            &&dispositions.every(result=>result.confirmed);
          assert.equal(cleanupConfirmed,true,'Every admitted fixture operation must have independently confirmed disposition before cleanup');
          if(cleanupConfirmed) {
            settleFixtureReservation(dispositions.map(value=>value.record));
            const original=dispositions.at(-1).record,attempt=original.attempts.at(-1);
            const receiptSlot={version:2,owner:original.coordinator,token:attempt.supervision.reservationToken,
              run:path.dirname(attempt.directory),attempt:attempt.id,
              ...supervisorPublication(attempt.supervision,{terminal:attempt.terminal===true})};
            for(const kind of ['missing-supervision','foreign-attempt','unknown-proof']) {
              const root=path.join(evidence,'reservation-negative-'+kind);fs.mkdirSync(root);
              const value=structuredClone(receiptSlot);
              if(kind==='missing-supervision')delete value.supervision;
              else if(kind==='foreign-attempt')value.attempt=randomUUID();
              else value.supervision.proofFile=path.join(root,'missing-proof.json');
              const file=path.join(root,'reservation.json'),bytes=JSON.stringify(value);fs.writeFileSync(file,bytes);
              const records=[structuredClone(original)];
              if(kind==='unknown-proof')records[0].attempts.at(-1).supervision.proofFile=value.supervision.proofFile;
              assert.throws(()=>settleFixtureReservation(records,root,{census:()=>[]}),/Preserve (reservation|unknown\/live reservation)/);
              assert.equal(fs.readFileSync(file,'utf8'),bytes,'Refused fixture cleanup preserves '+kind);
            }
            const root=path.join(evidence,'reservation-concurrent');fs.mkdirSync(root);
            const file=path.join(root,'reservation.json');
            verifyLaterFixtureSlots(original,receiptSlot,evidence);
            const previous=receiptSlot;
            fs.writeFileSync(file,JSON.stringify(previous));
            const unlink=fs.unlinkSync;let admittedAfterRelease=false,foreign=null;
            fs.unlinkSync=function(target,...args) {
              const result=unlink(target,...args);
              if(target===path.join(root,'guard.json')&&!admittedAfterRelease&&!fs.existsSync(file)) {
                admittedAfterRelease=true;
                foreign=acquire('foreign caller after release',{root,census:()=>[],supervised:true});
              }
              return result;
            };
            try {
              settleFixtureReservation([original],root,{census:()=>[]});
              assert.equal(admittedAfterRelease,true,'Foreign admission reached the original release boundary');
              assert.equal(readReservation(file).token,foreign.record.token,'Later foreign owner is preserved');
            }finally{fs.unlinkSync=unlink;if(foreign)foreign.release();}
          }
          const tokens=fixtureTokens(dispositions.map(result=>result.record));
          assert.equal(fixtureReservations(machineRoot).some(reservation=>tokens.has(reservation.token)),false,
            'Completed focused cancellation must settle its machine reservation before disposable evidence cleanup');
        },cleanupError=>{
          lastCleanupError=cleanupError;
          if(cleanupError)cleanupConfirmed=false;
          const receiptDiagnostics=Object.fromEntries(admitted.map(id=>[id,summarizeReceiptEvidence(evidence,id)]));
          fs.writeFileSync(path.join(evidence,'fixture-disposition.json'),JSON.stringify({cleanupConfirmed,cleanupError:cleanupError?.message,admitted,originalFailure:originalFailure?.message,outcomes,receiptDiagnostics}));
        });
        if(completed&&cleanupConfirmed)ownershipGuard.clear();
        else ownershipGuard.markUnconfirmed(positive?.containmentError||lastCleanupError?.message||originalFailure?.message||'Unconfirmed cancellation cleanup');
      }
    });
  }
  if(process.env.CI!=='true'&&process.env.IMPOWER_REQUIRE_VITEST_INTEGRATION==='1') {
    test('required real API cases cannot be skipped',()=>assert.fail('Required configured API cases cannot be skipped outside CI'));
  }
}
