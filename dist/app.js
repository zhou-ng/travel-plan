const KEY='nz-south-island-journey-v1';
const UI_KEY='nz-south-island-journey-ui-v1';
const SHARE_KEY='nz-south-island-journey-share-v1';
const memberKey=()=>KEY+'-member-'+sharedTripId;
const SHARE_API='/.netlify/functions/trips';
const CLOUD_CACHE_PREFIX='travel-plan-cloud-snapshot-v1-';
const SHARE_ID_PATTERN=/^(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16}|[a-f0-9]{32})$/;
let sharedTripId=new URLSearchParams(location.search).get('trip');
function loadShareOwner(){try{const value=JSON.parse(localStorage.getItem(SHARE_KEY));return SHARE_ID_PATTERN.test(value?.id||'')&&/^[a-f0-9]{64}$/.test(value?.token||'')?value:null}catch{return null}}
let shareOwner=loadShareOwner();
function loadMember(){
  try{
    const value=JSON.parse(localStorage.getItem(memberKey()));
    return /^[a-f0-9]{64}$/.test(value?.memberToken||'')?value:null;
  }catch{return null}
}
if(!sharedTripId&&shareOwner?.id){sharedTripId=shareOwner.id;const url=new URL(location.href);url.searchParams.set('trip',sharedTripId);history.replaceState(null,'',url)}
let member=sharedTripId&&shareOwner?.id!==sharedTripId?loadMember():null;
let readonlyMode=!!sharedTripId&&shareOwner?.id!==sharedTripId&&!member;
let offlineView=false;
const $=s=>document.querySelector(s);
const icon=(id)=>`<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>globalThis.crypto?.randomUUID?.()||`id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const dateLabel=v=>{if(!v)return'日期待填';const p=v.split('-');return `${p[1]}.${p[2]}`};
const money=(cents,currency)=>new Intl.NumberFormat('zh-CN',{style:'currency',currency,minimumFractionDigits:2}).format(cents/100);
const categories=['餐饮','住宿','游玩','油费','交通','购物','其他'];

function initialState(){
  return{version:1,trip:{title:'',start:'',end:'',destination:''},flights:[],days:[],expenses:[],tasks:[],notices:[],places:[],bookings:[]};
}
function valid(s){return !!(s&&s.version===1&&s.trip&&Array.isArray(s.flights)&&Array.isArray(s.days)&&Array.isArray(s.expenses)&&Array.isArray(s.tasks))}
let syncBase=null;
const pendingKey=()=>KEY+'-pending-'+sharedTripId;
function storePending(){
  if(!sharedTripId||readonlyMode||!syncBase)return false;
  try{
    localStorage.setItem(pendingKey(),JSON.stringify({base:syncBase,local:state,revision:remoteRevision}));
    return true;
  }catch{
    storageWarning('存储空间不足，请保持页面打开并尽快联网同步。');
    return false;
  }
}
function cacheCloudTrip(id,trip,revision){
  syncBase=JSON.parse(JSON.stringify(trip));
  try{localStorage.setItem('travel-plan-launch',id)}catch{}
  if(!SHARE_ID_PATTERN.test(id||'')||!valid(trip))return;
  try{localStorage.setItem(CLOUD_CACHE_PREFIX+id,JSON.stringify({trip,revision,savedAt:Date.now()}))}catch{}
}
function loadCloudCache(id){
  if(!SHARE_ID_PATTERN.test(id||''))return null;
  try{const cached=JSON.parse(localStorage.getItem(CLOUD_CACHE_PREFIX+id));return valid(cached?.trip)?cached:null}catch{return null}
}
function load(){
  try{const s=JSON.parse(localStorage.getItem(KEY));if(valid(s)){
    if(!Array.isArray(s.notices))s.notices=[];
    if(!Array.isArray(s.places))s.places=[];
    return s;
  }}catch{}
  return initialState();
}
function loadUiState(){
  let saved={};try{saved=JSON.parse(localStorage.getItem(UI_KEY))||{}}catch{}
  function expansionMap(values){
    const result=Object.create(null);
    if(values&&typeof values==='object'&&!Array.isArray(values)){
      for(const [key,open] of Object.entries(values))if(typeof open==='boolean')result[key]=open;
    }
    return result;
  }
  const dayExpansion=expansionMap(saved.dayExpansion);
  const bookingExpansion=expansionMap(saved.bookingExpansion);
  return{bookingExpansion,sections:{flights:saved.sections?.flights!==false,tasks:saved.sections?.tasks!==false,notices:saved.sections?.notices!==false},collapsedTaskIds:Array.isArray(saved.collapsedTaskIds)?saved.collapsedTaskIds.filter(id=>typeof id==='string'):[],dayExpansion};
}
function syncTaskParents(data){
  for(const parent of data.tasks.filter(task=>!task.parentId)){
    const children=data.tasks.filter(task=>task.parentId===parent.id);
    if(children.length)parent.done=children.every(task=>!!task.done);
  }
}
let state=sharedTripId?initialState():load(),editing=null,mapInstance=null,mapLayer=null,mapRouteLayer=null,mapFocusDayId=null,lastRouteSignature='';
syncTaskParents(state);
const sectionOrder=setupSectionOrder(ids=>{
  if(editingLocked())return;
  state.sectionOrder=ids;
  save();
});
// Carry the old browser preference into the local draft only, never into someone else's trip.
if(!sharedTripId&&!Array.isArray(state.sectionOrder)){
  try{
    const saved=JSON.parse(localStorage.getItem('travel-plan-section-order-v1'));
    if(Array.isArray(saved))state.sectionOrder=saved;
  }catch{}
}
const placeOrder=setupPlaceOrder();
const spending=setupSpending();
const rentalMap=setupRentalMap();
const attractionsMap=setupAttractionsMap();
function interactionBusy(){return sectionOrder.busy()||placeOrder.busy()}
const uiState=loadUiState(),collapsedTaskIds=new Set(uiState.collapsedTaskIds);
// The creator keeps the local preferences when the draft first gets a share link.
function bookingStateKey(dayId){
  const scope=sharedTripId&&sharedTripId!==shareOwner?.id?sharedTripId:'local';
  return scope+':'+dayId;
}
const compactDayQuery=window.matchMedia('(max-width:580px)');
function saveUiState(){try{localStorage.setItem(UI_KEY,JSON.stringify({sections:uiState.sections,collapsedTaskIds:[...collapsedTaskIds],bookingExpansion:uiState.bookingExpansion,dayExpansion:uiState.dayExpansion}))}catch{}}
function dayStateKey(day){return day.date||day.id}
function isDayExpanded(id){return Object.prototype.hasOwnProperty.call(uiState.dayExpansion,id)?uiState.dayExpansion[id]:!compactDayQuery.matches}
function syncDayState(){
  document.querySelectorAll('[data-day-toggle]').forEach(button=>{
    const expanded=isDayExpanded(button.dataset.dayToggle);
    button.setAttribute('aria-expanded',String(expanded));
    button.setAttribute('aria-label',`${expanded?'收起':'展开'} ${button.dataset.dateLabel} 行程`);
    document.getElementById(button.getAttribute('aria-controls')).hidden=!expanded;
  });
  window.tripDriving.refresh();
}
function syncSectionState(){
  for(const [section,panel] of Object.entries({flights:'flightList',tasks:'taskList',notices:'noticePanel'})){
    const collapsed=uiState.sections[section];
    document.getElementById(panel).hidden=collapsed;
    document.querySelector(`[data-toggle="${section}"]`).setAttribute('aria-expanded',String(!collapsed));
    document.getElementById(section).dataset.collapsed=String(collapsed);
  }
}
function localStateKey(){return sharedTripId?`${KEY}-shared-${sharedTripId}`:KEY}
function editingLocked(){return readonlyMode||(offlineView&&!syncBase)}
function syncAccessState(){
  const locked=editingLocked();
  document.body.classList.toggle('is-readonly',locked);
  sectionOrder.setLocked(locked);
  document.querySelectorAll('[data-flight-complete],[data-day-complete]').forEach(button=>{button.disabled=locked});
}
function showOfflineNotice(savedAt,persisted=true){
  offlineView=true;syncAccessState();
  const time=Number.isFinite(savedAt)?new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(savedAt):'上次联网时';
  $('#offlineTitle').textContent=editingLocked()?'离线查看':'离线编辑';
  $('#offlineNoticeText').textContent=editingLocked()?'只读副本 · '+time:
    !persisted?'本机存储空间不足，请勿关闭页面。':remoteDirty?'修改已保存在本机，联网后自动同步。':'修改将保存在本机，联网后自动同步。';
  $('#offlineNotice').hidden=false;
  shareStatus(editingLocked()?'离线 · 只读':remoteDirty?'离线 · 待同步':'离线 · 可编辑');
}
function clearOfflineNotice(){offlineView=false;syncAccessState();$('#offlineNotice').hidden=true}
function save(redraw=true){if(editingLocked())return;syncTaskParents(state);window.tripDriving.invalidate(state);window.tripWeather.prune(state);try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{storageWarning('未能保存到本机，请检查浏览器存储设置。')}if(redraw)render();scheduleRemoteSave()}
let syncTimer=null,syncPromise=null,remoteDirty=false,shareCreating=false,remoteRevision=null,hasConflict=false;
function shareUrl(id){const url=new URL(location.href);url.searchParams.set('trip',id);url.hash='';return url.toString()}
function shareStatus(message){$('#shareSyncStatus').hidden=!message;$('#shareSyncStatus').textContent=message;$('#shareDialogStatus').textContent=(hasConflict||remoteDirty||offlineView)?message:'';$('#retryShareSave').hidden=!remoteDirty||editingLocked()||hasConflict;$('#reloadCloud').hidden=!hasConflict;$('#mergeMine').hidden=!hasConflict||!remoteDirty}
async function shareRequest(method,data,id){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  let response,result;
  try{
    response=await fetch(id?`${SHARE_API}?id=${encodeURIComponent(id)}`:SHARE_API,{
      method,headers:data?{'Content-Type':'application/json'}:member?{'X-Trip-Member':member.memberToken}:{},
      body:data?JSON.stringify(data):undefined,cache:'no-store',signal:controller.signal
    });
    try{result=await response.json()}catch{throw new Error('服务器响应无效。')}
  }finally{clearTimeout(timer)}
  if(!response.ok){const error=new Error(result.error||'云端暂不可用。');error.status=response.status;throw error}
  return result;
}
function editCredential(){
  return shareOwner?.id===sharedTripId?{token:shareOwner.token}:member?{memberToken:member.memberToken}:null;
}
function revokeMember(latest){
  if(!member)return;
  if(remoteDirty)storePending();
  try{if(loadMember()?.memberToken===member.memberToken)localStorage.removeItem(memberKey())}catch{}
  member=null;readonlyMode=true;remoteDirty=false;hasConflict=false;
  clearTimeout(syncTimer);
  // Access changes do not bump the trip revision. Drop the rejected edit from
  // the read-only view now, keeping the pending copy for a future invitation.
  if(valid(latest?.trip)){
    remoteRevision=latest.revision;
    cacheCloudTrip(sharedTripId,latest.trip,remoteRevision);
  }
  if(syncBase)state=JSON.parse(JSON.stringify(syncBase));
  clearOfflineNotice();
  sharing.showRole();
  if(!$('main').hidden){
    $('#editor').close();
    syncTaskParents(state);
    render();
  }
  shareStatus('编辑权限已移除 · 仅可查看');
}
function scheduleRemoteSave(){
  if(!sharedTripId||readonlyMode)return;
  remoteDirty=true;
  const persisted=storePending();
  if(offlineView||!navigator.onLine){
    showOfflineNotice(null,persisted);
    if(navigator.onLine){clearTimeout(syncTimer);syncTimer=setTimeout(reconnectCloud,900)}
    return;
  }
  if(hasConflict){shareStatus('存在编辑冲突，请在「分享行程」中处理。');return}
  shareStatus('尚未同步到云端');
  clearTimeout(syncTimer);syncTimer=setTimeout(()=>{syncRemote()},700);
}
function applyMergedTrip(trip){
  state=trip;
  window.tripDriving.invalidate(state);window.tripWeather.prune(state);
  syncTaskParents(state);
  try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{}
  storePending();
  render();
}
async function rebaseTrip(preferLocal=false){
  const latest=await shareRequest('GET',null,sharedTripId);
  if(latest.canEdit===false){
    revokeMember(latest);
    shareStatus('编辑权限已移除，未同步修改保留在本机。');
    return false;
  }
  if(!valid(latest.trip))throw new Error('分享的行程数据无效。');
  if($('#editor').open||$('#confirmDialog').open||interactionBusy()){
    syncTimer=setTimeout(syncRemote,1600);
    return false;
  }
  const merged=mergeTrip(syncBase,state,latest.trip,preferLocal);
  if(merged.conflict){
    hasConflict=true;
    shareStatus(merged.conflict+'有冲突，修改已留在本机。请在「分享行程」中处理。');
    return false;
  }
  remoteRevision=latest.revision;
  cacheCloudTrip(sharedTripId,latest.trip,remoteRevision);
  hasConflict=false;
  applyMergedTrip(merged.trip);
  return true;
}
async function syncRemote(){
  if(!sharedTripId||readonlyMode||hasConflict||!navigator.onLine)return false;
  if(syncPromise)return syncPromise;
  clearTimeout(syncTimer);syncTimer=null;
  syncPromise=(async()=>{
    let retries=0;
    if(remoteDirty&&offlineView){
      try{
        if(!await rebaseTrip()){
          if(hasConflict){clearOfflineNotice();shareStatus('离线修改与云端有冲突，请在「分享行程」中处理。')}
          return false;
        }
        clearOfflineNotice();
      }catch{showOfflineNotice();return false}
    }
    while(remoteDirty){
      if(!navigator.onLine){showOfflineNotice(null,storePending());return false}
      remoteDirty=false;
      shareStatus('正在同步…');
      const snapshot=JSON.parse(JSON.stringify(state));
      try{
        const result=await shareRequest('PUT',{id:sharedTripId,...editCredential(),revision:remoteRevision,trip:snapshot});
        remoteRevision=result.revision;
        cacheCloudTrip(sharedTripId,snapshot,remoteRevision);
        if(remoteDirty)storePending();
      }catch(error){
        remoteDirty=true;
        if(!error.status){
          showOfflineNotice(null,storePending());
          return false;
        }
        if(error.status===403&&member){
          revokeMember();
          shareStatus('编辑权限已移除，未同步修改保留在本机。');
          return false;
        }
        if(error.status===409&&retries++<3){
          if($('#editor').open||$('#confirmDialog').open||interactionBusy()){
            syncTimer=setTimeout(syncRemote,1600);
            shareStatus('编辑结束后将重新同步');return false;
          }
          try{if(await rebaseTrip())continue;return false}catch(e){error=e}
        }
        shareStatus('云端同步失败，已保留本机修改。'+error.message);
        return false;
      }
    }
    try{localStorage.removeItem(pendingKey())}catch{}
    if(offlineView&&!navigator.onLine)showOfflineNotice(Date.now());
    else shareStatus(retries?'已合并双方修改并同步':'已同步到云端');
    return true;
  })();
  try{return await syncPromise}finally{syncPromise=null}
}
async function loadSharedTrip(discard=false){
  $('main').hidden=true;$('#shareLoadState').hidden=false;$('#retryShareLoad').hidden=true;$('#shareLoadMessage').textContent='正在加载分享的行程…';
  try{
    const result=await shareRequest('GET',null,sharedTripId);
    if(!valid(result.trip))throw new Error('分享的行程数据无效。');
    if(result.canEdit===false)revokeMember(result);
    state=result.trip;remoteRevision=result.revision;remoteDirty=false;hasConflict=false;
    if(!Array.isArray(state.notices))state.notices=[];
    if(!Array.isArray(state.places))state.places=[];
    cacheCloudTrip(sharedTripId,state,remoteRevision);
    clearOfflineNotice();
    $('main').hidden=false;$('#shareLoadState').hidden=true;
    if(!readonlyMode){
      let pending;
      try{
        if(discard===true)localStorage.removeItem(pendingKey());
        else pending=JSON.parse(localStorage.getItem(pendingKey()));
      }catch{}
      if(valid(pending?.base)&&valid(pending?.local)){
        const merged=mergeTrip(pending.base,pending.local,state);
        if(merged.conflict){
          syncBase=pending.base;state=pending.local;hasConflict=true;remoteDirty=true;
          render();shareStatus(merged.conflict+'有冲突，请在「分享行程」中处理。');return;
        }
        applyMergedTrip(merged.trip);scheduleRemoteSave();return;
      }
    }
    syncTaskParents(state);render();
    if(!readonlyMode)try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{}
    shareStatus(result.canEdit===false?'编辑权限已移除 · 仅可查看':readonlyMode?'只读分享 · 自动更新':'共同编辑 · 已加载云端最新版');
    sharing.promptInvite();
  }catch(error){
    const cached=loadCloudCache(sharedTripId);
    if(cached){
      state=cached.trip;remoteRevision=cached.revision||null;
      syncBase=JSON.parse(JSON.stringify(cached.trip));
      if(!readonlyMode){
        try{
          const pending=JSON.parse(localStorage.getItem(pendingKey()));
          if(valid(pending?.local)&&valid(pending?.base)){
            state=pending.local;syncBase=pending.base;remoteDirty=true;
            remoteRevision=pending.revision||null;
          }
        }catch{}
      }
      if(!Array.isArray(state.notices))state.notices=[];
      if(!Array.isArray(state.places))state.places=[];
      $('main').hidden=false;$('#shareLoadState').hidden=true;
      syncTaskParents(state);showOfflineNotice(cached.savedAt);render();
    }else{$('#shareLoadMessage').textContent=`无法打开分享行程：${error.message}。请先联网打开一次，再使用离线查看。`;$('#retryShareLoad').hidden=false}
  }
}
function totalsText(t){return [t.NZD?money(t.NZD,'NZD'):'',t.CNY?money(t.CNY,'CNY'):''].filter(Boolean).join(' · ')||'暂无消费'}
function actionButtons(kind,id){return`<button class="icon-button" data-kind="${kind}" data-action="edit" data-id="${esc(id)}" aria-label="编辑">${icon('edit')}</button><button class="icon-button danger" data-kind="${kind}" data-action="delete" data-id="${esc(id)}" aria-label="删除">${icon('trash')}</button>`}
function flightMoment(label,date,time){return`<div class="flight-moment"><span class="flight-moment-label">${label}</span><strong><span>${date?dateLabel(date):'日期待填'}</span><span>${esc(time||'时间待填')}</span></strong></div>`}
const transportModes=[
  {id:'plane',label:'飞机',hint:'航班号'},
  {id:'train',label:'高铁 / 火车',hint:'车次'},
  {id:'car',label:'自驾',hint:'车辆信息'},
  {id:'other',label:'其他',hint:'其他方式'}
];
function transportMode(item){
  if(!item)return transportModes[0];
  // Existing entries only have free text. Keep it intact, even when changing modes.
  const text=String(item.flightNo??'').trim();
  const id=item.transportMode||(
    /^(高铁|火车|动车|[GDCZTKYS]\s*\d{1,5}$)/i.test(text)?'train':
    /^自驾/.test(text)?'car':
    /^(飞机|航班|[A-Z]{2}\s*\d{1,4}[A-Z]?$)/i.test(text)?'plane':'other'
  );
  return transportModes.find(mode=>mode.id===id)??transportModes.at(-1);
}
function transportField(item){
  const selected=transportMode(item);
  const choices=transportModes.map(mode=>`
    <label title="${mode.label}">
      <input type="radio" name="transportMode" value="${mode.id}" aria-label="${mode.label}" ${selected===mode?'checked':''}>
      <span>${icon(mode.id)}</span>
    </label>`).join('');
  return `<div class="field transport-field">
    <label id="transport-label" for="field-flightNo">出行方式</label>
    <div class="transport-row">
      <div class="transport-options" role="radiogroup" aria-labelledby="transport-label">${choices}</div>
      <input type="text" id="field-flightNo" name="flightNo" value="${esc(item?.flightNo)}" placeholder="${selected.hint}" aria-label="${selected.hint}">
    </div>
  </div>`;
}
$('#editorFields').addEventListener('change',event=>{
  if(event.target.name!=='transportMode')return;
  const mode=transportModes.find(mode=>mode.id===event.target.value);
  const input=$('#field-flightNo');
  input.placeholder=mode.hint;
  input.setAttribute('aria-label',mode.hint);
});
function flightHtml(f){
  const complete=f.completed===true;
  const mode=transportMode(f);
  const from=esc(f.from||'出发地'),to=esc(f.to||'目的地');
  const name=f.flightNo?esc(f.flightNo):from+' 至 '+to;
  return `<article class="flight${complete?' flight-complete':''}">
    <div class="flight-top">
      <span class="flight-icon" role="img" aria-label="${mode.label}" title="${mode.label}">${icon(mode.id==='other'?'route':mode.id)}</span>
      <div class="flight-main">
        <strong><span title="${from}">${from}</span> → <span title="${to}">${to}</span></strong>
        <div class="flight-info">
          ${f.flightNo?'<small title="'+esc(f.flightNo)+'">'+esc(f.flightNo)+'</small>':''}
          <button type="button" class="flight-status" data-flight-complete="${esc(f.id)}"
            aria-pressed="${complete}" aria-label="${name} 完成状态"
            ${editingLocked()?'disabled':''}>
            ${complete?icon('check'):''}
          </button>
        </div>
      </div>
      <div class="flight-actions">${actionButtons('flight',f.id)}</div>
    </div>
    <div class="flight-meta">
      ${flightMoment('出发',f.date,f.departure)}${flightMoment('抵达',f.arrivalDate,f.arrival)}
      ${f.note?`<div class="flight-note">${esc(f.note)}</div>`:''}
    </div>
  </article>`;
}
function taskContent(task){
  const amount=task.cents?`<span class="task-amount">${money(task.cents,task.currency)}</span>`:'';
  return `<span class="task-main"><strong title="${esc(task.name)}">${esc(task.name)}</strong>${task.note?`<small>${esc(task.note)}</small>`:''}${amount}</span>`;
}
function taskGroupHtml(t){
  const children=state.tasks.filter(item=>item.parentId===t.id),expanded=!collapsedTaskIds.has(t.id);
  return`<article class="task-group"><div class="task-parent ${t.done?'done':''}"><input type="checkbox" data-task="${esc(t.id)}" ${t.done?'checked':''} aria-label="完成 ${esc(t.name)}"><button class="task-disclosure" type="button" data-task-toggle="${esc(t.id)}" aria-expanded="${expanded}" aria-controls="task-children-${esc(t.id)}">${icon('chevron')}${taskContent(t)}<span class="task-count">${children.length} 项</span></button><div class="task-actions">${actionButtons('task',t.id)}</div></div><div class="task-children" id="task-children-${esc(t.id)}" ${expanded?'':'hidden'}>${children.map(child=>`<div class="task-child ${child.done?'done':''}"><input type="checkbox" data-task="${esc(child.id)}" ${child.done?'checked':''} aria-label="完成 ${esc(child.name)}">${taskContent(child)}<div class="task-actions">${actionButtons('task',child.id)}</div></div>`).join('')}<button class="add-small task-add-child" type="button" data-kind="task" data-action="add" data-parent="${esc(t.id)}">${icon('plus')} 添加子项</button></div></article>`;
}
function dayHtml(d){
  const entries=state.expenses.filter(e=>e.dayId===d.id),places=state.places.filter(p=>p.dayId===d.id),summary=totalsText(totals(entries)),dayKey=dayStateKey(d),expanded=isDayExpanded(dayKey);
  const weekday=d.date?new Intl.DateTimeFormat('zh-CN',{weekday:'short',timeZone:'UTC'}).format(new Date(d.date+'T12:00:00Z')):'';
  return`<article class="day${d.date===today?' today':''}${d.completed?' day-complete':''}" id="day-${esc(d.id)}"><div class="day-top"><button class="day-toggle" type="button" data-day-toggle="${esc(dayKey)}" data-date-label="${dateLabel(d.date)}" aria-expanded="${expanded}" aria-controls="day-details-${esc(d.id)}" aria-label="${expanded?'收起':'展开'} ${dateLabel(d.date)} 行程"><span class="day-date"><b>${dateLabel(d.date)}</b><small>${d.date===today?'今天':weekday}</small></span><span class="day-heading"><strong title="${esc(d.route)}">${esc(d.route||'路线待填写')}</strong><span class="wx-summary"></span><small>消费 · ${esc(summary)}</small></span><span class="toggle-indicator">${icon('chevron')}</span></button>${dayStatus(d)}</div><div class="day-details" id="day-details-${esc(d.id)}" ${expanded?'':'hidden'}><div class="wx-detail"></div><div class="day-plan-row"><p>${esc(d.plan||'点击编辑填写当天安排')}</p><div class="day-actions">${actionButtons('day',d.id)}</div></div>${d.stay?`<div class="day-stay" title="${esc(d.stay)}">${icon('pin')} 住宿：${esc(d.stay)}</div>`:''}<div class="place-block"><div class="place-top"><strong>地点</strong><button class="add-small" data-kind="place" data-action="add" data-day="${esc(d.id)}">${icon('plus')} 添加地点</button></div>${places.length?`<ol class="place-list">${places.map(p=>`<li class="place-row" data-stop="${esc(p.id)}"><button type="button" class="place-grip" aria-label="调整 ${esc(p.name)} 的位置" aria-haspopup="dialog">${icon('grip')}</button><span class="place-name" title="${esc(p.name)}">${esc(p.name)}</span>${placeLink(p)}<button class="place-more" type="button" aria-label="${esc(p.name)} 更多操作" aria-haspopup="dialog">${icon('other')}</button></li>`).join('')}</ol>`:''}${places.length>=2?`<div class="drive-box" data-drive-day="${esc(d.id)}" aria-live="polite"></div>`:''}</div>${bookingHtml(d.id)}<div class="expense-block"><div class="expense-top"><strong>消费</strong><span class="expense-total">${esc(summary)}</span><button class="add-small" data-kind="expense" data-action="add" data-day="${esc(d.id)}">${icon('plus')} 添加消费</button></div>${expenseRows(entries)}</div></div></article>`;
}
function orderedPlaces(){
  const days=state.days.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||''));
  return days.flatMap(day=>state.places.filter(p=>p.dayId===day.id&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lng))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lng))<=180).map(p=>({day,place:p})));
}
function fitMapPoints(points){
  mapInstance.invalidateSize();
  if(!points.length)return;
  const coordinates=points.map(({place})=>[Number(place.lat),Number(place.lng)]);
  if(coordinates.length===1)mapInstance.setView(coordinates[0],10);
  else mapInstance.fitBounds(L.latLngBounds(coordinates),{padding:[36,36],maxZoom:10});
}
// Only the local map layer holds the device position. A route change cancels late callbacks.
let locationAttempt=0,mapZooming=false;
const locateButton=$('#mapLocate');
function locateEmptyMap(){
  if(!mapInstance||orderedPlaces().length)return;
  // Leaflet ignores setView while an animated zoom is in progress.
  if(mapZooming){
    locateButton.disabled=true;
    mapInstance.once('zoomend',locateEmptyMap);
    return;
  }
  const status=$('#mapEmpty'),attempt=++locationAttempt;
  const center=mapInstance.getCenter(),zoom=mapInstance.getZoom();
  status.hidden=false;
  if(!navigator.geolocation){
    status.textContent='当前浏览器无法定位，可手动拖动地图。';
    return;
  }
  locateButton.disabled=true;
  status.textContent='正在定位…';
  function failed(error){
    if(attempt!==locationAttempt)return;
    locateButton.disabled=false;
    status.textContent=error?.code===1?'请在浏览器中允许定位，再点定位按钮。':'暂时无法定位，可点定位按钮重试。';
  }
  try{
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(attempt!==locationAttempt)return;
      const {latitude,longitude}=coords;
      if(!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180){
        failed();return;
      }
      locateButton.disabled=false;
      status.hidden=true;
      const position=[latitude,longitude];
      // Leave a view the user has already panned or zoomed alone.
      if(mapInstance.getZoom()===zoom&&mapInstance.getCenter().equals(center)){
        mapInstance.setView(position,13,{animate:false});
      }
      mapLayer.clearLayers();
      L.circleMarker(position,{radius:8,color:'#fff',weight:3,fillColor:'#127eab',fillOpacity:1})
        .addTo(mapLayer).bindTooltip('当前位置');
    },failed,{enableHighAccuracy:false,timeout:9000,maximumAge:120000});
  }catch{failed()}
}
locateButton.addEventListener('click',locateEmptyMap);
function renderMap(forceFit=false,preserveView=false){
  if(mapZooming){
    mapInstance.once('zoomend',()=>renderMap(forceFit,preserveView));
    return;
  }
  const points=orderedPlaces();
  if(mapFocusDayId&&!points.some(({day})=>day.id===mapFocusDayId))mapFocusDayId=null;
  const activePoints=mapFocusDayId?points.filter(({day})=>day.id===mapFocusDayId):points;
  $('#mapCount').textContent=mapFocusDayId?`${activePoints.length} / ${points.length} 个地点`:`${points.length} 个地点`;
  const toolbar=$('#mapToolbar'),filters=$('#mapDayFilters');
  toolbar.hidden=!points.length||!window.L;
  $('#mapRouteBar').hidden=points.length<2||!window.L;
  $('#mapRoadVisible').setAttribute('aria-pressed',String(window.tripRouteMap.isVisible()));
  $('#mapOverviewVisible').setAttribute('aria-pressed',String(window.tripRouteMap.overviewVisible()));
  toolbar.querySelector('[data-map-focus=""]').setAttribute('aria-pressed',String(!mapFocusDayId));
  const priorScroll=filters.scrollLeft;
  const dayGroups=state.days.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(day=>({day,count:points.filter(point=>point.day.id===day.id).length})).filter(group=>group.count);
  filters.innerHTML=dayGroups.map(({day,count})=>`<button type="button" class="map-filter" data-map-focus="${esc(day.id)}" aria-pressed="${day.id===mapFocusDayId}" aria-label="查看 ${esc(dateLabel(day.date))} 的 ${count} 个地点">${esc(dateLabel(day.date))}<small>${count}</small></button>`).join('');
  filters.scrollLeft=priorScroll;
  if(!window.L){$('#mapEmpty').textContent='地图未能加载，请检查网络后刷新页面。';$('#mapEmpty').hidden=false;return}
  if(!mapInstance){
    mapInstance=L.map('mapCanvas',{scrollWheelZoom:true,zoomControl:true,attributionControl:false,minZoom:2,maxZoom:18});
    mapInstance.on('zoomstart',()=>{mapZooming=true});
    mapInstance.on('zoomend',()=>{mapZooming=false});
    attachTripMap(mapInstance);
    mapRouteLayer=L.layerGroup().addTo(mapInstance);
    mapLayer=L.layerGroup().addTo(mapInstance);
  }
  rentalMap.render(mapInstance);
  attractionsMap.render(mapInstance);
  const signature=JSON.stringify([mapFocusDayId,state.trip.rentalRestrictions,window.tripRouteMap.isVisible(),window.tripRouteMap.overviewVisible(),editingLocked(),
    points.map(({day,place})=>[day.date,place.id,place.name,place.lat,place.lng]),
    dayGroups.map(({day})=>[day.id,day.drive?.key,day.drive?.geometry])]);
  if(signature===lastRouteSignature){if(forceFit)fitMapPoints(activePoints);return}
  lastRouteSignature=signature;
  locationAttempt++;
  locateButton.hidden=!!points.length||!navigator.geolocation;
  mapLayer.clearLayers();mapRouteLayer.clearLayers();
  $('#mapEmpty').hidden=true;
  if(!points.length){
    mapInstance.setView([-44,169.5],6,{animate:false});
    if(rentalMap.active())rentalMap.fit('south');
    else locateEmptyMap();
    return;
  }
  const coordinates=points.map(({place})=>[Number(place.lat),Number(place.lng)]);
  const routedDays=window.tripRouteMap.draw(mapRouteLayer,points,mapFocusDayId);
  const missingDays=window.tripRouteMap.isVisible()&&!editingLocked()?dayGroups.filter(({day,count})=>
    count>1&&!window.tripDriving.routeCoordinates(day.drive,points.filter(point=>point.day.id===day.id).map(point=>point.place))):[];
  const missingDay=missingDays.find(({day})=>day.id===mapFocusDayId)||missingDays[0];
  $('#mapRouteHelp').hidden=!missingDay;
  $('#mapRouteHelp').dataset.dayId=missingDay?.day.id||'';
  points.forEach(({day,place},index)=>{
    if(!window.tripRouteMap.overviewVisible()&&day.id!==mapFocusDayId)return;
    const muted=mapFocusDayId&&day.id!==mapFocusDayId;
    const markerIcon=L.divIcon({className:'map-marker-wrap',html:`<span class="map-marker${index===0?' start':''}${index===points.length-1?' end':''}${muted?' is-muted':''}${mapFocusDayId&&!muted?' is-focused':''}">${index+1}</span>`,iconSize:[30,30],iconAnchor:[15,15]});
    const googleUrl=navigationUrl(coordinates[index].join(','));
    L.marker(coordinates[index],{icon:markerIcon,opacity:muted?0.55:1,zIndexOffset:muted?-1000:0}).addTo(mapLayer).bindPopup(`<div class="map-popup"><strong title="${esc(place.name)}">${esc(place.name)}</strong><small>${esc(dateLabel(day.date))}</small><div class="map-popup-actions"><button type="button" class="map-day-link" data-map-day="${esc(day.id)}">当天行程</button><a class="map-google-link" href="${googleUrl}" target="_blank" rel="noopener noreferrer">Google 地图导航 ↗</a></div></div>`);
  });
  if(!preserveView)fitMapPoints(activePoints);
}
$('#mapRoadVisible').addEventListener('click',()=>{
  window.tripRouteMap.setVisible(!window.tripRouteMap.isVisible());
  renderMap(false,true);
});
$('#mapOverviewVisible').addEventListener('click',()=>{
  window.tripRouteMap.setOverview(!window.tripRouteMap.overviewVisible());
  renderMap(false,true);
});
$('#mapRouteHelp').addEventListener('click',()=>{
  const day=state.days.find(item=>item.id===$('#mapRouteHelp').dataset.dayId);
  if(!day)return;
  uiState.dayExpansion[dayStateKey(day)]=true;
  saveUiState();syncDayState();
  document.getElementById('day-'+day.id)?.scrollIntoView({behavior:'smooth',block:'start'});
});
window.addEventListener('trip-drive-updated',()=>renderMap(false,true));
function render(){
  if(!Array.isArray(state.bookings))state.bookings=[];
  sectionOrder.apply(state.sectionOrder);
  $('#tripTitle').title=$('#tripTitle').textContent=state.trip.title||'旅行计划';
  $('#tripDates').textContent=state.trip.start&&state.trip.end?`${dateLabel(state.trip.start)} — ${dateLabel(state.trip.end)}`:state.trip.start||state.trip.end?`${state.trip.start?dateLabel(state.trip.start):'未设置'} — ${state.trip.end?dateLabel(state.trip.end):'未设置'}`:'未设置';
  $('#tripDestination').title=$('#tripDestination').textContent=state.trip.destination||'未设置';
  spending.update(totals([...state.expenses,...state.tasks]));
  const flights=cardsByCompletion(state.flights);
  $('#flightList').innerHTML=flights.length?flights.map(flightHtml).join(''):`<div class="empty">暂无出行安排</div>`;
  renderDayList(cardsByCompletion(state.days,true).map(dayHtml).join(''));
  const roots=state.tasks.filter(t=>!t.parentId||!state.tasks.some(parent=>parent.id===t.parentId));
  $('#taskList').innerHTML=roots.length?roots.map(taskGroupHtml).join(''):`<div class="empty">${editingLocked()?'暂无准备事项':'暂无准备事项，点击“添加事项”。'}</div>`;
  $('#noticeList').innerHTML=state.notices.length?state.notices.map(n=>`<div class="notice-item">${icon('note')}<div class="notice-main"><strong title="${esc(n.name)}">${esc(n.name)}</strong>${n.note?`<small>${esc(n.note)}</small>`:''}</div><div class="notice-actions">${actionButtons('notice',n.id)}</div></div>`).join(''):`<div class="empty">${editingLocked()?'暂无注意事项':'暂无注意事项，点击“添加提醒”。'}</div>`;
  syncSectionState();
  syncDayState();
  updateToday();
  refreshWeather();
  renderMap();
}
function saveWeatherHistory(additions){
  if(editingLocked())return;
  state.weatherHistory={...state.weatherHistory,...additions};
  save(false);
}
function refreshWeather(){
  window.tripWeather.render(state.days,state.places,state.weatherHistory,saveWeatherHistory);
}
window.addEventListener('online',refreshWeather);
window.addEventListener('offline',refreshWeather);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshWeather()});
setInterval(()=>{if(!document.hidden)refreshWeather()},15*60*1000);
const schemas={
  trip:{title:'旅行信息',fields:[['title','旅行名称','text',true],['start','出发日期','date',true],['end','返程日期','date',true],['destination','目的地','text',false]]},
  flight:{title:'出行信息',fields:[['date','出发日期','date',true],['arrivalDate','抵达日期','date',false],['from','出发地','text',true],['to','目的地','text',true],['departure','出发时间','time',false],['arrival','抵达时间','time',false],['note','备注','text',false]]},
  day:{title:'每日行程',fields:[['date','日期','date',true],['route','路线 / 标题','text',false],['plan','当天安排','textarea',false],['stay','住宿地点','text',false]]},
  place:{title:'行程地点',fields:[]},
  booking:{title:'预订信息'},
  expense:{title:'消费',fields:[['category','类别','select',true],['name','消费项目名称','text',true],['amount','金额','number',true],['currency','币种','currency',true]]},
  task:{title:'准备事项',fields:[['name','事项名称','text',true],['note','备注','text',false],['amount','消费金额（选填）','number',false],['currency','币种','currency',false]]},
  notice:{title:'注意事项',fields:[['name','事项名称','text',true],['note','补充说明','textarea',false]]}
};
function collection(kind){return kind==='booking'?state.bookings:kind==='flight'?state.flights:kind==='day'?state.days:kind==='expense'?state.expenses:kind==='place'?state.places:kind==='notice'?state.notices:state.tasks}
function fieldHtml([name,label,type,required],value){
  const req=required?'required':'',full=['title','plan','note','name','url'].includes(name)?' full':'',id=`field-${name}`;
  let control='';
  if(name==='amount')control=amountInput(value,required);
  else if(type==='textarea')control=`<textarea id="${id}" name="${name}" ${req}>${esc(value)}</textarea>`;
  else if(type==='select')control=`<select id="${id}" name="${name}" ${req}>${categories.map(c=>`<option value="${c}" ${value===c?'selected':''}>${c}</option>`).join('')}<option value="__custom__" ${!categories.includes(value)?'selected':''}>自定义类别…</option></select><input id="field-customCategory" name="customCategory" type="text" maxlength="30" placeholder="输入自定义类别" value="${categories.includes(value)?'':esc(value)}" ${categories.includes(value)?'hidden':''}>`;
  else if(type==='currency')control=`<select id="${id}" name="${name}"><option value="NZD" ${value!=='CNY'?'selected':''}>纽币 NZD</option><option value="CNY" ${value==='CNY'?'selected':''}>人民币 CNY</option></select>`;
  else control=`<input id="${id}" name="${name}" type="${type}" value="${esc(value)}" ${type==='number'?'min="0.01" max="99999999" step="0.01" inputmode="decimal"':''} ${req}>`;
  if(type==='date'||type==='time')control=`<div class="native-picker">${control}</div>`;
  return`<div class="field${full}"><label for="${id}">${label}</label>${control}</div>`;
}
function openEditor(kind,action,id=null,dayId=null,parentId=null){
  if(editingLocked())return;
  const item=action==='edit'?(kind==='trip'?state.trip:collection(kind).find(x=>x.id===id)):null;
  if(action==='edit'&&!item)return;
  editing={kind,action,id,dayId,parentId};
  const title=kind==='task'&&(parentId||item?.parentId)?'准备子项':schemas[kind].title;
  $('#editorTitle').textContent=(action==='add'?'添加':'编辑')+title;
  $('#editor').classList.toggle('booking-dialog',kind==='booking');
  $('#editorFields').classList.toggle('task-fields',kind==='task');
  if(kind==='flight'){
    const fields=Object.fromEntries(schemas.flight.fields.map(field=>[field[0],field]));
    const flightField=(name,label)=>fieldHtml(label?[name,label,fields[name][2],fields[name][3]]:fields[name],item?.[name]??'');
    $('#editorFields').classList.add('flight-editor-fields');
    $('#editorFields').innerHTML=`<div class="flight-editor-route">${transportField(item)}${flightField('from')}${flightField('to')}</div><div class="flight-editor-times"><fieldset class="flight-editor-leg"><legend>出发</legend><div class="flight-editor-date-time">${flightField('date','日期')}${flightField('departure','时间')}</div></fieldset><fieldset class="flight-editor-leg"><legend>抵达</legend><div class="flight-editor-date-time">${flightField('arrivalDate','日期')}${flightField('arrival','时间')}</div></fieldset></div>${flightField('note')}`;
  }else{
    $('#editorFields').classList.remove('flight-editor-fields');
    const defaults={category:'餐饮',currency:'NZD'};
    $('#editorFields').innerHTML=kind==='booking'?bookingFields(item):schemas[kind].fields.map(field=>{
      const key=field[0];
      const value=key==='amount'&&item?.cents?(item.cents/100).toFixed(2):item?.[key]??defaults[key]??'';
      return fieldHtml(field,value);
    }).join('');
  }
  $('#editor').classList.toggle('place-editor',kind==='place');
  if(kind==='place'){
    editing.dayId=item?.dayId||dayId;
    placePicker.open(item);
  }
  if(kind==='expense'||kind==='booking')$('#field-customCategory').required=$('#field-category').value==='__custom__';
  $('#editorFields').scrollTop=0;
  $('#editor').showModal();
  $('#closeEditor').focus({preventScroll:true});
}
const placePicker=setupPlaceEditor();
function confirmAction({title,subject='',detail='',action='删除',tone='danger',symbol='trash'}){
  const dialog=$('#confirmDialog');
  if(dialog.open)return Promise.resolve(false);
  dialog.returnValue='';
  dialog.dataset.tone=tone;
  $('#confirmTitle').textContent=title;
  $('#confirmSubject').textContent=subject;
  $('#confirmDetail').textContent=detail;
  $('#confirmIcon').innerHTML=icon(symbol);
  $('#confirmAccept').textContent=action;
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='accept'),{once:true});
    dialog.showModal();
    $('#confirmSubject').scrollTop=0;
  });
}
function deletionInfo(kind,item){
  const labels={day:'当天行程',expense:'这笔消费',place:'地点',booking:'预订',flight:'出行信息',task:'准备事项',notice:'注意事项'};
  let subject=item.name,detail='';
  if(kind==='day'){
    subject=[item.date,item.route].filter(Boolean).join(' · ');
    const related=[['places','个地点'],['bookings','项预订'],['expenses','笔消费']].map(([key,label])=>{
      const count=state[key].filter(row=>row.dayId===item.id).length;
      return count?count+' '+label:'';
    }).filter(Boolean);
    if(related.length)detail='将同时删除 '+related.join('、')+'。';
  }else if(kind==='task'){
    const children=state.tasks.filter(t=>t.parentId===item.id);
    if(children.length)detail='将同时删除 '+children.length+' 个子项。';
    const sum=totals([item,...children]);
    if(sum.NZD||sum.CNY)detail+='已记支出将减少 '+totalsText(sum)+'。';
    if(item.parentId)labels.task='准备子项';
  }else if(kind==='flight'){
    subject=[item.date,item.flightNo,[item.from,item.to].filter(Boolean).join(' → ')].filter(Boolean).join(' · ');
  }else if(kind==='expense')detail='金额 '+money(item.cents,item.currency);
  else if(kind==='booking'&&state.expenses.some(e=>e.id==='booking-'+item.id))detail='已记入的消费将保留。';
  return {title:'删除'+labels[kind]+'？',subject,detail};
}
async function remove(kind,id){
  const list=collection(kind),item=list.find(x=>x.id===id);
  if(!item||!await confirmAction(deletionInfo(kind,item)))return;
  if(editingLocked()||list!==collection(kind)||!list.includes(item))return;
  if(kind==='day'){state.bookings=state.bookings.filter(b=>b.dayId!==id);state.expenses=state.expenses.filter(e=>e.dayId!==id);state.places=state.places.filter(p=>p.dayId!==id);delete uiState.dayExpansion[dayStateKey(item)];delete uiState.bookingExpansion[bookingStateKey(id)];saveUiState()}
  if(kind==='task'&&!item.parentId){for(let i=list.length-1;i>=0;i--)if(list[i].parentId===id)list.splice(i,1);collapsedTaskIds.delete(id);saveUiState()}
  const index=list.findIndex(x=>x.id===id);list.splice(index,1);save();flash('已删除');
}
document.addEventListener('click',ev=>{
  const status=ev.target.closest('[data-flight-complete]');
  if(status){
    if(editingLocked())return;
    const flight=state.flights.find(f=>f.id===status.dataset.flightComplete);
    if(!flight)return;
    completeCard(status,flight,state.flights,false,ev.detail===0);
    return;
  }
  const mapFilter=ev.target.closest('[data-map-focus]');if(mapFilter){mapFocusDayId=mapFilter.dataset.mapFocus||null;renderMap(true);return}
  const mapDay=ev.target.closest('[data-map-day]');if(mapDay){
    const day=state.days.find(d=>d.id===mapDay.dataset.mapDay);if(!day)return;
    uiState.dayExpansion[dayStateKey(day)]=true;saveUiState();syncDayState();
    document.getElementById(`day-${day.id}`)?.scrollIntoView({behavior:'smooth',block:'start'});return;
  }
  const dayToggle=ev.target.closest('[data-day-toggle]');if(dayToggle){const id=dayToggle.dataset.dayToggle;uiState.dayExpansion[id]=!isDayExpanded(id);saveUiState();syncDayState();return}
  const taskToggle=ev.target.closest('[data-task-toggle]');if(taskToggle){const id=taskToggle.dataset.taskToggle;if(collapsedTaskIds.has(id))collapsedTaskIds.delete(id);else collapsedTaskIds.add(id);const expanded=!collapsedTaskIds.has(id);taskToggle.setAttribute('aria-expanded',String(expanded));document.getElementById(taskToggle.getAttribute('aria-controls')).hidden=!expanded;saveUiState();return}
  const sectionToggle=ev.target.closest('[data-toggle]');if(sectionToggle){const section=sectionToggle.dataset.toggle;uiState.sections[section]=!uiState.sections[section];syncSectionState();saveUiState();return}
  const b=ev.target.closest('[data-kind][data-action]');if(!b||editingLocked())return;const{kind,action,id,day,parent}=b.dataset;if(action==='delete')remove(kind,id);else{if(action==='add'){const section={flight:'flights',task:'tasks',notice:'notices'}[kind];if(section&&uiState.sections[section]){uiState.sections[section]=false;syncSectionState();saveUiState()}}openEditor(kind,action,id,day,parent)}
});
$('#taskList').addEventListener('change',ev=>{
  const input=ev.target;
  if(editingLocked()||!input.matches('[data-task]'))return;
  const tasks=new Map(state.tasks.map(task=>[task.id,task]));
  const task=tasks.get(input.dataset.task);
  if(!task)return;
  task.done=input.checked;
  for(const child of state.tasks){
    if(child.parentId===task.id)child.done=input.checked;
  }
  // Rebuilding the days above this list can temporarily clamp Safari's scroll position.
  save(false);
  for(const box of input.closest('.task-group').querySelectorAll('[data-task]')){
    const done=!!tasks.get(box.dataset.task)?.done;
    if(box.checked!==done)box.checked=done;
    box.closest('.task-parent,.task-child').classList.toggle('done',done);
  }
});
document.addEventListener('change',ev=>{if(ev.target.id==='field-category'){const custom=$('#field-customCategory');const show=ev.target.value==='__custom__';custom.hidden=!show;custom.required=show;if(show)custom.focus()}});
$('#editorForm').addEventListener('submit',ev=>{ev.preventDefault();if(!editing||editingLocked())return;const{kind,action,id,dayId,parentId}=editing;const values=Object.fromEntries(new FormData(ev.target).entries());for(const k of Object.keys(values))if(typeof values[k]==='string')values[k]=values[k].trim();
  if(kind==='trip'){if(values.end<values.start){fieldError('end','返程日期不能早于出发日期。');return}state.trip={...state.trip,...values}}
  else if(kind==='flight'){
    if(action==='edit'){
      const flight=state.flights.find(f=>f.id===id);
      if(!flight)return;
      Object.assign(flight,values);
    }else state.flights.push({...values,id:uid(),completed:false});
  }
  else if(kind==='place'){
    const point=placePicker.selection();
    if(!point||!values.name||!state.days.some(d=>d.id===dayId))return;
    const record={id:action==='edit'?id:uid(),dayId,name:values.name,city:point.city,lat:point.lat,lng:point.lng};
    const list=state.places;if(action==='edit')list[list.findIndex(p=>p.id===id)]=record;else list.push(record);
    placePicker.completeCity(record);
  }
  else if(kind==='booking'){if(!submitBooking(values,editing))return}
  else if(kind==='expense'){const num=Number(values.amount),cents=Math.round(num*100);const category=values.category==='__custom__'?values.customCategory:values.category;if(!Number.isSafeInteger(cents)||cents<=0||!category){fieldError(category?'amount':'customCategory',category?'请检查消费金额。':'请输入消费类别。');return}const record={id:action==='edit'?id:uid(),dayId:action==='edit'?state.expenses.find(e=>e.id===id)?.dayId:dayId,category,name:values.name,cents,currency:values.currency};if(!record.dayId)return;const list=state.expenses;if(action==='edit')list[list.findIndex(e=>e.id===id)]=record;else list.push(record)}
  else{
    const list=collection(kind);
    if(kind==='day'&&list.some(d=>d.date===values.date&&d.id!==id)){
      fieldError('date','这个日期已经在行程中。');return;
    }
    const index=action==='edit'?list.findIndex(item=>item.id===id):-1;
    if(action==='edit'&&index<0)return;
    const prior=list[index];
    // Keep the completion status and its ordering when editing dates or details.
    const record={...prior,...values,id:prior?.id??uid()};
    if(kind==='task'){
      if(!setTaskExpense(record,values.amount,values.currency))return;
      record.done=!!prior?.done;
      record.parentId=prior?.parentId||parentId||null;
    }
    if(kind==='day'&&prior){
      const oldKey=dayStateKey(prior),newKey=dayStateKey(record);
      if(oldKey!==newKey&&Object.prototype.hasOwnProperty.call(uiState.dayExpansion,oldKey)){
        uiState.dayExpansion[newKey]=uiState.dayExpansion[oldKey];
        delete uiState.dayExpansion[oldKey];
        saveUiState();
      }
    }
    if(prior)list[index]=record;
    else list.push(record);
  }
  $('#editor').close();editing=null;save();if(offlineView)flash('已保存到本机，待同步')
});
$('#closeEditor').addEventListener('click',()=>$('#editor').close());
$('#cancelEditor').addEventListener('click',()=>$('#editor').close());
compactDayQuery.addEventListener('change',syncDayState);
const sharing=setupSharing();
$('#mergeMine').onclick=async()=>{
  if(!hasConflict||!remoteDirty||editingLocked())return;
  if(!await confirmAction({title:'使用本机版本？',detail:'冲突部分采用本机内容，其他修改自动合并。',action:'合并',tone:'neutral',symbol:'refresh'}))return;
  $('#mergeMine').disabled=true;
  try{if(await rebaseTrip(true))await syncRemote()}
  catch(error){shareStatus('合并失败，已保留本机修改。'+error.message)}
  finally{$('#mergeMine').disabled=false}
};
$('#retryShareSave').addEventListener('click',()=>syncRemote());
$('#retryShareLoad').addEventListener('click',loadSharedTrip);
$('#reloadCloud').addEventListener('click',async()=>{if(await confirmAction({title:'加载云端最新版？',detail:'将放弃当前页面尚未同步的修改。',action:'加载',symbol:'refresh'})){clearTimeout(syncTimer);loadSharedTrip(true);$('#shareDialog').close()}});
async function refreshCloudIfClean(force=false){
  const busy=()=>remoteDirty||syncPromise||hasConflict||$('#editor').open||$('#confirmDialog').open||interactionBusy();
  if(!sharedTripId||!navigator.onLine||$('main').hidden||busy()||(!force&&document.hidden))return;
  const revision=remoteRevision,requestMember=member;
  try{
    const result=await shareRequest('GET',null,sharedTripId);
    if(busy()||revision!==remoteRevision||!valid(result.trip)||requestMember!==member)return;
    if(result.canEdit===false){revokeMember(result);return}
    const wasOffline=offlineView;
    cacheCloudTrip(sharedTripId,result.trip,result.revision);
    clearOfflineNotice();
    if(result.revision===remoteRevision){if(wasOffline){render();sharing.promptInvite();shareStatus(readonlyMode?'已重新连接 · 只读查看云端最新版':'已重新连接 · 可以继续编辑')}return}
    state=result.trip;remoteRevision=result.revision;
    if(!Array.isArray(state.notices))state.notices=[];
    if(!Array.isArray(state.places))state.places=[];
    syncTaskParents(state);render();sharing.promptInvite();
    if(!readonlyMode)try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{}
    shareStatus(readonlyMode?'只读分享 · 已更新为最新内容':'云端有更新 · 已刷新行程');
  }catch(error){
    if(!error.status&&!offlineView&&!busy())showOfflineNotice(loadCloudCache(sharedTripId)?.savedAt);
  }
}
async function reconnectCloud(){
  if(!sharedTripId||!navigator.onLine||$('main').hidden||syncPromise||interactionBusy()||$('#editor').open||$('#confirmDialog').open)return;
  if(hasConflict){clearOfflineNotice();shareStatus('存在编辑冲突，请在「分享行程」中处理。');return}
  if(remoteDirty&&!readonlyMode){await syncRemote();sharing.promptInvite();return}
  await refreshCloudIfClean(true);
}
$('#retryOffline').addEventListener('click',reconnectCloud);
function checkCloud(){
  if(document.hidden)return;
  if(offlineView)reconnectCloud();
  else refreshCloudIfClean();
}
setInterval(checkCloud,15000);
window.addEventListener('focus',checkCloud);
window.addEventListener('online',reconnectCloud);
$('#editor').addEventListener('close',()=>{if(offlineView&&navigator.onLine)reconnectCloud()});
window.addEventListener('offline',()=>{
  if(!sharedTripId||$('main').hidden)return;
  flash(readonlyMode?'已切换至离线查看':'已切换至离线编辑');
  clearTimeout(syncTimer);
  const cached=loadCloudCache(sharedTripId);
  showOfflineNotice(cached?.savedAt, !remoteDirty||storePending());
});
document.addEventListener('visibilitychange',checkCloud);
if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
syncAccessState();
if(sharedTripId)loadSharedTrip();else render();
