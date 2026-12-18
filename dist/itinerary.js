// Sort display copies only. Map points and their numbered routes always follow the calendar.
function completionOrder(item){
  if(item.completed!==true)return -1;
  return Number.isSafeInteger(item.completedOrder)&&item.completedOrder>0?item.completedOrder:0;
}
function cardsByCompletion(items,byDate=false){
  return items.slice().sort((a,b)=>completionOrder(a)-completionOrder(b)
    || (byDate?(a.date||'').localeCompare(b.date||''):0));
}
function toggleCompletion(items,item){
  if(item.completed===true){
    item.completed=false;
    delete item.completedOrder;
  }else{
    item.completedOrder=items.reduce((last,entry)=>Math.max(last,completionOrder(entry)),0)+1;
    item.completed=true;
  }
}

// Resolve the device zone each time so a flight or a system zone change needs no reload.
function deviceDate(){
  return new Intl.DateTimeFormat('sv-SE').format(Date.now());
}
let today=deviceDate(), initialDayView=true;
function focusToday(day){
  uiState.dayExpansion[dayStateKey(day)]=true;
  syncDayState();
  document.getElementById('day-'+day.id)?.scrollIntoView({block:'start',behavior:'instant'});
}
function updateToday(){
  const day=state.days.find(d=>d.date===today);
  $('#jumpToday').hidden=!day;
  if(initialDayView && day && !location.hash){
    requestAnimationFrame(()=>focusToday(day));
  }
  initialDayView=false;
}
function checkDay(){
  const date=deviceDate();
  if(!document.hidden && today!==date && !$('main').hidden){today=date;render()}
}
setInterval(checkDay,60000);
document.addEventListener('visibilitychange',checkDay);
document.getElementById('jumpToday').onclick=()=>{
  const day=state.days.find(d=>d.date===today);
  if(day)focusToday(day);
};
function navigationUrl(destination){
  return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(destination)+'&travelmode=driving&dir_action=navigate';
}
function placeLink(p){
  if(!Number.isFinite(+p.lat)||!Number.isFinite(+p.lng))return '';
  return `<a class="place-go" aria-label="导航到${esc(p.name)}" title="Google 地图导航" href="${navigationUrl(+p.lat+','+ +p.lng)}" target="_blank" rel="noopener noreferrer">${icon('navigate')}</a>`;
}
function dayStatus(day){
  return `<button type="button" class="flight-status day-status" aria-label="${dateLabel(day.date)} 行程完成状态" data-day-complete="${esc(day.id)}" aria-pressed="${day.completed===true}" ${editingLocked()?'disabled':''}>${day.completed?icon('check'):''}</button>`;
}
function safeBookingLink(value){
  if(!value)return '';
  try{
    const url=new URL(value);
    if(['https:','http:'].includes(url.protocol))return url.href;
  }catch{}
  return '';
}
function bookingFields(item={}){
  const field=(key,label,type='text',required=false,value=item?.[key]??'')=>fieldHtml([key,label,type,required],value);
  return field('name','预订项目','text',true)+field('time','时间','time')+
    '<div class="field"><label for="field-people">人数</label><input type="number" inputmode="numeric" min="1" step="1" id="field-people" name="people" value="'+esc(item?.people)+'"></div>'+
    field('meeting','地点')+field('reference','订单号')+
    field('amount','总金额','number',false,item?.cents?(item.cents/100).toFixed(2):'')+
    field('currency','币种','currency',true,item?.currency||'NZD')+
    field('category','消费类别','select',true,item?.category||'游玩')+
    `<div class="field"><label for="field-paid">付款状态</label><select name="paid" id="field-paid"><option value="no">待付款</option><option value="yes" ${item?.paid?'selected':''}>已付款</option></select></div>`+
    field('url','预订链接','url');
}
function bookingExpense(b){
  return {id:'booking-'+b.id,dayId:b.dayId,name:b.name,category:b.category,cents:b.cents,currency:b.currency};
}
function bookingHtml(dayId){
  const bookings=(state.bookings||[]).filter(b=>b.dayId===dayId).sort((a,b)=>(a.time||'99').localeCompare(b.time||'99'));
  const expanded=uiState.bookingExpansion[bookingStateKey(dayId)]??(bookings.length>0);
  const scroll=bookings.length>3;
  const label=`<button type="button" class="section-toggle booking-toggle" data-booking-toggle="${esc(dayId)}"
      aria-expanded="${expanded}" aria-controls="booking-list-${esc(dayId)}">
      <strong>预订</strong><span class="booking-count">${bookings.length} 项</span>
      <span class="toggle-indicator">${icon('chevron')}</span>
    </button>`;
  const region=scroll?`role="region" aria-label="预订明细，共 ${bookings.length} 条" tabindex="0"`:'';
  return `<div class="place-block bookings">
    <div class="place-top">${label}<button class="add-small" data-kind="booking" data-action="add" data-day="${esc(dayId)}">${icon('plus')} 添加预订</button></div>
    <div id="booking-list-${esc(dayId)}" class="booking-list${scroll?' booking-scroll':''}" ${region} ${expanded?'':'hidden'}>
    ${bookings.length?'':'<div class="booking-empty">暂无预订</div>'}
    ${bookings.map(b=>{
      const recorded=state.expenses.some(e=>e.id==='booking-'+b.id);
      const url=safeBookingLink(b.url);
      const meta=[b.time,b.people?b.people+' 人':'',b.cents?money(b.cents,b.currency):''].filter(Boolean).map(esc).join(' · ');
      return `<div class="booking" data-booking-id="${esc(b.id)}">
        <div class="booking-head"><strong title="${esc(b.name)}">${esc(b.name)}</strong><span class="paid ${b.paid?'yes':''}">${b.paid?'已付款':'待付款'}</span><div class="booking-actions">${actionButtons('booking',b.id)}</div></div>
        ${meta?'<div>'+meta+'</div>':''}
        ${b.meeting?`<a title="${esc(b.meeting)}" href="${esc(navigationUrl(b.meeting))}" target="_blank" rel="noopener noreferrer">${icon('pin')} ${esc(b.meeting)}</a>`:''}
        <div class="booking-foot">
          ${b.reference?`<span>订单号 ${esc(b.reference)}</span>`:''}
          ${url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">预订详情 ↗</a>`:''}
          ${recorded?'<span class="recorded">已记账</span>':b.cents?`<button class="add-small" data-log-booking="${esc(b.id)}">${icon('wallet')} 记入消费</button>`:''}
        </div></div>`;
    }).join('')}</div></div>`;
}
function submitBooking(values,{id,dayId}){
  const prior=state.bookings.find(b=>b.id===id);
  const cents=Math.round(Number(values.amount)*100);
  const category=values.category==='__custom__'?values.customCategory:values.category;
  if(!values.name)return fieldError('name','请填写预订项目。');
  if(!category)return fieldError('customCategory','请输入消费类别。');
  if(!Number.isSafeInteger(cents)||cents<0)return fieldError('amount','请检查预订金额。');
  if(values.url&&!safeBookingLink(values.url))return fieldError('url','请填写以 https:// 或 http:// 开头的链接。');
  const {name,time,people,meeting,reference,currency,url}=values;
  const record={id:id||uid(),dayId:prior?.dayId||dayId,name,time,people,meeting,reference,currency,url,cents,category,paid:values.paid==='yes'};
  if(!state.days.some(d=>d.id===record.dayId))return false;
  if(prior)Object.assign(prior,record);
  else{
    state.bookings.push(record);
    // A new reservation can appear anywhere in the list, which is sorted by time.
    requestAnimationFrame(()=>{
      const card=document.querySelector(`[data-booking-id="${CSS.escape(record.id)}"]`);
      const list=card?.closest('.booking-scroll');
      if(!list||!list.clientHeight)return;
      const box=card.getBoundingClientRect(),view=list.getBoundingClientRect();
      if(box.top<view.top||box.bottom>view.bottom)list.scrollTop+=box.top-view.top;
    });
  }
  return true;
}
document.addEventListener('click',event=>{
  const toggle=event.target.closest('[data-booking-toggle]');
  if(toggle){
    const id=toggle.dataset.bookingToggle;
    const expanded=toggle.getAttribute('aria-expanded')==='true';
    uiState.bookingExpansion[bookingStateKey(id)]=!expanded;
    toggle.setAttribute('aria-expanded',String(!expanded));
    document.getElementById(toggle.getAttribute('aria-controls')).hidden=expanded;
    saveUiState();
    return;
  }
  if(editingLocked())return;
  const button=event.target.closest('[data-day-complete],[data-log-booking]');
  if(!button)return;
  if(button.hasAttribute('data-day-complete')){
    const day=state.days.find(d=>d.id===button.dataset.dayComplete);
    if(!day)return;
    completeCard(button,day,state.days,true,event.detail===0);
  }else{
    const b=state.bookings.find(b=>b.id===button.dataset.logBooking);
    if(!b?.cents||state.expenses.some(e=>e.id==='booking-'+b.id))return;
    state.expenses.push(bookingExpense(b));
    save();flash('已记入当天消费');
  }
});
