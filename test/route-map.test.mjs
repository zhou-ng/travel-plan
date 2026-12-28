import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../dist/route-map.js',import.meta.url),'utf8');
function harness(){
  const lines=[],storage=new Map(),layer={clearLayers(){lines.length=0}};
  const L={polyline(points,options){return {addTo(){lines.push({points,options})}}}};
  const window={tripDriving:{routeCoordinates:day=>day?.geometry||null}};
  runInNewContext(script,{window,localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},L,Math,Number});
  const day={id:'d',drive:{geometry:[[-43.5,172.6],[-43.4,172.7],[-43.3,172.8]]}};
  const other={id:'next'};
  const points=[
    {day,place:{lat:-43.5,lng:172.6}},{day,place:{lat:-43.3,lng:172.8}},
    {day:other,place:{lat:-42.4,lng:173.7}}
  ];
  return {api:window.tripRouteMap,lines,layer,points,storage};
}
test('road layer draws saved road geometry and a separate schematic link across days',()=>{
  const {api,lines,layer,points}=harness();
  assert.equal(api.draw(layer,points,null),1);
  assert.equal(lines.length,3);
  assert.equal(lines[0].options.dashArray,'2 8');
  assert.deepEqual(Array.from(lines[2].points,point=>Array.from(point)),
    [[-43.5,172.6],[-43.4,172.7],[-43.3,172.8]]);
  assert.equal(lines[2].options.color,'#b2544c');
});
test('turning road display off leaves only curved schematic connections',()=>{
  const {api,lines,layer,points,storage}=harness();
  api.setVisible(false);
  assert.equal(api.draw(layer,points,null),0);
  assert.equal(lines.length,2);
  assert.ok(lines.every(line=>line.options.dashArray==='2 8'&&line.points.length>2));
  assert.equal(storage.get('travel-plan-show-road-routes-v1'),'false');
});
