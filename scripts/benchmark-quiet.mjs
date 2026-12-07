import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from '../lib/index.js';
import {scopeContext} from '../lib/core.js';
import {PRIVATE_REQUEST_HOOK} from '../lib/private-context.js';

const dir=mkdtempSync(join(tmpdir(),'bench-quiet-'));
mkdirSync(join(dir,'.git'));
const handlers=new Map(),disposers=[];
const api=apply({systemPrompt:{section(){},context(){throw Error('quiet mode must not log runtime context');}},tools:{register(){}},on(e,fn){handlers.set(e,fn);},effect(fn){disposers.push(fn());}},{dataDir:join(dir,'memory')});
const session={id:'synthetic',header:{cwd:dir}},ctx=scopeContext(dir);
const question='星云图表的识别标志是什么？';
const target='星云图表的识别标志是 LUMENFLAG4328';
const original=Object.freeze({sessionId:session.id,messages:[{role:'system',content:[{type:'text',text:'Sample host prompt'}]},{role:'user',source:{kind:'user'},content:[{type:'text',text:question}]}]});
const next=()=>original,capture=handlers.get(PRIVATE_REQUEST_HOOK);
const cold=[],warm=[];
try{
  api.store.setting('autoMode','off');
  api.store.add({content:target,scope:'project',sourceType:'user_explicit'},ctx);
  for(let i=0;i<1500;i++)api.store.add({content:'fixture'+i+' 独立系统模块清单',scope:'project',sourceType:'user_explicit'},ctx);
  const event=handlers.get('session/event');
  let projected;
  for(let i=0;i<250;i++){
    event(session,{type:'user/message',seq:i+1,data:{source:{kind:'user'},content:question}});
    let start=performance.now();projected=capture(original,next);const c=performance.now()-start;
    start=performance.now();const cached=capture(original,next);const w=performance.now()-start;
    if(i>=50){cold.push(c);warm.push(w);}
    assert.ok(JSON.stringify(cached).includes('LUMENFLAG4328'));
  }
  const stats=s=>{s.sort((a,b)=>a-b);return {p50:s[100],p95:s[190]};};
  const bytes=r=>Buffer.byteLength(JSON.stringify(r.messages));
  console.log(JSON.stringify({kind:'synthetic private request projection only; not model TTFT',records:1501,samples:cold.length,freshMs:stats(cold),sameTurnMs:stats(warm),transportAddedBytes:bytes(projected)-bytes(original),extraModelCallsInReadPath:0},null,2));
}finally{for(const dispose of disposers)await dispose();rmSync(dir,{recursive:true,force:true});}
