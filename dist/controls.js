// WebKit can match :focus-visible after a tap opens a native dialog.
// Preserve focus for Escape, Tab and the safe default action in confirmations.
document.addEventListener('pointerdown',()=>{
  document.documentElement.setAttribute('data-pointer','');
},{capture:true,passive:true});
document.addEventListener('keydown',event=>{
  if(!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.isComposing){
    document.documentElement.removeAttribute('data-pointer');
  }
},true);

// Keep feedback inside the active modal, including the browser's top layer.
let flashTimer;
function flash(message){
  const toast=$('#toast');
  const host=document.querySelector('dialog[open]')||document.body;
  if(toast.parentNode!==host)host.append(toast);
  toast.textContent=message;
  toast.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer=setTimeout(()=>toast.classList.remove('show'),2200);
}
function storageWarning(message){
  const warning=$('#storageWarning');
  warning.textContent=message;
  warning.hidden=false;
}

function clearFieldError(field){
  if(!field.hasAttribute('aria-invalid'))return;
  document.getElementById(field.id+'-error')?.remove();
  field.removeAttribute('aria-invalid');
  field.removeAttribute('aria-describedby');
}
function fieldError(name,message){
  const field=document.getElementById('field-'+name)||document.getElementById(name);
  clearFieldError(field);
  const hint=document.createElement('small');
  hint.id=field.id+'-error';
  hint.className='field-error';
  hint.setAttribute('role','alert');
  hint.textContent=message;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',hint.id);
  (field.closest('.native-picker')||field).after(hint);
  if(!field.form||field.form.querySelector('[aria-invalid=true]')===field){
    if(!['time','date'].includes(field.type))field.focus({preventScroll:true});
    hint.scrollIntoView({block:'nearest'});
  }
  return false;
}

for(const form of document.querySelectorAll('#editorForm,#openPlan form,#joinCollabForm')){
  form.addEventListener('invalid',event=>{
    const field=event.target;
    if(!field.id)return;
    event.preventDefault();
    const label=field.labels?.[0]?.textContent||'此项';
    const message=field.validity.customError?field.validationMessage:
      field.validity.valueMissing?'请填写'+label+'。':
      field.type==='url'?'请输入完整链接，包含 https:// 或 http://。':
      field.id==='field-amount'?'请输入大于零的金额。':
      field.id==='field-people'?'请输入至少 1 人的整数。':'请检查'+label+'。';
    fieldError(field.id,message);
  },true);
  form.addEventListener('submit',event=>{
    for(const field of form.querySelectorAll('input[required],textarea[required]')){
      if(!field.value.trim()){
        event.preventDefault();
        event.stopImmediatePropagation();
        fieldError(field.id,'请填写'+(field.labels?.[0]?.textContent||'此项')+'。');
        break;
      }
    }
  },true);
  form.addEventListener('input',event=>{
    clearFieldError(event.target);
    if(event.target.id==='field-category')clearFieldError($('#field-customCategory'));
    if(event.target.id==='field-start')clearFieldError($('#field-end'));
  });
  form.closest('dialog').addEventListener('close',()=>{
    form.querySelectorAll('[aria-invalid=true]').forEach(clearFieldError);
  });
}

// Move existing nodes instead of rebuilding the map, weather, and scrollable lists.
function moveRow(row,to,dragged=false){
  const list=row.parentElement,items=[...list.children],from=items.indexOf(row);
  if(from===to||!items[to])return;
  const animate=!dragged&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const positions=animate?items.map(el=>el.getBoundingClientRect()):[];
  list.insertBefore(row,items[to+(from<to?1:0)]||null);
  if(!animate)return;
  const after=items.map(el=>el.getBoundingClientRect());
  items.forEach((el,i)=>{
    const a=positions[i],b=after[i],x=a.left-b.left,y=a.top-b.top;
    if(!x&&!y||Math.min(a.top,b.top)>innerHeight||Math.max(a.bottom,b.bottom)<0)return;
    // Limit travel for tall expanded days that would sweep across the viewport.
    const far=Math.abs(y)>innerHeight*.65;
    const frame=far?{transform:'translateY('+Math.sign(y)*26+'px)',opacity:.25}:
      {transform:'translate('+x+'px,'+y+'px)'};
    el.animate([frame,{transform:'none',opacity:1}],{duration:260,easing:'cubic-bezier(.2,.7,.2,1)'});
  });
}
function completeCard(button,item,items,isDay,keyboard){
  toggleCompletion(items,item);
  const row=button.closest('article');
  row.classList.toggle(isDay?'day-complete':'flight-complete',item.completed);
  button.setAttribute('aria-pressed',String(item.completed));
  button.innerHTML=item.completed?icon('check'):'';
  moveRow(row,cardsByCompletion(items,isDay).indexOf(item));
  if(keyboard)button.focus({preventScroll:true});
  save(false);
}

// A day may share the backing array with stops from other dates.
function reorderedStops(places,id,to){
  const place=places.find(p=>p.id===id);
  if(!place)return places;
  const siblings=places.filter(p=>p.dayId===place.dayId);
  const from=siblings.indexOf(place);
  if(from===to||!siblings[to])return places;
  siblings.splice(from,1);
  siblings.splice(to,0,place);
  let i=0;
  return places.map(p=>p.dayId===place.dayId?siblings[i++]:p);
}

function setupPlaceOrder(){
  const menu=$('#placeMenu'),days=$('#dayList');
  let selected=null,drag=null,suppressClick=false;
  function move(row,to,dragged=false){
    if(editingLocked())return;
    const next=reorderedStops(state.places,row.dataset.stop,to);
    if(next===state.places)return;
    state.places=next;
    moveRow(row,to,dragged);
    save(false);
    window.tripDriving.refresh();
    refreshWeather();
    renderMap();
  }
  days.addEventListener('click',event=>{
    const trigger=event.target.closest('.place-more,.place-grip');
    if(!trigger||editingLocked())return;
    if(suppressClick&&event.detail){suppressClick=false;return}
    selected=trigger.closest('.place-row');
    $('#placeMenuTitle').textContent=selected.querySelector('.place-name').textContent;
    menu.querySelector('[data-choice=up]').disabled=!selected.previousElementSibling;
    menu.querySelector('[data-choice=down]').disabled=!selected.nextElementSibling;
    menu.showModal();
  });
  menu.addEventListener('close',()=>{selected=null});
  menu.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button){
      if(event.target===menu){
        const r=menu.getBoundingClientRect();
        if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)menu.close();
      }
      return;
    }
    const row=selected,choice=button.dataset.choice;
    menu.close();
    if(!row?.isConnected||!choice||editingLocked())return;
    if(choice==='edit')openEditor('place','edit',row.dataset.stop);
    else if(choice==='delete')remove('place',row.dataset.stop);
    else move(row,[...row.parentElement.children].indexOf(row)+(choice==='up'?-1:1));
  });
  function finish(commit){
    if(!drag)return;
    const d=drag;
    drag=null;
    clearTimeout(d.timer);
    cancelAnimationFrame(d.frame);
    if(!d.active){
      if(Math.abs(d.y-d.start)>8)suppressClick=true;
      return;
    }
    suppressClick=true;
    if(commit)updateDrag(d);
    d.row.classList.remove('dragging');
    d.rows.forEach(el=>el.style.removeProperty('transform'));
    if(commit&&d.row.isConnected)move(d.row,d.to,true);
  }
  function track(){
    const d=drag;
    if(!d?.active)return;
    if(!d.row.isConnected||editingLocked()){finish(false);return}
    updateDrag(d);
    d.frame=requestAnimationFrame(track);
  }
  function updateDrag(d){
    const delta=d.y-d.start+scrollY-d.scroll;
    const offset=Math.max(-d.from*d.step,Math.min(delta,(d.rows.length-1-d.from)*d.step));
    d.to=d.from+Math.round(offset/d.step);
    d.rows.forEach((el,i)=>{
      const y=i===d.from?offset:i<d.from&&i>=d.to?d.step:i>d.from&&i<=d.to?-d.step:0;
      el.style.transform='translateY('+y+'px)';
    });
    const speed=d.y<55&&d.to>0?-7:d.y>innerHeight-55&&d.to<d.rows.length-1?7:0;
    if(speed)window.scrollBy({top:speed,behavior:'instant'});
  }
  days.addEventListener('pointerdown',event=>{
    suppressClick=false;
    const target=event.target.closest('.place-grip');
    if(!target||editingLocked()||event.button!==0||!event.isPrimary||drag)return;
    const row=target.closest('.place-row'),rows=[...row.parentElement.children];
    if(rows.length<2)return;
    const from=rows.indexOf(row);
    const d=drag={row,rows,from,to:from,id:event.pointerId,start:event.clientY,y:event.clientY,
      step:row.getBoundingClientRect().height,scroll:scrollY};
    try{target.setPointerCapture(d.id)}catch{finish(false);return}
    d.timer=setTimeout(()=>{
      d.active=true;
      row.classList.add('dragging');
      track();
    },event.pointerType==='mouse'?100:320);
  });
  days.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id)return;
    drag.y=event.clientY;
    if(!drag.active&&event.pointerType==='mouse'&&Math.abs(drag.start-drag.y)>4){
      clearTimeout(drag.timer);
      drag.active=true;
      drag.row.classList.add('dragging');
      track();
    }
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    days.addEventListener(type,e=>{if(e.pointerId===drag?.id)finish(type==='pointerup')});
  }
  window.addEventListener('blur',()=>finish(false));
  document.addEventListener('keydown',e=>{if(e.key==='Escape')finish(false)});
  return {busy:()=>!!drag||menu.open};
}
