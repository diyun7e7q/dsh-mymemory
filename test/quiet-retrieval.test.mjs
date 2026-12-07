import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../src/index.ts';
import { pack, packAutomatic } from '../src/retrieval.ts';

test('automatic context is compact; explicit records retain their metadata', () => {
  const records=[{id:'memory-private-id',content:'SQLite 用于本地索引',sourceType:'user_explicit',evidence:'explicit',updatedAt:'2026-01-01',scope:'project'}];
  const compact=packAutomatic(records,512),full=pack(records);
  assert.equal(compact.count,1);
  assert.match(compact.text,/SQLite 用于本地索引/);
  assert.doesNotMatch(compact.text,/memory-private-id|user_explicit|2026-01-01/);
  assert.match(full.text,/memory-private-id/);
  assert.ok(compact.estimatedTokens<full.estimatedTokens);
  assert.equal(packAutomatic(records,30).text,'');
});

test('small resident budget does not suppress a matching record from automatic recall', async t => {
  const dir=mkdtempSync(join(tmpdir(),'mymemory-quiet-'));
  const handlers=new Map(),cleanup=[],sections=new Map();
  let provider;
  const api=apply({
    tools:{register(){}},
    systemPrompt:{context(p){provider=p},section(p){sections.set(p.name,p)}},
    on(name,fn){handlers.set(name,fn)},effect(fn){cleanup.push(fn())}
  },{dataDir:dir,budgets:{coreBudget:0},legacyPromptContext:true});
  t.after(async()=>{for(const close of cleanup)await close?.();rmSync(dir,{recursive:true,force:true});});
  const record=api.store.add({content:'蓝莓图表偏好',category:'preference',scope:'global',sourceType:'user_explicit'},{});
  const session={id:'quiet',header:{cwd:dir}},agent={session};
  handlers.get('session/event')(session,{type:'user/message',seq:1,data:{source:{kind:'user'},content:'蓝莓图表'}});
  const injected=provider.text({agent});
  assert.match(injected,/相关背景/);
  assert.ok(!injected.includes(record.id));
  assert.match(sections.get('mymemory-guide').text(),/不在普通回复中提记忆注入/);
});
