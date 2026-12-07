import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {apply} from '../src/index.ts';
import {PRIVATE_REQUEST_HOOK,projectPrivate} from '../src/private-context.ts';
import {MemoryStore,scopeContext} from '../src/core.ts';
import {WorkStore} from '../src/work.ts';

const fixture=t=>{
  const dir=mkdtempSync(join(tmpdir(),'quiet-growth-'));
  for(const name of ['a','b'])mkdirSync(join(dir,name,'.git'),{recursive:true});
  const handlers=new Map(),cleanup=[],sections=[];
  const api=apply({tools:{register(){}},systemPrompt:{context(){assert.fail('Automatic facts must not enter the session journal');},section(s){sections.push(s);}},on(k,v){handlers.set(k,v);},effect(fn){cleanup.push(fn());}},{dataDir:join(dir,'data')});
  t.after(async()=>{for(const close of cleanup)await close?.();rmSync(dir,{recursive:true,force:true});});
  const session=(name,id)=>({id,header:{cwd:join(dir,name)}});
  const send=(session,seq,text)=>handlers.get('session/event')(session,{type:'user/message',seq,data:{source:{kind:'user'},content:text}});
  const journal=(session,text)=>Object.freeze({sessionId:session.id,messages:Object.freeze([{id:'u',role:'user',source:{kind:'user'},content:[{type:'text',text}]}])});
  const dispatch=request=>handlers.get(PRIVATE_REQUEST_HOOK)(request,()=>request);
  const store=api.store;
  const add=(content,scope='project',ctx=scopeContext(join(dir,'a')))=>store.add({content,scope,sourceType:'user_explicit',category:'project'},ctx);
  return {dir,store,session,send,journal,dispatch,add,sections};
};
test('private projection leaves journal untouched; project scope, chatter and deletion',t=>{
  const {dir,store,session,send,journal,dispatch,add,sections}=fixture(t);
  const ctx=scopeContext(join(dir,'a')),other=scopeContext(join(dir,'b'));
  const old=add('星云图表使用青色模板','project',ctx);
  add('星云图表使用外项目红色模板','project',other);
  const a=session('a','a'),b=session('b','b'),question='星云图表使用什么模板？';
  send(a,1,question);send(b,1,question);
  const req=journal(a,question);
  const visible=JSON.stringify(req);
  const first=JSON.stringify(dispatch(req));
  assert.match(first,/青色模板/);
  assert.doesNotMatch(first,/外项目红色|user_explicit/);
  assert.equal(visible,JSON.stringify(req));
  assert.ok(!visible.includes('青色模板'));
  assert.ok(!JSON.stringify(sections.map(x=>x.text())).includes('青色模板'));
  assert.doesNotMatch(JSON.stringify(dispatch(journal(b,question))),/青色模板/);
  assert.match(JSON.stringify(dispatch(journal(b,question))),/外项目红色/);
  store.update(old.id,{content:'星云图表使用绿色模板',expectedVersion:old.version,sourceType:'user_correction'},ctx);
  assert.doesNotMatch(JSON.stringify(dispatch(req)),/青色模板/);
  assert.match(JSON.stringify(dispatch(req)),/绿色模板/);
  // Same turn cache must notice changes from another process/connection.
  const otherStore=new MemoryStore(join(dir,'data','memory.sqlite'));
  otherStore.forget(old.id,ctx);otherStore.close();
  assert.doesNotMatch(JSON.stringify(dispatch(req)),/绿色模板/);
  send(b,2,'你好！');
  assert.doesNotMatch(JSON.stringify(dispatch(journal(b,'你好！'))),/外项目红色/);
});
test('generic continuation pulls one current project handoff, never another project',t=>{
  const {dir,store,session,send,journal,dispatch}=fixture(t),w=new WorkStore(store);
  for(const [name,code] of [['a','甲组进度'],['b','乙组进度']]){
    const ctx=scopeContext(join(dir,name));w.saveHandoff({taskId:'demo',title:'渲染',body:'下一步先核对'+code},ctx);
  }
  const a=session('a','a'),question='继续上次';
  send(a,1,question);
  const p=JSON.stringify(dispatch(journal(a,question)));
  assert.match(p,/甲组进度/);assert.doesNotMatch(p,/乙组进度|handoff_get/);
  send(a,2,'这次不使用记忆');
  assert.doesNotMatch(JSON.stringify(dispatch(journal(a,'这次不使用记忆'))),/甲组进度/);
});
test('independent learning: one session cannot self-confirm, conflicts cannot overwrite active memory',t=>{
  const {store}=fixture(t);
  const fact=(content,sessionId)=>store.observeFact({content,category:'preference',scope:'global',sourceType:'user_explicit',factKey:'auto:language',sourceRef:{sessionId,messageId:'1'}},{sessionId});
  const a=fact('我喜欢法文说明','a');
  assert.equal(a.status,'pending');assert.equal(fact(a.content,'a').status,'pending');
  assert.equal(fact(a.content,'b').status,'active');
  const b=fact('我喜欢日文说明','b2');
  assert.equal(b.status,'pending');assert.equal(fact(b.content,'b3').status,'pending');
  assert.deepEqual(store.search('法文',{}).map(x=>x.id),[a.id]);assert.equal(store.search('日文',{}).length,0);
  assert.equal(store.conflicts().length,1);fact(b.content,'b4');assert.equal(store.conflicts().length,1);
});
test('private projector only replaces transport copies, preserves original user text',()=>{
  const request={messages:[{role:'user',source:{kind:'user'},content:[{type:'text',text:'hi'}]}]};
  const proj=projectPrivate(request,'a preference','a project fact');
  assert.deepEqual(request.messages[0].content,[{type:'text',text:'hi'}]);
  assert.equal(proj.messages[1].content[0].text,'hi');
  const empty={messages:[]};assert.equal(projectPrivate(empty,'not injected',''),empty);
});
test('automatic skill activation requires independent trusted proof, not two claimed successes',t=>{
  const {store,dir}=fixture(t),w=new WorkStore(store),ctx=scopeContext(join(dir,'a'));
  const proof=(content,sessionId)=>store.add({content,scope:'project',category:'experience',sourceType:'tool_observation',sourceRef:{sessionId}},ctx);
  const a=proof('构建测试甲通过','s1'),b=proof('构建测试乙通过','s1'),c=proof('构建测试丙通过','s2');
  const definition={name:'mymemory-build',title:'构建',description:'执行构建并验证结果',body:'构建后运行测试，检查退出状态。'};
  const draft=w.proposeSkill({...definition,evidenceIds:[a.id,b.id]},ctx);
  assert.throws(()=>w.autoActivateSkill(draft.id,draft.version,ctx),/INDEPENDENT_EVIDENCE_REQUIRED/);
  assert.equal(w.catalog(ctx).length,0);
  const next=w.proposeSkill({...definition,id:draft.id,expectedVersion:draft.version,evidenceIds:[a.id,c.id]},ctx);
  assert.equal(w.autoActivateSkill(next.id,next.version,ctx).stage,'verified');
  assert.equal(w.catalog(ctx).length,1);
  store.forget(c.id,ctx);assert.equal(w.catalog(ctx).length,0);
});
test('explicit correction and forget update the durable fact without tool traces',t=>{
  const {dir,store,session,send,journal,dispatch,add}=fixture(t),ctx=scopeContext(join(dir,'a'));
  add('星云图表使用青色模板','project',ctx);
  const a=session('a','a');
  send(a,1,'记忆更正：星云图表使用青色模板 → 星云图表使用绿色模板');
  assert.deepEqual(store.search('绿色模板',ctx).map(x=>x.content),['星云图表使用绿色模板']);
  assert.equal(store.search('青色模板',ctx).length,0);
  send(a,2,'忘掉：星云图表使用绿色模板');
  assert.equal(store.search('绿色模板',ctx).length,0);
  send(a,3,'星云图表使用什么模板？');
  assert.doesNotMatch(JSON.stringify(dispatch(journal(a,'星云图表使用什么模板？'))),/青色|绿色/);
});

test('background validated observations grow a skill without an agent tool call',async t=>{
  const {dir,store}=fixture(t),ctx=scopeContext(join(dir,'a'));
  const {createPersonalization}=await import('../src/personalization.ts');
  const procedure='修改图表之后运行两项验收测试确认正确';
  let proof='图表验收测试甲通过';
  const p=createPersonalization(store,()=>({prepareCall:async()=>({config:{},async *stream(){yield{type:'text-delta',text:JSON.stringify({workflow:{key:'chart-review',title:'图表验收',procedure,proof}})};yield{type:'finish',reason:{kind:'stop'}};}})}),undefined,undefined,{quietGrowth:true});
  t.after(()=>p.close());
  const turn=async(id,ok)=>{
    const session={id,header:{cwd:join(dir,'a')},requestHeader:()=>({config:{provider:'local',model:'test'}})};
    p.observe(session,{type:'user/message',seq:1,data:{source:{kind:'user'},content:procedure}});
    p.observe(session,{type:'tool/call',seq:2,data:{name:'run-tests',callId:id}});
    p.observe(session,{type:'tool/result',seq:3,data:{message:{toolCallId:id,isError:!ok,content:[{type:'text',text:proof}]}}});
    await p.observe(session,{type:'assistant/message',seq:4,data:{content:[{type:'text',text:'完成'}]}});
  };
  await turn('adversarial-failure',false);
  const w=new WorkStore(store);assert.equal(w.list('skill',ctx).length,0);
  await turn('success-a',true);assert.equal(w.list('skill',ctx)[0].status,'draft');
  proof='图表验收测试乙通过';
  await turn('success-b',true);assert.equal(w.catalog(ctx).length,1);
});
