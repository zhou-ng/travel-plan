// Persist one calculation on each day. Old browser-only estimates are imported by matching coordinates.
window.tripDriving=(()=>{
  const legacy=new Map(),active=new Set(),errors=new Map(),forced=new Set();
  try{
    for(const [key,data] of JSON.parse(localStorage.getItem('travel-plan-drive-v1')||'[]')){
      if(data?.savedAt&&Array.isArray(data.legs))legacy.set(key,{...data,key});
    }
  }catch{}
  const calculated=new Intl.DateTimeFormat('zh-CN',{timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  let pending='',nextRequest=0,timer;
  function keyFor(places){
    if(places.length<2||places.some(p=>p.lat==null||p.lng==null||p.lat===''||p.lng===''||
        !(Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180)))return '';
    return places.map(p=>Number(p.lng).toFixed(5)+','+Number(p.lat).toFixed(5)).join(';');
  }
  function readRoute(data,count){
    const legs=data?.routes?.[0]?.legs;
    if(data?.code!=='Ok'||!Array.isArray(legs)||legs.length!==count-1)return null;
    if(data.waypoints?.some(p=>p.distance>5000))return null;
    if(!legs.every(l=>Number.isFinite(l.distance)&&Number.isFinite(l.duration)&&l.distance>=0&&l.duration>=0))return null;
    return legs.map(l=>[l.distance,l.duration]);
  }
  function decodeGeometry(encoded){
    if(typeof encoded!=='string'||!encoded||encoded.length>50000)return null;
    const points=[];
    let lat=0,lng=0,index=0;
    while(index<encoded.length){
      const values=[];
      for(let coordinate=0;coordinate<2;coordinate++){
        let value=0,shift=0,byte;
        do{
          if(index>=encoded.length||shift>30)return null;
          byte=encoded.charCodeAt(index++)-63;
          if(byte<0||byte>63)return null;
          value|=(byte&31)<<shift;
          shift+=5;
        }while(byte>=32);
        values.push(value&1?~(value>>1):value>>1);
      }
      lat+=values[0];lng+=values[1];
      const point=[lat/1e6,lng/1e6];
      if(Math.abs(point[0])>90||Math.abs(point[1])>180||points.length>=8000)return null;
      points.push(point);
    }
    return points.length>=2?points:null;
  }
  function readGeometry(data){
    const geometry=data?.routes?.[0]?.geometry;
    return decodeGeometry(geometry)?geometry:null;
  }
  function routeCoordinates(result,places){
    if(!matches(result,keyFor(places),places.length))return null;
    return decodeGeometry(result.geometry);
  }
  function metric([meters,seconds]){
    const m=seconds>0?Math.max(1,Math.round(seconds/60)):0,h=Math.floor(m/60);
    const distance=meters>0&&meters<100?'<0.1':String(Math.round(meters/100)/10);
    return distance+' km · '+(h?h+' 小时':'')+(m%60||!h?(h?' ':'')+(m%60)+' 分钟':'');
  }
  function matches(result,key,count){
    return !!key&&result?.key===key&&Number.isFinite(result.savedAt)&&result.savedAt>0&&result.savedAt<8.64e15&&
      Array.isArray(result.legs)&&result.legs.length===count-1&&
      result.legs.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(n=>Number.isFinite(n)&&n>=0));
  }
  function invalidate(trip){
    for(const d of trip.days){
      if(!d.drive)continue;
      const stops=trip.places.filter(p=>p.dayId===d.id);
      if(!matches(d.drive,keyFor(stops),stops.length))d.drive={pending:true};
    }
  }
  function persist(id,result){
    const day=state.days.find(d=>d.id===id);
    const places=state.places.filter(p=>p.dayId===id);
    if(!day||editingLocked()||!matches(result,keyFor(places),places.length))return;
    day.drive=result;
    save(false);
    window.dispatchEvent(new Event('trip-drive-updated'));
  }
  async function request(id,key,count){
    pending=key;
    nextRequest=Date.now()+1200;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),12000);
    try{
      const response=await fetch('https://routing.openstreetmap.de/routed-car/route/v1/driving/'+key+'?overview=simplified&geometries=polyline6&steps=false',{
        signal:controller.signal,credentials:'omit',referrerPolicy:'origin'
      });
      if(!response.ok)throw new Error();
      const data=await response.json(),legs=readRoute(data,count);
      if(!legs){errors.set(key,'无法匹配公路，请检查地点');return}
      const geometry=readGeometry(data);
      persist(id,{key,savedAt:Date.now(),legs,...(geometry?{geometry}:{})});
    }catch{errors.set(key,'路线服务暂不可用')}
    finally{clearTimeout(timeout);forced.delete(id);pending='';refresh()}
  }
  const attribution='<small class="drive-source">估算不含停留和拥堵时间 · <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener noreferrer">OSRM</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">纠错</a></small>';
  function resultHtml(places,result,open,waiting,error){
    const {legs,savedAt}=result;
    const total=legs.reduce(([d,t],[m,s])=>[d+m,t+s],[0,0]);
    const canRefresh=!editingLocked()&&navigator.onLine&&places.length<=25;
    return `<details ${open?'open':''}><summary>${icon('car')}<span>自驾 · 约 ${esc(metric(total))}</span>${icon('chevron')}</summary>
      ${legs.map((leg,i)=>`<div class="drive-leg"><span>${esc(places[i].name)} → ${esc(places[i+1].name)}</span><b>${esc(metric(leg))}</b></div>`).join('')}
      </details>
      <div class="drive-meta"><span>${waiting?'重新计算中…':'计算于 '+calculated.format(savedAt)+' · 新西兰时间'}</span>
      ${canRefresh?`<button type="button" title="重新计算" aria-label="重新计算自驾距离与耗时" ${waiting?'disabled':''}>${icon('refresh')}</button>`:''}</div>
      ${error?`<div class="drive-error" role="status">${esc(error)}，已保留上次结果</div>`:''}
      <div class="drive-foot">${attribution}</div>`;
  }
  function refresh(){
    clearTimeout(timer);
    let next=null;
    for(const box of document.querySelectorAll('[data-drive-day]')){
      const id=box.dataset.driveDay,places=state.places.filter(p=>p.dayId===id);
      const day=state.days.find(d=>d.id===id);
      if(!day)continue;
      const key=keyFor(places);
      let saved=matches(day.drive,key,places.length)?day.drive:null;
      if(!day.drive&&!editingLocked()&&matches(legacy.get(key),key,places.length)){
        saved=legacy.get(key);
        legacy.delete(key);
        queueMicrotask(()=>{if(!day.drive)persist(id,saved)});
      }
      const error=errors.get(key);
      const locked=editingLocked();
      const waiting=!locked&&!error&&navigator.onLine&&key&&places.length<=25&&
        (forced.has(id)||(!saved&&(day.drive||active.has(id))));
      if(waiting&&!pending&&!box.closest('[hidden]')&&!next)next={id,key,count:places.length};
      let html='';
      if(saved)html=resultHtml(places,saved,box.querySelector('details')?.open,waiting,error);
      else if(!locked){
        const reason=!key?'请先确认地点坐标':places.length>25?'每次最多计算 25 个地点':!navigator.onLine?'联网后可计算自驾':error;
        html=`<div class="drive-start">${reason?'<span>'+esc(reason)+'</span>':''}
          ${key&&places.length<=25&&navigator.onLine?`<button type="button" class="add-small" ${waiting?'disabled':''}>${icon('car')} ${waiting?'正在计算…':error?'重试':'计算自驾'}</button>`:''}</div>`;
      }
      if(html!==box.lastHtml){box.innerHTML=html;box.lastHtml=html}
      box.onclick=event=>{
        if(!event.target.closest('button')||editingLocked()||!navigator.onLine)return;
        errors.delete(key);
        active.add(id);
        if(saved)forced.add(id);
        refresh();
      };
    }
    if(next)timer=setTimeout(()=>{
      if(!navigator.onLine||editingLocked())return;
      request(next.id,next.key,next.count);
    },Math.max(300,nextRequest-Date.now()));
  }
  window.addEventListener('online',()=>{errors.clear();refresh()});
  window.addEventListener('offline',()=>{forced.clear();refresh()});
  return {refresh,keyFor,readRoute,readGeometry,routeCoordinates,metric,matches,invalidate};
})();
