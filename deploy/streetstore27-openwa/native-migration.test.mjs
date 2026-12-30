import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webcrypto, createHash } from 'node:crypto';
import { inspectNativeMigration, readNativeMigration } from './native-migration.mjs';
const asset = await readFile(join(dirname(fileURLToPath(import.meta.resolve('@open-wa/core'))),'transport/assets/pre_init.js'),'utf8');
// No transformation/deobfuscation of the SDK asset. Run its original producer as shipped.
function fixture(options={}) {
 const {cacheReady=true,failRead=false,asyncGetter=false,failInit=false}=options;
 const value=Object.hasOwn(options,'value')?options.value:true;
 const diagnostics=[];let reads=0,initializations=0,writes=0;
 const store={loadedUserPrefs:cacheReady?{}:null,
  init:async()=>{initializations++;if(failInit)throw Error('synthetic private error');store.loadedUserPrefs={};},
  get:key=>{assert.equal(key,'WAIsAccountLidFieldMigrated');reads++;if(failRead)throw Error('synthetic private error');return store.loadedUserPrefs===null?null:asyncGetter?Promise.resolve(value):value;},
  set:()=>{writes++;throw Error('must never write');}};
 const modules={
  WAWebUserPrefsMultiDevice:{isRegistered:()=>true},
  WAWebDbEncryptionKey:{DbEncKeyStore:{waitForFinalDbMsgEncKey:async()=>undefined}},
  WAWebUserPrefsScreenLockWorkerCompatible:{getScreenLockEnabled:()=>false},
  WAWebUserPrefsMeUser:{getMaybeMeDevicePn:()=>({user:'1000000000',server:'c.us',device:1,toString:()=> '1000000000:1@c.us'}),getMaybeMeDeviceLid:()=>({user:'1000000001',server:'lid',device:1,toString:()=> '1000000001:1@lid'}),getMaybeMeDisplayName:()=> 'Fixture'},
  WAWebUserPrefsInfoStore:{waNoiseInfo:{get:()=>({staticKeyPair:{},recoveryToken:'synthetic-opaque-fixture'})}},
  WAWebMobilePlatformPersistence:{getLastMobilePlatform:()=> 'android'},
  WAWebUserPrefsIndexedDBStorage:{userPrefsIdb:store},
  WAWebLid1X1MigrationGating:{Lid1X1MigrationUtils:{isPureLidSyncDSession:()=>false}},
 };
 const ctx={crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,ArrayBuffer,atob,btoa,URL,
  console:{log:()=>{},error:()=>{},warn:()=>{}},location:{origin:'https://web.whatsapp.com',hostname:'web.whatsapp.com',href:'https://web.whatsapp.com/'},
  localStorage:{getItem:()=>null,setItem:()=>{writes++;}},sessionStorage:{getItem:()=>null,setItem:()=>{writes++;}},
  setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{},addEventListener:()=>{},removeEventListener:()=>{},document:{addEventListener:()=>{}},
  require:name=>modules[name]||{},bridge:{bootstrap:async()=>({sessionId:'fixture',documentId:'fixture',revision:0,checkpoint:null,mode:'pair',encryption:{key:Buffer.alloc(32,7).toString('base64')}}),checkpointFailed:async(...args)=>{diagnostics.push(args.at(-1));},webSession:async()=>null,commit:async()=>{writes++;throw Error('no valid capsule in this fixture');}}};
 ctx.window=ctx;ctx.self=ctx;ctx.top=ctx;vm.createContext(ctx);
 return {ctx,diagnostics,store,modules,counts:()=>({reads,initializations,writes}),inspect:async hydrate=>JSON.parse(JSON.stringify(await vm.runInContext(`(${inspectNativeMigration.toString()})(${hydrate===true})`,ctx))),
  activate:async()=>{vm.runInContext(asset,ctx,{timeout:3000});await ctx.OpenWA_PortableSession.activate();await new Promise(resolve=>setTimeout(resolve,30));}};
}
test('pinned producer regression uses the unchanged shipped SDK asset',()=>{
 assert.equal(createHash('sha256').update(asset).digest('hex'), '26d2ba309327226308df988c6472b23c2e0ca76bdbfe6c5c006e6cee5b78cc3a');
});
for(const [name,options,state] of [
 ['true',{value:true},'migrated'],['false',{value:false},'not_migrated'],['null',{value:null},'missing'],['undefined',{value:undefined},'missing'],
 ['string',{value:'true'},'type_mismatch'],['number',{value:1},'type_mismatch'],['object',{value:{}},'type_mismatch'],['Promise',{value:true,asyncGetter:true},'async_getter'],['read failure',{failRead:true},'read_failed']]) {
 test(`producer and diagnostic distinguish ${name} without coercing the native preference`,async()=>{
  const f=fixture(options);await f.activate();
  const code=f.diagnostics.at(-1)?.code;
  if(state==='migrated')assert.notEqual(code,'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated');
  else if(state==='read_failed')assert.notEqual(code,'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated');
  else assert.equal(code,'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated');
  assert.equal((await f.inspect(false)).state,state);assert.equal(f.counts().writes,0);
 });
}
test('uninitialized native cache reproduces production label; native init removes that cause without setting a migration flag',async()=>{
 const cold=fixture({cacheReady:false});await cold.activate();assert.equal(cold.diagnostics.at(-1).code,'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated');
 const warm=fixture({cacheReady:false});assert.equal((await warm.inspect(false)).state,'cache_not_ready');assert.equal(warm.counts().initializations,0);
 assert.equal((await warm.inspect(true)).state,'migrated');await warm.activate();assert.notEqual(warm.diagnostics.at(-1)?.code,'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated');
 assert.deepEqual(warm.counts(),{reads:2,initializations:1,writes:0});
});
test('native init preserves a false or missing preference and does not manufacture readiness',async()=>{
 for(const value of [false,null]){const f=fixture({value,cacheReady:false});assert.equal((await f.inspect(true)).state,value===false?'not_migrated':'missing');assert.equal(f.counts().writes,0);}
 const f=fixture({cacheReady:false,failInit:true});assert.equal((await f.inspect(true)).state,'initialization_failed');assert.equal(f.counts().writes,0);
});
test('host projection rejects unexpected results and never returns page error details',async()=>{
 assert.deepEqual(await readNativeMigration({getTransport:()=>({getPage:()=>({evaluateScript:async()=>({state:'migrated',token:'secret',hydrated:true})})})}),{state:'migrated',hydrated:true});
 assert.deepEqual(await readNativeMigration({getTransport:()=>({getPage:()=>({evaluateScript:async()=>{throw Error('private');}})})}),{state:'read_failed'});
});
