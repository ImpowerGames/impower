import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {withProbeCleanupGuard,machineRoot} from '../../scripts/test-suite-process.mjs';
import {processIdentity} from '../../scripts/reviewer-slots.mjs';
import {canRetryRemoval,removeTreeEntries} from './link-safe-removal.mjs';

const sleeper=new Int32Array(new SharedArrayBuffer(4));
const guardBackoffs=[1000,2000,4000,8000,15000];

export const snapshotReviewerDirectory=(directory)=>new Set(fs.readdirSync(directory));

const fold=(value)=>process.platform==='win32'?value.toLowerCase():value;
const isInside=(parent,child)=>{const relative=path.relative(parent,child);return relative!==''&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative);};
const overlaps=(a,b)=>{const x=fold(path.resolve(a)),y=fold(path.resolve(b));return x===y||isInside(x,y)||isInside(y,x);};

function physicalPath(value) {
  const absolute=path.resolve(value);
  try{return fs.realpathSync.native(absolute);}
  catch(error){
    if(error.code!=='ENOENT')throw error;
    let present=false;
    try{fs.lstatSync(absolute);present=true;}catch(missing){if(missing.code!=='ENOENT')throw missing;}
    if(present)throw new Error(`${absolute} exists but does not resolve (${error.code})`);
    if(path.dirname(absolute)===absolute)throw error;
    return path.join(physicalPath(path.dirname(absolute)),path.basename(absolute));
  }
}

function residualEntries(target) {
  const residual=[];
  try{
    const stat=fs.lstatSync(target);
    if(!stat.isDirectory()||stat.isSymbolicLink())return residual;
    const directory=fs.opendirSync(target);
    try{for(let entry;(entry=directory.readSync())&&residual.length<25;)residual.push(entry.name);}
    finally{directory.closeSync();}
  }catch(error){if(!['ENOTDIR','ENOENT'].includes(error.code))return [`inventory unavailable: ${error.code??error.message}`];}
  return residual;
}

function reservedPaths(file) {
  let record;
  try{record=JSON.parse(fs.readFileSync(file,'utf8'));}
  catch(error){if(error.code==='ENOENT')return [];throw new Error(`Reservation entry at ${file} could not be read (${error.message}); preserve reviewer scratch`);}
  const found=[];
  const collect=(value)=>{
    if(typeof value==='string'){if(path.isAbsolute(value))found.push(value);}
    else if(value&&typeof value==='object')for(const item of Object.values(value))collect(item);
  };
  collect(record);
  if(typeof record?.run==='string'&&path.isAbsolute(record.run)){
    try{collect(JSON.parse(fs.readFileSync(path.join(record.run,'run.json'),'utf8')));}
    catch(error){if(error.code!=='ENOENT')throw new Error(`Run journal of the reservation at ${file} could not be read (${error.message}); preserve reviewer scratch`);}
  }
  return found;
}

function reservationNaming(file,directory,root) {
  for(const value of reservedPaths(file)){
    if(overlaps(value,directory)||overlaps(value,root))return value;
    let physical;
    try{physical=physicalPath(value);}
    catch(error){throw new Error(`Reservation entry at ${file} names ${value}, which could not be resolved (${error.message}); preserve reviewer scratch`);}
    if(overlaps(physical,root))return `${value} (${physical})`;
  }
  return undefined;
}

function optionalStat(file) {
  try{return fs.lstatSync(file);}
  catch(error){if(error.code!=='ENOENT')throw error;}
}

function isDirectRunDirectory(directory,name) {
  if(!name.startsWith('impower-suite-direct-'))return false;
  const runtime=optionalStat(path.join(directory,'runtime'));
  const journal=path.join(directory,'run.json'),stat=optionalStat(journal);
  if(!runtime&&!stat)return false;
  if(!runtime?.isDirectory()||(stat&&!stat.isFile()))throw new Error('unverified direct test run evidence');
  if(!stat)return true;
  try{
    const run=JSON.parse(fs.readFileSync(journal,'utf8'));
    if(run.version===2&&typeof run.directory==='string'&&fold(run.directory)===fold(directory)&&Array.isArray(run.attempts))return true;
  }catch(error){
    throw new Error(`unverified direct test run journal: ${error.code??error.message}`);
  }
  throw new Error('unverified direct test run journal');
}

function collectReviewerScratch(root,preserve,kept,targets,unreadable,workspace=true) {
  const prelaunch=new Set([...preserve].map(fold));
  const visit=(directory,top)=>{
    let names;
    try{names=fs.readdirSync(directory);}
    catch(error){unreadable.push(`${directory} (${error.code??error.message})`);return true;}
    let retained=false;
    for(const name of names){
      const target=path.join(directory,name);
      if(top&&prelaunch.has(fold(name))||kept.has(fold(target))){retained=true;continue;}
      try{
        const stat=fs.lstatSync(target);
        if(top&&stat.isFile()&&path.extname(name).toLowerCase()==='.md'){retained=true;continue;}
        if(stat.isDirectory()&&!stat.isSymbolicLink()&&!(top&&name.startsWith('.probe-cleanup-'))){
          if(isDirectRunDirectory(target,name)){retained=true;continue;}
          const firstTarget=targets.length;
          if(visit(target,false)){retained=true;continue;}
          targets.length=firstTarget;
        }
        targets.push(target);
      }catch(error){unreadable.push(`${target} (${error.code??error.message})`);retained=true;}
    }
    return retained;
  };
  return visit(root,workspace);
}

export function removeProbeCheckouts(directory,options={}) {
  return removeReviewerEntries(directory,options);
}

function removeReviewerEntries(directory,{preserve=new Set(),keep=[],reservationRoot,retryDelays=[250,1000,3000],guardDelays=guardBackoffs}={},journalCleanup=false) {
  const began=Date.now();
  if(!fs.lstatSync(directory).isDirectory())throw new Error(`Reviewer directory ${directory} is not a directory`);
  const root=fs.realpathSync.native(directory);
  const namedRoot=path.resolve(directory);
  const kept=new Set();
  for(const file of keep){
    if(journalCleanup){
      const absolute=path.resolve(file);
      const namedInside=isInside(fold(namedRoot),fold(absolute));
      if(!namedInside&&!isInside(fold(root),fold(absolute)))continue;
      const expected=namedInside?path.join(root,path.relative(namedRoot,absolute)):absolute;
      const stat=optionalStat(file);
      if(!stat)continue;
      if(!stat.isFile()||fold(fs.realpathSync.native(file))!==fold(expected))throw new Error(`Kept file ${file} is not a regular file at its recorded reviewer path; nothing was removed`);
      kept.add(fold(expected));
      continue;
    }
    const stat=fs.lstatSync(file);
    const target=fs.realpathSync.native(file);
    if(!isInside(root,target))continue;
    if(!stat.isFile())throw new Error(`Kept file ${file} is not a regular file; nothing was removed`);
    kept.add(target);
  }
  const targets=[],walked=[];
  const scratch=(target,name,top)=>{
    if(name==='node_modules'||top&&name.startsWith('.probe-cleanup-'))return true;
    const names=new Set(fs.readdirSync(target).map(entry=>entry.toLowerCase()));
    return names.has('.git')||names.has('head')&&names.has('objects')&&names.has('refs');
  };
  const unreadable=[];
  const visit=(current,top)=>{
    let names;
    try{names=fs.readdirSync(current);}catch(error){unreadable.push(`${current} (${error.code??error.message})`);return;}
    for(const name of names){
      const target=path.join(current,name);
      if(top&&preserve.has(name)||kept.has(target))continue;
      try{
        const stat=fs.lstatSync(target);
        if(stat.isSymbolicLink()){targets.push(target);continue;}
        if(!stat.isDirectory())continue;
        if(isDirectRunDirectory(target,name))continue;
        if(!scratch(target,name,top)||[...kept].some(file=>isInside(target,file))){walked.push(target);visit(target,false);continue;}
        if(!(top&&name.startsWith('.probe-cleanup-'))){
          const firstTarget=targets.length;
          if(collectReviewerScratch(target,preserve,kept,targets,unreadable,false))continue;
          targets.length=firstTarget;
        }
        targets.push(target);
      }catch(error){unreadable.push(`${target} (${error.code??error.message})`);}
    }
  };
  if(journalCleanup)collectReviewerScratch(root,preserve,kept,targets,unreadable);
  else visit(root,true);
  const counts={files:0,links:0};
  const stuck=unreadable.map(entry=>`unreadable ${entry}`);
  if(!targets.length&&!walked.length){
    if(stuck.length)throw new Error(`Probe cleanup removed nothing and could not read ${stuck.join(', ')}`);
    return {...counts,elapsedMs:Date.now()-began};
  }
  const trash=path.join(root,`.probe-cleanup-${randomUUID()}`);
  let guardAttempts=0;
  const underGuard=(action)=>{
    for(;;)try{return withProbeCleanupGuard((files)=>{
      for(const file of files){
        let named;
        try{named=reservationNaming(file,directory,root);}
        catch(error){return {skipped:true,reason:error.message};}
        if(named)return {skipped:true,reason:`Reservation entry at ${file} names ${named}, which overlaps this reviewer directory; preserve reviewer scratch`};
      }
      return action();
    },{root:reservationRoot});}
    catch(error){
      if(error.guardHeld){
        if(guardAttempts<guardDelays.length){Atomics.wait(sleeper,0,0,guardDelays[guardAttempts++]);continue;}
        const guard=path.join(reservationRoot??machineRoot,'guard.json');
        let owner;
        try{owner=JSON.parse(fs.readFileSync(guard,'utf8')).owner;}
        catch(readError){throw new Error(`${error.message}; guard owner unavailable (${readError.message}); removed ${counts.files} files and ${counts.links} links; preserve remaining reviewer scratch at ${directory}`);}
        throw new Error(`${error.message}; recorded guard owner PID ${owner?.pid??'unknown'}, start ${owner?.start??'unknown'}; removed ${counts.files} files and ${counts.links} links; preserve remaining reviewer scratch at ${directory}`);
      }
      throw error;
    }
  };
  const guardedBatch=(entries,action,{repeatAll=false}={})=>{
    let pending=entries;
    const terminal=new Set();
    for(let attempt=0;pending.length;attempt++){
      const result=underGuard(()=>{
        const failed=[];
        for(const entry of pending){try{action(entry);}catch(error){failed.push({...entry,error});}}
        return {skipped:false,failed};
      });
      if(result.skipped)return result;
      const retry=[];
      for(const failure of result.failed){
        if(canRetryRemoval(failure.error,attempt,retryDelays))retry.push(failure);
        else{terminal.add(failure.target);stuck.push(`${failure.target} (${failure.error.code??failure.error.message})`);}
      }
      if(!retry.length)break;
      pending=repeatAll?entries.filter(entry=>!terminal.has(entry.target)):retry;
      Atomics.wait(sleeper,0,0,retryDelays[attempt]);
    }
    return {skipped:false};
  };
  const skipped=(result)=>({...counts,skipped:true,reason:result.reason+(stuck.length?`; retained residue: ${stuck.join(', ')}`:''),elapsedMs:Date.now()-began});
  let trashCreated=false;
  const moved=guardedBatch(targets.map((target,index)=>({target,index})),({target,index})=>{
    if(!trashCreated){fs.mkdirSync(trash);trashCreated=true;}
    fs.renameSync(target,path.join(trash,String(index)));
  });
  if(moved.skipped)return skipped(moved);
  const pruned=guardedBatch(walked.reverse().map(target=>({target})),({target})=>{
    try{fs.rmdirSync(target);}
    catch(error){
      if(error.code==='ENOENT')return;
      if(['ENOTEMPTY','EEXIST'].includes(error.code)&&fs.readdirSync(target).length)return;
      throw error;
    }
  },{repeatAll:true});
  if(pruned.skipped)return skipped(pruned);
  if(trashCreated)removeTreeEntries(trash,{
    delays:retryDelays,
    onRemoved:(kind)=>{counts[kind]++;},
    onError:(target,error)=>{
      stuck.push(`${target} (${error.code??error.message}); residual entries ${JSON.stringify(residualEntries(target))}`);
    },
  });
  if(stuck.length)throw new Error(`Probe cleanup removed ${counts.files} files and ${counts.links} links but could not remove ${stuck.join(', ')}`);
  return {...counts,elapsedMs:Date.now()-began};
}

export function cleanupFromJournal(journal,{reservationRoot,identifyProcess=processIdentity}={}) {
  if(!path.isAbsolute(journal))throw new Error('Name the launch journal by its absolute path');
  const rows=fs.readFileSync(journal,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));
  const directories=new Map();
  rows.forEach((row,at)=>{
    if(row.event!=='launching'||row.role!=='review')return;
    if(typeof row.reviewerDirectory!=='string'||!Array.isArray(row.reviewerHad))throw new Error(`Launch ${row.index} of ${journal} recorded no reviewer directory snapshot, so what the reviewer created cannot be told; nothing was removed`);
    const later=rows.slice(at+1).filter(later=>later.index===row.index);
    const exited=later.find(item=>item.event==='exited');
    const service=later.find(item=>item.event==='execution-service');
    if(service&&(!exited||!exited.executionDrained&&!later.slice(later.indexOf(exited)+1).some(item=>item.event==='execution-drained')))throw new Error(`Launch ${row.index} has no confirmed execution drain; nothing was removed`);
    if(!exited){
      const absent=later.find(item=>item.event==='confirmed-absent'&&item.settledBy==='settle-launch');
      const coordinator=rows.find(item=>item.event==='coordinator')?.processIdentity;
      const child=later.find(item=>item.event==='identified')?.childIdentity;
      const running=later.find(item=>item.event==='running');
      const valid=value=>value&&Number.isSafeInteger(value.pid)&&value.pid>0&&typeof value.start==='string'&&value.start.length>0;
      const same=(a,b)=>valid(a)&&valid(b)&&a.pid===b.pid&&a.start===b.start;
      if(!absent||!valid(coordinator)||!valid(child)||child.pid!==running?.pid||!same(absent.childIdentity,child)||!same(absent.coordinatorIdentity,coordinator)||!Number.isFinite(Date.parse(absent.verifiedAt)))throw new Error(`The reviewer of launch ${row.index} has no exited row or verified settled identities in ${journal}; nothing was removed`);
      if(same(child,identifyProcess(child.pid))||same(coordinator,identifyProcess(coordinator.pid)))throw new Error(`Launch ${row.index} still has a running recorded identity; nothing was removed`);
    }
    const flag=Array.isArray(row.args)?row.args.findIndex(arg=>['--output-last-message','-o'].includes(arg)):-1;
    const report=flag>=0?row.args[flag+1]:undefined;
    const key=fold(path.resolve(row.reviewerDirectory));
    const entry=directories.get(key)??{directory:row.reviewerDirectory,indexes:[],preserve:new Set(row.reviewerHad),keep:[]};
    entry.indexes.push(row.index);
    entry.keep.push(...[row.report,report,row.completion,row.output,row.diagnostics].filter(file=>typeof file==='string'&&path.isAbsolute(file)));
    directories.set(key,entry);
  });
  if(!directories.size)throw new Error(`${journal} records no review launch with a reviewer directory; nothing was removed`);
  return [...directories.values()].map(({directory,indexes,preserve,keep})=>({indexes,directory,
    ...removeReviewerEntries(directory,{preserve,keep,reservationRoot},true)}));
}

if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==3)throw new Error('Usage: node .agents/scripts/reviewer-probe-cleanup.mjs <absolute-journal>');
    for(const result of cleanupFromJournal(process.argv[2]))console.log(JSON.stringify(result));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
