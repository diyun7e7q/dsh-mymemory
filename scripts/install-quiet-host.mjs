#!/usr/bin/env node
import {readFileSync,writeFileSync,renameSync,realpathSync,statSync,copyFileSync,constants} from 'node:fs';
import {resolve,join} from 'node:path';

const [root,mode]=process.argv.slice(2);
if(!root||mode&&mode!=='--restore'){
  console.error('Usage: node scripts/install-quiet-host.mjs <DSH install root> [--restore]');
  process.exit(2);
}
const base=resolve(root,'node_modules','@deepseek-ai','dsh-agent-loop');
const file=realpathSync(join(base,'lib','index.js'));
const version=JSON.parse(readFileSync(join(base,'package.json'),'utf8')).version;
const backup=file+'.mymemory-original';
const hookName='agent/model-request-prepare:mymemory';
const hookAnchor='const request = this.buildRequest(config, preparedCall, assembly.tools, {';
const suffix='}, startsRequestSeries, signal);';
const patch=[
  'const originalRequest = this.buildRequest(config, preparedCall, assembly.tools, {',
  '\t\t\t\tturn,',
  '\t\t\t\tstep',
  '\t\t\t}, startsRequestSeries, signal);',
  '\t\t\tconst candidate = this.loopCtx.waterfall(this, "'+hookName+'", originalRequest, () => originalRequest);',
  '\t\t\tconst request = candidate === originalRequest ? originalRequest : markAgentLoopRequest(deepFreeze(candidate));'
].join('\n');
const source=readFileSync(file,'utf8');
if(mode==='--restore'){
  if(!source.includes(hookName))process.exit(0);
  const original=readFileSync(backup,'utf8');
  const temp=file+'.mymemory-stage';
  writeFileSync(temp,original,{mode:statSync(file).mode & 0o777,flag:'wx'});renameSync(temp,file);
  console.log('Unmodified DSH restored. Restart DSH.');process.exit(0);
}
if(version!=='0.2.2-rc.5')throw Error('Unsupported DSH agent-loop version: '+version+'; nothing changed');
if(source.includes(hookName)){console.log('Quiet host already enabled.');process.exit(0);}
const start=source.indexOf(hookAnchor),end=source.indexOf(suffix,start);
if(start<0||end<0||source.indexOf(hookAnchor,start+1)>=0||!source.includes('markAgentLoopRequest(Object.freeze(')||end-start>200)throw Error('Unrecognized DSH source; nothing changed');
try{copyFileSync(file,backup,constants.COPYFILE_EXCL);}catch(e){if(e.code!=='EEXIST'||readFileSync(backup,'utf8')!==source)throw e;}
const temp=file+'.mymemory-stage';
writeFileSync(temp,source.slice(0,start)+patch+source.slice(end+suffix.length),{mode:statSync(file).mode & 0o777,flag:'wx'});
renameSync(temp,file);
console.log('Quiet host enabled. Restart DSH. Original retained; use --restore to undo.');
