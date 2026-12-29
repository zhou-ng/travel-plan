// Road geometry is a saved driving estimate. Uncalculated links stay visibly schematic.
window.tripRouteMap=(()=>{
  const preferenceKey='travel-plan-show-road-routes-v1';
  let showRoads=true;
  const overviewKey='travel-plan-show-overview-v1';
  let showOverview=true;
  try{showRoads=localStorage.getItem(preferenceKey)!=='false'}catch{}
  try{showOverview=localStorage.getItem(overviewKey)!=='false'}catch{}
  function setOverview(value){
    showOverview=!!value;
    try{localStorage.setItem(overviewKey,String(showOverview))}catch{}
  }
  function setVisible(value){
    showRoads=!!value;
    try{localStorage.setItem(preferenceKey,String(showRoads))}catch{}
  }
  function curve(start,end){
    const latSpan=end[0]-start[0],lngSpan=end[1]-start[1];
    const scale=Math.max(.25,Math.cos((start[0]+end[0])*Math.PI/360));
    const east=lngSpan*scale,span=Math.hypot(latSpan,east);
    if(!span)return [start,end];
    const bow=Math.min(span*.055,.35),points=[];
    for(let i=0;i<=16;i++){
      const t=i/16,offset=Math.sin(Math.PI*t)*bow;
      points.push([start[0]+latSpan*t-east/span*offset,start[1]+lngSpan*t+latSpan/span*offset/scale]);
    }
    return points;
  }
  function draw(layer,points,focusDayId){
    layer.clearLayers();
    if(points.length<2||(!showRoads&&!showOverview&&!focusDayId))return 0;
    const groups=new Map();
    for(const point of points){
      if(!showOverview&&focusDayId&&point.day.id!==focusDayId)continue;
      if(!groups.has(point.day.id))groups.set(point.day.id,[]);
      groups.get(point.day.id).push(point.place);
    }
    const roads=new Map();
    if(showRoads)for(const [id,places] of groups){
      if(places.length<2)continue;
      const day=points.find(point=>point.day.id===id).day;
      const coordinates=window.tripDriving.routeCoordinates(day.drive,places);
      if(coordinates)roads.set(id,coordinates);
    }
    for(let i=0;(showOverview||focusDayId)&&i<points.length-1;i++){
      const a=points[i],b=points[i+1],sameDay=a.day.id===b.day.id;
      if(!showOverview&&(!sameDay||a.day.id!==focusDayId))continue;
      if(sameDay&&roads.has(a.day.id))continue;
      const focused=focusDayId&&sameDay&&a.day.id===focusDayId;
      const schematic=curve([Number(a.place.lat),Number(a.place.lng)],[Number(b.place.lat),Number(b.place.lng)]);
      L.polyline(schematic,{color:'#fffefa',weight:6.5,opacity:.94,interactive:false}).addTo(layer);
      L.polyline(schematic,{
        color:focused?'#174d59':'#257782',weight:focused?3.5:3,opacity:focused?1:.92,
        dashArray:'6 7',lineCap:'round',interactive:false
      }).addTo(layer);
    }
    // Paint all casings first, then muted routes, then the selected day on top.
    const ordered=[...roads].sort(([a],[b])=>Number(a===focusDayId)-Number(b===focusDayId));
    for(const [id,coordinates] of ordered){
      const focused=!focusDayId||id===focusDayId;
      L.polyline(coordinates,{color:'#ffffff',weight:focused?8:6,opacity:focused?.98:.8,interactive:false}).addTo(layer);
    }
    for(const [id,coordinates] of ordered){
      const focused=!focusDayId||id===focusDayId;
      L.polyline(coordinates,{
        color:focused?'#1769ed':'#789bca',weight:focused?4.5:3,
        opacity:focused?1:.75,interactive:false
      }).addTo(layer);
    }
    return roads.size;
  }
  return {draw,curve,setVisible,isVisible:()=>showRoads,setOverview,overviewVisible:()=>showOverview};
})();
