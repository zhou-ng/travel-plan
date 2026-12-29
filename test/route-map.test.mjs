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
  window.tripRouteMap.setVisible(true);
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
  assert.equal(lines.length,4);
  assert.equal(lines[1].options.dashArray,'6 7');
  assert.deepEqual(Array.from(lines[3].points,point=>Array.from(point)),
    [[-43.5,172.6],[-43.4,172.7],[-43.3,172.8]]);
  assert.equal(lines[2].options.color,'#ffffff');
  assert.equal(lines[3].options.color,'#1769ed');
});
test('turning driving off preserves the overview connections',()=>{
  const {api,lines,layer,points,storage}=harness();
  api.setVisible(false);
  assert.equal(api.draw(layer,points,null),0);
  assert.equal(lines.length,4);
  assert.ok(lines.every(line=>line.points.length>2));
  assert.ok(lines.filter(line=>line.options.dashArray).every(line=>line.options.color==='#257782'&&line.options.opacity>=.9));
  assert.equal(storage.get('travel-plan-show-road-routes-v1'),'false');
  api.setOverview(false);
  api.draw(layer,points,null);
  assert.equal(lines.length,0);
  assert.equal(storage.get('travel-plan-show-overview-v1'),'false');
  api.setVisible(true);
  assert.equal(api.draw(layer,points,null),1);
  assert.equal(lines.length,2);
  assert.equal(lines.at(-1).options.color,'#1769ed');
});
test('overlapping later days cannot cover the selected road with a pale line or casing',()=>{
  const {api,lines,layer,points}=harness();
  points.push({day:points[2].day,place:{lat:-42.5,lng:173.6}});
  points[2].day.drive={geometry:points[0].day.drive.geometry};
  api.draw(layer,points,'d');
  assert.equal(lines.at(-1).options.color,'#1769ed');
  const casings=lines.map((line,i)=>line.options.color==='#ffffff'?i:-1).filter(i=>i>=0);
  const muted=lines.findIndex(line=>line.options.color==='#789bca');
  assert.ok(casings.every(i=>i<muted));
});

test('a selected day keeps its schematic route visible with the full overview off',()=>{
  const {api,lines,layer,points}=harness();
  api.setVisible(false);api.setOverview(false);
  assert.equal(api.draw(layer,points,'d'),0);
  assert.equal(lines.length,2);
  assert.equal(lines[1].options.dashArray,'6 7');
  assert.equal(lines[1].options.color,'#174d59');
  api.draw(layer,points,null);
  assert.equal(lines.length,0);
  api.setVisible(true);
  points[2].day.drive={geometry:points[0].day.drive.geometry};
  points.push({day:points[2].day,place:{lat:-42.5,lng:173.6}});
  assert.equal(api.draw(layer,points,'d'),1);
  assert.equal(lines.length,2);
});
