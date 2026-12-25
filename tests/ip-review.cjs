const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../public/js/hierarchy');
const M = require('../public/js/model');

function diagram(ids, links, types = {}) {
  return M.normalize({
    nodes: [...ids].map((id,i) => ({id, type:types[id] || 'action', x:100, y:100+i*150})),
    edges: links.map(([from,to,flowType='ControlFlow'],i) => ({id:'r'+i,from,to,flowType}))
  }).doc;
}

test('mixed crossings survive nested edit, reopening and conversion in both directions', () => {
  const d = diagram('ABCDXY',[['A','B'],['B','C'],['C','D'],['X','C','ObjectFlow'],['B','Y','ObjectFlow'],['C','Y','ObjectFlow']],{X:'object',Y:'object'});
  const before = structuredClone(d.edges);
  const outer = H.create(d,'A'), h = H.create(d,null,'nested',outer.id);
  H.accept(d,h,['B','C']);
  const copy = H.conversionData(M.normalize(M.serialize(d)).doc);
  const inner = H.get(copy,h.id);
  assert.equal(inner.parentId,outer.id);
  for (const e of before) {
    const edge = copy.edges.find(x=>x.id===e.id);
    assert.deepEqual([edge.from,edge.to,edge.flowType],[e.from,e.to,e.flowType]);
  }
  assert.deepEqual(inner.interface.inputs.map(e=>e.id),['r0','r3']);
  assert.deepEqual(inner.interface.outputs.map(e=>e.id),['r2','r4','r5']);
  assert.deepEqual(inner.boundaryObjectFlows.map(e=>e.id),['r3','r4','r5']);
  assert.deepEqual(inner.boundaryControlFlows.map(e=>e.id),['r0','r2']);
  assert.deepEqual(d.edges,before);
});

test('illegal accepts are atomic even across a series of failed attempts', () => {
  const d = diagram('ABCDE',[['A','B'],['B','C'],['C','D'],['D','E']]);
  const parent = H.create(d,'B'), h = H.create(d,null,'nested',parent.id);
  H.create(d,'D');
  const before = structuredClone(d);
  for (const ids of [[],['B','B','C','D','E'],['B','D','E'],['A','B','C','D','E'],['B','C','D'],['B','C','D','E','X']]) {
    assert.equal(H.proposal(d,h,ids).ok,false);
    assert.throws(()=>H.accept(d,h,ids));
    assert.deepEqual(d,before);
  }
});

test('three branches with a shared join reject every proper nonempty cut at fork', () => {
  const d = diagram('FABCJ',[['F','A'],['F','B'],['F','C'],['A','J'],['B','J'],['C','J']],{F:'fork',J:'join'});
  const h = H.create(d,'F');
  assert.equal(h.memberNodes.length,5);
  for(let mask=1;mask<7;mask++) {
    const ids=['F', ...[...'ABC'].filter((_,i)=>mask & (1<<i))];
    assert.throws(()=>H.accept(d,h,ids),/parallel/);
  }
  assert.equal(H.proposal(d,h,['A','B','C','J']).ok,false);
});

test('a nonmember geometrically inside the box stays outside', () => {
  const d=diagram('AXB',[['A','B']]);
  const h=H.create(d,'A');
  assert.deepEqual(h.memberNodes,['A','B']);
  assert.equal(H.candidates(d,h,h.memberNodes).X,undefined);
  assert.throws(()=>H.accept(d,h,['A','X','B']));
});

test('compare canonical spellings with UML class names through the conversion interface', () => {
  const run = names => {
    const d=M.prepare({nodes:names.map((type,i)=>({id:'n'+i,type})),edges:[]}).doc;
    H.create(d,'n0');
    return H.conversionData(M.prepare(M.serialize(d)).doc).nodes.map(n=>[n.type,n.originalNodeType]);
  };
  const names=['Decision','Merge','FlowFinal','ActivityFinal'];
  const canonical=run(names);
  const aliases=run(names.map(n=>n+'Node'));
  console.log('class-name import',JSON.stringify(aliases));
  assert.deepEqual(canonical.map(n=>n[0]),['decision','merge','flowfinal','final']);
  assert.deepEqual(aliases.map(n=>n[0]),canonical.map(n=>n[0]));
});

test('server and editor agree on side entries using documented endpoint aliases', () => {
  const validate = require('../server').validateDoc;
  const d=diagram('ABX',[['A','B']]);
  H.create(d,'A');
  d.edges.push({id:'side',from:'X',to:'B',type:'controlFlow'});
  assert.match(validate(d),/non-entry/);
  d.edges[1]={id:'side',source:'X',target:'B',type:'controlFlow'};
  assert.equal(H.validateDocument(M.prepare(d).doc).ok,false);
  assert.match(validate(d),/non-entry/);
});
