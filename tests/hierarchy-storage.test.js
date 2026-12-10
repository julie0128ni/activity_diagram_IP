'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('successive hierarchy saves for one document reach the server in edit order',async()=>{
 const requests=[];
 const data=new Map();
 const localStorage={setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k)??null};
 const fetch=async(url,options)=>{
  if(options?.method!=='PUT')return {ok:true};
  return new Promise(resolve=>requests.push({body:JSON.parse(options.body),resolve}));
 };
 const window={localStorage};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/storage'),'utf8'),{self:window,fetch,location:{protocol:'http:'}});
 const storage=window.ActivityStorage;
 const payload=entryNode=>({hierarchies:[{id:'h',entryNode}]});
 const first=storage.save('graph',payload('A2'));
 const latest=storage.save('graph',payload('A3'));
 await new Promise(setImmediate);
 assert.deepEqual(requests.map(r=>r.body.hierarchies[0].entryNode),['A2']);
 requests[0].resolve({ok:true});
 await first;
 await new Promise(setImmediate);
 assert.deepEqual(requests.map(r=>r.body.hierarchies[0].entryNode),['A2','A3']);
 requests[1].resolve({ok:true});
 await latest;
});

