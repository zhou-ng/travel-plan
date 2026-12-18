// Keep the selected point separate from the search text until the user saves.
function setupPlaceEditor(){
  const dialog=$('#editor'),fields=$('#editorFields');
  const credit='<div class="picker-credit">地点数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></div>';
  const cache=new Map();
  let point,query,step,map,pin,controller,lastRequest=0,frame,resize;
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
  function recent(){
    const unique=new Map();
    for(const p of [...state.places].reverse()){
      if(!Number.isFinite(+p.lat)||!Number.isFinite(+p.lng))continue;
      const key=[p.lat,p.lng].join(',');
      if(!unique.has(key))unique.set(key,{...p,lat:+p.lat,lng:+p.lng,city:tripCities.cityFor(p)});
      if(unique.size===5)break;
    }
    return [...unique.values()];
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
    function display(items,isRecent=false){
      choices=items;
      results.classList.toggle('recent',isRecent);
      results.innerHTML=(isRecent&&items.length?'<strong>最近使用</strong>':'')+items.map((p,i)=>`<button type="button" data-place-result="${i}">
        ${isRecent?'':icon('pin')}
        <span><b>${esc(p.name||'使用此坐标')}</b>${!isRecent&&p.subtitle?`<small>${esc(p.subtitle)}</small>`:''}</span>
        ${isRecent?'':icon('chevron')}</button>`).join('');
      results.scrollTop=0;
    }
    function update(){
      controller?.abort();controller=null;
      query=input.value.trim();
      status.textContent='';
      button.disabled=!query;
      if(!query){display(recent(),true);return}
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
      const text=placeSearch.onlineQuery(query);
      const params=new URLSearchParams({q:text,format:'jsonv2',addressdetails:'1',countrycodes:placeSearch.countryCode,limit:'15','accept-language':'zh-CN,en'});
      const url='https://nominatim.openstreetmap.org/search?'+params;
      const local=placeSearch.local(query);
      function showMatches(rows){
        const combined=placeSearch.merge(local,rows);
        status.textContent=!combined.length?'未找到地点，试试英文名称或地图选点。':
          combined.length===local.length?'没有更多结果，试试英文名称或地图选点。':'';
        display(combined);
      }
      if(cache.has(url)){showMatches(cache.get(url));return}
      if(!navigator.onLine||location.protocol==='file:'){
        status.textContent=local.length?'已显示本地结果，联网后可搜索更多地点。':'在线搜索不可用，可使用本地地点或坐标。';return;
      }
      if(Date.now()-lastRequest<1100){status.textContent='请稍后再搜索。';return}
      lastRequest=Date.now();
      button.disabled=true;status.textContent='正在搜索…';
      const request=controller=new AbortController();
      const timer=setTimeout(()=>request.abort(),10000);
      try{
        const response=await fetch(url,{headers:{Accept:'application/json'},signal:request.signal,referrerPolicy:'origin',credentials:'omit'});
        if(!response.ok)throw new Error();
        const rows=await response.json();
        if(!Array.isArray(rows))throw new Error();
        if(controller!==request)return;
        if(cache.size>=40)cache.delete(cache.keys().next().value);
        cache.set(url,rows);
        showMatches(rows);
      }catch{
        if(controller===request)status.textContent=local.length?'在线搜索暂不可用，已显示本地结果。':'在线搜索暂不可用，可在地图上选点。';
      }finally{
        clearTimeout(timer);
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
    stage('pick',`<div class="picker-tools">
        <button type="button" id="backFromMap">返回</button><span>点击地图选点</span>
        <button type="button" id="showNZ">新西兰全境</button>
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
    $('#showNZ').onclick=()=>map?.fitBounds([[-47.5,166],[-34.3,179]],{padding:[10,10]});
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
    selection:()=>step==='preview'?point:null
  };
}
