import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SessionDurability, checkpointDiagnostic } from './durability.mjs';
import { inspectCheckpoint, writeConnectionIntent } from './checkpoint-file.mjs';
import { OpenWAProvider } from './provider.mjs';
const envelope = JSON.stringify({ auth: 'synthetic-opaque-auth', data: 'synthetic-opaque-data' });
test('ready is not a saved checkpoint; only SDK durable acknowledgement changes state', () => {
 const events = new EventEmitter(), logs = [], runtime = { events, logger: { warn: (...v) => logs.push(v) } };
 const state = new SessionDurability(); let current = true; state.attach(runtime, () => current);
 assert.equal(state.status().state, 'pending');
 runtime.logger.warn('session_checkpoint_save_failed', { code:'INCOMPLETE_NATIVE_IDENTITY', phase:'unknown-private', detail:'NOT KNOWN', credentials:'never-log-this' });
 assert.equal(state.status().state, 'failed'); assert.equal(JSON.stringify(logs).includes('never-log-this'), false);
 events.emit('session.data', { data: envelope }); assert.equal(state.status().state, 'saved');
 assert.equal(state.status().recoveryProven, false);
 current = false; runtime.logger.warn('session_checkpoint_save_failed', {code:'PORTABLE_SESSION_SAVE_FAILED'});
 assert.equal(state.status().state, 'saved');
 assert.deepEqual(checkpointDiagnostic({code:'INCOMPLETE_NATIVE_IDENTITY', phase:'checkpoint-exporting-identity', detail:'migration.lidMigrated'}), {code:'INCOMPLETE_NATIVE_IDENTITY', phase:'checkpoint-exporting-identity', detail:'migration.lidMigrated'});
});
test('corrupt/missing checkpoint fences automatic restore and preserves bytes; explicit connect permits first pairing', async () => {
 const directory = await mkdtemp(join(tmpdir(),'wa-fence-')); let launches=0;
 try {
  await writeConnectionIntent(directory,true);
  const p = new OpenWAProvider({directory,expectedPhone:'+6281111111111',launch:async()=>{launches++;throw Error('unexpected');}});
  await p.restore(); assert.equal(p.errorCode,'session_checkpoint_missing');assert.equal(launches,0);
  await mkdir(join(directory,'sessions'));
  const path=join(directory,'sessions','streetstore27.data.json');await writeFile(path,'broken',{mode:0o600});
  await p.restore();assert.equal(p.errorCode,'session_checkpoint_unreadable');assert.equal(await readFile(path,'utf8'),'broken');assert.equal(launches,0);
  await writeFile(path,envelope);assert.equal(await inspectCheckpoint(directory),'present');
  await chmod(path,0o644);await assert.rejects(inspectCheckpoint(directory),/UNREADABLE/);await chmod(path,0o600);
  assert.equal((await stat(join(directory,'connect'))).mode & 0o777,0o600);
 } finally { await rm(directory,{recursive:true,force:true}); }
});
test('shutdown failures propagate as a safe failure rather than successful stop', async () => {
 const directory = await mkdtemp(join(tmpdir(),'wa-stop-'));
 try {
  const events=new EventEmitter(),runtime={events,getState:()=> 'READY'};
  const client={start:async()=>{},onMessage:()=>{},getHostNumber:async()=> '6281111111111',stop:async()=>{throw Error('private-session-payload');}};
  const p=new OpenWAProvider({directory,expectedPhone:'+6281111111111',launch:async()=>({runtime,client})});
  await p.connect();await p.starting;await assert.rejects(p.stop(),/^Error: SESSION_SHUTDOWN_FAILED$/);
  assert.equal((await p.status()).status,'failed');
 } finally { await rm(directory,{recursive:true,force:true}); }
});
test('restarting with a persisted envelope retains the expected paired identity (fixture only)',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'wa-restore-'));
 try {
  await mkdir(join(dir,'sessions'));await writeFile(join(dir,'sessions','streetstore27.data.json'),envelope,{mode:0o600});await writeConnectionIntent(dir,true);
  let restored=false,stops=0;
  const p=new OpenWAProvider({directory:dir,expectedPhone:'+6281111111111',launch:async options=>{
    restored=(await readFile(join(options.sessionDataPath,'streetstore27.data.json'),'utf8'))===envelope;
    return {runtime:{events:new EventEmitter(),getState:()=> 'READY'},client:{start:async()=>{},stop:async()=>{stops++;},onMessage:()=>{},getHostNumber:async()=> '6281111111111'}};
  }});
  await p.restore();await p.starting;assert.equal(restored,true);assert.equal((await p.status()).status,'ready');
  assert.equal(p.durabilityStatus().state,'pending');assert.equal(p.durabilityStatus().recoveryProven,false);
  await p.stop();assert.equal(stops,1);assert.equal(await readFile(join(dir,'sessions','streetstore27.data.json'),'utf8'),envelope);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('atomic connection-intent write failure preserves prior intent',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'wa-intent-'));
 try {await writeConnectionIntent(dir,false);await chmod(dir,0o500);await assert.rejects(writeConnectionIntent(dir,true));assert.equal(await readFile(join(dir,'connect'),'utf8'),'0');}
 finally{await chmod(dir,0o700);await rm(dir,{recursive:true,force:true});}
});
test('a swallowed SDK checkpoint error still makes shutdown fail, with no private diagnostics',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'wa-flush-'));
 try {
  const runtime={events:new EventEmitter(),getState:()=> 'READY',logger:{warn:()=>{}}};
  const client={start:async()=>{},onMessage:()=>{},getHostNumber:async()=> '6281111111111',stop:async()=>{runtime.logger.warn('session_checkpoint_save_failed',{code:'INCOMPLETE_NATIVE_IDENTITY',phase:'unknown',payload:'private'});}};
  const p=new OpenWAProvider({directory:dir,expectedPhone:'+6281111111111',launch:async()=>({runtime,client})});
  await p.connect();await p.starting;await assert.rejects(p.stop(),/SESSION_SHUTDOWN_FAILED/);
  assert.equal(p.durabilityStatus().state,'failed');assert.equal(JSON.stringify(p.durabilityStatus()).includes('private'),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
import { summarizeCheckpointLogs } from './checkpoint-diagnostics.mjs';
test('operator log summarizer exposes only bounded schema metadata and unknown stays unknown',()=>{
 const result=summarizeCheckpointLogs(['PRIVATE RAW AUTH',JSON.stringify({message:'session_checkpoint_save_failed',context:{code:'INCOMPLETE_NATIVE_IDENTITY',phase:'private secret',detail:'private secret',auth:'private secret'}})]);
 assert.equal(result.latest.phase,'checkpoint');assert.equal(result.latest.detail,undefined);assert.equal(JSON.stringify(result).includes('private'),false);
 assert.equal(result.unparsedLines,1);assert.equal(result.checkpointFailures,1);
});
test('stop waits for in-flight launch and reports cleanup failure safely',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'wa-start-stop-'));let launchStarted,release;
 const started=new Promise(r=>{launchStarted=r;});
 const launched=new Promise(r=>{release=r;});
 try{
  const p=new OpenWAProvider({directory:dir,expectedPhone:'+6281111111111',launch:async()=>{launchStarted();return launched;}});
  await p.connect();await started;const stopping=p.stop();
  release({runtime:{events:new EventEmitter(),getState:()=> 'READY'},client:{stop:async()=>{throw Error('private');}}});
  await assert.rejects(stopping,/SESSION_SHUTDOWN_FAILED/);assert.equal((await p.status()).status,'failed');
 }finally{await rm(dir,{recursive:true,force:true});}
});
