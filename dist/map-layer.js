// Use the same background on the itinerary, the picker and the preview.
// Keep network tiles out of the application cache. The outline is bundled locally.
function attachTripMap(map){
  const node=map.getContainer();
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:18,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  });
  let land;
  const labels=L.layerGroup();
  function drawTowns(){
    labels.clearLayers();
    if(map.getZoom()<7)return;
    const bounds=map.getBounds(),size=map.getSize(),occupied=[];
    for(const p of placeSearch.towns){
      const pos=[p.lat,p.lng];
      if(!bounds.contains(pos))continue;
      const {x,y}=map.latLngToContainerPoint(pos);
      const w=Math.min(106,Math.max(42,p.name.length*12+6));
      if(y<18||y>size.y-50||x<w/2||x>size.x-w/2)continue;
      if(Math.abs(x-size.x/2)<w/2+12&&y<size.y/2-7&&y>size.y/2-65)continue;
      if(occupied.some(t=>Math.abs(x-t.x)<(w+t.w)/2+6&&Math.abs(y-t.y)<33))continue;
      occupied.push({x,y,w});
      const icon=L.divIcon({className:'map-town',html:esc(p.name),iconSize:[w,18],iconAnchor:[w/2,-14]});
      L.marker(pos,{pane:'outline',icon,zIndexOffset:300,interactive:false,keyboard:false}).addTo(labels);
    }
  }
  function fallback(){
    if(land)return;
    const pane=map.getPane('outline')||map.createPane('outline');
    pane.style.zIndex='150';
    pane.style.pointerEvents='none';
    land=L.geoJSON(NZ_LAND,{
      pane:'outline',interactive:false,stroke:true,weight:1,color:'#9fbda9',fillColor:'#e5efde',fillOpacity:1
    }).addTo(map);
    node.classList.add('map-schematic');
    labels.addTo(map);
    map.on('moveend',drawTowns);
    map.whenReady(drawTowns);
  }
  function restore(){
    if(!land)return;
    map.off('moveend',drawTowns);
    labels.remove();
    land.remove();
    land=null;
    node.classList.remove('map-schematic');
  }
  // A partial outage should not cover tiles that did load.
  let failed=false;
  tiles.on('loading',()=>{failed=false});
  tiles.on('tileerror',()=>{failed=true;fallback()});
  tiles.on('load',()=>{if(!failed&&navigator.onLine)restore()});
  function update(){
    if(navigator.onLine)tiles.addTo(map);
    else{
      tiles.remove();
      fallback();
    }
  }
  window.addEventListener('online',update);
  window.addEventListener('offline',update);
  map.once('unload',()=>{
    window.removeEventListener('online',update);
    window.removeEventListener('offline',update);
  });
  update();
}
