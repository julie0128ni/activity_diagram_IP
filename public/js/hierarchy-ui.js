/* SVG and context menus for the hierarchy module. */
(function(root){'use strict';const H=root.ActivityHierarchy;let draft=null, menu=null, api=null, lockedControls=[];
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function close(){if(menu)menu.remove();menu=null;}
function setDraft(value){
 draft=value;
 if(value){
  lockedControls=[...document.querySelectorAll('.toolbar,#sidebar,dialog')].filter(el=>!el.inert);
  for(const el of lockedControls)el.inert=true;
  api.svg.focus({preventScroll:true});
 }else{
  for(const el of lockedControls)el.inert=false;
  lockedControls=[];
 }
}
function reset(){setDraft(null);close();}
function markup(d,{selectedId,clean=false}={}){
 if(!d.hierarchies?.length)return '';
 if(!draft)H.refresh(d);
 return d.hierarchies.filter(h=>h.geometry).sort((a,b)=>b.geometry.width*b.geometry.height-a.geometry.width*a.geometry.height).map(h=>{
  const {x,y,width,height}=h.geometry;
  const r=`x="${x}" y="${y}" width="${width}" height="${height}" rx="8"`;
  let stroke='#475569';
  if(!clean){
   if(draft?.id===h.id)stroke='#8b5cf6';
   else if(selectedId===h.id)stroke='#2563eb';
  }
  return `<g data-hierarchy="${esc(h.id)}"><rect ${r} fill="none" stroke="${stroke}" stroke-width="2" stroke-dasharray="3 5" pointer-events="none"/>${clean?'':`<rect ${r} fill="none" stroke="transparent" stroke-width="12" vector-effect="non-scaling-stroke" pointer-events="stroke" style="cursor:pointer"/>`}</g>`;
 }).join('');
}
function boundaryAt(e,svg){
 const hit=e.target.closest('[data-hierarchy]');
 if(!hit)return null;
 const matrix=hit.getScreenCTM();
 if(!matrix)return hit;
 const scale=Math.hypot(matrix.a,matrix.b);
 const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
 let best=hit,distance=Infinity;
 for(const rect of svg.querySelectorAll('[data-hierarchy] rect[pointer-events="stroke"]')){
  const {x,y,width,height}=rect.getBBox();
  const radius=Math.min(rect.rx.baseVal.value,width/2,height/2);
  const dx=Math.abs(point.x-x-width/2)-width/2+radius;
  const dy=Math.abs(point.y-y-height/2)-height/2+radius;
  const current=Math.abs(Math.hypot(Math.max(dx,0),Math.max(dy,0))+Math.min(Math.max(dx,dy),0)-radius);
  if(current*scale<=Number(rect.getAttribute('stroke-width'))/2&&current<distance){best=rect.parentElement;distance=current;}
 }
 return best;
}
function colors(d){if(!draft)return {};const h=H.get(d,draft.id);return h?H.candidates(d,h,draft.ids):{};}
function popup(e,items){close();menu=document.createElement('div');menu.className='hierarchy-menu';for(const [label,fn] of items){const b=document.createElement('button');b.textContent=label;b.disabled=!fn;b.addEventListener('click',()=>{close();try{fn();}catch(err){api.toast(err.message,5000);}});menu.append(b);}document.body.append(menu);menu.style.left=Math.max(0,Math.min(e.clientX,innerWidth-menu.offsetWidth-6))+'px';menu.style.top=Math.max(0,Math.min(e.clientY,innerHeight-menu.offsetHeight-6))+'px';if(draft)menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});}
function create(root,mode,id){api.mutate(()=>H.create(api.state.doc,root,mode,id),{hierarchyEdit:true});api.toast('Subactivity created. Save to persist.');}
function remove(id){api.mutate(()=>H.remove(api.state.doc,id),{hierarchyEdit:true});api.toast('Subactivity removed. Save to persist.');}
function reject(){close();setDraft(null);api.restoreHierarchyControls();api.svg.focus({preventScroll:true});api.render();api.toast('Update rejected.');}
function accept(){const d=api.state.doc,h=H.get(d,draft.id);const ids=draft.ids;const v=H.proposal(d,h,ids);if(!v.ok)throw Error(v.message);api.mutate(()=>H.accept(d,h,ids),{hierarchyEdit:true,acceptHierarchyDraft:true});setDraft(null);api.restoreHierarchyControls();api.svg.focus({preventScroll:true});api.render();api.save();}
function selectBoundary(id){
 // The boundary handles pointerdown before the editor's double-click tracking.
 api.state.lastDown=null;
 api.svg.focus({preventScroll:true});
 api.select('hierarchy',id);
 api.render();
}
function attach(a){api=a;const svg=a.svg;
 svg.addEventListener('contextmenu',e=>{
  const d=a.state.doc;
  if(!d||e.defaultPrevented)return;
  const node=e.target.closest('[data-kind="node"]');
  const boundary=node?null:boundaryAt(e,svg);
  if(!node&&!boundary)return;
  e.preventDefault();
  if(draft){
   if(boundary?.dataset.hierarchy===draft.id){
    popup(e,[['Modify Subactivity',null],['Accept Update',accept],['Reject Update',reject]]);
   }else a.toast('Accept or reject the current update first.');
   return;
  }
  if(node){
   const id=node.dataset.id;
   popup(e,[['Create Subactivity Rooted Here',()=>create(id,'root')]]);
   return;
  }
  const id=boundary.dataset.hierarchy;
  selectBoundary(id);
  popup(e,[
   ['Create Enclosing Subactivity',()=>create(null,'enclosing',id)],
   ['Create Nested Subactivity',()=>create(null,'nested',id)],
   ['Remove Subactivity',()=>remove(id)],
   ['Modify Subactivity',()=>{
    if(a.state.drag)return;
    const h=H.get(d,id);
    setDraft({id,ids:[...h.memberNodes],entryNode:h.entryNode});
    a.render();
    a.toast('Orange: removable; green: addable; blue: fixed. Right-click boundary to accept or reject.');
   }]
  ]);
 });
 svg.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  close();
  const node=e.target.closest('[data-kind="node"]');
  if(draft){
   e.stopImmediatePropagation();
   e.preventDefault();
   if(!node)return;
   const id=node.dataset.id;
   const h=H.get(a.state.doc,draft.id);
   const next=draft.ids.includes(id)?draft.ids.filter(x=>x!==id):[...draft.ids,id];
   const v=H.proposal(a.state.doc,h,next);
   if(v.ok){
    draft.ids=next;
    draft.entryNode=v.root;
   }else a.toast(v.message,5000);
   a.render();
   return;
  }
  const boundary=node?null:boundaryAt(e,svg);
  if(!boundary)return;
  e.stopImmediatePropagation();
  selectBoundary(boundary.dataset.hierarchy);
 },true);
 document.addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target))close();},true);
 window.addEventListener('keydown',e=>{if(!draft)return;if(e.key==='Escape'){e.stopImmediatePropagation();reject();}else if(e.key!=='Tab'&&!(menu?.contains(e.target)&&(e.key==='Enter'||e.key===' '))){e.stopImmediatePropagation();e.preventDefault();}},true);
 // Native inert blocks focus and interaction; capture also stops dispatched form events.
 for(const type of ['input','change']){
  document.addEventListener(type,e=>{
   if(draft&&!menu?.contains(e.target)){
    e.preventDefault();
    e.stopImmediatePropagation();
   }
  },true);
 }
 document.addEventListener('click',e=>{if(draft&&!menu?.contains(e.target)&&!svg.contains(e.target)&&e.target.closest('button,input,select,textarea')){e.preventDefault();e.stopImmediatePropagation();a.toast('Accept or reject the subactivity update first.');}},true);
}
root.HierarchyUI={attach,markup,colors,reset,active:()=>!!draft,proposedEntry:()=>draft?.entryNode??null};})(window);
