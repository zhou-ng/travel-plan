function setupRentalMap(){
  const key='travel-plan-rental-visible-v1',preset='yes-voucher-v1';
  const dialog=$('#rentalDialog'),toggle=$('#rentalVisible');
  let map,layer,signature='',visible=true;
  try{visible=localStorage.getItem(key)!=='false'}catch{}
  const active=()=>state.trip.rentalRestrictions===preset;
  const shown=()=>active()&&visible;
  const color=f=>f.properties.kind==='check'?'#bb741f':'#9d3c73';
  function popup(feature){
    const p=feature.properties;
    return '<div class="map-popup rental-popup"><strong>'+esc(p.name)+'</strong><small>'+
      (p.kind==='check'?'官网补充 · 禁行路段待确认':p.approx?'单据禁行 · 区域示意':'单据禁行')+
      '</small><p>'+esc(p.note)+'</p></div>';
  }
  function buildLayer(){
    if(!map||!window.L)return;
    if(layer){if(shown())layer.addTo(map);else layer.remove();return}
    layer=L.geoJSON(RENTAL_RESTRICTIONS,{
      style:f=>({color:color(f),fillColor:color(f),weight:f.geometry.type.includes('Line')?5:2,
        opacity:.9,fillOpacity:.16,dashArray:f.properties.approx?'6 5':f.properties.kind==='check'?'8 5':null}),
      onEachFeature:(feature,item)=>{
        item.bindPopup(popup(feature),{maxWidth:290});
        item.bindTooltip(esc(feature.properties.name),{sticky:true});
      }
    });
    if(shown())layer.addTo(map);
  }
  function render(nextMap=map){
    map=nextMap;
    $('#rentalButton').classList.toggle('rental-active',active());
    $('#rentalLegend').hidden=!shown();
    const next=JSON.stringify([active(),visible]);
    if(signature!==next||!layer){
      signature=next;
      buildLayer();
    }
    if(dialog.open)updateDialog();
  }
  function fit(group){
    if(!map||!layer)return;
    const items=[];
    layer.eachLayer(item=>{
      if(group==='all'||item.feature.properties.island===group||item.feature.properties.id===group)items.push(item);
    });
    if(!items.length)return;
    map.invalidateSize();
    map.fitBounds(L.featureGroup(items).getBounds(),{padding:[38,38],maxZoom:group==='deer'?13:14,animate:false});
  }
  function updateDialog(){
    toggle.checked=visible;
    toggle.disabled=!active();
    $('#enableRental').hidden=active()||editingLocked();
    $('#rentalDone').textContent=active()?'完成':'关闭';
    $('#rentalList').innerHTML=RENTAL_RESTRICTIONS.features.map(f=>{
      const p=f.properties;
      return '<button class="rental-row" type="button" data-rental-focus="'+p.id+'"><span class="restriction-line '+(p.kind==='check'?'check':'')+'"></span><span><strong>'+esc(p.name)+'</strong><small>'+esc(p.island==='south'?'南岛':'北岛')+' · '+(p.kind==='check'?'禁行路段待确认':p.approx?'区域示意':p.kind==='area'?'区域':'道路')+'</small></span>'+icon('chevron')+'</button>';
    }).join('');
  }
  $('#rentalButton').onclick=$('#rentalDetails').onclick=()=>{updateDialog();dialog.showModal();$('#closeRental').focus({preventScroll:true})};
  $('#closeRental').onclick=$('#rentalDone').onclick=()=>dialog.close();
  toggle.onchange=()=>{
    visible=toggle.checked;
    try{localStorage.setItem(key,String(visible))}catch{}
    render();
  };
  $('#rentalForm').onsubmit=event=>{
    event.preventDefault();
    if(editingLocked())return;
    state.trip.rentalRestrictions=preset;
    visible=true;
    try{localStorage.setItem(key,'true')}catch{}
    dialog.close();
    save();
    fit('south');
    flash('已添加租车禁行清单');
  };
  dialog.addEventListener('click',event=>{
    const focus=event.target.closest('[data-rental-focus],[data-rental-island]');
    if(!focus)return;
    if(!active()){flash('请先将清单添加到计划');return}
    visible=true;
    try{localStorage.setItem(key,'true')}catch{}
    render();
    dialog.close();
    $('#map').scrollIntoView({block:'start',behavior:'auto'});
    const id=focus.dataset.rentalFocus||focus.dataset.rentalIsland;
    fit(id);
    if(focus.dataset.rentalFocus)layer.eachLayer(item=>{if(item.feature.properties.id===id)item.openPopup()});
  });
  return {render,active,fit};
}
