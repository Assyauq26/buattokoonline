// Exercise pinned SDK host storage/bridge with synthetic opaque envelopes, no browser/WhatsApp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, rm, mkdtemp, chmod } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
const entry=fileURLToPath(import.meta.resolve('@open-wa/core'));
const instrumented=join(dirname(entry),'durability-test-'+randomUUID()+'.mjs');
assert.equal(JSON.parse(await readFile(join(dirname(entry),'..','package.json'),'utf8')).version,'5.15.2');
const source=await readFile(entry,'utf8');
assert.match(source,/function acquirePortableSessionFile\(/);
assert.match(source,/var PortableSessionController = class/);
// Export otherwise private host classes in a separate temporary test module. Never modify installed code.
await writeFile(instrumented,source+'\nexport { acquirePortableSessionFile, PortableSessionController };\n',{mode:0o600});
let sdk;
try { sdk=await import(pathToFileURL(instrumented)); } finally { await rm(instrumented,{force:true}); }
const payload=JSON.stringify({auth:'synthetic-sealed-auth',data:'synthetic-sealed-data'});
test('actual pinned SDK atomic storage rejects incomplete replacement, write failure and corruption',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'wa-sdk-')),file=join(dir,'fixture.data.json');
 const lease=await sdk.acquirePortableSessionFile(file);
 try {
  await lease.write(payload);assert.equal(await lease.read(),payload);
  await assert.rejects(lease.write(JSON.stringify({auth:'incomplete'})));assert.equal(await readFile(file,'utf8'),payload);
  await chmod(dir,0o500);
  await assert.rejects(lease.write(JSON.stringify({auth:'other',data:'other'})));assert.equal(await readFile(file,'utf8'),payload);
  await chmod(dir,0o700);await writeFile(file,'corrupt');assert.equal(await lease.read(),null);
 }finally{await chmod(dir,0o700);await lease.release();await rm(dir,{recursive:true,force:true});}
});
test('actual SDK checkpoint bridge sanitizes incomplete-identity errors and does not write on failure',async()=>{
 const callbacks=new Map(),failures=[];let script,writes=0;
 const controller=new sdk.PortableSessionController({acquire:async()=>({read:async()=>null,write:async()=>{writes++;},remove:async()=>{},release:async()=>{}}),onCheckpointError:d=>failures.push(d)},'fixture',{sessionDataEncryptionKey:Buffer.alloc(32,7).toString('base64')});
 const page={exposeFunction:async(n,f)=>callbacks.set(n,f),addInitScript:async s=>{script=s;},evaluateScript:async()=>{throw Error('synthetic identity unavailable');}};
 await controller.install(page,'https://fixture.invalid','/* no native runtime in test */');
 const token=/const token = "([^"]+)"/.exec(script)[1];
 const {documentId}=await callbacks.get('OpenWA_PortableBootstrap')(token);
 await callbacks.get('OpenWA_PortableCheckpointFailed')(token,documentId,{code:'INCOMPLETE_NATIVE_IDENTITY:migration.lidMigrated',phase:'checkpoint-exporting-identity',private:'do-not-log'});
 assert.deepEqual(failures,[{code:'INCOMPLETE_NATIVE_IDENTITY',phase:'checkpoint-exporting-identity',detail:'migration.lidMigrated'}]);assert.equal(writes,0);
 await assert.rejects(controller.flush());assert.equal(writes,0);await controller.release();
});
