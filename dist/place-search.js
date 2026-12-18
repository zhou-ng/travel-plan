/* The town directory is available offline. Add commonly visited stops that are
   not towns, keeping the map point separate from the editable display name. */
window.placeSearch=(()=>{
  const countries=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(['zh-CN'],{type:'region'}):null;
  const cities=window.tripCities;
  const stops=[
    // Approximate attraction points for trip planning; the preview allows refinement.
    // Kaikōura: https://www.myguidechristchurch.com/things-to-do/whale-watch-kaikoura
    // https://www.rankers.co.nz/experiences/3241-Kaikoura_Peninsula_Walkway
    // https://maps.roadtrippers.com/nz/kaikoura-can/points-of-interest/kaikoura-lookout
    // https://www.myguidechristchurch.com/things-to-do/kaikoura-museum
    // Chinese label, searchable English name, latitude, longitude, additional terms.
    ['奥克兰','Auckland',-36.8485,174.7633,'奧克蘭'],
    ['奥克兰国际机场','Auckland Airport International Terminal',-37.00547,174.78309,'AKL,奥克兰机场'],
    ['奥克兰天空塔','Sky Tower',-36.84845,174.76218,'Auckland Sky Tower'],
    ['奥克兰渡轮码头','Auckland Ferry Terminal',-36.8438,174.7668],
    ['惠灵顿','Wellington',-41.2866,174.7756,'惠靈頓'],
    ['基督城国际机场','Christchurch International Airport',-43.487,172.532,'CHC,基督城机场,Christchurch Airport'],
    ['基督城植物园','Christchurch Botanic Gardens',-43.5304,172.6195],
    ['基督城大教堂广场','Cathedral Square',-43.5309,172.6364,'Christchurch Cathedral Square'],
    ['凯库拉观鲸中心','Whale Watch Kaikōura',-42.39584,173.68091,'观鲸,鲸鱼,Kaikoura Whale Watch,Whaleway Station'],
    ['凯库拉半岛步道起点','Point Kean Car Park',-42.42327,173.71599,'海豹,凯库拉半岛步道,Kaikoura Peninsula Walkway,Seal Colony'],
    ['凯库拉观景台','Kaikōura Lookout',-42.41789,173.6918],
    ['凯库拉博物馆','Kaikōura Museum',-42.40275,173.68248],
    ['好牧羊人教堂','Church of the Good Shepherd',-44.00335,170.48247,'蒂卡波湖好牧羊人教堂,特卡波湖教堂,Lake Tekapo Church'],
    ['普卡基湖游客中心','Lake Pukaki Information Centre',-44.19008,170.1398,'普卡基湖观景台'],
    ['库克山胡克谷步道起点','White Horse Hill Campsite',-43.71965,170.09147,'Hooker Valley Track,Hooker Valley,Mount Cook Hooker Valley,白马山营地'],
    ['瓦纳卡孤独的树','That Wānaka Tree',-44.69831,169.11756,'瓦纳卡湖孤独树,瓦纳卡树,Lake Wanaka Willow'],
    ['皇后镇天空缆车','Skyline Queenstown',-45.02875,168.65626,'皇后镇缆车,Queenstown Gondola'],
    ['皇后镇花园','Queenstown Gardens',-45.0377,168.65984],
    ['但尼丁火车站','Dunedin Railway Station',-45.87528,170.50889],
    ['奥马鲁蓝企鹅保护区','Oamaru Blue Penguin Colony',-45.1105,170.98018,'小蓝企鹅,奥玛鲁企鹅']
  ];
  const extraLabels={
    'Mount Cook Village':'库克山村,库克山,Aoraki,Mt Cook,Mount Cook',
    'Lake Pukaki':'普卡基湖,普卡奇湖',
    'Wanaka':'瓦纳卡,瓦納卡,瓦纳卡湖,Lake Wanaka',
    'Lake Tekapo':'蒂卡波湖,特卡波湖,Tekapo',
    'Milford Sound':'米尔福德峡湾,米佛峡湾',
    'Oamaru':'奥马鲁,奥玛鲁,奧馬魯',
    'Queenstown':'皇后镇,皇后鎮',
    'Dunedin':'但尼丁,达尼丁'
  };

  // Ignore macrons, spacing and punctuation for local matching only.
  const key=text=>text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f\s'’.,，-]/g,'');
  function entry(name,english,lat,lng,aliases=''){
    const terms=[...new Set([name,english,...aliases.split(',')].map(key).filter(Boolean))];
    return {name,english,lat,lng,terms};
  }
  const directory=NZ_PLACES.map(({name,lat,lon,aliases,pop})=>{
    const labels=extraLabels[name]||aliases;
    const label=cities.cityFor({city:name});
    // The directory's Kaikōura point lies south of town. Centre the town result on West End.
    if(name==='Kaikoura'){lat=-42.4008;lon=173.6814}
    return {...entry(label===name&&labels?labels.split(',')[0]:label,name,lat,lon,labels),pop};
  });
  const index=[...stops.map(row=>entry(...row)),...directory];
  const exact=new Map();
  for(const item of index){
    for(const term of item.terms)if(!exact.has(term))exact.set(term,item.english);
  }
  function local(query){
    const target=key(query);
    if(!target)return [];
    const matches=[];
    for(const p of index){
      const score=p.terms.includes(target)?0:p.terms.some(t=>t.startsWith(target))?1:
        p.terms.some(t=>t.includes(target))?2:3;
      if(score<3)matches.push({p,score});
    }
    return matches.sort((a,b)=>a.score-b.score).slice(0,10).map(({p})=>({
      name:p.name,lat:p.lat,lng:p.lng,
      subtitle:[p.name===p.english?'':p.english,'新西兰'].filter(Boolean).join(' · '),
      city:cities.nearby(p.lat,p.lng)
    }));
  }
  function onlineQuery(query){
    const target=key(query);
    // Preserve full street addresses. Only translate a complete local name or alias.
    return exact.get(target)||query.trim();
  }
  function valid(lat,lng){
    return Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
  }
  function coordinates(query){
    const pair=query.normalize('NFKC').trim().replace(/−/g,'-')
      .match(/^([+-]?\d{1,2}(?:\.\d+)?)°?(?:\s*,\s*|\s+)([+-]?\d{1,3}(?:\.\d+)?)°?$/);
    if(!pair)return null;
    const lat=Number(pair[1]),lng=Number(pair[2]);
    if(!valid(lat,lng))return null;
    return {name:'',lat,lng,city:cities.nearby(lat,lng),subtitle:lat+', '+lng};
  }
  // Prefer places on the same day, otherwise use the closest day in the plan.
  function anchors(days,places,dayId){
    const dates=new Map(days.map(d=>[d.id,Date.parse(d.date)]));
    const stops=places.filter(p=>valid(p.lat,p.lng)&&dates.has(p.dayId));
    const gap=p=>Math.abs(dates.get(dayId)-dates.get(p.dayId));
    const min=Math.min(...stops.map(gap));
    return stops.filter(p=>gap(p)===min);
  }
  function searchParams(query,near){
    const params=new URLSearchParams({q:onlineQuery(query),format:'jsonv2',addressdetails:'1',limit:'15','accept-language':'zh-Hans,zh-CN,zh,en'});
    // A coarse preference only. Never restrict matches to this box.
    const p=near.at(-1);
    if(p){
      const x=Math.round(p.lng),y=Math.round(p.lat);
      params.set('viewbox',[Math.max(-180,x-2),Math.min(90,y+2),Math.min(180,x+2),Math.max(-90,y-2)].join(','));
    }
    return params;
  }
  function countryName(address){
    const code=String(address?.country_code||'').toUpperCase();
    return (/^[A-Z]{2}$/.test(code)&&countries?.of(code))||address?.country||'';
  }
  function merge(localResults,rows,near=[]){
    const results=localResults.slice();
    for(const row of rows){
      if(!row||![row.lat,row.lon].every(v=>typeof v==='number'||(typeof v==='string'&&v.trim())))continue;
      const lat=Number(row.lat),lng=Number(row.lon);
      if(!valid(lat,lng))continue;
      const parts=(typeof row.display_name==='string'?row.display_name:'').split(/[,，]/).map(v=>v.trim()).filter(Boolean);
      const name=(typeof row.name==='string'&&row.name.trim())||parts[0];
      if(!name)continue;
      const title=key(name);
      const samePlace=results.some(p=>{
        const km=cities.distance(p,{lat,lng});
        if(km<0.005)return true;
        if(km>0.35)return false;
        return key(p.name)===title||key((p.subtitle||'').split(' · ')[0])===title;
      });
      if(samePlace)continue;
      if(key(parts[0]||'')===title)parts.shift();
      const city=cities.fromResult(row);
      const country=countryName(row.address)||parts.at(-1);
      if(country&&[row.address?.country,country].includes(parts.at(-1)))parts.pop();
      const labels=[city,country,...parts].filter(s=>s&&key(s)!==title);
      const subtitle=[...new Set(labels)].join(' · ');
      results.push({name,lat,lng,subtitle,city});
    }
    if(near.length){
      const score=p=>{
        const km=Math.min(...near.map(ref=>cities.distance(p,ref)));
        return km<=25?0:km<=200?1:2;
      };
      const ranks=new Map(results.map(p=>[p,score(p)]));
      results.sort((a,b)=>ranks.get(a)-ranks.get(b));
    }
    return results.slice(0,15);
  }
  // The directory is ordered by population. Label the largest towns first
  // when space is limited on the offline map.
  const towns=index.filter(p=>p.pop>0||p.english==='Auckland'||p.english==='Wellington');
  return {anchors,searchParams,coordinates,local,onlineQuery,merge,towns};
})();
