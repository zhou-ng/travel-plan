import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('../dist/weather.js', import.meta.url), 'utf8');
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
  return {render:window.tripWeather.render,summary,detail,credit};
}

test('NZ dates cross the year boundary and hide days past the 16-day window', async()=>{
  let calls=0;
  const {render,detail,credit} = browser(async()=>{
    calls++;
    return {ok:true,json:async()=>forecast(21,'2027-01-15')};
  });
  for(const date of ['2026-12-30','2027-01-16']) render([{...day,date}],stops);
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
