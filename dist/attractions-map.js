// Explicit viewport searches only. Nearby results and filters stay on this device.
function setupAttractionsMap(){
  const key='travel-plan-nearby-view-v2',cacheKey='travel-plan-nearby-cache-v2';
  const button=$('#attractionsButton'),panel=$('#attractionsPanel'),search=$('#nearbySearch'),status=$('#nearbyStatus');
  const types={sights:['精选景点','景','#26765b'],fuel:['加油站','油','#94632e'],toilets:['公共厕所','WC','#396f91'],parking:['停车场','P','#475e91']};
  let visible=false,selected=new Set(['sights']),map,layer,controller,busy=false,lastRequest=0,current=null,cache=[];
  try{const saved=JSON.parse(localStorage.getItem(key));visible=saved?.visible===true;if(Array.isArray(saved?.selected))selected=new Set(saved.selected.filter(k=>types[k]));cache=JSON.parse(localStorage.getItem(cacheKey))||[];if(!Array.isArray(cache))cache=[];cache=cache.slice(-8)}catch{}
  const filters=$('#nearbyFilters');
  filters.innerHTML=Object.entries(types).map(([id,[label]])=>'<button type="button" class="map-filter" data-nearby-type="'+id+'" aria-pressed="'+selected.has(id)+'">'+label+'</button>').join('');
  function persist(){try{localStorage.setItem(key,JSON.stringify({visible,selected:[...selected]}))}catch{}}
  function bounds(){
    if(!map||map.getZoom()<11)return null;
    const b=map.getBounds(),values=[b.getSouth(),b.getWest(),b.getNorth(),b.getEast()].map(v=>Number(v.toFixed(4)));
    if(values[2]-values[0]>.3||values[3]-values[1]>.45||values[0]<-90||values[2]>90||values[1]<-180||values[3]>180)return null;
    return values;
  }
  const inside=(p,b)=>p.lat>=b[0]&&p.lng>=b[1]&&p.lat<=b[2]&&p.lng<=b[3];
  function draw(message=''){
    if(!map||!layer)return;
    layer.clearLayers();
    if(!visible){layer.remove();return}
    layer.addTo(map);
    const mb=map.getBounds(),b=[mb.getSouth(),mb.getWest(),mb.getNorth(),mb.getEast()];
    const entries=[...NEARBY_SIGHTS,...(current?.points||[])].filter(p=>types[p.kind]&&selected.has(p.kind)&&inside(p,b));
    for(const p of entries){
      const [label,glyph,color]=types[p.kind];
      const text=p.kind==='sights'?p.note:[p.operator,p.fee==='no'?'标注免费':p.fee==='yes'?'标注收费':'',p.access?'通行标注：'+p.access:'',p.opening?'开放标注：'+p.opening:''].filter(Boolean).join(' · ');
      const marker=L.marker([p.lat,p.lng],{pane:'attractionsPane',title:p.name,icon:L.divIcon({className:'attraction-marker-wrap',html:'<span class="attraction-marker nearby-'+p.kind+'" style="background:'+color+'">'+glyph+'</span>',iconSize:[28,28],iconAnchor:[14,14]})});
      marker.bindTooltip(esc(p.name),{direction:'top',offset:[0,-12]});
      marker.bindPopup('<div class="map-popup attraction-popup"><strong title="'+esc(p.name)+'">'+esc(p.name)+'</strong><small>'+esc(label)+'</small><p>'+esc(text||'暂无费用、开放时间等详细标注。')+'</p><p>参考位置，开放与道路准入请现场核实。</p><div class="map-popup-actions"><a class="map-google-link" href="'+esc(navigationUrl(p.lat+','+p.lng))+'" target="_blank" rel="noopener noreferrer">Google 地图 ↗</a><a class="map-google-link" href="'+esc(p.kind==='sights'?p.url:'https://www.openstreetmap.org/'+p.osmType+'/'+p.osmId)+'" target="_blank" rel="noopener noreferrer">'+(p.kind==='sights'?'官网详情':'数据详情')+' ↗</a></div></div>',{maxWidth:280});
      marker.addTo(layer);
    }
    status.textContent=message||(!selected.size?'请选择类别':selected.size===1&&selected.has('sights')?'沿线精选景点 · 拖动地图即可查看':'设施需点击搜索 · 数据可能遗漏或过时');
    status.title=status.textContent;
  }
  function render(nextMap=map){
    map=nextMap;button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-expanded',String(visible));panel.hidden=!visible;
    if(!map||!window.L)return;
    if(!layer){
      if(!map.getPane('attractionsPane'))map.createPane('attractionsPane').style.zIndex=580;
      layer=L.layerGroup();
      map.on('moveend',()=>{if(visible)draw()});
    }
    draw();
  }
  button.onclick=()=>{visible=!visible;if(!visible)controller?.abort();persist();render()};
  filters.onclick=event=>{
    const target=event.target.closest('[data-nearby-type]');if(!target)return;
    const id=target.dataset.nearbyType;selected.has(id)?selected.delete(id):selected.add(id);
    target.setAttribute('aria-pressed',String(selected.has(id)));persist();draw();
  };
  search.onclick=async()=>{
    if(selected.size===1&&selected.has('sights')){draw();return}
    const b=bounds();if(!b){draw('请先放大地图，再搜索设施。');return}
    if(busy)return;
    const cached=cache.find(c=>Array.isArray(c.bounds)&&c.bounds.every((v,i)=>v===b[i])&&Array.isArray(c.points));
    if(cached){current=cached;draw('');return}
    if(!navigator.onLine){draw('离线时仅可查看上次搜索的结果；当前区域尚未缓存。');return}
    if(Date.now()-lastRequest<4000){draw('请稍后再搜索。');return}
    busy=true;lastRequest=Date.now();search.disabled=true;status.textContent='正在搜索此区域…';
    controller=new AbortController();const timer=setTimeout(()=>controller.abort(),40000);
    const box=b.join(',');
    const query='[out:json][timeout:20];'+['nwr["amenity"="fuel"]','nwr["amenity"="toilets"]','nwr["amenity"="parking"]'].map(filter=>filter+'('+box+');out center 61;').join('');
    try{
      let data;
      for(const endpoint of ['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter']){
        try{
          const response=await fetch(endpoint+'?data='+encodeURIComponent(query),{signal:controller.signal,credentials:'omit',referrerPolicy:'origin'});
          if(response.status===429)throw new Error('rate-limit');
          if(!response.ok)throw Error();
          const result=await response.json();
          if(!Array.isArray(result.elements)||result.remark)throw Error();
          data=result;break;
        }catch(error){if(controller.signal.aborted||error.message==='rate-limit')throw error}
      }
      if(!data)throw Error();
      const points=[],counts={},seen=new Set();let partial=false;
      for(const e of data.elements.slice(0,366)){
        const t=e.tags||{},lat=e.lat??e.center?.lat,lng=e.lon??e.center?.lon;
        const kind=['fuel','toilets','parking'].includes(t.amenity)?t.amenity:null;
        if(!kind||!Number.isFinite(lat)||!Number.isFinite(lng)||!['node','way','relation'].includes(e.type)||!Number.isSafeInteger(e.id))continue;
        const id=e.type+'/'+e.id;if(seen.has(id))continue;seen.add(id);counts[kind]=(counts[kind]||0)+1;if(counts[kind]>60){partial=true;continue}
        points.push({name:t['name:zh']||t.name||t.brand||types[kind][0]+'（未命名）',lat,lng,kind,operator:t.operator||'',fee:t.fee||'',opening:t.opening_hours||'',access:t.access||'',osmType:e.type,osmId:e.id});
      }
      current={bounds:b,points,savedAt:Date.now(),partial};
      cache=[...cache,current].slice(-8);
      try{localStorage.setItem(cacheKey,JSON.stringify(cache))}catch{}
      draw();
    }catch{draw('搜索暂未成功，已保留上次结果。请稍后重试。')}
    finally{clearTimeout(timer);busy=false;search.disabled=false}
  };
  if(cache.length)current=cache.at(-1);
  return {render};
}
