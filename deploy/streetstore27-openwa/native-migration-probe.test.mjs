import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { probeMigrationGetter, probeActiveBrowser, findActiveDebugPort } from './native-migration-probe.mjs';
async function read(value, { throws=false, expire=false }={}) {
  let gets=0;
  const context={ require: name => { assert.equal(name,'WAWebUserPrefsIndexedDBStorage'); return {userPrefsIdb:{get:key=>{gets++;assert.equal(key,'WAIsAccountLidFieldMigrated');if(throws)throw Error('private');return value;}}}; },
    setTimeout: expire ? callback=>setTimeout(callback,0) : setTimeout, clearTimeout };
  const result=await vm.runInNewContext(`(${probeMigrationGetter.toString()})()`,context);
  assert.equal(gets,1);
  return JSON.parse(JSON.stringify(result));
}
test('probe reads the getter once and distinguishes sync values without returning payloads',async()=>{
  for(const [value,label] of [[true,'boolean_true'],[false,'boolean_false'],[undefined,'undefined'],[null,'null'],['private','other_type'],[{token:'private'},'other_type']])
    assert.deepEqual(await read(value),{direct:label,awaited:label});
});
test('probe distinguishes direct Promise/thenable from its awaited value',async()=>{
  for(const [value,label] of [[Promise.resolve(true),'boolean_true'],[{then:resolve=>resolve(false)},'boolean_false'],[Promise.resolve(null),'null']])
    assert.deepEqual(await read(value),{direct:'promise_thenable',awaited:label});
});
test('probe handles getter, then-property, and asynchronous read failures without exception details',async()=>{
  assert.deepEqual(await read(null,{throws:true}),{direct:'read_failed',awaited:'read_failed'});
  assert.deepEqual(await read({get then(){throw Error('private');}}),{direct:'read_failed',awaited:'read_failed'});
  assert.deepEqual(await read({then:(_,reject)=>reject(Error('private'))}),{direct:'promise_thenable',awaited:'read_failed'});
});
test('probe times out an unresolved thenable without another getter call',async()=>{
  assert.deepEqual(await read({then:()=>{}},{expire:true}),{direct:'promise_thenable',awaited:'timeout'});
});
test('CLI attaches to existing browser/page, strips extra keys and only disconnects',async()=>{
  let detached=0;
  const result=await probeActiveBrowser({findPort:async()=>9222,connect:async options=>{
    assert.deepEqual(options,{browserURL:'http://127.0.0.1:9222',defaultViewport:null,protocolTimeout:5000});
    return {pages:async()=>[{url:()=> 'https://web.whatsapp.com/',evaluate:async fn=>{assert.equal(fn,probeMigrationGetter);return {direct:'null',awaited:'null',token:'private'};}}],disconnect:async()=>{detached++;}};
  }});
  assert.deepEqual(result,{direct:'null',awaited:'null'});assert.equal(detached,1);
});
test('ambiguous browser targets fail closed and detach without opening/closing pages',async()=>{
  let detached=0;
  for(const urls of [[],['https://web.whatsapp.com/','https://web.whatsapp.com/'],['https://example.com/']]) {
    await assert.rejects(probeActiveBrowser({findPort:async()=>9222,connect:async()=>({pages:async()=>urls.map(url=>({url:()=>url})),disconnect:async()=>{detached++;}})}),/PROBE_UNAVAILABLE/);
  }
  assert.equal(detached,3);
});
test('debug port discovery reads metadata only and rejects multiple main browsers',async()=>{
  const files={'/proc/12/cmdline':'/usr/lib/chromium/chromium\0--remote-debugging-port=0\0--user-data-dir=/tmp/synthetic\0','/tmp/synthetic/DevToolsActivePort':'9222\n/private-endpoint','/proc/13/cmdline':'/usr/lib/chromium/chromium\0--type=renderer\0'};
  const fs={readdir:async()=>['12','13','self'],readFile:async path=>{assert.ok(Object.hasOwn(files,path));return files[path];}};
  assert.equal(await findActiveDebugPort(fs),9222);
  files['/proc/13/cmdline']='/usr/lib/chromium/chromium\0--remote-debugging-port=9223\0';
  await assert.rejects(findActiveDebugPort(fs),/PROBE_UNAVAILABLE/);
});
