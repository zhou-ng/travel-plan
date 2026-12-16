// Merge from the last acknowledged revision. Never infer that a deletion wins over an edit.
function mergeTrip(base,local,remote,preferLocal=false){
  if(!base)return {conflict:'行程版本'};
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const names={trip:'旅行信息',days:'每日行程',flights:'出行方式',places:'地点',tasks:'出发准备',notices:'注意事项',expenses:'消费',bookings:'预订',sectionOrder:'栏目排序'};
  const fail=key=>{throw new Error(names[key]||'行程')};
  function choose(key,b,l,r){
    if(same(l,b))return r;
    if(same(r,b)||same(l,r))return l;
    if(preferLocal)return l;
    fail(key);
  }
  function fields(key,b,l,r){
    if(!b||!l||!r)return choose(key,b,l,r);
    // Amount and currency, coordinates and their names must stay together.
    const groups=key==='places'?[['lat','lng','name','city']]:[['currency','cents']];
    const grouped=new Map();
    for(const group of groups){
      const values=choose(key,...[b,l,r].map(x=>group.map(k=>x[k])));
      group.forEach((name,i)=>grouped.set(name,values[i]));
    }
    const pairs=[];
    for(const k of new Set([...Object.keys(b),...Object.keys(l),...Object.keys(r)])){
      // Drive estimates are derived data. A newer calculation need not conflict with another refresh.
      if(key==='days'&&k==='drive'){
        const drive=(l.drive?.savedAt||0)>(r.drive?.savedAt||0)?l.drive:r.drive||l.drive;
        if(drive)pairs.push([k,drive]);
        continue;
      }
      const value=grouped.has(k)?grouped.get(k):choose(key,b[k],l[k],r[k]);
      if(value!==undefined)pairs.push([k,value]);
    }
    return Object.fromEntries(pairs);
  }
  function list(key){
    const [b,l,r]=[base,local,remote].map(data=>new Map((data[key]||[]).map(x=>[x.id,x])));
    const common=map=>[...map.keys()].filter(id=>b.has(id)&&l.has(id)&&r.has(id));
    const existing=choose(key,common(b),common(l),common(r));
    const ids=new Set([...existing,...r.keys(),...l.keys()]);
    return [...ids].map(id=>fields(key,b.get(id),l.get(id),r.get(id))).filter(Boolean);
  }
  try{
    const merged={...remote,trip:fields('trip',base.trip,local.trip,remote.trip)};
    // Archive keys include both local date and coordinates. Obsolete keys are pruned on apply.
    if(local.weatherHistory||remote.weatherHistory){
      merged.weatherHistory={...local.weatherHistory,...remote.weatherHistory};
    }
    const order=choose('sectionOrder',base.sectionOrder,local.sectionOrder,remote.sectionOrder);
    if(order)merged.sectionOrder=order;
    for(const key of ['days','tasks','flights','places','notices','expenses','bookings'])merged[key]=list(key);
    const days=new Set(merged.days.map(d=>d.id));
    if(new Set(merged.days.map(d=>d.date)).size!==days.size)fail('days');
    for(const key of ['places','expenses','bookings']){
      if(merged[key].some(x=>!days.has(x.dayId)))fail(key);
    }
    const tasks=new Set(merged.tasks.map(t=>t.id));
    if(merged.tasks.some(t=>t.parentId&&!tasks.has(t.parentId)))fail('tasks');
    if(merged.trip.start&&merged.trip.end&&merged.trip.start>merged.trip.end)fail('trip');
    return {trip:merged};
  }catch(error){return {conflict:error.message}}
}
