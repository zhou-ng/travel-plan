const KEY='nz-south-island-journey-v1';
const UI_KEY='nz-south-island-journey-ui-v1';
const SHARE_KEY='nz-south-island-journey-share-v1';
const COLLAB_KEY='nz-south-island-journey-collab-v1';
const SHARE_API='/.netlify/functions/trips';
const CLOUD_CACHE_PREFIX='travel-plan-cloud-snapshot-v1-';
const SHARE_ID_PATTERN=/^(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16}|[a-f0-9]{32})$/;
const COLLAB_CODE_PATTERN=/^[A-HJ-NP-Z2-9]{12}$/;
let sharedTripId=new URLSearchParams(location.search).get('trip');
function loadShareOwner(){try{const value=JSON.parse(localStorage.getItem(SHARE_KEY));return SHARE_ID_PATTERN.test(value?.id||'')&&/^[a-f0-9]{64}$/.test(value?.token||'')?value:null}catch{return null}}
let shareOwner=loadShareOwner();
function loadCollaborator(){try{const value=JSON.parse(localStorage.getItem(COLLAB_KEY));return SHARE_ID_PATTERN.test(value?.id||'')&&COLLAB_CODE_PATTERN.test(value?.code||'')?value:null}catch{return null}}
let collaborator=loadCollaborator();
if(!sharedTripId&&shareOwner?.id){sharedTripId=shareOwner.id;const url=new URL(location.href);url.searchParams.set('trip',sharedTripId);history.replaceState(null,'',url)}
let readonlyMode=!!sharedTripId&&shareOwner?.id!==sharedTripId&&collaborator?.id!==sharedTripId;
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
    alert('浏览器存储空间不足，待同步修改尚未保存。请保持页面打开并尽快联网同步。');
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
  const dayExpansion=Object.create(null);
  if(saved.dayExpansion&&typeof saved.dayExpansion==='object'&&!Array.isArray(saved.dayExpansion))for(const [id,expanded] of Object.entries(saved.dayExpansion))if(typeof expanded==='boolean')dayExpansion[id]=expanded;
  return{sections:{flights:saved.sections?.flights!==false,tasks:saved.sections?.tasks!==false,notices:saved.sections?.notices!==false},collapsedTaskIds:Array.isArray(saved.collapsedTaskIds)?saved.collapsedTaskIds.filter(id=>typeof id==='string'):[],dayExpansion};
}
function syncTaskParents(data){
  for(const parent of data.tasks.filter(task=>!task.parentId)){
    const children=data.tasks.filter(task=>task.parentId===parent.id);
    if(children.length)parent.done=children.every(task=>!!task.done);
  }
}
let state=sharedTripId?initialState():load(),editing=null,mapInstance=null,mapTileLayer=null,mapLayer=null,mapRouteLayer=null,mapFocusDayId=null,lastRouteSignature='',placeSearchResults=[],searchPending=false,lastSearchAt=0,mapPickActive=false;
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
const uiState=loadUiState(),collapsedTaskIds=new Set(uiState.collapsedTaskIds);
const compactDayQuery=window.matchMedia('(max-width:580px)');
function saveUiState(){try{localStorage.setItem(UI_KEY,JSON.stringify({sections:uiState.sections,collapsedTaskIds:[...collapsedTaskIds],dayExpansion:uiState.dayExpansion}))}catch{}}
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
function clearOfflineNotice(){const wasOffline=offlineView;offlineView=false;syncAccessState();$('#offlineNotice').hidden=true;if(wasOffline)mapTileLayer?.redraw()}
function save(redraw=true){if(editingLocked())return;syncTaskParents(state);window.tripDriving.invalidate(state);window.tripWeather.prune(state);try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{alert('浏览器未能保存更改，请检查浏览器存储设置。')}if(redraw)render();scheduleRemoteSave()}
let syncTimer=null,syncPromise=null,remoteDirty=false,shareCreating=false,remoteRevision=null,hasConflict=false;
function shareUrl(id){const url=new URL(location.href);url.searchParams.set('trip',id);url.hash='';return url.toString()}
function shareStatus(message){$('#shareSyncStatus').hidden=!message;$('#shareSyncStatus').textContent=message;$('#shareDialogStatus').textContent=message;$('#retryShareSave').hidden=!remoteDirty||editingLocked()||hasConflict;$('#reloadCloud').hidden=!hasConflict;$('#mergeMine').hidden=!hasConflict||!remoteDirty}
async function shareRequest(method,data,id){
  const response=await fetch(id?`${SHARE_API}?id=${encodeURIComponent(id)}`:SHARE_API,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,cache:'no-store'});
  let result;try{result=await response.json()}catch{throw new Error('服务器响应无效。')}
  if(!response.ok){const error=new Error(result.error||'云端暂不可用。');error.status=response.status;throw error}
  return result;
}
function editCredential(){return shareOwner?.id===sharedTripId?{token:shareOwner.token}:collaborator?.id===sharedTripId?{code:collaborator.code}:null}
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
  if(!valid(latest.trip))throw new Error('分享的行程数据无效。');
  if($('#editor').open||$('#confirmDialog').open||sectionOrder.busy()){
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
        if(error.status===403&&collaborator?.id===sharedTripId&&shareOwner?.id!==sharedTripId){
          readonlyMode=true;syncAccessState();
          shareStatus('协作码已失效，本机修改待同步。请使用新的协作码加入编辑。');return false;
        }
        if(error.status===409&&retries++<3){
          if($('#editor').open||$('#confirmDialog').open||sectionOrder.busy()){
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
    if(collaborator?.id===sharedTripId&&shareOwner?.id!==sharedTripId){
      try{await shareRequest('PATCH',{action:'join',id:sharedTripId,code:collaborator.code})}
      catch(error){if(error.status===403){collaborator=null;localStorage.removeItem(COLLAB_KEY);readonlyMode=true;syncAccessState()}else throw error}
    }
    const result=await shareRequest('GET',null,sharedTripId);
    if(!valid(result.trip))throw new Error('分享的行程数据无效。');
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
    shareStatus(readonlyMode?'只读分享 · 自动更新':'共同编辑 · 已加载云端最新版');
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
async function openShare(){
  $('#shareDialog').showModal();$('#shareLinkRow').hidden=true;
  $('#ownerCollabPanel').hidden=offlineView||shareOwner?.id!==sharedTripId;
  $('#joinCollabForm').hidden=offlineView||!readonlyMode||!sharedTripId;
  if(!sharedTripId&&!navigator.onLine){shareStatus('联网后可生成分享链接。');return}
  if(location.protocol==='file:') {shareStatus('本地文件模式无法生成链接；请使用 Netlify Dev 预览，部署后可正式分享。');return}
  if(sharedTripId){$('#shareLink').value=shareUrl(sharedTripId);$('#shareLinkRow').hidden=false;shareStatus(offlineView?'离线副本 · 联网后才能加入编辑或生成协作码。':readonlyMode?'这是只读链接。输入协作码可加入编辑。':hasConflict?'存在编辑冲突。选择保留本机冲突内容，或放弃本机修改并加载云端。':'已连接云端计划。');return}
  if(shareCreating)return;
  shareCreating=true;$('#shareButton').disabled=true;
  try{
    if(!shareOwner){
      shareStatus('正在生成分享链接…');
      const snapshot=JSON.stringify(state);
      const result=await shareRequest('POST',{trip:JSON.parse(snapshot)});
      shareOwner={id:result.id,token:result.token};
      localStorage.setItem(SHARE_KEY,JSON.stringify(shareOwner));
      sharedTripId=result.id;remoteRevision=result.revision;
      cacheCloudTrip(sharedTripId,JSON.parse(snapshot),remoteRevision);
      const url=new URL(location.href);url.searchParams.set('trip',sharedTripId);history.replaceState(null,'',url);
      $('#ownerCollabPanel').hidden=false;
      if(JSON.stringify(state)!==snapshot)scheduleRemoteSave();
    }
    $('#shareLink').value=shareUrl(shareOwner.id);
    $('#shareLinkRow').hidden=false;
    shareStatus(remoteDirty?'正在同步…':'已同步到云端 · 可生成协作码');
  }catch(error){shareStatus(`生成分享链接失败：${error.message}`)}
  finally{shareCreating=false;$('#shareButton').disabled=false}
}
function flash(message){const t=$('#toast');t.textContent=message;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),1800)}
function totals(list){return{NZD:list.filter(e=>e.currency==='NZD').reduce((n,e)=>n+e.cents,0),CNY:list.filter(e=>e.currency==='CNY').reduce((n,e)=>n+e.cents,0)}}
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
        <strong><span>${from}</span> → <span>${to}</span></strong>
        <div class="flight-info">
          ${f.flightNo?'<small>'+esc(f.flightNo)+'</small>':''}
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
function taskGroupHtml(t){
  const children=state.tasks.filter(item=>item.parentId===t.id),expanded=!collapsedTaskIds.has(t.id);
  return`<article class="task-group"><div class="task-parent ${t.done?'done':''}"><input type="checkbox" data-task="${esc(t.id)}" ${t.done?'checked':''} aria-label="完成 ${esc(t.name)}"><button class="task-disclosure" type="button" data-task-toggle="${esc(t.id)}" aria-expanded="${expanded}" aria-controls="task-children-${esc(t.id)}">${icon('chevron')}<span class="task-main"><strong>${esc(t.name)}</strong>${t.note?`<small>${esc(t.note)}</small>`:''}</span><span class="task-count">${children.length} 项</span></button><div class="task-actions">${actionButtons('task',t.id)}</div></div><div class="task-children" id="task-children-${esc(t.id)}" ${expanded?'':'hidden'}>${children.map(child=>`<div class="task-child ${child.done?'done':''}"><input type="checkbox" data-task="${esc(child.id)}" ${child.done?'checked':''} aria-label="完成 ${esc(child.name)}"><div class="task-main"><strong>${esc(child.name)}</strong>${child.note?`<small>${esc(child.note)}</small>`:''}</div><div class="task-actions">${actionButtons('task',child.id)}</div></div>`).join('')}<button class="add-small task-add-child" type="button" data-kind="task" data-action="add" data-parent="${esc(t.id)}">${icon('plus')} 添加子项</button></div></article>`;
}
function dayHtml(d){
  const entries=state.expenses.filter(e=>e.dayId===d.id),places=state.places.filter(p=>p.dayId===d.id),summary=totalsText(totals(entries)),dayKey=dayStateKey(d),expanded=isDayExpanded(dayKey);
  const weekday=d.date?new Intl.DateTimeFormat('zh-CN',{weekday:'short',timeZone:'UTC'}).format(new Date(d.date+'T12:00:00Z')):'';
  return`<article class="day${d.date===today?' today':''}${d.completed?' day-complete':''}" id="day-${esc(d.id)}"><div class="day-top"><div class="day-date"><b>${dateLabel(d.date)}</b><small>${d.date===today?'今天':weekday}</small></div><button class="day-toggle" type="button" data-day-toggle="${esc(dayKey)}" data-date-label="${dateLabel(d.date)}" aria-expanded="${expanded}" aria-controls="day-details-${esc(d.id)}" aria-label="${expanded?'收起':'展开'} ${dateLabel(d.date)} 行程"><span class="day-heading"><strong>${esc(d.route||'路线待填写')}</strong><span class="wx-summary"></span><small>消费 · ${esc(summary)}</small></span><span class="toggle-indicator">${icon('chevron')}</span></button>${dayStatus(d)}</div><div class="day-details" id="day-details-${esc(d.id)}" ${expanded?'':'hidden'}><div class="wx-detail"></div><div class="day-plan-row"><p>${esc(d.plan||'点击编辑填写当天安排')}</p><div class="day-actions">${actionButtons('day',d.id)}</div></div>${d.stay?`<div class="day-stay">${icon('pin')} 住宿：${esc(d.stay)}</div>`:''}<div class="place-block"><div class="place-top"><strong>地点</strong><button class="add-small" data-kind="place" data-action="add" data-day="${esc(d.id)}">${icon('plus')} 添加地点</button></div>${places.length?`<ol class="place-list">${places.map((p,i)=>`<li class="place-row"><span class="place-name">${esc(p.name)}</span>${placeLink(p)}<div class="place-actions"><button type="button" class="icon-button" data-place-move="up" data-id="${esc(p.id)}" aria-label="上移 ${esc(p.name)}" ${i===0?'disabled':''}>${icon('up')}</button><button type="button" class="icon-button" data-place-move="down" data-id="${esc(p.id)}" aria-label="下移 ${esc(p.name)}" ${i===places.length-1?'disabled':''}>${icon('down')}</button>${actionButtons('place',p.id)}</div></li>`).join('')}</ol>`:''}${places.length>=2?`<div class="drive-box" data-drive-day="${esc(d.id)}" aria-live="polite"></div>`:''}</div>${bookingHtml(d.id)}<div class="expense-block"><div class="expense-top"><strong>消费</strong><span class="expense-total">${esc(summary)}</span><button class="add-small" data-kind="expense" data-action="add" data-day="${esc(d.id)}">${icon('plus')} 添加消费</button></div>${expenseRows(entries)}</div></div></article>`;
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
function renderMap(forceFit=false){
  if(mapZooming){
    mapInstance.once('zoomend',()=>renderMap(forceFit));
    return;
  }
  const points=orderedPlaces();
  if(mapFocusDayId&&!points.some(({day})=>day.id===mapFocusDayId))mapFocusDayId=null;
  const activePoints=mapFocusDayId?points.filter(({day})=>day.id===mapFocusDayId):points;
  $('#mapCount').textContent=mapFocusDayId?`${activePoints.length} / ${points.length} 个地点`:`${points.length} 个地点`;
  const toolbar=$('#mapToolbar'),filters=$('#mapDayFilters');
  toolbar.hidden=!points.length||!window.L;
  toolbar.querySelector('[data-map-focus=""]').setAttribute('aria-pressed',String(!mapFocusDayId));
  const priorScroll=filters.scrollLeft;
  const dayGroups=state.days.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(day=>({day,count:points.filter(point=>point.day.id===day.id).length})).filter(group=>group.count);
  filters.innerHTML=dayGroups.map(({day,count})=>`<button type="button" class="map-filter" data-map-focus="${esc(day.id)}" aria-pressed="${day.id===mapFocusDayId}" aria-label="查看 ${esc(dateLabel(day.date))} 的 ${count} 个地点">${esc(dateLabel(day.date))}<small>${count}</small></button>`).join('');
  filters.scrollLeft=priorScroll;
  if(!window.L){$('#mapEmpty').textContent='地图未能加载，请检查网络后刷新页面。';$('#mapEmpty').hidden=false;return}
  if(!mapInstance){
    mapInstance=L.map('mapCanvas',{scrollWheelZoom:true,zoomControl:true,attributionControl:false});
    mapInstance.on('zoomstart',()=>{mapZooming=true});
    mapInstance.on('zoomend',()=>{mapZooming=false});
    mapTileLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(mapInstance);
    mapRouteLayer=L.layerGroup().addTo(mapInstance);
    mapLayer=L.layerGroup().addTo(mapInstance);
    mapInstance.on('click',event=>{if(!mapPickActive||editing?.kind!=='place')return;editing.lat=event.latlng.lat;editing.lng=event.latlng.lng;$('#field-city').value=window.tripCities.nearby(editing.lat,editing.lng);finishMapPick('已在地图上选点，可以保存。')});
  }
  const signature=JSON.stringify([mapFocusDayId,points.map(({day,place})=>[day.date,place.id,place.name,place.lat,place.lng])]);
  if(signature===lastRouteSignature){if(forceFit)fitMapPoints(activePoints);return}
  lastRouteSignature=signature;
  locationAttempt++;
  locateButton.hidden=!!points.length||!navigator.geolocation;
  mapLayer.clearLayers();mapRouteLayer.clearLayers();
  $('#mapEmpty').hidden=true;
  if(!points.length){
    mapInstance.setView([-44,169.5],6,{animate:false});
    locateEmptyMap();
    return;
  }
  const coordinates=points.map(({place})=>[Number(place.lat),Number(place.lng)]);
  if(coordinates.length>1){
    L.polyline(coordinates,{color:mapFocusDayId?'#8ca3a0':'#fffefa',weight:mapFocusDayId?3:8,opacity:mapFocusDayId?0.65:0.95,dashArray:mapFocusDayId?'7 8':null,interactive:false}).addTo(mapRouteLayer);
    if(!mapFocusDayId)L.polyline(coordinates,{color:'#b2544c',weight:4,opacity:.95,interactive:false}).addTo(mapRouteLayer);
  }
  if(mapFocusDayId&&activePoints.length>1){
    const selected=activePoints.map(({place})=>[Number(place.lat),Number(place.lng)]);
    L.polyline(selected,{color:'#fffefa',weight:8,opacity:.95,interactive:false}).addTo(mapRouteLayer);
    L.polyline(selected,{color:'#b2544c',weight:4,opacity:.98,interactive:false}).addTo(mapRouteLayer);
  }
  points.forEach(({day,place},index)=>{
    const muted=mapFocusDayId&&day.id!==mapFocusDayId;
    const markerIcon=L.divIcon({className:'map-marker-wrap',html:`<span class="map-marker${index===0?' start':''}${index===points.length-1?' end':''}${muted?' is-muted':''}${mapFocusDayId&&!muted?' is-focused':''}">${index+1}</span>`,iconSize:[30,30],iconAnchor:[15,15]});
    const googleUrl=navigationUrl(coordinates[index].join(','));
    L.marker(coordinates[index],{icon:markerIcon,opacity:muted?0.55:1,zIndexOffset:muted?-1000:0}).addTo(mapLayer).bindPopup(`<div class="map-popup"><strong>${esc(place.name)}</strong><small>${esc(dateLabel(day.date))}</small><div class="map-popup-actions"><button type="button" class="map-day-link" data-map-day="${esc(day.id)}">当天行程</button><a class="map-google-link" href="${googleUrl}" target="_blank" rel="noopener noreferrer">Google 地图导航 ↗</a></div></div>`);
  });
  fitMapPoints(activePoints);
}
function render(){
  if(!Array.isArray(state.bookings))state.bookings=[];
  sectionOrder.apply(state.sectionOrder);
  $('#tripTitle').textContent=state.trip.title||'旅行计划';
  $('#tripDates').textContent=state.trip.start&&state.trip.end?`${dateLabel(state.trip.start)} — ${dateLabel(state.trip.end)}`:state.trip.start||state.trip.end?`${state.trip.start?dateLabel(state.trip.start):'未设置'} — ${state.trip.end?dateLabel(state.trip.end):'未设置'}`:'未设置';
  $('#tripDestination').textContent=state.trip.destination||'未设置';
  $('#totalSummary').textContent=totalsText(totals(state.expenses));
  const flights=cardsByCompletion(state.flights);
  $('#flightList').innerHTML=flights.length?flights.map(flightHtml).join(''):`<div class="empty">暂无出行安排</div>`;
  renderDayList(cardsByCompletion(state.days,true).map(dayHtml).join(''));
  const roots=state.tasks.filter(t=>!t.parentId||!state.tasks.some(parent=>parent.id===t.parentId));
  $('#taskList').innerHTML=roots.length?roots.map(taskGroupHtml).join(''):`<div class="empty">${editingLocked()?'暂无准备事项':'暂无准备事项，点击“添加事项”。'}</div>`;
  $('#noticeList').innerHTML=state.notices.length?state.notices.map(n=>`<div class="notice-item">${icon('note')}<div class="notice-main"><strong>${esc(n.name)}</strong>${n.note?`<small>${esc(n.note)}</small>`:''}</div><div class="notice-actions">${actionButtons('notice',n.id)}</div></div>`).join(''):`<div class="empty">${editingLocked()?'暂无注意事项':'暂无注意事项，点击“添加提醒”。'}</div>`;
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
  trip:{title:'旅行信息',fields:[['title','工具标题','text',true],['start','出发日期','date',true],['end','返程日期','date',true],['destination','目的地','text',false]]},
  flight:{title:'出行信息',fields:[['date','出发日期','date',true],['arrivalDate','抵达日期','date',false],['from','出发地','text',true],['to','目的地','text',true],['departure','出发时间','time',false],['arrival','抵达时间','time',false],['note','备注','text',false]]},
  day:{title:'每日行程',fields:[['date','日期','date',true],['route','路线 / 标题','text',false],['plan','当天安排','textarea',false],['stay','住宿地点','text',false]]},
  place:{title:'行程地点',fields:[['name','地点名称','text',true]]},
  booking:{title:'预订信息'},
  expense:{title:'消费',fields:[['category','类别','select',true],['name','消费项目名称','text',true],['amount','金额','number',true],['currency','币种','currency',true]]},
  task:{title:'准备事项',fields:[['name','事项名称','text',true],['note','备注','text',false]]},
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
  $('#editorOverline').textContent=action==='add'?'新增':'编辑';
  $('#editorTitle').textContent=kind==='task'&&(parentId||item?.parentId)?'准备子项':schemas[kind].title;
  $('#editor').classList.toggle('flight-editor-dialog',kind==='flight'||kind==='booking');
  $('#editor').classList.toggle('booking-dialog',kind==='booking');
  if(kind==='flight'){
    const fields=Object.fromEntries(schemas.flight.fields.map(field=>[field[0],field]));
    const flightField=(name,label)=>fieldHtml(label?[name,label,fields[name][2],fields[name][3]]:fields[name],item?.[name]??'');
    $('#editorFields').classList.add('flight-editor-fields');
    $('#editorFields').innerHTML=`<div class="flight-editor-route">${transportField(item)}${flightField('from')}${flightField('to')}</div><div class="flight-editor-times"><fieldset class="flight-editor-leg"><legend>出发</legend><div class="flight-editor-date-time">${flightField('date','日期')}${flightField('departure','时间')}</div></fieldset><fieldset class="flight-editor-leg"><legend>抵达</legend><div class="flight-editor-date-time">${flightField('arrivalDate','日期')}${flightField('arrival','时间')}</div></fieldset></div>${flightField('note')}`;
  }else{
    $('#editorFields').classList.remove('flight-editor-fields');
    $('#editorFields').innerHTML=kind==='booking'?bookingFields(item):schemas[kind].fields.map(field=>fieldHtml(field,field[0]==='amount'&&item?(item.cents/100).toFixed(2):item?.[field[0]]??(field[0]==='category'?'餐饮':field[0]==='currency'?'NZD':''))).join('');
  }
  if(kind==='place'){
    editing.dayId=item?.dayId||dayId;
    editing.lat=item?Number(item.lat):null;
    editing.lng=item?Number(item.lng):null;
    placeSearchResults=[];
    $('#editorFields').insertAdjacentHTML('beforeend',`<div class="field full"><label for="placeQuery">搜索新西兰地点</label><div class="place-search"><input id="placeQuery" type="search" autocomplete="off"><button class="button subtle" id="searchPlace" type="button">搜索</button></div><div id="placeSearchStatus" class="place-search-status" role="status">${item?'已选定位，可重新搜索更换。':'搜索并选择地点后保存。'}</div><div id="placeSearchResults" class="place-search-results"></div><div class="place-search-foot"><button type="button" id="pickOnMap">在地图上选点</button><span>地点数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></span></div></div>`);
    $('#placeQuery').value=item?.name||'';
    $('#editorFields').insertAdjacentHTML('beforeend','<div class="field full"><label for="field-city">城市 / 城镇</label><input id="field-city" name="city" type="text" maxlength="80" placeholder="自动识别，可修改"></div>');
    if(item)$('#field-city').value=window.tripCities.cityFor(item);
  }
  if(kind==='expense'||kind==='booking')$('#field-customCategory').required=$('#field-category').value==='__custom__';
  $('#editor').showModal();
  $('#closeEditor').focus({preventScroll:true});
}
async function searchPlace(){
  if(editing?.kind!=='place'||searchPending)return;
  const query=$('#placeQuery').value.trim(),status=$('#placeSearchStatus'),results=$('#placeSearchResults');
  if(!query){status.textContent='请输入要搜索的地点。';return}
  if(location.protocol==='file:'){status.textContent='本地文件模式下请使用“在地图上选点”；地点搜索需通过网站地址打开。';return}
  if(Date.now()-lastSearchAt<1100){status.textContent='请稍后再搜索。';return}
  lastSearchAt=Date.now();searchPending=true;$('#searchPlace').disabled=true;status.textContent='正在搜索…';results.innerHTML='';
  try{
    if(!navigator.onLine){status.textContent='地点搜索需要联网。';return}
    const url=new URL('https://nominatim.openstreetmap.org/search');
    url.search=new URLSearchParams({q:query,format:'jsonv2',addressdetails:'1',countrycodes:'nz',limit:'5','accept-language':'zh-CN,en'}).toString();
    const response=await fetch(url,{headers:{Accept:'application/json'}});
    if(!response.ok)throw new Error('search failed');
    placeSearchResults=await response.json();
    if(!Array.isArray(placeSearchResults))throw new Error('invalid results');
    status.textContent=placeSearchResults.length?'选择正确的地点：':'未找到地点，可以换个名称再试。';
    results.innerHTML=placeSearchResults.map((p,i)=>`<button type="button" data-place-result="${i}">${esc(p.display_name||p.name||query)}</button>`).join('');
  }catch{status.textContent='地点搜索暂不可用，请检查网络后重试。'}
  finally{searchPending=false;const button=$('#searchPlace');if(button)button.disabled=false}
}
function finishMapPick(message){
  mapPickActive=false;$('#mapPickBar').hidden=true;
  $('#editor').showModal();$('#placeSearchStatus').textContent=message;
}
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
    const count=state.tasks.filter(t=>t.parentId===item.id).length;
    if(count)detail='将同时删除 '+count+' 个子项。';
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
  if(kind==='day'){state.bookings=state.bookings.filter(b=>b.dayId!==id);state.expenses=state.expenses.filter(e=>e.dayId!==id);state.places=state.places.filter(p=>p.dayId!==id);delete uiState.dayExpansion[dayStateKey(item)];saveUiState()}
  if(kind==='task'&&!item.parentId){for(let i=list.length-1;i>=0;i--)if(list[i].parentId===id)list.splice(i,1);collapsedTaskIds.delete(id);saveUiState()}
  const index=list.findIndex(x=>x.id===id);list.splice(index,1);save();flash('已删除');
}
document.addEventListener('click',ev=>{
  const status=ev.target.closest('[data-flight-complete]');
  if(status){
    if(editingLocked())return;
    const flight=state.flights.find(f=>f.id===status.dataset.flightComplete);
    if(!flight)return;
    toggleCompletion(state.flights,flight);
    save();
    if(ev.detail===0)$('[data-flight-complete="'+CSS.escape(flight.id)+'"]')?.focus();
    return;
  }
  const mapFilter=ev.target.closest('[data-map-focus]');if(mapFilter){mapFocusDayId=mapFilter.dataset.mapFocus||null;renderMap(true);return}
  if(ev.target.closest('#searchPlace')){searchPlace();return}
  if(ev.target.closest('#pickOnMap')){
    if(!mapInstance){$('#placeSearchStatus').textContent='地图未能加载，请检查网络后重试。';return}
    mapPickActive=true;$('#editor').close();$('#mapPickBar').hidden=false;
    $('#map').scrollIntoView({behavior:'smooth',block:'start'});mapInstance.invalidateSize();return;
  }
  if(ev.target.closest('#cancelMapPick')){finishMapPick('已取消地图选点。');return}
  const result=ev.target.closest('[data-place-result]');if(result&&editing?.kind==='place'){
    const chosen=placeSearchResults[Number(result.dataset.placeResult)];if(!chosen)return;
    editing.lat=Number(chosen.lat);editing.lng=Number(chosen.lon);
    $('#field-city').value=window.tripCities.fromResult(chosen);
    if(editing.action==='add'||!$('#field-name').value.trim())$('#field-name').value=chosen.name||String(chosen.display_name||'').split(',')[0];
    $('#placeSearchStatus').textContent=`已选：${chosen.display_name}`;
    $('#placeSearchResults').innerHTML='';return;
  }
  const mapDay=ev.target.closest('[data-map-day]');if(mapDay){
    const day=state.days.find(d=>d.id===mapDay.dataset.mapDay);if(!day)return;
    uiState.dayExpansion[dayStateKey(day)]=true;saveUiState();syncDayState();
    document.getElementById(`day-${day.id}`)?.scrollIntoView({behavior:'smooth',block:'start'});return;
  }
  const move=ev.target.closest('[data-place-move]');if(move){
    if(editingLocked())return;
    const place=state.places.find(p=>p.id===move.dataset.id);if(!place)return;
    const siblings=state.places.filter(p=>p.dayId===place.dayId),index=siblings.findIndex(p=>p.id===place.id),neighbor=siblings[index+(move.dataset.placeMove==='up'?-1:1)];if(!neighbor)return;
    const a=state.places.findIndex(p=>p.id===place.id),b=state.places.findIndex(p=>p.id===neighbor.id);
    [state.places[a],state.places[b]]=[state.places[b],state.places[a]];save();return;
  }
  const dayToggle=ev.target.closest('[data-day-toggle]');if(dayToggle){const id=dayToggle.dataset.dayToggle;uiState.dayExpansion[id]=!isDayExpanded(id);saveUiState();syncDayState();return}
  const taskToggle=ev.target.closest('[data-task-toggle]');if(taskToggle){const id=taskToggle.dataset.taskToggle;if(collapsedTaskIds.has(id))collapsedTaskIds.delete(id);else collapsedTaskIds.add(id);const expanded=!collapsedTaskIds.has(id);taskToggle.setAttribute('aria-expanded',String(expanded));document.getElementById(taskToggle.getAttribute('aria-controls')).hidden=!expanded;saveUiState();return}
  const sectionToggle=ev.target.closest('[data-toggle]');if(sectionToggle){const section=sectionToggle.dataset.toggle;uiState.sections[section]=!uiState.sections[section];syncSectionState();saveUiState();return}
  const b=ev.target.closest('[data-kind][data-action]');if(!b||editingLocked())return;const{kind,action,id,day,parent}=b.dataset;if(action==='delete')remove(kind,id);else{if(action==='add'){const section={flight:'flights',task:'tasks',notice:'notices'}[kind];if(section&&uiState.sections[section]){uiState.sections[section]=false;syncSectionState();saveUiState()}}openEditor(kind,action,id,day,parent)}
});
document.addEventListener('change',ev=>{if(!editingLocked()&&ev.target.matches('[data-task]')){const t=state.tasks.find(x=>x.id===ev.target.dataset.task);if(!t)return;const children=state.tasks.filter(item=>item.parentId===t.id);if(children.length)children.forEach(item=>{item.done=ev.target.checked});else t.done=ev.target.checked;save()}});
document.addEventListener('change',ev=>{if(ev.target.id==='field-category'){const custom=$('#field-customCategory');const show=ev.target.value==='__custom__';custom.hidden=!show;custom.required=show;if(show)custom.focus()}});
document.addEventListener('keydown',ev=>{if(ev.target.id==='placeQuery'&&ev.key==='Enter'){ev.preventDefault();searchPlace()}});
$('#editorForm').addEventListener('submit',ev=>{ev.preventDefault();if(!editing||editingLocked())return;const{kind,action,id,dayId,parentId}=editing;const values=Object.fromEntries(new FormData(ev.target).entries());for(const k of Object.keys(values))if(typeof values[k]==='string')values[k]=values[k].trim();
  if(kind==='trip'){if(values.end<values.start){alert('返程日期不能早于出发日期。');return}state.trip=values}
  else if(kind==='flight'){
    if(action==='edit'){
      const flight=state.flights.find(f=>f.id===id);
      if(!flight)return;
      Object.assign(flight,values);
    }else state.flights.push({...values,id:uid(),completed:false});
  }
  else if(kind==='place'){
    const lat=editing.lat,lng=editing.lng,selectedDay=editing.dayId;
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180){$('#placeSearchStatus').textContent='请先搜索并选择地点。';return}
    if(!state.days.some(d=>d.id===selectedDay))return;
    const record={id:action==='edit'?id:uid(),dayId:selectedDay,name:values.name,city:values.city,lat,lng};
    const list=state.places;if(action==='edit')list[list.findIndex(p=>p.id===id)]=record;else list.push(record);
  }
  else if(kind==='booking'){if(!submitBooking(values,editing))return}
  else if(kind==='expense'){const num=Number(values.amount),cents=Math.round(num*100);const category=values.category==='__custom__'?values.customCategory:values.category;if(!Number.isSafeInteger(cents)||cents<=0||!category){alert('请检查消费金额和类别。');return}const record={id:action==='edit'?id:uid(),dayId:action==='edit'?state.expenses.find(e=>e.id===id)?.dayId:dayId,category,name:values.name,cents,currency:values.currency};if(!record.dayId)return;const list=state.expenses;if(action==='edit')list[list.findIndex(e=>e.id===id)]=record;else list.push(record)}
  else{
    const list=collection(kind);
    if(kind==='day'&&list.some(d=>d.date===values.date&&d.id!==id)){
      alert('这个日期已经在行程中。');return;
    }
    const index=action==='edit'?list.findIndex(item=>item.id===id):-1;
    if(action==='edit'&&index<0)return;
    const prior=list[index];
    // Keep the completion status and its ordering when editing dates or details.
    const record={...prior,...values,id:prior?.id??uid()};
    if(kind==='task'){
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
  $('#editor').close();editing=null;save();flash(offlineView?'已保存到本机，待同步':'已保存')
});
$('#closeEditor').addEventListener('click',()=>$('#editor').close());
$('#cancelEditor').addEventListener('click',()=>$('#editor').close());
compactDayQuery.addEventListener('change',syncDayState);
$('#shareButton').addEventListener('click',openShare);
$('#closeShare').addEventListener('click',()=>$('#shareDialog').close());
$('#copyShareLink').addEventListener('click',async()=>{
  const value=$('#shareLink').value;
  try{await navigator.clipboard.writeText(value);shareStatus('链接已复制 · 对方只能查看')}catch{$('#shareLink').select();shareStatus('请手动复制已选中的链接。')}
});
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
$('#createCollabCode').addEventListener('click',async()=>{
  if(offlineView||!shareOwner||shareOwner.id!==sharedTripId)return;
  if((remoteDirty||syncPromise)&&!await syncRemote())return;
  const button=$('#createCollabCode');button.disabled=true;
  try{
    const result=await shareRequest('PATCH',{action:'invite',id:sharedTripId,token:shareOwner.token,revision:remoteRevision});
    remoteRevision=result.revision;$('#collabCode').value=result.code;$('#collabCodeRow').hidden=false;
    shareStatus('协作码已生成，请与只读链接分开发送。旧协作码已失效。');
  }catch(error){if(error.status===409){hasConflict=true;shareStatus('云端已有新版本，请先加载最新版本。')}else shareStatus(`生成协作码失败：${error.message}`)}
  finally{button.disabled=false}
});
$('#copyCollabCode').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('#collabCode').value);shareStatus('协作码已复制')}catch{$('#collabCode').select();shareStatus('请手动复制已选中的协作码。')}});
$('#joinCollabForm').addEventListener('submit',async event=>{
  event.preventDefault();if(!sharedTripId||offlineView)return;
  const code=$('#joinCollabCode').value.trim().toUpperCase().replace(/[\s-]/g,'');
  const button=event.target.querySelector('button');button.disabled=true;
  try{
    await shareRequest('PATCH',{action:'join',id:sharedTripId,code});
    collaborator={id:sharedTripId,code};localStorage.setItem(COLLAB_KEY,JSON.stringify(collaborator));
    readonlyMode=false;syncAccessState();$('#shareDialog').close();
    await loadSharedTrip();flash('已加入共同编辑');
  }catch(error){shareStatus(`加入失败：${error.message}`)}finally{button.disabled=false}
});
async function refreshCloudIfClean(force=false){
  const busy=()=>remoteDirty||syncPromise||hasConflict||$('#editor').open||$('#confirmDialog').open||sectionOrder.busy();
  if(!sharedTripId||!navigator.onLine||$('main').hidden||busy()||(!force&&document.hidden))return;
  const revision=remoteRevision;
  try{
    const result=await shareRequest('GET',null,sharedTripId);
    if(busy()||revision!==remoteRevision||!valid(result.trip))return;
    const wasOffline=offlineView;
    cacheCloudTrip(sharedTripId,result.trip,result.revision);
    clearOfflineNotice();
    if(result.revision===remoteRevision){if(wasOffline){render();shareStatus(readonlyMode?'已重新连接 · 只读查看云端最新版':'已重新连接 · 可以继续编辑')}return}
    state=result.trip;remoteRevision=result.revision;
    if(!Array.isArray(state.notices))state.notices=[];
    if(!Array.isArray(state.places))state.places=[];
    syncTaskParents(state);render();
    if(!readonlyMode)try{localStorage.setItem(localStateKey(),JSON.stringify(state))}catch{}
    shareStatus(readonlyMode?'只读分享 · 已更新为最新内容':'云端有更新 · 已刷新行程');
  }catch(error){
    if(!error.status&&!offlineView&&!busy())showOfflineNotice(loadCloudCache(sharedTripId)?.savedAt);
  }
}
async function reconnectCloud(){
  if(!sharedTripId||!navigator.onLine||$('main').hidden||syncPromise||sectionOrder.busy()||$('#editor').open||$('#confirmDialog').open)return;
  if(offlineView&&!remoteDirty&&!hasConflict&&!readonlyMode&&collaborator?.id===sharedTripId&&shareOwner?.id!==sharedTripId){
    try{await shareRequest('PATCH',{action:'join',id:sharedTripId,code:collaborator.code})}
    catch(error){
      if(error.status!==403)return;
      readonlyMode=true;syncAccessState();
    }
  }
  if(hasConflict){clearOfflineNotice();shareStatus('存在编辑冲突，请在「分享行程」中处理。');return}
  if(remoteDirty&&!readonlyMode){await syncRemote();return}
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
