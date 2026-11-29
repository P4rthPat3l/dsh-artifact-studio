import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArtifactService } from '../dist/host/lib/service.js';
import { ArtifactStore, hashOf } from '../dist/host/lib/store.js';
import { DEFAULT_TOKENS } from '../dist/contract.js';
import { generationHash, generationSummary, generationText } from '../dist/host/lib/generation.js';

const source = { origin: 'agent', action: 'create' };
const A = { workspaceId: 'a' };
const page = '<meta name="artifact-kit" content="1"><meta name="viewport" content="width=device-width"><h1>Frozen</h1>';
async function fixture(t, limits = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'artifact-snap-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const records = [{ id: 'a', path: path.join(home,'a') }, { id: 'b', path: path.join(home,'b') }];
  const registry = { get: id => records.find(r => r.id === id), list: () => records };
  const svc = new ArtifactService({ home, workspaceBase: 'workspaces', libraryDir: 'library' }, registry, new ArtifactStore(limits));
  return { home, svc, dir: id => path.join(home, 'workspaces/a', id) };
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error.code === code);
}

test('SNAP-AC-006: an owned lock fails closed', async t => {
  const {svc}=await fixture(t);
  const root=await svc.root(A);
  const created=await svc.create(A,{type:'page',title:'Locked',content:page,source});
  const artifactLock=path.join(root.root,created.id+'.write-lock');
  await fs.writeFile(artifactLock,'held');
  await rejectsCode(svc.update(A,created.id,{baseVersion:1,content:page+'<p>no</p>',source}),'artifact/writer-busy');
  assert.equal((await svc.read(A,created.id)).version,1);
  await fs.rm(artifactLock);
  await svc.update(A,created.id,{baseVersion:1,content:page+'<p>yes</p>',source});
  assert.equal((await svc.read(A,created.id)).version,2);
});

test('SNAP-AC-007: export and print use the requested saved version', async t => {
  const {svc}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'First',content:page,source});
  await svc.update(A,created.id,{baseVersion:1,content:page+'<p>Two</p>',source});
  const printable=(await svc.printable(A,created.id,1)).html;
  assert.match(printable,/Frozen/);
  assert.doesNotMatch(printable,/Two/);
  const exported=await svc.export(A,created.id,'html',1);
  const html=Buffer.from(exported.data,'base64').toString();
  assert.doesNotMatch(html,/Two/);
  assert.match(html,new RegExp('--artifact-color-primary: '+DEFAULT_TOKENS.colors.primary+';'));
  assert.equal((await svc.read(A,created.id,1)).content,page);
});

test('SNAP-AC-009: restore copies content and generation from its source version', async t => {
  const {svc}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'First',content:page,source});
  const original=await svc.read(A,created.id);
  await svc.update(A,created.id,{baseVersion:1,content:page+'<p>Two</p>',source});
  await svc.restore(A,created.id,1,source,2);
  const restored=await svc.read(A,created.id);
  assert.equal(restored.version,3);
  assert.equal(restored.generation.hash,original.generation.hash);
  assert.equal(restored.manifest.source.restoredFrom,1);
  assert.equal(restored.content,page);
});

test('SNAP-AC-010: a Page without a generation snapshot is refused', async t => {
  const {svc}=await fixture(t);
  const created=await svc.store.create(await svc.root(A),{type:'page',title:'Unpinned',content:page,source});
  await rejectsCode(svc.read(A,created.id),'artifact/corrupt');
  await rejectsCode(svc.export(A,created.id,'html'),'artifact/corrupt');
  await rejectsCode(svc.update(A,created.id,{baseVersion:1,content:page,source}),'artifact/corrupt');
});

test('SNAP-AC-011: corrupt or missing pinned generation never falls back', async t => {
  const {svc,dir}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'First',content:page,source});
  const file=path.join(dir(created.id),'versions/1/generation.json');
  const original=await fs.readFile(file,'utf8');
  await fs.writeFile(file,original.replace('"schemaVersion":2','"schemaVersion":3'));
  await assert.rejects(svc.read(A,created.id),e=>e.code==='artifact/corrupt');
  await fs.rm(file);
  await assert.rejects(svc.read(A,created.id),e=>e.code==='artifact/corrupt');
});

test('SNAP-AC-011: tampered historical content is corruption, not a fallback', async t => {
  const {svc}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'History',content:page,source});
  await svc.update(A,created.id,{baseVersion:1,content:page+'<p>Two</p>',source});
  const root=await svc.root(A);
  await fs.writeFile(path.join(root.root,created.id,'versions/1/content/index.html'),'<h1>Tampered</h1>');
  await rejectsCode(svc.read(A,created.id,1),'artifact/corrupt');
  await rejectsCode(svc.restore(A,created.id,1,source),'artifact/corrupt');
  const current=await svc.read(A,created.id);
  assert.equal(current.version,2);
  assert.equal(current.content,page+'<p>Two</p>');
});

test('SNAP-AC-012: a crash before the manifest commit keeps the old version authoritative', async t => {
  const {svc}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'Crash',content:page,source});
  const saved=await svc.read(A,created.id);
  const root=await svc.root(A);
  const dir=path.join(root.root,created.id);
  const next=page+'<p>Uncommitted</p>';
  // The snapshot and the live content landed; the manifest did not.
  const orphanGeneration={schemaVersion:2,recipe:null,kit:null,conventionsHash:'sha256:'+'a'.repeat(64)};
  await fs.mkdir(path.join(dir,'versions/2/content'),{recursive:true});
  await fs.writeFile(path.join(dir,'versions/2/content/index.html'),next);
  await fs.writeFile(path.join(dir,'versions/2/generation.json'),generationText(orphanGeneration));
  await fs.writeFile(path.join(dir,'versions/2/meta.json'),JSON.stringify({version:2,createdAt:new Date().toISOString(),contentHash:hashOf(next),contentBytes:Buffer.byteLength(next),source,generation:generationSummary(orphanGeneration)}));
  await fs.writeFile(path.join(dir,'content/index.html'),next);
  // A newer snapshot with no manifest at all.
  await fs.mkdir(path.join(dir,'versions/3/content'),{recursive:true});
  await fs.writeFile(path.join(dir,'versions/3/content/index.html'),page+'<p>Orphan</p>');
  await fs.writeFile(path.join(dir,'versions/3/meta.json'),JSON.stringify({version:3,createdAt:new Date().toISOString(),contentHash:hashOf(page+'<p>Orphan</p>'),contentBytes:Buffer.byteLength(page+'<p>Orphan</p>'),source}));
  const current=await svc.read(A,created.id);
  assert.equal(current.version,1);
  assert.equal(current.content,page);
  assert.equal(current.generation.hash,saved.generation.hash);
  assert.equal((await svc.history(A,created.id)).length,1);
  assert.equal((await svc.store.manifest(root,created.id)).version,1);
  await rejectsCode(svc.read(A,created.id,2),'artifact/version-not-found');
  // The next clean commit replaces the crash leftover and prunes the newer orphan.
  await svc.update(A,created.id,{baseVersion:1,content:next,source});
  const committed=await svc.read(A,created.id);
  assert.equal(committed.version,2);
  assert.equal(committed.content,next);
  assert.equal((await svc.history(A,created.id)).length,2);
  await rejectsCode(fs.stat(path.join(dir,'versions/3')),'ENOENT');
});

test('SNAP-AC-013: snapshots stay out of manifest and count toward retention', async t => {
  const {svc,dir}=await fixture(t,{maxVersionsBytes:3000});
  const created=await svc.create(A,{type:'page',title:'First',content:page,source});
  const saved = await svc.read(A,created.id);
  svc.store.limits.maxVersionsBytes = saved.manifest.contentBytes + saved.generation.bytes + 1;
  await svc.update(A,created.id,{baseVersion:1,content:page,source});
  const manifest=await fs.readFile(path.join(dir(created.id),'artifact.json'),'utf8');
  assert.doesNotMatch(manifest,/"conventionsHash"/);
  const history=await svc.history(A,created.id);
  assert.doesNotMatch(JSON.stringify(history),/"conventionsHash"/);
  assert.ok(history[0].generation.bytes>0);
  assert.equal(history.length,1);
});

test('SNAP-AC-015: generation directories and files reject planted links', async t => {
  const {svc,home}=await fixture(t);
  const created=await svc.create(A,{type:'page',title:'Links',content:page,source});
  const root=await svc.root(A);
  const dir=path.join(root.root,created.id);
  const outside=path.join(home,'outside-generation');
  await fs.mkdir(outside,{recursive:true});
  await fs.symlink(outside,path.join(dir,'versions/2'),'dir');
  const next=page+'<p>Second</p>';
  await rejectsCode(svc.update(A,created.id,{baseVersion:1,content:next,source}),'artifact/forbidden-path');
  assert.deepEqual(await fs.readdir(outside),[]);
  await fs.rm(path.join(dir,'versions/2'));
  await fs.mkdir(path.join(dir,'versions/2'));
  const sentinel=path.join(root.root,'decoy-generation.json');
  await fs.writeFile(sentinel,'keep');
  await fs.symlink(sentinel,path.join(dir,'versions/2/generation.json'));
  await rejectsCode(svc.update(A,created.id,{baseVersion:1,content:next,source}),'artifact/forbidden-path');
  assert.equal(await fs.readFile(sentinel,'utf8'),'keep');
  assert.deepEqual(await fs.readdir(outside),[]);
  assert.equal((await svc.read(A,created.id)).version,1);
  assert.equal((await svc.read(A,created.id)).content,page);
});

test('SNAP-AC-016: an unsupported generation schema fails explicitly', async t => {
  const {svc}=await fixture(t);
  const root=await svc.root(A);
  const created=await svc.create(A,{type:'page',title:'Schema',content:page,source});
  const saved=await svc.read(A,created.id);
  const dir=path.join(root.root,created.id);
  const generationFile=path.join(dir,'versions/1/generation.json');
  const text=(await fs.readFile(generationFile,'utf8')).replace('"schemaVersion":2','"schemaVersion":3');
  assert.match(text,/"schemaVersion":3/);
  const summary={...saved.generation,hash:generationHash(text),bytes:Buffer.byteLength(text)};
  const metaFile=path.join(dir,'versions/1/meta.json');
  const meta=JSON.parse(await fs.readFile(metaFile,'utf8'));
  await fs.writeFile(metaFile,JSON.stringify({...meta,generation:summary}));
  const manifestFile=path.join(dir,'artifact.json');
  const manifest=JSON.parse(await fs.readFile(manifestFile,'utf8'));
  await fs.writeFile(manifestFile,JSON.stringify({...manifest,generation:summary}));
  await fs.writeFile(generationFile,text);
  await rejectsCode(svc.read(A,created.id),'artifact/corrupt');
});

test('SNAP-AC-004: the pinned recipe survives guide replacement and removal', async t => {
  const {svc}=await fixture(t);
  await svc.saveGuide(A,{recipe:{id:'handoff',name:'Team handoff',types:['page'],purpose:'Hand over an open project.'}});
  const first=await svc.create(A,{type:'page',title:'First',content:page,recipe:'handoff',source});
  const saved=await svc.read(A,first.id);
  assert.equal(saved.generation.recipe,'handoff');
  assert.equal((await svc.recipeOf(A,saved.manifest)).name,'Team handoff');
  const digest=saved.generation.hash;
  await svc.saveGuide(A,{recipe:{id:'handoff',name:'Project feature',types:['page'],audience:'The team',purpose:'Project version',sections:[],rules:['Project rule']}});
  const still=await svc.read(A,first.id);
  assert.equal(still.generation.hash,digest);
  const pinned=await svc.recipeOf(A,still.manifest);
  assert.equal(pinned.name,'Team handoff');
  assert.notDeepEqual(pinned.rules,['Project rule']);
  const second=await svc.create(A,{type:'page',title:'Second',content:page,recipe:'handoff',source});
  assert.equal((await svc.recipeOf(A,(await svc.read(A,second.id)).manifest)).name,'Project feature');
  await svc.saveGuide(A,{removeRecipe:'handoff'});
  assert.equal((await svc.recipeOf(A,(await svc.read(A,first.id)).manifest)).name,'Team handoff');
  assert.equal((await svc.recipeOf(A,(await svc.read(A,second.id)).manifest)).name,'Project feature');
  assert.equal((await svc.read(A,first.id)).generation.hash,digest);
});
