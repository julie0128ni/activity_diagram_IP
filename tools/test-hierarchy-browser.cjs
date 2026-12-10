'use strict';
// Browser acceptance tests driven through Chrome DevTools Protocol.
const {spawn}=require('node:child_process'), fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path'), assert=require('node:assert/strict'), {once}=require('node:events');

const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<100;i++){const value=await fn();if(value)return value;await delay(100);}throw Error('Timed out waiting for browser state');}
(async()=>{
 if(Number(process.versions.node.split('.')[0])<22||typeof WebSocket!=='function'){
  throw Error('Browser E2E requires Node.js 22+ with global WebSocket enabled. Current runtime: '+process.version);
 }
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'subactivity-browser-'));
 process.env.DATA_DIR=path.join(tmp,'data'); const server=require('../server'); let chrome,ws;
 try{
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const executable=process.env.CHROME_PATH || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'chromium');
  chrome=spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+tmp,'--window-size=1440,1200','about:blank'],{windowsHide:true,stdio:'ignore'});
  let launchError;
  chrome.once('error',error=>{launchError=error;});
  const port=await until(async()=>{
   if(launchError||chrome.exitCode!==null)throw Error(launchError?.message||('Chrome exited with code '+chrome.exitCode));
   try{return (await fs.readFile(path.join(tmp,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];}catch{}}).catch(error=>{
   throw Error('Could not start Chrome/Chromium ('+executable+'). Set CHROME_PATH to a working Chrome/Chromium executable. '+error.message);
  });
  const version=await (await fetch('http://127.0.0.1:'+port+'/json/version')).json();
  console.log('Browser E2E runtime: '+process.version+' / '+version.Browser);
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await once(ws,'open');
  let sequence=0;const pending=new Map(),consoleErrors=[],networkFailures=[];
  ws.addEventListener('message',e=>{
   const msg=JSON.parse(e.data),req=pending.get(msg.id);
   if(req){pending.delete(msg.id);msg.error?req.reject(Error(msg.error.message)):req.resolve(msg.result);}
   if(msg.method==='Runtime.exceptionThrown')consoleErrors.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text);
   if(msg.method==='Runtime.consoleAPICalled'&&msg.params.type==='error')consoleErrors.push(msg.params.args.map(a=>a.value||a.description).join(' '));
   if(msg.method==='Log.entryAdded'&&msg.params.entry.level==='error')consoleErrors.push(msg.params.entry.text);
   if(msg.method==='Network.loadingFailed')networkFailures.push(msg.params.errorText);
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{const commandId=++sequence; const timer=setTimeout(()=>{pending.delete(commandId);reject(Error('Chrome command timed out: '+method));},8000);pending.set(commandId,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});ws.send(JSON.stringify({id:commandId,method,params}));});
  const run=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const rect=selector=>run('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');if(!el)return null; const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  async function click({x,y},button='left'){await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button,clickCount:1});}
  async function pressKey(key, windowsVirtualKeyCode) {
   await send('Input.dispatchKeyEvent', {type:'keyDown', key, code:key, windowsVirtualKeyCode});
   await send('Input.dispatchKeyEvent', {type:'keyUp', key, code:key, windowsVirtualKeyCode});
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable'); ws.addEventListener('message', e=>{if(JSON.parse(e.data).method==='Page.javascriptDialogOpening')void send('Page.handleJavaScriptDialog',{accept:true});}); await send('Page.setDownloadBehavior',{behavior:'deny'}); await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
  await until(()=>run('document.readyState==="complete"&&!!window.HierarchyUI'));


  const node=id=>'[data-kind="node"][data-id="'+id+'"]';
  const frame=id=>'[data-hierarchy="'+id+'"] rect';
  const state=()=>run('__editor.state.doc.hierarchies||[]');
  const current=async id=>(await state()).find(h=>h.id===id);
  const colors=(id,kind)=>run(`document.querySelector(${JSON.stringify(node(id))}).classList.contains(${JSON.stringify('hierarchy-'+kind)})`);
  const stroke=id=>run(`document.querySelector(${JSON.stringify(frame(id))}).getAttribute('stroke')`);
  const boundary=(id,offset=0)=>until(()=>run(`(()=>{const e=document.querySelector(${JSON.stringify(frame(id))}),r=e?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+${offset}*e.getScreenCTM().d}:null;})()`));
  async function open(point){await click({x:3,y:3});await click(point,'right');}
  async function choose(label){
   const button=await until(()=>run(`(()=>{const b=[...document.querySelectorAll('.hierarchy-menu button')].find(e=>e.textContent===${JSON.stringify(label)}&&!e.disabled);if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`));
   await click(button);
  }
  async function region(id,label){await open(await boundary(id));await choose(label);}
  async function create(id,count=1){
   await open(await until(()=>rect(node(id))));
   await choose('Create Subactivity Rooted Here');
   await until(async()=> (await state()).length===count);
   return (await state()).at(-1);
  }
  async function load(name, change) {
   let file = path.resolve(__dirname, '../samples/hierarchy', name + '.json');
   const data = JSON.parse(await fs.readFile(file, 'utf8'));
   if (change) {
    change(data);
    file = path.join(tmp, data.name + '.json');
    await fs.writeFile(file, JSON.stringify(data));
   }
   const { root } = await send('DOM.getDocument');
   const { nodeId } = await send('DOM.querySelector', {nodeId:root.nodeId, selector:'#file-input'});
   await send('DOM.setFileInputFiles', {nodeId, files:[file]});
   const importedName = path.basename(file, '.json');
   await until(()=>run('document.querySelector("#doc-name").value==='+JSON.stringify(importedName)));
   await until(()=>rect(node(data.nodes[0].id)));
  }
  async function toggle(id,before,after){
   assert.equal(await colors(id,before),true,id+' before');
   await click(await rect(node(id)));
   await until(()=>colors(id,after));
  }
  async function blocked(id,reason){
   await click(await rect(node(id)));
   assert.match(await run('document.querySelector("#toast").textContent'),reason);
  }
  const note=(ids,message)=>console.log('PASS '+ids+' '+message);

  await load('sequence');
  const initial=await create('A2');
  const id=initial.id;
  assert.deepEqual(initial.memberNodes,['A2','A3','A4','A5']);
  note('1–2','Node menu and maximal sequence');
  await region(id,'Modify Subactivity');
  assert.equal(await stroke(id),'#8b5cf6');
  await toggle('A5','removable','addable');
  await toggle('A4','removable','addable');
  assert.equal(await colors('A3','removable'),true);
  await toggle('A4','addable','removable');
  assert.equal(await colors('A3','fixed'),true);
  for(const [n,expected] of [['A3','rgb(96, 165, 250)'],['A4','rgb(245, 158, 11)'],['A5','rgb(34, 197, 94)']]){
   assert.equal(await run(`getComputedStyle(document.querySelector(${JSON.stringify(node(n)+' .shape-rect')})).fill`),expected);
  }
  await toggle('A5','addable','removable');
  await toggle('A2','removable','addable');
  assert.equal(await run('HierarchyUI.proposedEntry()'),'A3');
  assert.equal((await current(id)).entryNode,'A2');
  await toggle('A2','addable','removable');
  assert.equal(await run('HierarchyUI.proposedEntry()'),'A2');
  await toggle('A5','removable','addable');
  assert.deepEqual(await current(id),initial);
  const box=(id)=>run(`['x','y','width','height'].map(k=>+document.querySelector(${JSON.stringify(frame(id))}).getAttribute(k))`);
  const originalBox=[initial.geometry.x,initial.geometry.y,initial.geometry.width,initial.geometry.height];
  assert.deepEqual(await box(id),originalBox);
  await open(await boundary(id));
  assert.deepEqual(await run('[...document.querySelectorAll(".hierarchy-menu button")].map(x=>[x.textContent,x.disabled])'),[['Modify Subactivity',true],['Accept Update',false],['Reject Update',false]]);
  await choose('Reject Update');
  assert.equal(await run('HierarchyUI.active()'),false);
  assert.deepEqual(await current(id),initial);
  assert.deepEqual(await box(id),originalBox);
  assert.notEqual(await stroke(id),'#8b5cf6');
  note('8–13, 23','Membership colors, draft entry, geometry, and Reject');
  await region(id,'Modify Subactivity');
  await toggle('A5','removable','addable');
  await toggle('A2','removable','addable');
  await run('window.brokenEdge=__editor.state.doc.edges.splice(2,1)[0]');
  await region(id,'Accept Update');
  assert.equal(await run('HierarchyUI.active()'),true);
  assert.match(await run('document.querySelector("#toast").textContent'),/no valid entry/);
  assert.deepEqual(await current(id),initial);
  assert.deepEqual(await fs.readdir(process.env.DATA_DIR),[]);
  await run('__editor.state.doc.edges.splice(2,0,window.brokenEdge)');
  await region(id,'Accept Update');
  const accepted=await current(id);
  assert.deepEqual(accepted.memberNodes,['A3','A4']);
  assert.equal(accepted.entryNode,'A3');
  assert.deepEqual(accepted.interface.inputs.map(e=>e.id),['e1']);
  assert.deepEqual(accepted.interface.outputs.map(e=>e.id),['e3']);
  assert.notDeepEqual(await box(id),originalBox);
  assert.equal(await run('HierarchyUI.active()'),false);
  await until(async()=>{try{return JSON.parse(await fs.readFile(path.join(process.env.DATA_DIR,'sequence.json'),'utf8')).hierarchies[0].entryNode==='A3';}catch{}});
  note('22','Invalid acceptance retained the draft; valid acceptance committed, redrew, and saved');
  await region(id,'Create Enclosing Subactivity');
  const outer=(await state()).at(-1);
  assert.deepEqual(outer.memberNodes,['A3','A4','A5']);
  assert.equal((await current(id)).parentId,outer.id);
  assert.ok(outer.geometry.x<(await current(id)).geometry.x);
  await region(id,'Create Nested Subactivity');
  const child=(await state()).at(-1);
  assert.deepEqual(child.memberNodes,['A3','A4']);
  assert.equal(child.parentId,id);
  assert.ok(child.geometry.x>(await current(id)).geometry.x);
  await boundary(child.id);
  const overlap=await boundary(id,3.25);
  assert.equal(await run(`document.elementFromPoint(${overlap.x},${overlap.y}).closest('[data-hierarchy]').dataset.hierarchy`),child.id);
  await click(overlap);
  assert.equal(await stroke(id),'#2563eb');
  for(const h of [child,outer]){
   await click(await boundary(h.id,-2));
   assert.equal(await stroke(h.id),'#2563eb');
  }
  await click(await rect(node('A3')));
  await until(()=>run('document.querySelector(".node.selected")?.dataset.id==="A3"'));
  const inside=await create('A3',4);
  assert.equal(inside.parentId,child.id);
  assert.deepEqual(inside.memberNodes,['A3','A4']);
  await region(inside.id,'Modify Subactivity');
  assert.equal(await colors('A5','addable'),false);
  await blocked('A5',/parent boundary/);
  await region(inside.id,'Reject Update');
  note('3–7, 20','Enclosing and nested regions, identical membership, overlapping hit targets, parent restriction');
  const saved=await state();
  await click({x:3,y:3});
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
  await until(async()=>{try{return JSON.parse(await fs.readFile(path.join(process.env.DATA_DIR,'sequence.json'),'utf8')).hierarchies.length===4;}catch{}});
  await run('localStorage.clear()');
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/?doc=sequence'});
  await until(()=>run('window.__editor?.state.doc?.hierarchies?.length===4'));
  assert.deepEqual(await state(),saved);
  note('24','Reopened four hierarchy levels from isolated server storage');
  await load('side-entry');
  let r=await create('B');
  await region(r.id,'Modify Subactivity');
  assert.equal(await colors('C','addable'),false);
  await blocked('C',/entry branches|external control/i);
  await region(r.id,'Reject Update');
  note('14','Invalid side entry blocked');

  await click(await rect(node('X')));
  await until(()=>run('document.querySelector(".node.selected")?.dataset.id === "X"'));
  const sideEntrySnapshot = await run('JSON.stringify(__editor.state.doc)');
  await click(await boundary(r.id));
  assert.equal(await stroke(r.id), '#2563eb');
  await pressKey('Delete', 46);
  await pressKey('Backspace', 8);
  assert.equal(await run('JSON.stringify(__editor.state.doc)'), sideEntrySnapshot,
   'Delete and Backspace on the selected boundary must preserve X, e3, and the hierarchy');
  assert.deepEqual(await run('__editor.state.sel'), {kind:'hierarchy', id:r.id});
  assert.equal(await run('document.querySelector(".node.selected")'), null);
  assert.ok(await run(`document.querySelector('#props').textContent.includes(${JSON.stringify(r.id)})`));
  await click(await rect(node('X')));
  await until(()=>run('document.querySelector(".node.selected")?.dataset.id === "X"'));
  assert.equal(await stroke(r.id), '#475569');
  assert.equal(await run('document.querySelector("#props h2").textContent'), '節點 · X');
  await pressKey('Delete', 46);
  await until(async()=> !(await rect(node('X'))));
  assert.equal(await run('__editor.state.doc.edges.some(e=>e.id==="e3")'), false);
  assert.deepEqual(await current(r.id), r);
  note('P1','Delete and Backspace preserve X, e3 and the selected hierarchy; reselecting X restores node deletion');

  await load('alternative');
  r=await create('A');
  assert.deepEqual([...r.memberNodes].sort(),['A','B','C','D','M','Q']);
  await region(r.id,'Modify Subactivity');
  assert.equal(await colors('Q','fixed'),true);
  await blocked('Q',/independent entry branches/);
  await region(r.id,'Reject Update');
  note('15','Decision/Merge and invalid Decision removal');
  await load('parallel');
  r=await create('F');
  assert.deepEqual([...r.memberNodes].sort(),['B','C','D','F','J']);
  await region(r.id,'Modify Subactivity');
  await blocked('F',/independent entry branches/);
  await toggle('D','removable','addable');
  await toggle('J','removable','addable');
  assert.equal(await colors('C','fixed'),true);
  await blocked('C',/Fork F.*join J/);
  await region(r.id,'Reject Update');
  await region(r.id,'Remove Subactivity');
  r=await create('B');
  assert.deepEqual(r.memberNodes,['B']);
  await region(r.id,'Modify Subactivity');
  assert.equal(await colors('J','addable'),false);
  await blocked('J',/entry branches|external control/i);
  await region(r.id,'Reject Update');
  note('16–17, 21','Full Fork/Join, external Join, partial synchronized branch and invalid Fork removal');

  await load('parallel', data => {
   data.name = 'parallel-uml-aliases';
   data.nodes.find(n => n.id === 'F').type = 'ForkNode';
   data.nodes.find(n => n.id === 'J').type = 'JoinNode';
  });
  assert.deepEqual(await run('__editor.state.doc.nodes.filter(n=>n.id==="F"||n.id==="J").map(n=>n.type)'), ['fork','join']);
  r = await create('F');
  assert.deepEqual([...r.memberNodes].sort(), ['B','C','D','F','J']);
  await region(r.id, 'Modify Subactivity');
  await toggle('D', 'removable', 'addable');
  await toggle('J', 'removable', 'addable');
  assert.equal(await colors('C', 'fixed'), true);
  await blocked('C', /Fork F.*join J/);
  assert.deepEqual(await current(r.id), r);
  await region(r.id, 'Accept Update');
  const legalMembers = ['B','C','F'];
  assert.deepEqual([...(await current(r.id)).memberNodes].sort(), legalMembers);
  await until(async () => {
   const saved = path.join(process.env.DATA_DIR, 'parallel-uml-aliases.json');
   try {
    const stored = JSON.parse(await fs.readFile(saved, 'utf8'));
    assert.deepEqual([...stored.hierarchies[0].memberNodes].sort(), legalMembers);
    return true;
   } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
   }
  });
  note('P2','File import maps ForkNode/JoinNode; C stays fixed and Accept saves only B,C,F');

  await load('parallel',g=>{
   g.nodes.push({...g.nodes[1],id:'X',label:'X',x:565,y:140});
   g.edges.push({id:'outside',from:'X',to:'C',type:'controlFlow'});
   g.name='parallel-exits';
  });
  r=await create('F');
  assert.deepEqual(r.memberNodes,['F']);
  assert.deepEqual(r.interface.outputs.map(e=>[e.id,e.from,e.to]),[['e0','F','B'],['e1','F','C']]);
  note('18','Two outgoing control flows preserved');
  await load('object-flow');
  r=await create('A');
  await region(r.id,'Modify Subactivity');
  await toggle('Y','removable','addable');
  await region(r.id,'Accept Update');
  assert.deepEqual((await current(r.id)).boundaryObjectFlows.map(e=>[e.id,e.originalType,e.from,e.to]),[['e1','objectFlow','X','B'],['e2','objectFlow','B','Y']]);
  note('19','Object-flow IDs, types and endpoints preserved');
  await load('nested');
  assert.equal((await state()).length,3);
  assert.equal((await current('processing-detail')).parentId,'processing');
  console.log('PASS nested sample import');

  const loaded=await state();
  const invalid=JSON.parse(await fs.readFile(path.resolve(__dirname,'../samples/hierarchy/nested.json'),'utf8'));
  invalid.hierarchies[0].parentId='processing-detail';
  assert.equal(await run(`__editor.loadInput(${JSON.stringify(invalid)},'cyclic',true)`),false);
  assert.match(await run('document.querySelector("#toast").textContent'),/parent cycle/i);
  assert.deepEqual(await state(),loaded);
  console.log('PASS QA invalid import leaves the current hierarchy intact');

  // Zoom out far enough that a 12-unit scaling hit area occupies fewer than four pixels.
  await run('window.qaView={...__editor.state.view};__editor.state.view={x:150,y:135,k:0.25};__editor.render()');
  const small=await boundary('payment-sequence');
  await click({x:small.x,y:small.y-3.7});
  assert.equal(await stroke('payment-sequence'),'#2563eb');
  await click(await boundary('processing-detail'));
  assert.equal(await stroke('processing-detail'),'#2563eb');
  await run('__editor.state.view=window.qaView;__editor.render()');
  console.log('PASS QA nested boundary remains selectable at low zoom');


  const draftData=JSON.parse(await fs.readFile(path.resolve(__dirname,'../samples/hierarchy/sequence.json'),'utf8'));
  draftData.meta={processAlgebraSynchronized:true};
  draftData.hierarchies=[{id:'isolation',entryNode:'A2',memberNodes:['A2','A3','A4','A5'],parentId:null}];
  assert.equal(await run(`__editor.loadInput(${JSON.stringify(draftData)},'isolation',true)`),true);
  await boundary('isolation');
  await click(await until(()=>rect(node('A3'))));
  await until(()=>rect('#props textarea[data-field="label"]'));
  const committed=()=>run('JSON.stringify(__editor.state.doc)');
  const original=await committed();
  const originalBounds=await box('isolation');
  await region('isolation','Modify Subactivity');
  await toggle('A5','removable','addable');
  assert.equal(await run('!!document.querySelector("#props [data-field]")'),false,
   'selecting the hierarchy replaces the editable node properties');
  await run(`(()=>{const shape=document.querySelector('#opt-uml');shape.checked=!shape.checked;shape.dispatchEvent(new Event('change',{bubbles:true}));const name=document.querySelector('#doc-name');name.value='draft-leak';name.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  assert.equal(await committed(),original,'form changes must not write through the draft');
  assert.equal(await run('__editor.state.name'),'isolation');
  assert.equal(await run(`__editor.loadInput(${JSON.stringify(draftData)},'replacement',true)`),false);
  await run('__editor.save()');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.equal(await run('!!document.activeElement.closest(".toolbar,#sidebar")'),false);
  for(const [key,code,vk,modifiers] of [['Delete','Delete',46,0],['z','KeyZ',90,2],['s','KeyS',83,2]]){
   await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,modifiers});
   await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,modifiers});
  }
  assert.equal(await committed(),original);
  assert.deepEqual(await box('isolation'),originalBounds);
  assert.equal(await run('HierarchyUI.active()'),true);
  await open(await boundary('isolation'));
  assert.equal(await run('document.activeElement.textContent'),'Accept Update');
  async function menuKey(key,windowsVirtualKeyCode){
   const params={key,code:key,windowsVirtualKeyCode};
   await send('Input.dispatchKeyEvent',{...params,type:'keyDown',text:key==='Enter'?'\r':undefined});
   await send('Input.dispatchKeyEvent',{...params,type:'keyUp'});
  }
  await menuKey('Tab',9);
  assert.equal(await run('document.activeElement.textContent'),'Reject Update');
  await menuKey('Enter',13);
  await until(()=>run('!HierarchyUI.active()'));
  assert.equal(await run('document.querySelector("#doc-name").value'),'isolation');
  assert.equal(await committed(),original);
  assert.equal(await run('document.querySelector(".toolbar").inert'),false);
  await click(await rect(node('A3')));
  assert.equal(await run('document.querySelector("#props input[data-field=x]").value'),'270');
  await run(`(()=>{const field=document.querySelector('#props input[data-field="x"]');field.focus();field.value=300;field.dispatchEvent(new Event('change',{bubbles:true}));field.blur();})()`);
  assert.equal(await run('__editor.state.doc.nodes.find(n=>n.id==="A3").x'),300);
  assert.equal(await run('__editor.state.doc.meta.processAlgebraSynchronized'),true);
  await run(`(()=>{const field=document.querySelector('#props select[data-field="type"]');field.focus();field.value='decision';field.dispatchEvent(new Event('change',{bubbles:true}));field.blur();})()`);
  assert.equal(await run('__editor.state.doc.nodes.find(n=>n.id==="A3").type'),'decision');
  assert.equal(await run('__editor.state.doc.meta.processAlgebraSynchronized'),false);
  console.log('PASS targeted QA draft isolation and semantic versus geometric changes');

  const fileUrl='file:///'+path.resolve(__dirname,'../public/index.html').replace(/\\/g,'/');
  await run('__editor.state.dirty=false');
  await send('Page.navigate',{url:fileUrl});
  await until(()=>run('document.readyState===\"complete\"&&!!window.ActivityStorage'));
  const localPayload={meta:{name:'local-hierarchy'},lanes:[{id:'L',name:'L'}],nodes:[{id:'A',lane:'L',type:'action',x:100,y:100}],edges:[],hierarchies:[{id:'local-h',entryNode:'A',memberNodes:['A'],parentId:null}]};
  await run('ActivityStorage.save("local-hierarchy",'+JSON.stringify(localPayload)+').then(()=>true)');
  const localSaved=await run('ActivityStorage.load("local-hierarchy")');
  assert.deepEqual(localSaved.hierarchies,localPayload.hierarchies);
  await send('Page.navigate',{url:fileUrl});
  await until(()=>run('document.readyState===\"complete\"&&!!window.ActivityStorage'));
  const localReopened=await run('ActivityStorage.load("local-hierarchy")');
  assert.deepEqual(localReopened.hierarchies,localPayload.hierarchies);
  await run('localStorage.clear()');
  console.log('PASS localStorage save and reopen');
  const appConsoleErrors=consoleErrors.filter(e=>!e.includes("Blocked attempt to show a 'beforeunload' confirmation panel"));
  assert.deepEqual(appConsoleErrors,[],'browser console errors');
  assert.deepEqual(networkFailures,[],'browser network failures');
  console.log('PASS browser console and network');

 }finally{ws?.close();chrome?.kill();server.close();await delay(500);if(path.dirname(path.resolve(tmp))===path.resolve(os.tmpdir())&&path.basename(tmp).startsWith('subactivity-browser-')){try{await fs.rm(tmp,{recursive:true,force:true,maxRetries:2});}catch{}}}
})().catch(e=>{console.error(e);process.exitCode=1});






