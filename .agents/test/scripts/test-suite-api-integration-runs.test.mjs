// agent-tooling-timeout-ms: 3600000
// agent-tooling-serial: shares machine-wide Vitest reservation with sibling API integration checks
import "./fixtures/own-temp.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {validateAggregateInputs} from '../../../scripts/test-suite-aggregate.mjs';
import {admitDependencies,assertCoalescedProgress,createApiIntegrationContext,markers,terminalSummary,waitSeconds} from './fixtures/test-suite-api-integration-harness.mjs';

const dependencies=admitDependencies();
if(dependencies) {
  const {guardedTest,realPackage,publicRunner,unitBudgetSeconds}=createApiIntegrationContext(dependencies);
  if(process.env.CI==='true'||process.argv.includes('--baseline')) {
    guardedTest('baseline public named-file run cannot imply success when configuration excludes a requested file',async()=>{
      const directory=realPackage('excluded',{exclude:['src/excluded/**']},{'src/included.test.ts':'included','src/excluded/omitted.test.ts':'excluded'});
      const result=await publicRunner(directory,['run',directory,'src/included.test.ts','src/excluded/omitted.test.ts','--wait',waitSeconds]);
      assert.deepEqual(markers(directory),['included'],'Configured exclude remains in force');
      assert.match(result.stdout,/Test Files\s+1 passed/);
      assert.equal(result.close.exit,1,'Mixed selected plus omitted request must fail coverage');
      const summary=terminalSummary(result);assert.equal(summary.status,'incomplete');assert.equal(summary.exit,1);
      assert.equal(summary.notRun.length,1);assert.equal(summary.completed.length,1);
      const omitted=await publicRunner(directory,['run',directory,'src/excluded/omitted.test.ts','--wait',waitSeconds]);
      assert.equal(omitted.close.exit,75);assert.equal(terminalSummary(omitted).status,'not-run');
      assert.equal(terminalSummary(omitted).notRun.length,1);assert.deepEqual(markers(directory),['included']);
    });
    guardedTest('baseline public substring filter cannot execute an additional overlapping file',async()=>{
      const directory=realPackage('overlap',{}, {'src/short.test.ts':'requested','src/duplicate/src/short.test.ts':'overlap'});
      const result=await publicRunner(directory,['run',directory,'src/short.test.ts','--wait',waitSeconds]);
      assert.equal(result.close.exit,0);
      assert.deepEqual(markers(directory),['requested'],'Only the requested physical file may execute');
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--selection')) {
    guardedTest('direct configured globalSetup and blob reporter are refused before setup or test effects',async()=>{
      for(const kind of ['globalSetup','blob','blob-name','blob-tuple']) {
        const directory=realPackage('unsupported-'+kind,{}, {'src/one.test.ts':'one'});
        const setupMarker=path.join(directory,'.git','setup-ran');
        fs.writeFileSync(path.join(directory,'global-setup.ts'),'import fs from "node:fs";export default ()=>{fs.writeFileSync('+JSON.stringify(setupMarker)+',"ran")};');
        const blob=kind.startsWith('blob');
        const config={test:{include:['src/**/*.test.ts'],...(blob?{reporters:kind==='blob-name'?'blob':kind==='blob-tuple'?[['blob',{}]]:['blob']}:{globalSetup:['./global-setup.ts']})}};
        fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify(config)+';');
        const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
        assert.equal(result.close.exit,1);
        assert.match(result.stdout+result.stderr,blob?/configured BlobReporter/:/once-per-command globalSetup/);
        assert.deepEqual(markers(directory),[]);assert.equal(fs.existsSync(setupMarker),false);
      }
    });
    guardedTest('exact physical file preserves both configured project specifications',async()=>{
      const directory=realPackage('multi-project',{}, {'src/shared.test.ts':'shared','src/other.test.ts':'other'});
      fs.writeFileSync(path.join(directory,'vitest.workspace.ts'),'export default '+JSON.stringify(['alpha','beta'].map(name=>({test:{name,root:directory,include:['src/**/*.test.ts']}})))+';');
      const result=await publicRunner(directory,['run',directory,'src/shared.test.ts','--wait',waitSeconds]);
      assert.equal(result.close.exit,0,result.stderr);
      assert.deepEqual(markers(directory),['shared','shared']);
      const fileAttempt=result.disposition.record.attempts.find(row=>row.mode==='run-direct');
      const selection=JSON.parse(fs.readFileSync(path.join(fileAttempt.directory,'selection.json'),'utf8'));
      assert.deepEqual(selection.specifications.map(row=>row.projectName).sort(),['alpha','beta']);
      assert.ok(selection.specifications.every(row=>row.file===fs.realpathSync.native(path.join(directory,'src/shared.test.ts'))));
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--timeout')) {
    guardedTest('owned file timeout stops successors, removes prior clean coverage and keeps silent progress unchanged',async()=>{
      const fileTimeoutSeconds=await unitBudgetSeconds(5);
      const directory=realPackage('owned-timeout',{}, {'src/hang.test.ts':'hang','src/later.test.ts':'later'});
      const marker=path.join(directory,'.git','entered');
      fs.writeFileSync(path.join(directory,'src','hang.test.ts'),'import {it} from "vitest";import fs from "node:fs";it("hang",async()=>{fs.writeFileSync('+JSON.stringify(marker)+',"entered");await new Promise(()=>{})});');
      const coverageDirectory=path.join(directory,'.git','coverage');fs.mkdirSync(coverageDirectory);
      const oldCoverage=path.join(coverageDirectory,'coverage-final.json');fs.writeFileSync(oldCoverage,'old-green');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],testTimeout:0,
        coverage:{enabled:true,provider:'v8',clean:true,reporter:['json'],reportsDirectory:coverageDirectory}}})+';');
      const result=await publicRunner(directory,['run',directory,'src/hang.test.ts','src/later.test.ts','--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)],{observe:true});
      assert.equal(result.close.exit,124,result.stderr);
      const summary=terminalSummary(result);assert.equal(summary.status,'timed-out');assert.equal(summary.fileTimeoutMs,fileTimeoutSeconds*1000);
      assert.equal(summary.timedOut.length,1);assert.equal(summary.timedOut[0].mode,'run-direct');assert.ok(summary.evidence);
      assert.equal(fs.existsSync(marker),true,'The intended hanging test actually entered');
      assert.deepEqual(markers(directory),[],'Neither an unfinished hang nor the successor can claim a completed marker');
      assert.equal(fs.existsSync(oldCoverage),false);
      const owned=result.disposition.record.attempts.filter(row=>row.mode==='run-direct');
      assert.equal(owned.length,1);
      const proof=JSON.parse(fs.readFileSync(owned[0].supervision.proofFile,'utf8'));
      assert.equal(proof.timedOut,true);assert.equal(proof.tree.empty,true);
      const grouped=new Map();
      for(const row of result.observations) {
        const key=row.id+':'+row.progress.sequence;
        const values=grouped.get(key)||[];values.push(row);grouped.set(key,values);
      }
      const silent=[...grouped.values()].find(rows=>rows.at(-1).observedAt-rows[0].observedAt>=1500);
      assert.ok(silent,'Observed at least1.5seconds without a genuine progress event');
      assert.ok(silent.every(row=>row.progress.at===silent[0].progress.at),'Polls never advance the event timestamp');
    });
    guardedTest('frequent genuine task progress batches shared persistence',async()=>{
      const directory=realPackage('batched-progress',{}, {'src/tasks.test.ts':'tasks'});
      fs.writeFileSync(path.join(directory,'src','tasks.test.ts'),'import {it} from "vitest";for(let i=0;i<100;i++)it("task"+i,async()=>{await new Promise(resolve=>setTimeout(resolve,110))});');
      const result=await publicRunner(directory,['run',directory,'src/tasks.test.ts','--wait',waitSeconds]);
      assert.equal(result.close.exit,0,result.stderr);
      const owned=result.disposition.record.attempts.find(row=>row.mode==='run-direct');
      const journal=JSON.parse(fs.readFileSync(path.join(owned.directory,'attempt.json'),'utf8'));
      const nativeProgress=JSON.parse(fs.readFileSync(path.join(owned.directory,'progress.json'),'utf8'));
      assertCoalescedProgress(journal,nativeProgress);
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--budget-sensitivity')) {
    guardedTest('per-file budget interrupts a reached bounded test and forbids its successor',async()=>{
      const fileTimeoutSeconds=await unitBudgetSeconds(15);
      const directory=realPackage('budget-sensitivity',{}, {'src/first.test.ts':'first-completed','src/successor.test.ts':'successor'});
      const entered=path.join(directory,'.git','first-entered');
      fs.writeFileSync(path.join(directory,'src','first.test.ts'),'import {it} from "vitest";import fs from "node:fs";it("bounded first",async()=>{fs.writeFileSync('+JSON.stringify(entered)+',"entered");await new Promise(resolve=>setTimeout(resolve,'+(fileTimeoutSeconds*1000+20000)+'));fs.appendFileSync('+JSON.stringify(path.join(directory,'.git','markers.jsonl'))+',"first-completed\\n")});');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default {test:{include:["src/**/*.test.ts"],testTimeout:0}};');
      const result=await publicRunner(directory,['run',directory,'src/first.test.ts','src/successor.test.ts','--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)]);
      const attemptSummary=JSON.stringify(result.disposition.record.attempts.map(row=>({mode:row.mode,phase:row.phase??null,terminal:row.terminal??null,status:row.supervision?.status??null,timedOut:row.supervision?.timedOut??null})));
      assert.equal(fs.existsSync(entered),true,'The first test reached its marker; attempts='+attemptSummary);
      assert.equal(result.disposition.confirmed,true,'Actual original close and native empty-tree proof precede assertions');
      console.log('Budget sensitivity retained receipt '+path.join(directory,'.git','public-run-result.json')+'; close='+result.close.exit+'; completed='+JSON.stringify(markers(directory)));
      assert.equal(result.close.exit,124,'Per-file deadline must interrupt the bounded first test');
      assert.deepEqual(markers(directory),[],'A timed-out first test must forbid successor admission');
      const units=result.disposition.record.attempts.filter(row=>row.mode==='run-direct');assert.equal(units.length,1);
      const proof=JSON.parse(fs.readFileSync(units[0].supervision.proofFile,'utf8'));assert.equal(proof.timedOut,true);assert.equal(proof.tree.empty,true);
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--reporter-lifecycle')) {
    guardedTest('configured reporter is constructed initialized finished and closed once per command',async()=>{
      for(const mixed of [false,true]) {
        const directory=realPackage('reporter-lifecycle',{exclude:['src/excluded/**']},
          {'src/one.test.ts':'requested','src/excluded/omitted.test.ts':'must-not-run'});
        const events=path.join(directory,'.git','reporter-events.jsonl'),module=path.join(directory,'reporter.mjs');
        fs.writeFileSync(module,'import fs from "node:fs";const event=value=>fs.appendFileSync('+JSON.stringify(events)+',JSON.stringify(value)+"\\n");export default class Reporter{constructor(){event("constructor")}onInit(ctx){event("init");ctx.onClose(()=>event("close"))}onFinished(){event("finished")}}');
        fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],
          exclude:['src/excluded/**'],reporters:[module]}})+';');
        const result=await publicRunner(directory,['run',directory,'src/one.test.ts',...(mixed?['src/excluded/omitted.test.ts']:[]),'--wait',waitSeconds]);
        assert.equal(result.disposition.confirmed,true);assert.equal(result.close.exit,mixed?1:0,result.stderr);
        assert.deepEqual(markers(directory),['requested']);
        const lifecycle=fs.readFileSync(events,'utf8').trim().split('\n').map(row=>JSON.parse(row));
        console.log(JSON.stringify({reporterLifecycle:{mixed,lifecycle,receipt:path.join(directory,'.git','public-run-result.json')}}));
        assert.deepEqual(lifecycle,['constructor','init','finished','close'],'Selection must not construct an unfinished configured reporter');
      }
    });
  }
  if(process.env.CI==='true'||process.argv.includes('--aggregate')) {
    guardedTest('coverage provider refusal precedes tests and requires actual native merge capability',async()=>{
      for(const kind of ['custom','missing-merge']) {
        const directory=realPackage('provider-'+kind,{}, {'src/one.test.ts':'must-not-run'});
        const marker=path.join(directory,'.git','provider-reached'),module=path.join(directory,'provider.mjs');
        const native=path.join(dependencies,'node_modules','@vitest','coverage-v8','dist','index.js').replaceAll(path.sep,'/');
        fs.writeFileSync(module,'import fs from "node:fs";import native from '+JSON.stringify(native)+';export default {async getProvider(){const provider=await native.getProvider();fs.writeFileSync('+JSON.stringify(marker)+',"reached");provider.mergeReports=undefined;return provider;}};');
        fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({
          ...(kind==='missing-merge'?{resolve:{alias:{'@vitest/coverage-v8':module}}}:{}),
          test:{include:['src/**/*.test.ts'],coverage:{enabled:true,provider:kind==='custom'?'custom':'v8',customProviderModule:module}}})+';');
        const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds]);
        assert.equal(result.close.exit,1,result.stderr);assert.equal(result.disposition.confirmed,true);
        assert.deepEqual(markers(directory),[],'Provider admission refusal executes no requested test');
        assert.equal(result.disposition.record.attempts.length,1,'No file engine or finalizer is admitted');
        assert.equal(fs.existsSync(marker),kind==='missing-merge','The missing-method case reached the actual provider wrapper');
        assert.match(result.stdout+result.stderr,kind==='custom'?/custom providers are unsupported/:/cannot finalize combined reports/);
      }
    });
    guardedTest('clean=false preserves prior coverage while an owned file timeout remains unsuccessful',async()=>{
      const fileTimeoutSeconds=await unitBudgetSeconds(5);
      const directory=realPackage('coverage-clean-false',{}, {'src/hang.test.ts':'hang'});
      const marker=path.join(directory,'.git','entered'),reports=path.join(directory,'.git','coverage');fs.mkdirSync(reports);
      const previous=path.join(reports,'coverage-final.json');fs.writeFileSync(previous,'retained prior report');
      fs.writeFileSync(path.join(directory,'src','hang.test.ts'),'import {it} from "vitest";import fs from "node:fs";it("hang",async()=>{fs.writeFileSync('+JSON.stringify(marker)+',"entered");await new Promise(()=>{})});');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],testTimeout:0,
        coverage:{enabled:true,provider:'v8',clean:false,reporter:['json'],reportsDirectory:reports}}})+';');
      const result=await publicRunner(directory,['run',directory,'src/hang.test.ts','--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)]);
      assert.equal(result.close.exit,124,result.stderr);assert.equal(fs.existsSync(marker),true);
      assert.equal(fs.readFileSync(previous,'utf8'),'retained prior report');
      assert.equal(result.disposition.confirmed,true);
      assert.equal(result.disposition.record.attempts.some(row=>row.mode==='merge'),false);
    });
    guardedTest('owned finalizer budget includes configured reporter completion',async()=>{
      const fileTimeoutSeconds=await unitBudgetSeconds(5);
      const directory=realPackage('finalizer-timeout',{}, {'src/one.test.ts':'completed-file'});
      const marker=path.join(directory,'.git','finalizer-entered'),module=path.join(directory,'reporter.mjs');
      fs.writeFileSync(module,'import fs from "node:fs";export default class Reporter{async onFinished(){fs.writeFileSync('+JSON.stringify(marker)+',"entered");const keepAlive=setInterval(()=>{},1000);try{await new Promise(()=>{})}finally{clearInterval(keepAlive)}}}');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],reporters:['default',module]}})+';');
      const result=await publicRunner(directory,['run',directory,'src/one.test.ts','--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)]);
      assert.equal(result.close.exit,124,result.stderr);assert.deepEqual(markers(directory),['completed-file']);
      assert.equal(terminalSummary(result).status,'timed-out');
      assert.equal(fs.existsSync(marker),true,'Configured reporter entered only during the owned merge');
      const finalizer=result.disposition.record.attempts.at(-1);assert.equal(finalizer.mode,'merge');
      const proof=JSON.parse(fs.readFileSync(finalizer.supervision.proofFile,'utf8'));
      assert.equal(proof.timedOut,true);assert.equal(proof.tree.empty,true);
      assert.equal(result.disposition.confirmed,true);
    });
    guardedTest('public exact files preserve combined coverage thresholds and configured reporters',async()=>{
      const directory=realPackage('aggregate-coverage',{}, {'src/first.test.ts':'first','src/second.test.ts':'second'});
      fs.writeFileSync(path.join(directory,'src','value.ts'),'export function first(){return 1;}export function second(){return 2;}');
      for(const name of ['first','second']) {
        const file=path.join(directory,'src',name+'.test.ts');
        fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('import {it,expect}', 'import {'+name+'} from "./value";import {it,expect}')
          .replace('expect(1)', 'expect('+name+'())').replace('toBe(1)', 'toBe('+ (name==='first'?1:2) +')'));
      }
      const report=path.join(directory,'.git','ordinary-report.json');
      const config={test:{include:['src/**/*.test.ts'],reporters:['default','json'],outputFile:{json:report},
        coverage:{enabled:true,provider:'v8',include:['src/value.ts'],all:true,reporter:['json'],
          reportsDirectory:path.join(directory,'.git','coverage'),thresholds:{functions:100,lines:100,statements:100,branches:100}}}};
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify(config)+';');
      const combined=await publicRunner(directory,['run',directory,'src/first.test.ts','src/second.test.ts','--wait',waitSeconds]);
      assert.equal(combined.close.exit,0,combined.stderr);
      assert.equal(JSON.parse(fs.readFileSync(report,'utf8')).testResults.length,2,'Original configured JSON reporter receives the combined set');
      const coverageFile=path.join(directory,'.git','coverage','coverage-final.json');
      const values=()=>Object.values(JSON.parse(fs.readFileSync(coverageFile,'utf8')))[0];
      assert.deepEqual(Object.values(values().f),[1,1],'Both functions contribute to one threshold evaluation');
      const finalizer=combined.disposition.record.attempts.find(row=>row.mode==='merge');
      const nativeRequest=JSON.parse(fs.readFileSync(finalizer.file,'utf8'));
      const nativeHashes=nativeRequest.blobs.map(blob=>({file:path.join(nativeRequest.directory,blob.name),sha256:blob.sha256}));
      const validation=path.join(directory,'.git','aggregate-validation');fs.mkdirSync(validation);
      for(const kind of ['positive','missing','extra','hash','version','specification','request-hash']) {
        const attempt=path.join(validation,kind);fs.mkdirSync(attempt);
        const blobs=path.join(attempt,'blobs');fs.mkdirSync(blobs);
        const request={...structuredClone(nativeRequest),directory:blobs};
        for(const blob of request.blobs)fs.copyFileSync(path.join(nativeRequest.directory,blob.name),path.join(blobs,blob.name));
        if(kind==='missing')fs.renameSync(path.join(blobs,request.blobs[0].name),path.join(attempt,'retained-missing.json'));
        if(kind==='extra')fs.copyFileSync(path.join(blobs,request.blobs[0].name),path.join(blobs,randomUUID()+'.json'));
        if(kind==='hash')request.blobs[0].sha256='00';
        if(kind==='specification')request.blobs[0].specifications[0].projectName+='-foreign';
        if(kind==='version') {
          const artifact=path.join(blobs,request.blobs[0].name),table=JSON.parse(fs.readFileSync(artifact,'utf8'));
          table[Number(table[0][0])]='2.1.8';const bytes=JSON.stringify(table);fs.writeFileSync(artifact,bytes);
          request.blobs[0].sha256=createHash('sha256').update(bytes).digest('hex');
        }
        const requestFile=path.join(attempt,'request.json'),bytes=JSON.stringify(request);
        fs.writeFileSync(requestFile,bytes,{flag:'wx'});
        const hash=kind==='request-hash'?'00':createHash('sha256').update(bytes).digest('hex');
        if(kind==='positive')assert.equal(validateAggregateInputs(requestFile,hash,directory).expected.length,2);
        else assert.throws(()=>validateAggregateInputs(requestFile,hash,directory),
          kind==='missing'||kind==='extra'?/blob set/:kind==='version'||kind==='specification'?/version\/specification binding/:/binding changed/);
        console.log('Native blob input / pure validator sensitivity: '+kind);
      }
      for(const row of nativeHashes)assert.equal(createHash('sha256').update(fs.readFileSync(row.file)).digest('hex'),row.sha256,'Original native blob bytes retained');
      const belowThreshold=await publicRunner(directory,['run',directory,'src/first.test.ts','--wait',waitSeconds]);
      assert.equal(belowThreshold.close.exit,1);
      assert.match(belowThreshold.stdout+belowThreshold.stderr,/functions \(50%\).*threshold \(100%\)/);
      assert.equal(belowThreshold.disposition.record.outcome.status,'failed');
      assert.equal(terminalSummary(belowThreshold).status,'failed');
      assert.equal(terminalSummary(belowThreshold).unitFailures[0].mode,'merge');
      assert.equal(JSON.parse(fs.readFileSync(report,'utf8')).testResults.length,1);
      assert.deepEqual(Object.values(values().f).sort(),[0,1]);
      console.log('Combined API duration '+combined.elapsedMs+' ms; threshold-failure '+belowThreshold.elapsedMs+' ms');
    });
    guardedTest('combined coverage obeys reportOnFailure and command-level clean',async()=>{
      const directory=realPackage('coverage-failure',{}, {'src/first.test.ts':'first'});
      fs.writeFileSync(path.join(directory,'src','value.ts'),'export function value(){return 1;}');
      const file=path.join(directory,'src','first.test.ts');
      fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('import {it,expect}','import {value} from "./value";import {it,expect}')
        .replace('expect(1)','expect(value())').replace('toBe(1)','toBe(2)'));
      const reportDirectory=path.join(directory,'.git','coverage'),coverageFile=path.join(reportDirectory,'coverage-final.json');
      for(const reportOnFailure of [false,true]) {
        fs.mkdirSync(reportDirectory,{recursive:true});fs.writeFileSync(coverageFile,'old-green');
        fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],
          coverage:{enabled:true,provider:'v8',include:['src/value.ts'],all:true,clean:true,reportOnFailure,reporter:['json'],reportsDirectory:reportDirectory}}})+';');
        const result=await publicRunner(directory,['run',directory,'src/first.test.ts','--wait',waitSeconds]);
        assert.equal(result.close.exit,1,'A test failure remains failed with either reporting setting');
        assert.equal(fs.existsSync(coverageFile),reportOnFailure,'clean removes prior green output before tests; failure reporting is configured');
        if(reportOnFailure)assert.ok(Object.values(JSON.parse(fs.readFileSync(coverageFile,'utf8')))[0].f);
      }
    });
  }
  if(process.env.CI==='true') {
    guardedTest('durable timed-out file needs explicit retry and retains authenticated prior attempts',async()=>{
      const fileTimeoutSeconds=await unitBudgetSeconds(5);
      const directory=realPackage('durable-timeout-retry',{}, {'src/timeout.test.ts':'timeout'});
      const marker=path.join(directory,'.git','retry-entries'),allow=path.join(directory,'.git','allow-completion');
      fs.writeFileSync(path.join(directory,'src','timeout.test.ts'),'import {it} from "vitest";import fs from "node:fs";it("bounded retry",async()=>{fs.appendFileSync('+JSON.stringify(marker)+',"entered\\n");if(!fs.existsSync('+JSON.stringify(allow)+'))await new Promise(()=>{})});');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],testTimeout:0}})+';');
      execFileSync('git',['-C',directory,'add','src/timeout.test.ts','vitest.config.ts'],{windowsHide:true});
      const timed=await publicRunner(directory,['start',directory,'--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)]);
      assert.equal(timed.close.exit,124,timed.stderr);
      const original=timed.disposition.run,attempt=original.attempts.find(row=>row.mode==='run');
      assert.equal(attempt.status,'timed-out');assert.equal(fs.readFileSync(marker,'utf8'),'entered\n');
      const runDirectory=original.directory,proofBytes=fs.readFileSync(attempt.supervision.proofFile,'utf8');
      const noRetry=await publicRunner(directory,['resume',runDirectory,'--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)],{priorAttempts:original.attempts});
      assert.equal(noRetry.close.exit,124,'A retained timeout is terminal without explicit retry');
      assert.equal(noRetry.disposition.run.attempts.length,original.attempts.length);
      assert.equal(fs.readFileSync(marker,'utf8'),'entered\n','No implicit relaunch');
      fs.writeFileSync(allow,'allowed');
      const retried=await publicRunner(directory,['resume',runDirectory,'--retry','src/timeout.test.ts','--wait',waitSeconds,'--file-timeout',String(fileTimeoutSeconds)],{priorAttempts:noRetry.disposition.run.attempts});
      assert.equal(retried.close.exit,0,retried.stderr);
      assert.equal(retried.disposition.run.attempts.length,original.attempts.length+1);
      assert.equal(fs.readFileSync(marker,'utf8'),'entered\nentered\n');
      assert.equal(fs.readFileSync(attempt.supervision.proofFile,'utf8'),proofBytes,'Original timeout proof survives retry');
    });
    guardedTest('configured API preserves discovery excludes and exact per-attempt report identity',async()=>{
      const directory=realPackage('configured-api',{exclude:['src/excluded/**']},
        {'src/short.test.ts':'requested','src/duplicate/src/short.test.ts':'overlap','src/excluded/omitted.test.ts':'excluded'});
      const lifecycle=path.join(directory,'.git','discovery-reporter-events'),module=path.join(directory,'reporter.mjs');
      fs.writeFileSync(module,'import fs from "node:fs";const event=value=>fs.appendFileSync('+JSON.stringify(lifecycle)+',value+"\\n");export default class Reporter{constructor(){event("constructor")}onInit(ctx){event("init");ctx.onClose(()=>event("close"))}onFinished(){event("finished")}}');
      fs.writeFileSync(path.join(directory,'vitest.config.ts'),'export default '+JSON.stringify({test:{include:['src/**/*.test.ts'],
        exclude:['src/excluded/**'],reporters:[module]}})+';');
      execFileSync('git',['-C',directory,'add','vitest.config.ts','reporter.mjs'],{windowsHide:true});
      const result=await publicRunner(directory,['start',directory,'--wait',waitSeconds]);
      assert.equal(result.close.exit,0,result.stderr);
      assert.equal(fs.existsSync(lifecycle),false,'Pure discovery creates no configured reporter; durable file units use their explicit reporters');
      assert.deepEqual(markers(directory).sort(),['overlap','requested']);
      const runRoot=path.join(directory,'.git','test-suites');
      const run=JSON.parse(fs.readFileSync(path.join(runRoot,fs.readdirSync(runRoot)[0],'run.json'),'utf8'));
      const attempts=run.attempts.filter(row=>row.mode==='run');
      assert.equal(attempts.length,2);
      for(const attempt of attempts) {
        const selection=JSON.parse(fs.readFileSync(path.join(attempt.directory,'selection.json'),'utf8'));
        const report=JSON.parse(fs.readFileSync(path.join(attempt.directory,'vitest.json'),'utf8'));
        assert.equal(selection.status,'selected');
        assert.equal(selection.specifications.length,1);
        assert.equal(selection.specifications[0].file,fs.realpathSync.native(attempt.file));
        assert.equal(selection.specifications[0].projectRoot,fs.realpathSync.native(directory));
        assert.equal(report.testResults.length,1);
        assert.equal(fs.realpathSync.native(report.testResults[0].name),fs.realpathSync.native(attempt.file));
      }
      console.log('Actual configured API duration: '+result.elapsedMs+' ms');
    });
    guardedTest('configured coverage-v8 finalization survives exact runFiles selection',async()=>{
      const directory=realPackage('coverage-api',{coverage:true},{'src/coverage.test.ts':'coverage'});
      fs.writeFileSync(path.join(directory,'src','value.ts'),'export function value(){return 1;}');
      const file=path.join(directory,'src','coverage.test.ts');
      fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('import {it,expect}', 'import {value} from "./value";import {it,expect}').replace('expect(1)','expect(value())'));
      execFileSync('git',['-C',directory,'add','src/value.ts','src/coverage.test.ts'],{windowsHide:true});
      const result=await publicRunner(directory,['start',directory,'--wait',waitSeconds]);
      assert.equal(result.close.exit,0,result.stderr);
      assert.deepEqual(markers(directory),['coverage']);
      const coverage=JSON.parse(fs.readFileSync(path.join(directory,'.git','coverage','coverage-final.json'),'utf8'));
      const value=Object.entries(coverage).find(([name])=>path.basename(name)==='value.ts')?.[1];
      assert.ok(value,'Configured v8 provider must write actual production-source coverage');
      assert.ok(Object.values(value.f).some(hits=>hits>0),'The production function actually executed');
      console.log('Actual configured coverage duration: '+result.elapsedMs+' ms');
    });
  } else if(process.env.IMPOWER_REQUIRE_VITEST_INTEGRATION==='1') {
    test('required real API cases cannot be skipped',()=>assert.fail('Required configured API cases cannot be skipped outside CI'));
  } else console.log('SKIP: durable configured API/coverage cases require CI; local named-file baseline is separately explicit');
}
