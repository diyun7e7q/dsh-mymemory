import assert from 'node:assert/strict';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {zstdDecompressSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {MemoryStore,scopeContext} from '../lib/core.js';

if(!process.argv[2])throw Error('Usage: node scripts/smoke-quiet-dsh.mjs <patched DSH install root>');
const host=resolve(process.argv[2]),dsh=join(host,'node_modules','.bin',process.platform==='win32'?'dsh.cmd':'dsh');
const repo=fileURLToPath(new URL('..',import.meta.url));
const root=mkdtempSync(join(tmpdir(),'quiet-dsh-test-')),home=join(root,'dsh-home');
const project=join(root,'project'),other=join(root,'other'),probe=join(root,'probe');
const needle='ZORPTAG764281',capture=join(root,'capture.json');
const env={...process.env,HOME:join(root,'home'),DSH_HOME:home,XDG_DATA_HOME:join(root,'xdg-data'),XDG_CACHE_HOME:join(root,'xdg-cache'),XDG_CONFIG_HOME:join(root,'xdg-config'),MYMEMORY_PROBE_HOST:host,MYMEMORY_PROBE_NEEDLE:needle,MYMEMORY_PROBE_CAPTURE:capture};
for(const name of ['DEEPSEEK_API_KEY','OPENAI_API_KEY','ANTHROPIC_API_KEY'])delete env[name];
const run=(cwd,...argv)=>{
  const r=spawnSync(dsh,argv,{cwd,env,encoding:'utf8',timeout:45000,shell:process.platform==='win32'});
  assert.equal(r.status,0,r.stderr||String(r.error));return r.stdout;
};
const ask=cwd=>{
  const stdout=run(cwd,'headless','--json','星云图表的识别标志是什么？');
  const observed=JSON.parse(readFileSync(capture,'utf8'));
  assert.ok(!stdout.includes(needle),'headless transcript contains injected bytes');
  return {stdout,observed};
};
try{
  for(const dir of [project,other])mkdirSync(join(dir,'.git'),{recursive:true});
  for(const dir of [probe,env.HOME,home,env.XDG_DATA_HOME,env.XDG_CACHE_HOME,env.XDG_CONFIG_HOME])mkdirSync(dir,{recursive:true});
  copyFileSync(join(repo,'test','fixtures','quiet-probe.mjs'),join(probe,'index.mjs'));
  writeFileSync(join(probe,'package.json'),JSON.stringify({name:'mymemory-quiet-probe',version:'0.0.0',type:'module',main:'index.mjs',dsh:{bundle:{patch:'./cordis.patch.yml'}}}));
  writeFileSync(join(probe,'cordis.patch.yml'),'- insert:\n    - id: quiet-probe\n      name: mymemory-quiet-probe\n');
  run(root,'plugin','--profile','headless','add','link:'+repo,'link:'+probe,'--store-dir',join(root,'pnpm'));
  writeFileSync(join(home,'profiles','headless','cordis.patch.yml'),'- id: agent-default-model\n  config:\n    provider: quiet-probe\n    model: local\n');
  const db=join(home,'mymemory','headless','memory.sqlite'),ctx=scopeContext(project);
  const seed=new MemoryStore(db);
  seed.setting('autoMode','off');
  const record=seed.add({content:'星云图表的识别标志是 '+needle,scope:'project',category:'project',sourceType:'user_explicit'},ctx);
  seed.close();
  const hit=ask(project);assert.equal(hit.observed.count,1);assert.match(hit.stdout,/"text":"CONTEXT_RECEIVED"/);
  const miss=ask(other);assert.equal(miss.observed.count,0);assert.match(miss.stdout,/"text":"CONTEXT_ABSENT"/);
  const s=new MemoryStore(db);s.forget(record.id,ctx);s.close();
  const gone=ask(project);assert.equal(gone.observed.count,0);
  const names=readdirSync(join(home,'sessions'),{recursive:true}).filter(x=>x.endsWith('.jsonl.zstd'));
  assert.equal(names.length,3);
  for(const name of names){
    const journal=zstdDecompressSync(readFileSync(join(home,'sessions',name))).toString();
    assert.ok(!journal.includes(needle),'memory found in the persisted DSH journal');
    assert.ok(!journal.includes('本轮参考资料，仅供模型使用'),'private marker found in the persisted journal');
  }
  console.log(JSON.stringify({passed:true,adapterReceivedExactlyOnce:true,outsideProject:false,afterForget:false,headlessEventsClean:true,persistedJournalsClean:names.length,model:'local probe only'},null,2));
}finally{rmSync(root,{recursive:true,force:true});}
