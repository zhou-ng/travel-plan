import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script = ['place-directory','cities','weather'].map(name=>readFileSync(new URL('../dist/'+name+'.js', import.meta.url), 'utf8')).join('\n');
const today = '2026-12-31';
const day = {date:today,id:'d',route:'南岛'};
const stops = [
  {name:'基督城',lat:-43.5321,lng:172.6362,dayId:'d'},
  {name:'凯库拉',lat:-42.4,lng:173.68,dayId:'d'}
];
const forecast = (t,date=today) => ({daily:{time:[date],weather_code:[2],temperature_2m_min:[0],
  temperature_2m_max:[t],precipitation_probability_max:[0],wind_speed_10m_max:[null]}});
const flush = () => new Promise(resolve=>setImmediate(resolve));

function browser(fetch, storage=new Map(), online=true) {
  const summary = {}, credit = {};
  const detail = {firstElementChild:{classList:{contains:()=>true}}};
  summary.replaceChildren = detail.replaceChildren = function(){this.innerHTML=''};
  const root = {querySelector:sel=>sel==='.wx-summary'?summary:detail};
  const window = {addEventListener(){}};
  runInNewContext(script,{
    Date:class extends Date {static now(){return Date.parse('2026-12-30T12:00:00Z')}},
    fetch,window,navigator:{onLine:online},document:{getElementById:id=>id==='weatherCredit'?credit:root},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    setTimeout,clearTimeout,URLSearchParams,AbortController,esc:String,icon:()=>''
  });
  return {...window.tripWeather,summary,detail,credit,cities:window.tripCities};
}

test('NZ dates cross the year boundary and hide days past the 16-day window', async()=>{
  let calls=0;
  const {render,detail,credit} = browser(async()=>{
    calls++;
    return {ok:true,json:async()=>forecast(21,'2027-01-15')};
  });
  render([{...day,date:'2027-01-16'}],stops);
  render([day],[]);
  assert.equal(calls,0);
  render([{...day,date:'2027-01-15'}],[stops[0]]);
  await flush();
  assert.match(detail.innerHTML,/0–21°C/);
  assert.equal(credit.hidden,false);
  render([day],[]);
  assert.equal(detail.innerHTML,'');
  assert.equal(credit.hidden,true);
});

test('batches by coordinates and uses the current order when a delayed response arrives', async()=>{
  let resolve,requests=[];
  const {render,summary,detail}=browser(url=>{
    requests.push(url);
    return new Promise(r=>{resolve=r});
  });
  render([day],[...stops,stops[0]]);
  render([day],[stops[1],stops[0]]);
  assert.equal(requests.length,1);
  assert.equal(new URL(requests[0]).searchParams.get('latitude'),'-43.532,-42.400');
  resolve({ok:true,json:async()=>[forecast(22),forecast(19)]});
  await flush();
  assert.match(summary.innerHTML,/基督城/);
  assert.match(summary.innerHTML,/0–22°C/);
  assert.match(detail.innerHTML,/凯库拉[\s\S]*基督城/);
  assert.match(detail.innerHTML,/0%/);
  assert.doesNotMatch(detail.innerHTML,/km\/h/);
  render([day],[stops[1]]);
  assert.match(summary.innerHTML,/0–19°C/);
  assert.doesNotMatch(detail.innerHTML,/基督城/);
  assert.equal(requests.length,1);
});

test('offline reload only shows saved forecasts for matching dates and coordinates', async()=>{
  const storage = new Map();
  const {render} = browser(async()=>({ok:true,json:async()=>forecast(19)}),storage);
  render([day],[stops[1]]);
  await flush();
  const offline = browser(null,storage,false);
  offline.render([day],[stops[1]]);
  assert.match(offline.detail.innerHTML,/离线缓存/);
  assert.match(offline.summary.innerHTML,/19°C/);
  offline.render([day],[stops[0]]);
  assert.doesNotMatch(offline.detail.innerHTML,/19°C/);
  offline.render([{...day,date:'2027-01-01'}],[stops[1]]);
  assert.equal(offline.summary.innerHTML,'');
});

test('failed forecast does not invent zero temperatures or retry on every render', async()=>{
  let calls=0;
  const {render,summary,detail} = browser(async()=>{calls++;return {ok:false}});
  render([day],stops);
  await flush();
  render([day],stops);
  assert.equal(calls,1);
  assert.equal(summary.innerHTML,'');
  assert.match(detail.innerHTML,/天气暂不可用/);
});

test('hourly details filter dates and nulls, preserve zero and cache solar times offline',async()=>{
  const data=forecast(20);
  Object.assign(data.daily,{sunrise:[today+'T05:54'],sunset:[today+'T21:12'],wind_gusts_10m_max:[45]});
  data.hourly={time:[today+'T09:00',today+'T10:00','2027-01-01T11:00'],
    temperature_2m:[0,null,16],weather_code:[0,0,1],precipitation_probability:[0,null,70],
    wind_speed_10m:[12,null,14],wind_gusts_10m:[29,null,18]};
  const storage=new Map();
  const current=browser(async url=>{
    const query=new URL(url).searchParams;
    assert.equal(query.get('timezone'),'auto');
    assert.equal(query.get('timeformat'),'unixtime');
    assert.match(query.get('hourly'),/precipitation_probability/);
    return {ok:true,json:async()=>data};
  },storage);
  current.render([day],[stops[0]]);
  await flush();
  for(const page of [current,browser(null,storage,false)]){
    page.render([day],[stops[0]]);
    const click=()=>page.detail.onclick({target:{closest:()=>({dataset:{wxStop:'0'}})}});
    click();
    const html=page.detail.innerHTML;
    for(const token of ['05:54','21:12','45 km/h','09:00','0°C','0%','12 km/h'])assert.ok(html.includes(token),token);
    assert.doesNotMatch(html,/10:00|11:00|undefined|null/);
    click();assert.doesNotMatch(page.detail.innerHTML,/wx-expanded/);
  }
});

test('same-day grouping requires every pair to pass distance, both temperatures, type and rain checks',()=>{
  const {groupWeather}=browser(null);
  function point(lng,patch={}){return {lat:0,lng,forecast:{low:10,high:20,rain:20,code:0,...patch}}}
  const count=(...points)=>groupWeather(points).length;
  assert.equal(count(point(0),point(0.08,{rain:30,low:8,high:22,code:1})),1);
  for(const patch of [{rain:31},{rain:null},{code:61},{code:null},{high:22.1},{low:7.9}]){
    assert.equal(count(point(0),point(0.01,patch)),2);
  }
  assert.equal(count(point(0),point(0.06),point(0.12)),2);
  assert.equal(count(point(0),point(0.1)),2);
  assert.equal(count(point(0),point(0.01,{rain:30}),point(0.02,{rain:40})),2);
});
test('city address, name aliases and local fallback do not assign regions or a distant town',()=>{
  const {cities}=browser(null);
  assert.equal(cities.fromResult({address:{city:'Christchurch',suburb:'Ilam'}}),'基督城');
  assert.equal(cities.fromResult({address:{town:'Kaikōura'}}),'凯库拉');
  assert.equal(cities.fromResult({address:{village:'Lake Tekapo'}}),'蒂卡波湖');
  assert.equal(cities.cityFor({lat:-43.53,lng:172.62}),'基督城');
  assert.equal(cities.cityFor({lat:-36.8485,lng:174.7633}),'奥克兰');
  assert.equal(cities.cityFor({city:'自定义',lat:-36.8485,lng:174.7633}),'自定义');
  assert.equal(cities.fromResult({address:{state:'Canterbury'},lat:-44.18333,lon:170.15}),'');
});
test('a merged card exposes each original stop and leaves the itinerary intact',async()=>{
  const near=[{...stops[0],name:'植物园',id:'p1'},{...stops[0],name:'大教堂广场',lng:172.64,id:'p2'}];
  const page=browser(async()=>({ok:true,json:async()=>[forecast(21),forecast(22)]}));
  page.render([day],near);
  await flush();
  assert.equal(page.detail.innerHTML.match(/data-wx-stop=/g).length,1);
  assert.match(page.detail.innerHTML,/基督城.*2 个地点/);
  page.detail.onclick({target:{closest:()=>({dataset:{wxStop:'0'}})}});
  assert.match(page.detail.innerHTML,/植物园.*大教堂广场/);
  page.detail.onclick({target:{closest:()=>({dataset:{wxMember:'0'}})}});
  assert.match(page.detail.innerHTML,/0–21°C/);
  assert.equal(near.length,2);
});


const yesterday='2026-12-30';
const pastDay={...day,date:yesterday};
function historyRow(date=yesterday,mm=2.6){
  const row=forecast(19,date);
  Object.assign(row.daily,{precipitation_sum:[mm],sunrise:[date+'T05:43'],sunset:[date+'T21:02']});
  row.hourly={time:Array.from({length:24},(_,i)=>date+'T'+String(i).padStart(2,'0')+':00'),
    temperature_2m:Array(24).fill(13),precipitation:[0.3,...Array(23).fill(0)]};
  return row;
}
test('past dates use historical totals, retain hourly amounts and reload offline from the trip',async()=>{
  const requests=[],saved={};
  const page=browser(async url=>{
    requests.push(new URL(url));
    return {ok:true,json:async()=>historyRow()};
  });
  const store=patch=>Object.assign(saved,patch);
  page.render([pastDay],[stops[0]],saved,store);
  await flush();
  assert.equal(requests[0].hostname,'archive-api.open-meteo.com');
  const q=requests[0].searchParams;
  assert.equal(q.get('start_date'),'2026-12-29');
  assert.equal(q.get('end_date'),today);
  assert.equal(q.get('timezone'),'auto');
  assert.equal(q.get('timeformat'),'unixtime');
  assert.match(q.get('daily'),/precipitation_sum/);
  assert.doesNotMatch(q.get('hourly'),/probability/);
  assert.equal(Object.keys(saved).length,1);
  const offline=browser(null,new Map(),false);
  for(const p of [page,offline]){
    p.render([pastDay],[{...stops[0],name:'改名'}],JSON.parse(JSON.stringify(saved)),store);
    assert.match(p.summary.innerHTML,/2.6 mm/);
    p.detail.onclick({target:{closest:()=>({dataset:{wxStop:'0'}})}});
    for(const token of ['历史天气','改名','0.3 mm','0 mm','05:43','21:02'])assert.ok(p.detail.innerHTML.includes(token));
    assert.doesNotMatch(p.detail.innerHTML,/%|缓存|概率/);
  }
  assert.equal(requests.length,1);
  offline.render([{...pastDay,date:'2026-12-29'}],[stops[0]],saved);
  assert.equal(offline.summary.innerHTML,'');
  offline.render([pastDay],[stops[1]],saved);
  assert.equal(offline.summary.innerHTML,'');
  page.prune({days:[pastDay],places:[stops[1]],weatherHistory:saved});
  assert.equal(Object.keys(saved).length,0);
});

test('history uses the original NZ date even for trips older than 92 days, batches by point and refuses incomplete records',async()=>{
  const date='2025-01-03',saved={},requests=[];
  const page=browser(async url=>{
    requests.push(new URL(url));
    return {ok:true,json:async()=>[historyRow(date,0),historyRow(date,null)]};
  });
  const render=()=>page.render([{...day,date}],[...stops,stops[0]],saved,patch=>Object.assign(saved,patch));
  render();await flush();render();
  assert.equal(requests.length,1);
  assert.equal(requests[0].searchParams.get('latitude'),'-43.532,-42.400');
  assert.equal(requests[0].searchParams.get('start_date'),'2025-01-02');
  assert.equal(requests[0].searchParams.get('end_date'),'2025-01-04');
  assert.equal(Object.keys(saved).length,1);
  assert.match(page.detail.innerHTML,/0 mm/);
  assert.match(page.detail.innerHTML,/暂无历史天气/);
});
test('late archive responses do not restore a removed stop',async()=>{
  let resolve,writes=0;
  const page=browser(()=>new Promise(done=>{resolve=done}));
  const persist=()=>writes++;
  page.render([pastDay],[stops[0]],{},persist);
  page.render([pastDay],[],{},persist);
  resolve({ok:true,json:async()=>historyRow()});
  await flush();
  assert.equal(writes,0);
  assert.equal(page.summary.innerHTML,'');
});
test('historical groups compare cumulative millimetres and keep dry days distinct from heavy rain',()=>{
  const {groupWeather}=browser(null);
  const point=rain=>({lat:0,lng:0,forecast:{history:true,low:10,high:20,rain,code:61}});
  assert.equal(groupWeather([point(2),point(3)]).length,1);
  assert.equal(groupWeather([point(2),point(3.1)]).length,2);
});

test('partial days are retried instead of being saved as complete history',async()=>{
  const row=historyRow();
  row.hourly.temperature_2m.fill(null,10);
  let writes=0;
  const page=browser(async()=>({ok:true,json:async()=>row}));
  page.render([pastDay],[stops[0]],{},()=>writes++);
  await flush();
  assert.equal(writes,0);
  assert.match(page.detail.innerHTML,/历史天气暂不可用/);
});

test('same date can be history in Christchurch and forecast in Tokyo, including offline',async()=>{
  const tokyo={name:'东京',lat:35.68,lng:139.76,id:'tokyo',dayId:'d'};
  const storage=new Map(),saved={};
  const page=browser(async url=>{
    const archive=url.includes('archive-api');
    const data=archive?historyRow():forecast(17,yesterday);
    data.timezone=archive?'Pacific/Auckland':'Asia/Tokyo';
    return {ok:true,json:async()=>data};
  },storage);
  const points=[stops[0],tokyo];
  page.render([pastDay],points,saved,patch=>Object.assign(saved,patch));
  await flush();
  const offline=browser(null,storage,false);
  offline.render([pastDay],points,saved);
  for(const p of [page,offline]){
    assert.match(p.detail.innerHTML,/2.6 mm/);
    assert.match(p.detail.innerHTML,/0%/);
    assert.match(p.summary.innerHTML,/东京/);
    assert.doesNotMatch(p.detail.innerHTML,/新西兰时间/);
  }
  assert.equal(Object.keys(saved).length,1);
});
test('when the resolved timezone is a day ahead, use history instead of a missing forecast',async()=>{
  const stop={dayId:'d',name:'阿皮亚',lat:-13.834,lng:-171.75};
  const requests=[];
  const page=browser(async url=>{
    requests.push(url);
    const row=url.includes('archive-api')?historyRow():forecast(28);
    row.timezone='Pacific/Apia';
    return {ok:true,json:async()=>row};
  });
  page.render([pastDay],[stop]);await flush();await flush();
  assert.equal(requests.length,2);
  assert.match(page.summary.innerHTML,/2.6 mm/);
});
test('historical solar times and hourly rainfall use the destination offset on that date',async()=>{
  const date='2026-07-01',saved={};
  const paris={name:'巴黎',dayId:'d',lat:48.857,lng:2.352};
  const row=historyRow(date);
  const start=Date.parse('2026-06-30T23:00:00Z')/1000;
  row.timezone='Europe/Paris';
  row.utc_offset_seconds=3600;
  row.daily.time=[start];
  row.daily.sunrise=[Date.parse('2026-07-01T03:51:00Z')/1000];
  row.hourly.time=Array.from({length:72},(_,i)=>start+(i-24)*3600);
  row.hourly.temperature_2m=Array(72).fill(15);
  row.hourly.precipitation=row.hourly.time.map((_,i)=>i===23?1:i===47?7:0);
  const page=browser(async()=>({ok:true,json:async()=>row}));
  page.render([{...day,date}],[paris],saved,p=>Object.assign(saved,p));
  await flush();
  const result=Object.values(saved)[0];
  assert.equal(result.zone,'Europe/Paris');
  assert.equal(result.sunrise,'05:51');
  assert.equal(result.hours.length,24);
  assert.equal(result.hours[0][0],'00:00');
  assert.equal(result.rain,1);
});
test('legacy weather remains available offline for New Zealand but is not attributed to overseas local time',()=>{
  const saved={'2026-12-30|-43.532,172.636':{low:1,high:12,code:2,rain:3,hours:Array(24).fill(['08:00',10,2,0,0,0])}};
  saved['2026-12-30|35.680,139.760']=Object.values(saved)[0];
  const page=browser(null,new Map(),false);
  page.render([pastDay],[stops[0]],saved);
  assert.match(page.summary.innerHTML,/3 mm/);
  page.render([pastDay],[{...stops[0],lat:35.68,lng:139.76}],saved);
  assert.equal(page.summary.innerHTML,'');
});
