// Keep the selected point separate from the search text until the user saves.
function setupPlaceEditor(){
  const dialog=$('#editor'),fields=$('#editorFields');
  const credit='<div class="picker-credit">地点数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></div>';
  const cache=new Map();
  let point,query,step,map,pin,controller,lastRequest=0,frame,resize;
  // Search and city lookup share a rate limit and a small in-memory cache.
  let queue=Promise.resolve();
  function geocode(path,params,signal){
    const url='https://nominatim.openstreetmap.org/'+path+'?'+params;
    const task=queue.then(async()=>{
      if(cache.has(url))return cache.get(url);
      if(!navigator.onLine||location.protocol==='file:')throw new Error('offline');
      const wait=1100-(Date.now()-lastRequest);
      if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
      if(signal?.aborted)throw new Error('cancelled');
      lastRequest=Date.now();
      const abort=new AbortController();
      const cancel=()=>abort.abort();
      signal?.addEventListener('abort',cancel);
      const timer=setTimeout(cancel,9000);
      try{
        const response=await fetch(url,{headers:{Accept:'application/json'},signal:abort.signal,referrerPolicy:'origin',credentials:'omit'});
        if(!response.ok)throw new Error('unavailable');
        const data=await response.json();
        if(!data||data.error)throw new Error('invalid response');
        if(cache.size>=40)cache.delete(cache.keys().next().value);
        cache.set(url,data);
        return data;
      }finally{
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
      }
    });
    queue=task.catch(()=>{});
    return task;
  }
  async function completeCity({id,lat,lng,city}){
    if(city||!navigator.onLine||location.protocol==='file:')return;
    const params=new URLSearchParams({lat:lat.toFixed(3),lon:lng.toFixed(3),zoom:10,format:'jsonv2',addressdetails:'1','accept-language':'zh-Hans,zh-CN,zh,en'});
    let result;
    try{result=await geocode('reverse',params)}catch{return}
    const name=tripCities.fromResult(result);
    const record=state.places.find(p=>p.id===id);
    if(!name||!record||record.lat!==lat||record.lng!==lng||record.city||editingLocked())return;
    record.city=name;
    save(false);
    refreshWeather();
  }
  function cleanup(){
    controller?.abort();
    controller=null;
    cancelAnimationFrame(frame);
    resize?.disconnect();
    map?.remove();
    map=pin=null;
  }
  function stage(next,markup){
    cleanup();
    step=next;
    dialog.dataset.placeStep=next;
    fields.innerHTML=markup;
    $('#editorTitle').textContent=next==='pick'?'地图选点':editing.action==='edit'?'编辑地点':'添加地点';
    fields.scrollTop=0;
  }
  function search(){
    stage('search',`
      <div class="place-search">
        <input id="placeQuery" type="search" aria-label="搜索地点" placeholder="城市、景点、地址或坐标" enterkeyhint="search" autocomplete="off" spellcheck="false">
        <button class="button primary" id="searchPlace" type="button">搜索</button>
      </div>
      <div id="placeSearchStatus" role="status"></div>
      <div id="placeSearchResults" class="place-results"></div>
      <div class="picker-tools">
        <button type="button" id="pickOnMap">${icon('map')}在地图上选点</button>
        ${point?'<button type="button" id="backToPoint">返回已选地点</button>':''}
      </div>${credit}`);
    const input=$('#placeQuery'),button=$('#searchPlace'),status=$('#placeSearchStatus');
    const results=$('#placeSearchResults');
    let choices=[];
    function display(items){
      choices=items;
      results.innerHTML=items.map((p,i)=>`<button type="button" data-place-result="${i}">
        ${icon('pin')}
        <span><b>${esc(p.name||'使用此坐标')}</b>${p.subtitle?`<small>${esc(p.subtitle)}</small>`:''}</span>
        ${icon('chevron')}</button>`).join('');
      results.scrollTop=0;
    }
    function update(){
      controller?.abort();controller=null;
      query=input.value.trim();
      status.textContent='';
      button.disabled=!query;
      if(!query){display([]);return}
      const coords=placeSearch.coordinates(query);
      if(coords){display([coords]);return}
      const items=placeSearch.local(query);
      if(!items.length)status.textContent=navigator.onLine?'点「搜索」查找更多地点':'未找到本地地点';
      display(items);
    }
    async function online(){
      if(button.disabled)return;
      if(!query){input.focus();return}
      const coords=placeSearch.coordinates(query);
      if(coords){choose(coords);return}
      if(/^[+\d−-][\d.+−\s,，-]*[,，\s][\d.+−\s,，-]+$/.test(query)){
        status.textContent='坐标无效，请按纬度、经度的顺序输入。';return;
      }
      const near=placeSearch.anchors(state.days,state.places,editing.dayId);
      const params=placeSearch.searchParams(query,near);
      const local=placeSearch.local(query);
      function showMatches(rows){
        const combined=placeSearch.merge(local,rows,near);
        status.textContent=!combined.length?'未找到地点，试试英文名称或地图选点。':
          combined.length===local.length?'没有更多结果，试试英文名称或地图选点。':'';
        display(combined);
      }
      if(!navigator.onLine||location.protocol==='file:'){
        status.textContent=local.length?'已显示本地结果，联网后可搜索更多地点。':'在线搜索不可用，可使用本地地点或坐标。';return;
      }
      button.disabled=true;status.textContent='正在搜索…';
      const request=controller=new AbortController();
      try{
        const rows=await geocode('search',params,request.signal);
        if(!Array.isArray(rows))throw new Error();
        if(controller!==request)return;
        showMatches(rows);
      }catch{
        if(controller===request)status.textContent=local.length?'在线搜索暂不可用，已显示本地结果。':'在线搜索暂不可用，可在地图上选点。';
      }finally{
        if(controller===request){controller=null;button.disabled=false}
      }
    }
    input.value=query;
    input.oninput=update;
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();online()}
    };
    button.onclick=online;
    results.onclick=e=>{
      const row=e.target.closest('[data-place-result]');
      if(row&&choices[row.dataset.placeResult])choose(choices[row.dataset.placeResult]);
    };
    $('#pickOnMap').onclick=()=>pick(false);
    if(point)$('#backToPoint').onclick=preview;
    update();
  }
  function choose(item){
    point={name:item.name||'',lat:Number(item.lat),lng:Number(item.lng),
      city:item.city||tripCities.nearby(+item.lat,+item.lng)};
    preview();
  }
  function mark(p){
    const pos=[p.lat,p.lng];
    if(pin)pin.setLatLng(pos);
    else pin=L.marker(pos,{interactive:false,keyboard:false,icon:L.divIcon({
      className:'picked-pin',html:icon('pin'),iconSize:[34,34],iconAnchor:[17,32]
    })}).addTo(map);
  }
  function drawMap(start,picking,onPoint){
    const node=$('#placePreview');
    if(!window.L){node.textContent='地图暂不可用';return}
    frame=requestAnimationFrame(()=>{
      if(!node.isConnected||!dialog.open)return;
      map=L.map(node,{zoomControl:picking,attributionControl:false,scrollWheelZoom:picking,minZoom:2,maxZoom:18,
        dragging:picking,touchZoom:picking,doubleClickZoom:picking,boxZoom:picking,keyboard:picking});
      if(start)map.setView([start.lat,start.lng],navigator.onLine?(picking?15:14):9);
      else if(picking&&navigator.onLine&&state.places.some(p=>p.dayId===editing.dayId)){
        const near=placeSearch.anchors(state.days,state.places,editing.dayId);
        if(near.length)map.fitBounds(near.map(p=>[p.lat,p.lng]),{padding:[28,28],maxZoom:13});
        else map.setView(mapInstance.getCenter(),mapInstance.getZoom());
      }
      else if(mapInstance)map.setView(mapInstance.getCenter(),mapInstance.getZoom());
      else map.setView([-44,169.5],6);
      attachTripMap(map);
      if(window.ResizeObserver){
        resize=new ResizeObserver(()=>map?.invalidateSize({pan:false}));
        resize.observe(node);
      }
      if(start)mark(start);
      if(picking)map.on('click',e=>{
        const {lat,lng}=e.latlng.wrap();
        mark({lat,lng});
        onPoint({lat,lng});
      });
    });
  }
  function preview(){
    stage('preview',`
      <div id="placePreview" class="place-preview" role="region" aria-label="已选地点预览"></div>
      <div class="picker-tools">
        <button type="button" id="replacePoint">${icon('search')}重新搜索</button>
        <button type="button" id="adjustPoint">${icon('pin')}调整定位</button>
      </div>
      <div class="field full">
        <label for="field-name">地点名称</label>
        <input id="field-name" name="name" type="text" required autocomplete="off" placeholder="为这个地点命名">
      </div>${credit}`);
    const name=$('#field-name');
    name.value=point.name;
    name.oninput=()=>{point.name=name.value.trim();name.setCustomValidity(point.name?'':'请填写地点名称。')};
    $('#replacePoint').onclick=()=>{query='';search()};
    $('#adjustPoint').onclick=()=>pick(true);
    drawMap(point,false);
  }
  function pick(adjust){
    if(!window.L){if(!adjust)$('#placeSearchStatus').textContent='地图暂不可用。';return}
    let chosen=adjust?point:placeSearch.coordinates(query);
    const near=chosen?[chosen]:placeSearch.anchors(state.days,state.places,editing.dayId);
    const worldwide=navigator.onLine&&near.some(p=>!tripCities.inNZ(p.lat,p.lng));
    stage('pick',`<div class="picker-tools">
        <button type="button" id="backFromMap">返回</button><span>点击地图选点</span>
        <button type="button" id="resetPickMap">${worldwide?'全球视图':'新西兰全境'}</button>
      </div>
      <div id="placePreview" class="place-preview" role="region" aria-label="地图选点"></div>
      <div class="picker-tools">
        <span id="pickedCoords" role="status"></span>
        <button class="button primary" type="button" id="usePoint" disabled>使用此位置</button>
      </div>${credit}`);
    const use=$('#usePoint');
    function update(p){
      chosen=p;
      $('#pickedCoords').textContent=p.lat.toFixed(5)+', '+p.lng.toFixed(5);
      use.disabled=false;
    }
    if(chosen)update(chosen);
    drawMap(chosen,true,update);
    $('#resetPickMap').onclick=()=>worldwide?map?.setView([20,10],2):map?.fitBounds([[-47.5,166],[-34.3,179]],{padding:[10,10]});
    $('#backFromMap').onclick=adjust?preview:search;
    use.onclick=()=>{
      if(!chosen)return;
      const name=adjust?point.name:placeSearch.coordinates(query)?'':query;
      choose({name,lat:chosen.lat,lng:chosen.lng,city:chosen.city});
    };
  }
  dialog.addEventListener('close',()=>{
    cleanup();
    point=null;step=null;query='';
    delete dialog.dataset.placeStep;
  });
  return {
    open(item){
      query='';
      if(item)choose({...item,city:tripCities.cityFor(item)});
      else{point=null;search()}
    },
    completeCity,
    selection:()=>step==='preview'?point:null
  };
}
