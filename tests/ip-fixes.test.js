'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../public/js/hierarchy');
const M = require('../public/js/model');
const L = require('../public/js/layout-engine');
const { validateDoc } = require('../server');

function region(edge) {
  return {
    lanes: [], nodes: ['A','B','X'].map(id => ({id, type:'action'})),
    edges: [{id:'inside', source:{id:'A'}, dst:'B'}, {id:'side', ...edge}],
    hierarchies: [{id:'h', entryNode:'A', memberNodes:['A','B']}]
  };
}

test('all endpoint spellings enforce the same single-entry rule without mutating input', () => {
  for (const src of ['from','source','src','start']) {
    for (const dst of ['to','target','dst','end']) {
      const d = region({[src]:{id:'X'}, [dst]:'B'});
      const before = structuredClone(d);
      assert.match(validateDoc(d), /non-entry/);
      assert.match(H.validateDocument(M.prepare(d).doc).message, /non-entry/);
      assert.deepEqual(d, before);
      d.edges[1][dst] = 'A';
      assert.equal(validateDoc(d), null);
      const reopened = M.prepare(M.serialize(M.prepare(d).doc)).doc;
      assert.equal(H.validateDocument(reopened).ok, true);
      assert.deepEqual(reopened.edges.map(e=>[e.id,e.from,e.to]), [['inside','A','B'],['side','X','A']]);
    }
  }
});

test('equivalent aliases agree and conflicting, missing or unknown endpoints fail closed', () => {
  const good = region({from:null,source:'X',src:{id:'X'},to:'A',end:'A'});
  assert.equal(validateDoc(good), null);
  assert.equal(H.validateDocument(M.prepare(good).doc).ok, true);
  for (const edge of [{from:'X',source:'B',to:'A'}, {from:'X',to:'A',dst:'B'},
                       {from:'X'}, {from:{},to:'A'}, {from:'unknown',to:'B'}]) {
    const d = region(edge);
    assert.match(validateDoc(d), /Conflicting|Invalid|unknown/);
    assert.throws(()=>M.prepare(d), /Conflicting|Invalid|unknown/);
  }
});

test('raw UML fork and join aliases cannot bypass split validation', () => {
  const d = structuredClone(require('../samples/hierarchy/parallel.json'));
  d.nodes.find(n=>n.id==='F').type = 'ForkNode';
  d.nodes.find(n=>n.id==='J').type = 'JoinNode';
  d.hierarchies = [{id:'h',entryNode:'F',memberNodes:['F','B']}];
  assert.match(validateDoc(d), /parallel branches/);
  assert.match(H.validateDocument(M.prepare(d).doc).message, /parallel branches/);
});

test('connected UML alternatives and distinct finals survive fresh and legacy imports', () => {
  for (const legacy of [false,true]) {
    const d = structuredClone(require('../samples/hierarchy/alternative.json'));
    d.nodes.push({id:'Z'});
    d.edges.push({id:'last',source:'M',target:'Z'});
    const names = {Q:'DecisionNode',M:'MergeNode',D:'FlowFinalNode',Z:'ActivityFinalNode'};
    for (const n of d.nodes) if (names[n.id]) {
      n.type = legacy ? 'action' : names[n.id];
      if (legacy) n.originalNodeType = names[n.id];
    }
    const doc = M.prepare(d).doc;
    const h = H.create(doc,'A');
    assert.equal(h.memberNodes.length,7);
    const copy = H.conversionData(M.prepare(M.serialize(doc)).doc);
    assert.deepEqual(Object.keys(names).map(id=>M.nodeById(copy,id).type), ['decision','merge','flowfinal','final']);
    assert.equal(L.shapeOf(M.nodeById(copy,'Q').type,'uml'),'diamond');
    assert.equal(L.shapeOf(M.nodeById(copy,'M').type,'uml'),'diamond');
    assert.equal(H.validateDocument(copy).ok,true);
  }
});

test('manual crossing routes and mixed boundary interfaces survive nested edits and reload', () => {
  const d = M.prepare(require('../samples/hierarchy/object-flow.json')).doc;
  Object.assign(d.edges[1], {manual:true, sourcePort:{side:'right',ratio:0.5}, targetPort:{side:'left',ratio:0.5},
    waypoints:[{x:200,y:270},{x:200,y:190},{x:390,y:190},{x:390,y:220},{x:240,y:220},{x:240,y:270}]});
  const before = M.serialize(d).edges;
  const outer = H.create(d,'A');
  const inner = H.create(d,null,'nested',outer.id);
  H.accept(d,inner,['B']);
  const saved = M.serialize(d);
  assert.deepEqual(saved.edges,before);
  assert.equal(validateDoc(saved),null);
  const reopened = M.prepare(saved).doc;
  assert.deepEqual(M.serialize(reopened).edges,before);
  const h = H.get(H.conversionData(reopened),inner.id);
  assert.deepEqual(h.interface.inputs.map(e=>[e.id,e.type]),[['e0','control'],['e1','object']]);
  assert.deepEqual(h.interface.outputs.map(e=>[e.id,e.type]),[['e2','object']]);
});

test('numeric hierarchy references match normalized endpoints and preserve the input', () => {
  const d = {lanes:[], nodes:[{id:1},{id:2}], edges:[{id:'e',source:1,target:{id:2}}],
    hierarchies:[{id:'h',entryNode:1,memberNodes:[1,2]}]};
  const before = structuredClone(d);
  assert.equal(validateDoc(d),null);
  const doc = M.prepare(d).doc;
  assert.equal(H.validateDocument(doc).ok,true);
  assert.deepEqual(doc.hierarchies[0].memberNodes,['1','2']);
  assert.equal(doc.hierarchies[0].entryNode,'1');
  assert.deepEqual(d,before);
  d.hierarchies[0].memberNodes.push('2');
  assert.match(validateDoc(d),/Duplicate member/);
});
