import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const path=resolve(process.env.MYMEMORY_PROBE_HOST,'node_modules/@deepseek-ai/dsh-llm/lib/index.js');
const {LlmAdapter}=await import(pathToFileURL(path));
export const name='quiet-probe';
export const inject=['llm'];
export function apply(ctx){
  class Probe extends LlmAdapter {
    async *stream(options){
      const needle=process.env.MYMEMORY_PROBE_NEEDLE;
      const messages=JSON.stringify(options.messages);
      const last=options.messages.filter(x=>x.role==='user'&&x.source?.kind==='user').at(-1);
      const read=last?.content.filter(x=>x.type==='text').map(x=>x.text).join('')??'';
      const answer=messages.includes(needle)&&(read.includes('本轮参考资料')||messages.includes('低权威'))?'CONTEXT_RECEIVED':'CONTEXT_ABSENT';
      if(!options.purpose)writeFileSync(process.env.MYMEMORY_PROBE_CAPTURE,JSON.stringify({answer,count:messages.split(needle).length-1,requestBytes:Buffer.byteLength(messages)},null,2));
      yield {type:'text-delta',index:0,text:options.purpose?'{"memories":[]}':answer};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  ctx.llm.registerAdapter(['quiet-probe'],new Probe());
}
