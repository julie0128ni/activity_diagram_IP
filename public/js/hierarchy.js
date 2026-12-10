/* Group I&P Task 2: pure hierarchy analysis, independent of SVG/layout. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.ActivityHierarchy=factory();})(typeof self!=='undefined'?self:this,function(){
'use strict';
const list=d=>d.hierarchies||(d.hierarchies=[]);
const get=(d,id)=>list(d).find(h=>h.id===id);
const subset=(a,b)=>[...a].every(x=>b.has(x));
const overlap=(a,b)=>[...a].some(x=>b.has(x));
const type=e=>/object|data/i.test(String(e.flowType||e.edgeType||e.type||e.kind||''))?'object':'control';
function parallelGroups(d){
 const next=new Map(),incoming=new Map();
 for(const e of d.edges){
  if(type(e)!=='control')continue;
  if(!next.has(e.from))next.set(e.from,new Set());
  next.get(e.from).add(e.to);
  if(!incoming.has(e.to))incoming.set(e.to,new Set());
  incoming.get(e.to).add(e.from);
 }
 const synchronizationTypes=new Set(['join','action','accepteventaction','sendsignalaction']);
 const targets=d.nodes.filter(n=>synchronizationTypes.has(n.type)&&incoming.get(n.id)?.size>1);
 const groups=[];
 for(const fork of d.nodes.filter(n=>n.type==='fork')){
  const branches=next.get(fork.id);
  if(!branches||branches.size<2)continue;
  for(const target of targets){
   const inputs=new Map();
   for(const branch of branches){
    const seen=new Set([fork.id]),pending=[[fork.id,branch]],sources=new Set();
    while(pending.length){
     const [from,id]=pending.pop();
     if(id===target.id){sources.add(from);continue;}
     if(seen.has(id))continue;
     seen.add(id);
     for(const to of next.get(id)||[])pending.push([id,to]);
    }
    if(sources.size)inputs.set(branch,sources);
   }
   // After earlier reconvergence, both branches can reach the same inputs.
   const related=new Set();
   const entries=[...inputs];
   for(const [i,[branch,sources]] of entries.entries()){
    for(const [other,otherSources] of entries.slice(i+1)){
     if(subset(sources,otherSources)||subset(otherSources,sources))continue;
     related.add(branch);
     related.add(other);
    }
   }
   if(related.size>1)groups.push({fork:fork.id,join:target.id,implicit:target.type!=='join',branches:[...related]});
  }
 }
 return groups;
}
function splitParallelGroup(groups,members){
 return groups.find(g=>members.has(g.fork)&&g.branches.some(id=>members.has(id))&&g.branches.some(id=>!members.has(id)));
}
function walk(d,root,allowed){const seen=new Set(),q=[root];while(q.length){const n=q.shift();if(seen.has(n)||!allowed.has(n))continue;seen.add(n);for(const e of d.edges)if(e.from===n)q.push(e.to);}return seen;}
function ancestors(d,id){const a=new Set();while(id&&!a.has(id)){a.add(id);id=get(d,id)?.parentId;}return a;}
function validate(d,ids,root,parentId=null,editingId=null,childIds=[],groups=parallelGroups(d)){
 const s=new Set(ids), all=new Set(d.nodes.map(n=>n.id));
 if(!s.size||!s.has(root)||!subset(s,all))return {ok:false,message:'A region must contain a valid entry and at least one node.'};
 if(s.size!==ids.length)return {ok:false,message:'Duplicate member node.'};
 const p=get(d,parentId);if(parentId&&(!p||!subset(s,new Set(p.memberNodes))))return {ok:false,message:'Cannot cross the parent boundary.'};
 if(walk(d,root,s).size!==s.size)return {ok:false,message:'Multiple independent entry branches or unreachable members.'};
 const incoming=d.edges.filter(e=>!s.has(e.from)&&s.has(e.to));
 if(incoming.some(e=>type(e)==='control'&&e.to!==root))return {ok:false,message:'External control flow enters a non-entry node.'};
 for(const n of d.nodes.filter(n=>s.has(n.id)&&(n.type==='join'||groups.some(g=>g.implicit&&g.join===n.id)))){const es=d.edges.filter(e=>e.to===n.id&&type(e)==='control');if(es.some(e=>s.has(e.from))&&es.some(e=>!s.has(e.from)))return {ok:false,message:n.type==='join'?'Join would mix internal and external parallel branches.':`Action ${n.id} may synchronize parallel control inputs across the boundary.`};}
 const split=splitParallelGroup(groups,s);
 if(split)return {ok:false,message:`Fork ${split.fork} has parallel branches to ${split.implicit?'synchronizing action':'join'} ${split.join} on both sides of the boundary. Include all branch starts or leave them all outside.`};
 const anc=ancestors(d,parentId), children=new Set(childIds);
 for(const h of list(d)){if(h.id===editingId||anc.has(h.id))continue;const m=new Set(h.memberNodes);const parents=ancestors(d,h.parentId);const child=children.has(h.id)||parents.has(editingId)||[...children].some(id=>parents.has(id));
 if(child&&!subset(m,s))return {ok:false,message:'Cannot split or exclude an existing child hierarchy.'};
 if(!child&&overlap(s,m)&&!subset(m,s))return {ok:false,message:'Hierarchies cannot partially overlap.'};
 }
 return {ok:true};
}
function validateDocument(d){
 const records=d.hierarchies??[];
 if(!Array.isArray(records))return {ok:false,message:'Invalid hierarchy records.'};
 const byId=new Map();
 for(const h of records){
  if(!h||typeof h.id!=='string'||!h.id||!Array.isArray(h.memberNodes))return {ok:false,message:'Invalid hierarchy record.'};
  if(byId.has(h.id))return {ok:false,message:`Duplicate hierarchy ID: ${h.id}.`};
  byId.set(h.id,h);
 }
 if(!records.length)return {ok:true};
 const chains=new Map();
 for(const h of records){
  const seen=new Set([h.id]);
  for(let id=h.parentId;id!=null;id=byId.get(id).parentId){
   if(!byId.has(id))return {ok:false,message:`Missing parent hierarchy: ${id}.`};
   if(seen.has(id))return {ok:false,message:`Parent cycle involving hierarchy ${h.id}.`};
   seen.add(id);
  }
  chains.set(h.id,seen);
 }
 const groups=parallelGroups(d);
 for(const [i,h] of records.entries()){
  const result=validate(d,h.memberNodes,h.entryNode,h.parentId,h.id,[],groups);
  if(!result.ok)return result;
  const members=new Set(h.memberNodes);
  for(const other of records.slice(i+1)){
   if(chains.get(h.id).has(other.id)||chains.get(other.id).has(h.id))continue;
   if(overlap(members,new Set(other.memberNodes)))return {ok:false,message:`Unrelated hierarchies ${h.id} and ${other.id} overlap.`};
  }
 }
 return {ok:true};
}
function maximal(d,root,parentId=null){const allowed=new Set(parentId?get(d,parentId).memberNodes:d.nodes.map(n=>n.id));let s=walk(d,root,allowed);const anc=ancestors(d,parentId),groups=parallelGroups(d);
 const joinInputs=(d.nodes.some(n=>n.id===root&&n.type==='join')||groups.some(g=>g.implicit&&g.join===root))
  ? d.edges.filter(e=>e.to===root&&type(e)==='control').map(e=>e.from)
  : [];
 let changed=true;while(changed){changed=false;for(const e of d.edges){if(type(e)==='control'&&s.has(e.to)&&e.to!==root&&!s.has(e.from)){s.delete(e.to);changed=true;}}
 // A join entry with an external control input must keep all its control inputs external.
 if(joinInputs.some(id=>!s.has(id))){
  for(const id of joinInputs)if(s.delete(id))changed=true;
 }
 const split=splitParallelGroup(groups,s);
 if(split){
  // Control inputs from an excluded fork would also exclude its branch starts, except the entry.
  if(split.branches.includes(root))s.delete(split.fork);
  else for(const id of split.branches)s.delete(id);
  changed=true;
 }
 for(const h of list(d)){if(anc.has(h.id))continue;const m=new Set(h.memberNodes);if(overlap(s,m)&&!subset(m,s)){for(const id of m)if(s.delete(id))changed=true;}}
 const reachable=walk(d,root,s);if(reachable.size!==s.size){s=reachable;changed=true;}}
 return [...s];}
function entry(d,ids,preferred){const s=new Set(ids);const candidates=[preferred,...ids].filter((x,i,a)=>s.has(x)&&a.indexOf(x)===i);return candidates.find(r=>walk(d,r,s).size===s.size&&!d.edges.some(e=>type(e)==='control'&&!s.has(e.from)&&s.has(e.to)&&e.to!==r));}
function refresh(d){for(const h of list(d)){const s=new Set(h.memberNodes);h.childIds=list(d).filter(x=>x.parentId===h.id).map(x=>x.id);const edges=d.edges.filter(e=>s.has(e.from)!==s.has(e.to)).map(e=>({id:e.id,from:e.from,to:e.to,type:type(e),direction:s.has(e.to)?'in':'out',originalType:e.flowType||e.edgeType||e.type||e.kind||null}));h.boundaryControlFlows=edges.filter(e=>e.type==='control');h.boundaryObjectFlows=edges.filter(e=>e.type==='object');h.interface={inputs:edges.filter(e=>e.direction==='in'),outputs:edges.filter(e=>e.direction==='out')};const ns=d.nodes.filter(n=>s.has(n.id));if(ns.length){const pad=12+list(d).filter(x=>x.id!==h.id&&ancestors(d,x.parentId).has(h.id)).length*8;const x=Math.min(...ns.map(n=>n.x||0))-pad,y=Math.min(...ns.map(n=>n.y||0))-pad;h.geometry={x,y,width:Math.max(...ns.map(n=>(n.x||0)+(n.width||0)))-x+pad,height:Math.max(...ns.map(n=>(n.y||0)+(n.height||0)))-y+pad};}h.savedMembership=[...h.memberNodes];}return list(d);}
function create(d,root,mode='root',targetId=null){const target=get(d,targetId);let parentId=null,ids,children=[];
 if(mode==='nested'){parentId=target.id;root=target.entryNode;ids=[...target.memberNodes];children=[...target.childIds];}
 else if(mode==='enclosing'){parentId=target.parentId;root=target.entryNode;ids=maximal(d,root,parentId);if(!subset(new Set(target.memberNodes),new Set(ids)))ids=[...target.memberNodes];}
 else {const containing=list(d).filter(h=>h.memberNodes.includes(root)).sort((a,b)=>ancestors(d,b.id).size-ancestors(d,a.id).size);parentId=containing[0]?.id||null;ids=maximal(d,root,parentId);}
 if(mode!=='nested')children=list(d).filter(h=>h.parentId===parentId&&subset(new Set(h.memberNodes),new Set(ids))).map(h=>h.id);
 const v=validate(d,ids,root,parentId,null,children);if(!v.ok)throw Error(v.message);
 const id='H-'+(typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2));const h={id,name:'Subactivity',entryNode:root,memberNodes:ids,parentId,childIds:children};list(d).push(h);for(const c of children)get(d,c).parentId=id;refresh(d);d.meta=d.meta||{};d.meta.processAlgebraSynchronized=false;return h;}
function remove(d,id){
 const hierarchies=list(d);
 const index=hierarchies.findIndex(h=>h.id===id);
 if(index<0)throw Error('Subactivity not found.');
 const [removed]=hierarchies.splice(index,1);
 for(const h of hierarchies){
  if(h.parentId===id)h.parentId=removed.parentId;
 }
 refresh(d);
 d.meta=d.meta||{};
 d.meta.processAlgebraSynchronized=false;
}
function proposal(d,h,ids,groups){const r=entry(d,ids,h.entryNode);if(!r)return {ok:false,message:'Multiple independent entry branches or no valid entry.'};return {...validate(d,ids,r,h.parentId,h.id,h.childIds,groups),root:r};}
function candidates(d,h,ids){const s=new Set(ids),out=Object.create(null),groups=parallelGroups(d);for(const n of d.nodes){const inside=s.has(n.id),next=inside?ids.filter(x=>x!==n.id):[...ids,n.id];const v=proposal(d,h,next,groups);if(inside)out[n.id]=v.ok?'removable':'fixed';else if(v.ok&&d.edges.some(e=>e.from===n.id&&s.has(e.to)||e.to===n.id&&s.has(e.from)))out[n.id]='addable';}return out;}
function accept(d,h,ids){const v=proposal(d,h,ids);if(!v.ok)throw Error(v.message);h.memberNodes=[...ids];h.entryNode=v.root;for(const x of list(d))if(x.id!==h.id&&x.parentId===h.parentId&&subset(new Set(x.memberNodes),new Set(ids)))x.parentId=h.id;refresh(d);d.meta=d.meta||{};d.meta.processAlgebraSynchronized=false;return h;}
function conversionData(d){
 const copy=structuredClone({nodes:d.nodes,edges:d.edges,hierarchies:d.hierarchies||[]});
 refresh(copy);
 return {...copy,processAlgebraSynchronized:d.meta?.processAlgebraSynchronized===true};
}
function semanticSignature(d){
 const members=new Set((d.hierarchies||[]).flatMap(h=>h.memberNodes));
 const ordered=records=>records.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const edges=d.edges.filter(e=>members.has(e.from)||members.has(e.to));
 const endpoints=new Set(edges.flatMap(e=>[e.from,e.to]));
 return JSON.stringify([
  ordered(d.nodes.filter(n=>members.has(n.id)||endpoints.has(n.id)).map(n=>[n.id,n.type,n.originalNodeType,n.label])),
  ordered(edges.map(e=>[e.id,e.from,e.to,type(e),e.flowType||e.edgeType||e.type||e.kind,e.label,e.guard])),
  ordered((d.hierarchies||[]).map(h=>[h.id,h.name,h.entryNode,h.parentId??null,[...h.memberNodes].sort()]))
 ]);
}
return {list,get,type,walk,validate,validateDocument,maximal,entry,refresh,create,remove,proposal,candidates,accept,conversionData,semanticSignature};
});
