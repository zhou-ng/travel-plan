// Only infer a city for points near a known centre. Never use the region or district as a city.
window.tripCities=(()=>{
  const normalize=value=>String(value||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const aliases=new Map();
  const centres=[];
  const directory=new Map(NZ_PLACES.map(p=>[normalize(p.name),p]));
  function add(english,zh,radius,variants=[],point=directory.get(normalize(english))){
    for(const name of [english,zh,...variants])aliases.set(normalize(name),zh);
    if(point)centres.push({...point,zh,radius});
  }
  add('Auckland','奥克兰',13,['奧克蘭'],{lat:-36.8485,lon:174.7633});
  add('Wellington','惠灵顿',7,['惠靈頓'],{lat:-41.2866,lon:174.7756});
  add('Christchurch','基督城',11,['克赖斯特彻奇','基督城市','克賴斯特徹奇','基督城區']);
  add('Dunedin','但尼丁',7,['达尼丁']);
  add('Kaikoura','凯库拉',5,['凱庫拉','凯库拉镇']);
  add('Queenstown','皇后镇',6,['皇后鎮']);
  add('Wanaka','瓦纳卡',5,['瓦納卡']);
  add('Oamaru','奥马鲁',5,['奧馬魯','奥玛鲁']);
  add('Lake Tekapo','蒂卡波湖',3,['Tekapo','特卡波湖']);
  add('Twizel','特威泽尔',3);
  add('Te Anau','蒂阿瑙',4);
  add('Arrowtown','箭镇',3,['箭鎮']);
  add('Cromwell','克伦威尔',4);
  add('Timaru','蒂马鲁',5);
  add('Invercargill','因弗卡吉尔',6);
  add('Nelson','尼尔森',5);
  add('Greymouth','格雷茅斯',4);
  add('Hokitika','霍基蒂卡',3);
  add('Blenheim','布伦海姆',4);
  add('Picton','皮克顿',3);
  add('Lyttelton','利特尔顿',2);
  function label(name){
    const text=typeof name==='string'?name.trim():'';
    return aliases.get(normalize(text))||aliases.get(normalize(text.replace(/ City$/i,'')))||text;
  }
  function distance(a,b){
    const rad=Math.PI/180;
    const h=Math.sin((+a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((+a.lng-b.lng)*rad/2)**2;
    return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
  }
  function nearby(lat,lng){
    if(!Number.isFinite(lat)||!Number.isFinite(lng))return '';
    let best='',km=Infinity;
    for(const p of centres){
      const d=distance({lat,lng},{lat:p.lat,lng:p.lon});
      if(d<=p.radius&&d<km){best=p.zh;km=d}
    }
    if(best)return best;
    for(const p of NZ_PLACES){
      if(p.pop<=0||Math.abs(p.lat-lat)>0.03||Math.abs(p.lon-lng)>0.05)continue;
      const d=distance({lat,lng},{lat:p.lat,lng:p.lon});
      if(d<km&&d<=(p.pop>3000?3:1.5)){best=label(p.name);km=d}
    }
    return best;
  }
  function inNZ(lat,lng){
    return lat>=-48&&lat<=-33&&lng>=165&&lng<=180;
  }
  function fromResult(result){
    const a=result.address||{};
    const locality=a.city||a.town||a.village||a.hamlet||a.municipality||
      (['city','town','village','hamlet','municipality'].includes(result.addresstype)?result.name:'');
    // Nominatim reports Tokyo's special wards as cities, even for city-level reverse lookups.
    if(a['ISO3166-2-lvl4']==='JP-13'&&/(区|區| Ward|-ku)$/i.test(a.city||''))return '东京';
    const nz=a.country_code?a.country_code==='nz':result.lat==null||inNZ(+result.lat,+result.lon);
    if(!nz)return typeof locality==='string'?locality.trim():'';
    return label(locality)||nearby(Number(result.lat),Number(result.lon));
  }
  function cityFor(p){
    if(typeof p.city==='string'&&p.city.trim()){
      return p.lat==null||inNZ(+p.lat,+p.lng)?label(p.city):p.city.trim();
    }
    return nearby(+p.lat,+p.lng);
  }
  return {fromResult,nearby,cityFor,distance,inNZ};
})();
