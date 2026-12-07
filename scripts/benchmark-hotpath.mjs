import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Run against the working copy, or pass a previous checkout for comparison.
const checkout = process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url));
const { MemoryStore } = await import(pathToFileURL(resolve(checkout, 'src/core.ts')));
const retrieval = await import(pathToFileURL(resolve(checkout, 'src/retrieval.ts')));
const dir = mkdtempSync(join(tmpdir(), 'mymemory-hotpath-'));
const store = new MemoryStore(join(dir, 'memory.sqlite'));
const ctx = { project: 'synthetic' };
const queries = ['预算上限', 'SQLite', 'mymemory', '不存在的火星天气'];
const expected = ['VPS 预算上限为 40 元', '测试环境采用 SQLite', 'mymemory 插件使用本地索引', null];
const run = () => {
  store.core(ctx);
  return queries.map(q => store.search(q, ctx));
};
try {
  expected.filter(Boolean).forEach(content => store.add({content, scope:'global', sourceType:'user_explicit'},ctx));
  for (let i=0;i<1500;i++) {
    const id = 'background'+i;
    // Synthetic, unrelated rows use the real write/index path.
    store.add({content:id+' 独立工程配置位点', scope:'global', sourceType:'user_explicit'},ctx);
  }
  for (let i=0;i<20;i++) run();
  const samples=[];
  for (let i=0;i<200;i++) {
    const start=performance.now(), results=run();
    samples.push((performance.now()-start)/queries.length);
    for (const [j,records] of results.entries()) if ((records[0]?.content??null)!==expected[j]) throw Error('Unexpected retrieval: '+queries[j]);
  }
  samples.sort((a,b)=>a-b);
  const results=run().flat();
  const legacy=retrieval.pack(results,{budget:512});
  const compact=retrieval.packAutomatic?.(results,512);
  console.log(JSON.stringify({kind:'synthetic_local_core_and_search',rows:1503,queries:queries.length,iterations:samples.length,msPerQueryBatchAverage:{p50:samples[100],p95:samples[190]},legacy:{bytes:legacy.estimatedTokens,count:legacy.count},compact:compact&&{bytes:compact.estimatedTokens,count:compact.count}},null,2));
} finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
