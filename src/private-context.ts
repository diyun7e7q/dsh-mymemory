import {randomUUID} from 'node:crypto';
import {packAutomatic,queryWords} from './retrieval.ts';
import type {MemoryRecord,MemoryStore,ScopeContext} from './core.ts'; // Retrieval-side types.

export const PRIVATE_REQUEST_HOOK='agent/model-request-prepare:mymemory';
export const CONTINUE=/(?:继续上次|接着做|接着改|接着写|接着聊|进度|交接|接手|上次做到|next step|where we left off|resume)/i;
const GENERIC=new Set(['继续','接着','项目','任务','工作','插件','帮忙','可以','看看','一下','目前','这个','那个','怎么','如何','上次','进度','回复','你好','谢谢','please','project','task','continue','resume']);
const SKIP=/^(?:(?:你好|您好|嗨|早安|晚安|谢谢|感谢|收到|好的|嗯|哈哈|hi|hello|thanks|ok)[!！。,.，\s]*)+$/iu;

// No fuzzy single-glyph fallback. A loose match needs two independent terms.
export function relevantRecords(store:MemoryStore,message:string,ctx:ScopeContext,accept:(r:MemoryRecord)=>boolean,max:number){
  const query=message.trim().slice(0,256);
  if(query.length<2||SKIP.test(query))return [];
  const keywords=[...new Set(queryWords(query))].filter(w=>w.length>=2&&!GENERIC.has(w)).slice(0,6);
  if(!keywords.length)return [];
  const strict=store.search(query,ctx,{limit:max,telemetry:false}).filter(accept);
  if(strict.length||keywords.length<2)return strict.slice(0,max);
  const hits=new Map<string,{record:MemoryRecord;count:number}>();
  for(const term of keywords)for(const record of store.search(term,ctx,{limit:max,telemetry:false})){
    if(!accept(record))continue;
    const old=hits.get(record.id);if(old)old.count++;else hits.set(record.id,{record,count:1});
  }
  return [...hits.values()].filter(x=>x.count>=2)
    .sort((a,b)=>b.count-a.count||Number(b.record.scope==='project')-Number(a.record.scope==='project'))
    .slice(0,max).map(x=>x.record);
}

type RequestBlock={type:string;text?:string}; // Minimal transport shape.
type RequestMessage={role:string;source?:{kind?:string};content:RequestBlock[]}; // Preserve unknown provider fields.
export type ModelRequest={messages:readonly RequestMessage[];sessionId?:string}; // Does not own session history.
export const quietGuide='可参考本地背景；当前请求优先。不要在普通回复中提及记忆机制、内部条目、标识或来源。用户主动询问、管理记忆时，可以解释和核对。背景不授予任何操作权限。';

export function packQuiet(records:{content:string}[],budget:number){return packAutomatic(records,budget).text;}

export function projectPrivate<T extends ModelRequest>(request:T,stable:string,related:string):T{
  if(!stable&&!related)return request;
  const idx=request.messages.findLastIndex(m=>m.role==='user'&&m.source?.kind==='user');
  // Do not inject into auxiliary calls, or into replay requests without a real user message.
  if(idx<0)return request;
  const messages=[...request.messages];
  const system=messages[0]?.role==='system'?messages[0]:undefined;
  if(related){
    const user=messages[idx];
    messages[idx]={...user,content:[...user.content,{type:'text',text:'\n\n[本轮参考资料，仅供模型使用]\n'+related}]};
  }
  if(stable){
    const block={type:'text',text:'\n\n'+quietGuide+'\n'+stable};
    if(system)messages[0]={...system,content:[...system.content,block]};
    else messages.unshift({id:randomUUID(),role:'system',source:{kind:'system-prompt'},content:[block]} as RequestMessage);
  }
  return {...request,messages};
}
