// Forecasts expire in this browser. Historical weather travels with the trip.
window.tripWeather = (() => {
  const cacheKey = 'travel-plan-forecast-v1';
  const hour = 3600000;
  const formats=new Map();
  function localStamp(ms,zone){
    if(!formats.has(zone))formats.set(zone,new Intl.DateTimeFormat('sv-SE',{
      timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }));
    return formats.get(zone).format(ms);
  }
  function validZone(value){
    if(typeof value!=='string'||!value)return '';
    try{localStamp(0,value);return value}catch{return ''}
  }
  // Older versions stored Auckland timestamps for every country.
  function zoneFor(key,zone){
    return validZone(zone)||(window.tripCities.inNZ(...key.split(',').map(Number))?'Pacific/Auckland':'');
  }
  const dateAt=(ms,zone)=>localStamp(ms,zone).slice(0,10);
  const shiftDate=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
  const pending = new Set();
  const failures = new Map();
  let cache = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    cache = new Map(saved.filter(([,v]) => v?.savedAt > Date.now()-16*24*hour && v.days));
  } catch {}

  function pointKey({lat,lng}) {
    if (lat==null || lng==null || lat==='' || lng==='') return '';
    lat = Number(lat);
    lng = Number(lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) return '';
    return lat.toFixed(3)+','+lng.toFixed(3);
  }

  // Unknown zones only need a forecast lookup near a date boundary. Older
  // dates are history even in UTC-12, and UTC+14 is the latest possible day.
  function dateRange(now,zone){
    const today=zone?dateAt(now,zone):dateAt(now-12*hour,'UTC');
    return [today,shiftDate(zone?today:dateAt(now+14*hour,'UTC'),15)];
  }

  function readDays({daily,hourly,utc_offset_seconds:offset=0},zone,history) {
    const days = {};
    if(!Array.isArray(daily?.time))return days;
    const raw=(series,i)=>Number.isFinite(series?.[i])?series[i]:null;
    const value=(series,i)=>raw(series,i)===null?null:Math.round(series[i]);
    const stamp=time=>Number.isFinite(time)?localStamp(time*1000,zone):time;
    const clock=time=>typeof time==='string'&&/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d$/.test(time)?time.slice(-5):null;
    daily.time.forEach((time,i)=>{
      // Daily indexes use the API's fixed offset. Actual instants (solar events
      // and hourly data) need the timezone rules for the requested date.
      const date=Number.isFinite(time)?new Date((time+offset)*1000).toISOString().slice(0,10):time;
      const low=raw(daily.temperature_2m_min,i),high=raw(daily.temperature_2m_max,i);
      if(low===null||high===null||!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
      days[date]={low,high,zone,code:value(daily.weather_code,i),
        rain:raw(history?daily.precipitation_sum:daily.precipitation_probability_max,i),
        wind:value(daily.wind_speed_10m_max,i),gust:value(daily.wind_gusts_10m_max,i),
        sunrise:clock(stamp(daily.sunrise?.[i])),sunset:clock(stamp(daily.sunset?.[i])),hours:[]};
    });
    if(Array.isArray(hourly?.time))hourly.time.forEach((time,i)=>{
      const local=stamp(time),at=clock(local);
      if(!at)return;
      const day=days[local.slice(0,10)],t=raw(hourly.temperature_2m,i);
      if(!day||t===null)return;
      day.hours.push([at,t,value(hourly.weather_code,i),raw(history?hourly.precipitation:hourly.precipitation_probability,i),
        value(hourly.wind_speed_10m,i),value(hourly.wind_gusts_10m,i)]);
    });
    // Rebuild totals from local hours only when the fixed-offset day differs.
    daily.time.forEach((time,i)=>{
      if(!Number.isFinite(time))return;
      const date=new Date((time+offset)*1000).toISOString().slice(0,10);
      const day=days[date];
      if(!day||day.hours.length<23||day.hours.length>25)return;
      if(clock(stamp(time))==='00:00'&&day.hours.length===24)return;
      const hours=day.hours;
      day.low=Math.min(...hours.map(h=>h[1]));
      day.high=Math.max(...hours.map(h=>h[1]));
      if(hours.every(h=>h[3]!=null))day.rain=history?hours.reduce((s,h)=>s+h[3],0):Math.max(...hours.map(h=>h[3]));
      if(hours.every(h=>h[4]!=null))day.wind=Math.max(...hours.map(h=>h[4]));
      if(hours.every(h=>h[5]!=null))day.gust=Math.max(...hours.map(h=>h[5]));
    });
    for(const f of Object.values(days))for(const h of f.hours)h[1]=Math.round(h[1]);
    return days;
  }

  const historyKey=(date,key)=>date+'|'+key;
  let archived={},onArchive;
  function validHistory(f){
    return f && [f.low,f.high,f.code,f.rain].every(Number.isFinite) && f.rain>=0 &&
      // Allow both daylight-saving transitions without archiving a partial day.
      Array.isArray(f.hours) && f.hours.length>=23 && f.hours.length<=25 &&
      f.hours.every(row=>Array.isArray(row)&&row.length===6&&Number.isFinite(row[1])&&
        Number.isFinite(row[3]));
  }
  function prune(trip){
    if(!trip.weatherHistory)return;
    const dates=new Map(trip.days.map(d=>[d.id,d.date]));
    const keep=new Set(trip.places.map(p=>historyKey(dates.get(p.dayId),pointKey(p))));
    for(const id of Object.keys(trip.weatherHistory)){
      if(!keep.has(id))delete trip.weatherHistory[id];
    }
    if(!Object.keys(trip.weatherHistory).length)delete trip.weatherHistory;
  }
  // Bound concurrent requests even when a whole trip needs a backfill.
  const queue=[];
  let running=0;
  function enqueue(keys,date){
    for(let i=0;i<keys.length;i+=10){
      const batch=keys.slice(i,i+10);
      batch.forEach(key=>pending.add(date?historyKey(date,key):key));
      queue.push({keys:batch,date});
    }
  }
  function pump(){
    while(running<2&&queue.length){
      const {keys,date}=queue.shift();
      running++;
      request(keys,date).finally(()=>{running--;pump()});
    }
  }
  async function request(keys,date) {
    const endpoint=date?'https://archive-api.open-meteo.com/v1/archive':'https://api.open-meteo.com/v1/forecast';
    const points = keys.map(key => key.split(','));
    const query = new URLSearchParams({
      latitude:points.map(p=>p[0]).join(','), longitude:points.map(p=>p[1]).join(','),
      timezone:'auto',timeformat:'unixtime',
      ...(date?{start_date:date==='1940-01-01'?date:shiftDate(date,-1),end_date:shiftDate(date,1)}:{forecast_days:16}),
      hourly:`temperature_2m,weather_code,${date?'precipitation':'precipitation_probability'},wind_speed_10m,wind_gusts_10m`,
      daily:`weather_code,temperature_2m_min,temperature_2m_max,${date?'precipitation_sum':'precipitation_probability_max'},wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset`
    });
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),10000);
    try {
      const response = await fetch(endpoint+'?'+query,
        {signal:controller.signal,referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store'});
      if (!response.ok) throw new Error('Weather unavailable');
      const result = await response.json();
      const rows = Array.isArray(result) ? result : [result];
      if (rows.length!==keys.length) throw new Error('Incomplete forecast');
      const additions={};
      keys.forEach((key,i) => {
        const zone=zoneFor(key,rows[i]?.timezone);
        if(!zone)return;
        const days=readDays(rows[i],zone,!!date);
        if(date){
          const id=historyKey(date,key),f=days[date];
          // A late response must never resurrect a deleted or moved stop.
          if(validHistory(f)&&!validHistory(archived[id])&&groups.some(g=>g.stops.some(p=>p.archiveId===id))){
            archived[id]=additions[id]=f;
            failures.delete(id);
          }
          return;
        }
        if (!Object.keys(days).length) return;
        cache.delete(key);
        cache.set(key,{days,zone,savedAt:Date.now(),version:4});
        failures.delete(key);
      });
      if(date){
        if(Object.keys(additions).length)onArchive?.(additions);
        return;
      }
      try { localStorage.setItem(cacheKey, JSON.stringify([...cache].slice(-32))) } catch {}
    } catch {
      // Keep the last valid forecast when a request times out or the device goes offline.
    } finally {
      clearTimeout(timeout);
      keys.forEach(key => {
        if(date){
          const id=historyKey(date,key);
          pending.delete(id);
          if(!validHistory(archived[id]))failures.set(id,Date.now());
          return;
        }
        pending.delete(key);
        if (!fresh(cache.get(key))||cache.get(key).version!==4) failures.set(key,Date.now());
      });
      // An auto-detected zone may move a stop across the forecast boundary.
      if(!date&&groups.some(g=>g.stops.some(p=>!p.zone&&cache.get(p.key)?.zone)))recheck();
      else paint();
    }
  }

  const labels = {0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'冻雾',51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',
    56:'冻毛毛雨',57:'冻毛毛雨',61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'冻雨',71:'小雪',73:'中雪',75:'大雪',
    77:'雪粒',80:'阵雨',81:'阵雨',82:'强阵雨',85:'阵雪',86:'阵雪',95:'雷暴',96:'雷暴伴冰雹',97:'强雷暴',99:'雷暴伴冰雹'};
  function symbol(code) {
    const name = code===0 ? 'sun' : [1,2].includes(code) ? 'partly' : [45,48].includes(code) ? 'fog' :
      code>=95 ? 'storm' : [71,73,75,77,85,86].includes(code) ? 'snow' : code>=51 ? 'rain' : 'cloud';
    return icon('wx-'+name);
  }
  const fresh = entry => entry && Date.now()-entry.savedAt < hour;
  const temp = f => esc(Math.round(f.low))+'–'+esc(Math.round(f.high))+'°C';
  const precipitation=(n,history)=>n==null?'—':history?Number(n.toFixed(1))+' mm':Math.round(n)+'%';
  const rain = f => f.rain==null ? '' : `<span class="wx-rain" title="${f.history?'累计降水量':'最高降水概率'}">${icon('wx-drop')}${precipitation(f.rain,f.history)}</span>`;
  const expanded=new Map();
  const speed=v=>v==null?'—':esc(v)+' km/h';
  // Compare every pair: a chain of nearby places must not bridge a mountain or a long route.
  function weatherType(code){
    for(const family of [[0,1],[2,3],[45,48],[51,53,55],[56,57],[61,63,65],[66,67],[71,73,75,77],[80,81,82],[85,86],[95,96,99]]){
      if(family.includes(code))return family[0];
    }
    return null;
  }
  function similar(a,b){
    const f=a.forecast,g=b.forecast;
    if(!f||!g||f.zone!==g.zone||![f.rain,g.rain,f.low,g.low,f.high,g.high].every(Number.isFinite))return false;
    const type=weatherType(f.code);
    const rainGap=Math.abs(f.rain-g.rain);
    return type!==null&&type===weatherType(g.code)&&f.history===g.history&&rainGap<=(f.history?1:10)+1e-9
      &&Math.abs(f.high-g.high)<=2&&Math.abs(f.low-g.low)<=2&&window.tripCities.distance(a,b)<=10;
  }
  function groupWeather(items){
    const sets=[];
    for(const item of items){
      const set=sets.find(members=>members.every(other=>similar(item,other)));
      if(set)set.push(item);
      else sets.push([item]);
    }
    return sets;
  }
  function card(members,index,active){
    const current=members.find(m=>m.id===active)||members.at(-1);
    const {forecast:f}=current;
    const merged=members.length>1;
    const commonCity=merged&&members[0].city&&members.every(p=>p.city===members[0].city);
    const name=commonCity?members[0].city:current.name;
    const count=merged?members.length+' 个地点':'';
    if(!f)return `<div class="wx-card"><strong>${esc(name)}</strong><span class="wx-missing">暂无${current.archiveId?'历史天气':'预报'}</span></div>`;
    return `<button type="button" class="wx-card" data-wx-stop="${index}" aria-expanded="${current.id===active}" aria-label="${esc(name)}，${count?count+'，':''}${temp(f)}，逐小时天气">
      <strong>${esc(name)}</strong>
      <span class="wx-sky">${symbol(f.code)}${esc(labels[f.code]||'')}<b>${temp(f)}</b></span>
      <span class="wx-stats">${rain(f)}${f.wind==null?'':`<span title="最大风速">${icon('wx-wind')}${speed(f.wind)}</span>`}</span>
      ${merged?`<span class="wx-count">${count}</span>`:''}
      <span class="wx-more">逐小时 ${icon('chevron')}</span>
    </button>`;
  }
  function memberTabs(members,selected){
    if(members.length<2)return '';
    return `<div class="wx-members" role="group" aria-label="切换地点预报">${members.map((m,i)=>
      `<button type="button" data-wx-member="${i}" aria-pressed="${m.id===selected.id}">${esc(m.name)}</button>`).join('')}</div>`;
  }
  function hourlyDetail({forecast:f,name},tabs) {
    const hours=f.hours||[];
    return `<div class="wx-expanded">${tabs}
      <div class="wx-sun"><span>日出 <b>${esc(f.sunrise||'—')}</b></span><span>日落 <b>${esc(f.sunset||'—')}</b></span><span>阵风 <b>${speed(f.gust)}</b></span></div>
      ${hours.length?`<div class="wx-hours" tabindex="0" role="group" aria-label="${esc(name)}逐小时天气">
        ${hours.map(([at,t,code,precip,wind,gust])=>`<div class="wx-hour" title="阵风 ${speed(gust)}">
          <time>${esc(at)}</time><span role="img" aria-label="${esc(labels[code]||'天气')}">${symbol(code)}</span>
          <b>${esc(t)}°C</b><span class="wx-rain">${icon('wx-drop')}${precipitation(precip,f.history)}</span>
          <span>${speed(wind)}</span></div>`).join('')}
      </div>`:'<span class="wx-missing">暂无逐小时天气</span>'}
    </div>`;
  }
  function selectHour(group,button){
    const member=button.dataset.wxMember!==undefined;
    const id=expanded.get(group.date);
    const set=member?group.sets.find(g=>g.some(p=>p.id===id)):group.sets[Number(button.dataset.wxStop)];
    if(!set)return;
    if(member)expanded.set(group.date,set[Number(button.dataset.wxMember)].id);
    else if(set.some(p=>p.id===id))expanded.delete(group.date);
    else expanded.set(group.date,set.at(-1).id);
    const selector=member?'[data-wx-member="'+button.dataset.wxMember+'"]':'[data-wx-stop="'+button.dataset.wxStop+'"]';
    paint();
    group.detail.querySelector?.(selector)?.focus({preventScroll:true});
    const strip=group.detail.querySelector?.('.wx-hours');
    if(strip){
      const zone=set.find(p=>p.id===expanded.get(group.date))?.forecast?.zone;
      const local=localStamp(Date.now(),zone);
      const hour=group.date===local.slice(0,10)?Number(local.slice(-5,-3)):8;
      const slot=Array.from(strip.querySelectorAll('time')).find(t=>Number(t.textContent.slice(0,2))>=hour);
      if(slot)strip.scrollLeft=slot.parentNode.offsetLeft-6;
    }
  }

  let groups = [],recheck;
  function paint() {
    let visible = false;
    for (const group of groups) {
      const {date,route,stops,summary,detail}=group;
      const items=stops.map(stop=>{
        if(stop.archiveId){
          const f=archived[stop.archiveId];
          return {...stop,forecast:validHistory(f)?{...f,zone:zoneFor(stop.key,f.zone),history:true}:null};
        }
        const entry=cache.get(stop.key);
        const zone=zoneFor(stop.key,entry?.zone);
        const f=zone&&entry?.days[date];
        return {...stop,forecast:f?{...f,zone}:null,savedAt:entry?.savedAt};
      });
      const history=stops.every(p=>p.archiveId);
      const loading = stops.some(p=>pending.has(p.archiveId||p.key));
      const available = items.filter(p=>p.forecast);
      const last = items[items.length-1];
      const offline = !navigator.onLine;
      const forecasts=available.filter(p=>!p.archiveId);
      const stale=offline||forecasts.some(p=>!fresh(p));
      const condition = labels[last.forecast?.code] || '';
      const showName = !String(route||'').trim().endsWith(last.name);
      summary.innerHTML = last.forecast ? `${showName?`<span class="wx-end">${esc(last.name)}</span>`:''}
        <span class="wx-temp" title="${esc(condition)}">${symbol(last.forecast.code)}${showName?'':esc(condition)} ${temp(last.forecast)}</span>
        ${rain(last.forecast)}${last.archiveId?'<span class="wx-tag wx-past">历史</span>':stale?'<span class="wx-tag">缓存</span>':''}` : '';
      if (!available.length) {
        detail.innerHTML = `<div class="wx-note">${loading?'正在获取天气…':offline?'离线 · 暂无天气缓存':history?'历史天气暂不可用，稍后自动补查':'天气暂不可用'}</div>`;
        continue;
      }
      visible = true;
      group.sets=groupWeather(items);
      const active=expanded.get(date);
      const selected=items.find(p=>p.id===active&&p.forecast);
      const current=selected||available.at(-1);
      const multiple=new Set(available.map(p=>p.forecast.zone)).size>1;
      const stamp=multiple&&!selected?'各地点当地时间':
        localStamp(current.savedAt||Date.now(),current.forecast.zone).slice(5).replace('-','/')+' 当地时间';
      const mixed=forecasts.length>0&&forecasts.length<available.length;
      const status=mixed&&!selected?'历史降水量 · 预报降水概率 · 各地点当地时间':
        current.archiveId?'历史天气 · 累计降水量 · 当地时间':`${offline?'离线缓存':stale?'上次获取':'更新'} · ${stamp}`;
      const set=selected&&group.sets.find(g=>g.includes(selected));
      const content = `<div class="wx-track" aria-label="各地点天气" role="group" tabindex="0">${group.sets.map((members,i)=>card(members,i,active)).join('')}</div>${selected?hourlyDetail(selected,memberTabs(set,selected)):''}
        <div class="wx-note">${status}</div>`;
      if (detail._weatherContent!==content || !detail.firstElementChild?.classList.contains('wx-track')) {
        detail._weatherContent = content;
        const left = detail.firstElementChild?.scrollLeft || 0;
        const hoursLeft = detail.querySelector?.('.wx-hours')?.scrollLeft || 0;
        detail.innerHTML = content;
        detail.firstElementChild.scrollLeft = left;
        const hours = detail.querySelector?.('.wx-hours');
        if(hours)hours.scrollLeft=hoursLeft;
      }
    }
    document.getElementById('weatherCredit').hidden = !visible;
  }

  function render(days,places,historyData,persist) {
    onArchive=persist;
    const backfill=new Map();
    recheck=()=>render(days,places,historyData,persist);
    const now=Date.now(),ranges=new Map();
    const needed = new Set();
    groups = [];
    for (const day of days) {
      const root = document.getElementById('day-'+day.id);
      if (!root) continue;
      const summary = root.querySelector('.wx-summary'), detail = root.querySelector('.wx-detail');
      const stops=[];
      for(const p of places){
        if(p.dayId!==day.id||!day.date||day.date<'1940-01-01')continue;
        const key=pointKey(p);
        if(!key)continue;
        const id=historyKey(day.date,key);
        const zone=zoneFor(key,cache.get(key)?.zone||historyData?.[id]?.zone||archived[id]?.zone);
        if(!ranges.has(zone))ranges.set(zone,dateRange(now,zone));
        const [today,end]=ranges.get(zone);
        if(day.date>end)continue;
        stops.push({id:p.id||String(stops.length),name:p.name,key,lat:p.lat,lng:p.lng,city:window.tripCities.cityFor(p),
          zone,today,archiveId:day.date<today?id:null});
      }
      if (!stops.length) {
        summary.replaceChildren();
        detail.replaceChildren();
        continue;
      }
      const group={date:day.date,route:day.route,stops,summary,detail};
      groups.push(group);
      detail.onclick=event=>{
        const button=event.target.closest('[data-wx-stop],[data-wx-member]');
        if(button)selectHour(group,button);
      };
      for (const stop of stops) {
        const {key,zone,today,archiveId:id}=stop;
        if(id){
          if(validHistory(historyData?.[id])&&zoneFor(key,historyData[id].zone))archived[id]=historyData[id];
          if(!archived[id]&&navigator.onLine&&!pending.has(id)&&Date.now()-(failures.get(id)||0)>=60000){
            if(!backfill.has(day.date))backfill.set(day.date,new Set());
            backfill.get(day.date).add(key);
          }
          continue;
        }
        const entry = cache.get(key);
        const justFailed = Date.now()-(failures.get(key)||0)<60000;
        const newDay=entry&&zone&&dateAt(entry.savedAt,zone)!==today;
        if(navigator.onLine&&!pending.has(key)&&!justFailed&&(!fresh(entry)||newDay||entry.version!==4))needed.add(key);
      }
    }
    const used=new Set(groups.flatMap(g=>g.stops.map(p=>p.archiveId).filter(Boolean)));
    archived=Object.fromEntries(Object.entries(archived).filter(([id])=>used.has(id)));
    // The viewer may just have joined as an editor after reading the history.
    const missing=Object.entries(archived).filter(([id])=>!validHistory(historyData?.[id]));
    if(missing.length)onArchive?.(Object.fromEntries(missing));
    enqueue([...needed]);
    for(const [date,points] of backfill)enqueue([...points],date);
    pump();
    paint();
  }
  window.addEventListener('online',()=>failures.clear());
  return {render,groupWeather,prune};
})();
