import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../dist/driving.js',import.meta.url),'utf8');
const stops=[{dayId:'d',lat:-43.5321,lng:172.6362},{dayId:'d',lat:-42.4,lng:173.68}];
function browser(saved=[],drive=null){
  const box={dataset:{driveDay:'d'},querySelector:()=>null};
  const window={addEventListener(){}};
  runInNewContext(script,{
    window,navigator:{onLine:false},document:{querySelectorAll:()=>[box]},state:{places:stops,days:[{id:'d',drive}]},editingLocked:()=>false,queueMicrotask:()=>{},
    localStorage:{getItem:()=>JSON.stringify(saved)},icon:()=>'',esc:String,clearTimeout
  });
  return {api:window.tripDriving,box};
}
test('routing key follows waypoint order, omits names and rejects missing coordinates',()=>{
  const {api}=browser();
  assert.equal(api.keyFor(stops),'172.63620,-43.53210;173.68000,-42.40000');
  assert.notEqual(api.keyFor(stops),api.keyFor([...stops].reverse()));
  assert.equal(api.keyFor([stops[0],{lat:null,lng:170}]),'');
  assert.equal(api.keyFor(stops.slice(0,1)),'');
});
test('route needs one valid leg per pair and matching roads',()=>{
  const {api}=browser();
  const data={code:'Ok',routes:[{legs:[{distance:10000,duration:3600},{distance:3500,duration:121}]}]};
  assert.equal(api.metric(api.readRoute(data,3)[0]),'10 km · 1 小时');
  assert.equal(api.readRoute(data,2),null);
  assert.equal(api.readRoute({code:'NoRoute'},2),null);
  assert.equal(api.readRoute({...data,waypoints:[{distance:5500}]},3),null);
  data.routes[0].legs[0].duration=null;
  assert.equal(api.readRoute(data,3),null);
});
test('old browser results migrate only when the ordered route matches, regardless of age',()=>{
  const {api}=browser();
  const key=api.keyFor(stops);
  function render(route,days){
    const page=browser([[route,{savedAt:Date.now()-days*86400000,legs:[[179877,9428]]}]]);
    page.api.refresh();return page.box.innerHTML;
  }
  assert.match(render(key,1),/179.9 km · 2 小时 37 分钟/);
  assert.match(render(api.keyFor([...stops].reverse()),1),/联网后/);
  assert.match(render(key,365),/179.9 km/);
});

test('saved routes survive offline and renaming, invalidate only when ordered coordinates change',()=>{
  const {api}=browser();
  const drive={key:api.keyFor(stops),savedAt:Date.now()-400*86400000,legs:[[179877,9428]]};
  const page=browser([],drive);
  page.api.refresh();
  assert.match(page.box.innerHTML,/179.9 km · 2 小时 37 分钟/);
  assert.match(page.box.innerHTML,/计算于/);
  const trip={days:[{id:'d',drive}],places:structuredClone(stops)};
  trip.places[0].name='新的名称';
  api.invalidate(trip);
  assert.equal(trip.days[0].drive,drive);
  trip.places.reverse();
  api.invalidate(trip);
  assert.equal(trip.days[0].drive.pending,true);
  assert.equal(trip.days[0].drive.legs,undefined);
});

function polyline6(points){
  let previous=[0,0],encoded='';
  for(const point of points){
    point.forEach((coordinate,index)=>{
      let delta=Math.round(coordinate*1e6)-previous[index];
      previous[index]+=delta;
      let value=delta<0?~(delta<<1):delta<<1;
      while(value>=32){encoded+=String.fromCharCode((32|(value&31))+63);value>>>=5}
      encoded+=String.fromCharCode(value+63);
    });
  }
  return encoded;
}
test('a calculated road shape can be saved and read only for its ordered stops',()=>{
  const {api}=browser();
  const shape=polyline6([[-43.5321,172.6362],[-43.2,172.8],[-42.4,173.68]]);
  const response={routes:[{geometry:shape}]};
  assert.equal(api.readGeometry(response),shape);
  const stored={key:api.keyFor(stops),savedAt:Date.now(),legs:[[179877,9428]],geometry:shape};
  assert.deepEqual(Array.from(api.routeCoordinates(stored,stops),point=>Array.from(point)),
    [[-43.5321,172.6362],[-43.2,172.8],[-42.4,173.68]]);
  assert.equal(api.routeCoordinates(stored,[...stops].reverse()),null);
  assert.equal(api.routeCoordinates({...stored,geometry:shape.slice(0,-1)},stops),null);
  assert.equal(api.readGeometry({routes:[{geometry:'broken'}]}),null);
});
