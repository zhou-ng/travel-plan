// Road geometry is a saved driving estimate. Uncalculated links stay visibly schematic.
window.tripRouteMap=(()=>{
  const preferenceKey='travel-plan-show-road-routes-v1';
  let showRoads=true;
  try{showRoads=localStorage.getItem(preferenceKey)!=='false'}catch{}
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
    if(points.length<2)return 0;
    const groups=new Map();
    for(const point of points){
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
    for(let i=0;i<points.length-1;i++){
      const a=points[i],b=points[i+1],sameDay=a.day.id===b.day.id;
      if(sameDay&&roads.has(a.day.id))continue;
      const focused=focusDayId&&sameDay&&a.day.id===focusDayId;
      L.polyline(curve([Number(a.place.lat),Number(a.place.lng)],[Number(b.place.lat),Number(b.place.lng)]),{
        color:focused?'#b2544c':'#78928c',weight:focused?3:2.5,opacity:focused?.86:.6,
        dashArray:'2 8',lineCap:'round',interactive:false
      }).addTo(layer);
    }
    for(const [id,coordinates] of roads){
      const focused=!focusDayId||id===focusDayId;
      if(focused)L.polyline(coordinates,{color:'#fffefa',weight:7,opacity:.94,interactive:false}).addTo(layer);
      L.polyline(coordinates,{
        color:focused?'#b2544c':'#8ca3a0',weight:focused?4:2.5,
        opacity:focused?.97:.52,interactive:false
      }).addTo(layer);
    }
    return roads.size;
  }
  return {draw,curve,setVisible,isVisible:()=>showRoads};
})();
