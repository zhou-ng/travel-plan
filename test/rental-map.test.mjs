import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const data=runInNewContext(readFileSync(new URL('../dist/rental-data.js',import.meta.url),'utf8')+'\nRENTAL_RESTRICTIONS');
const merge=runInNewContext(readFileSync(new URL('../dist/merge.js',import.meta.url),'utf8')+'\nmergeTrip');
test('rental map is limited to the South Island and separates the ambiguous Tasman road',()=>{
  assert.equal(data.features.length,7);
  for(const f of data.features)assert.equal(f.properties.island,'south');
  const ids=new Set(data.features.map(f=>f.properties.id));
  assert.equal(ids.size,7);
  assert.equal(data.features.find(f=>f.properties.id==='tasman').properties.kind,'check');
  assert.equal(data.features.find(f=>f.properties.id==='deer').properties.approx,true);
});
test('road geometry has real segments in the South Island and park polygons close',()=>{
  for(const feature of data.features){
    const g=feature.geometry;
    const lines=g.type==='Polygon'?g.coordinates:g.type==='MultiLineString'?g.coordinates:[];
    assert.ok(lines.length);
    for(const line of lines){
      assert.ok(line.length>=2);
      for(const [lng,lat] of line){
        assert.ok(lng>168&&lng<172);
        assert.ok(lat>-46&&lat<-43);
      }
      if(g.type==='Polygon')assert.deepEqual(line[0],line.at(-1));
    }
  }
});
test('a rental preset and another members daily edit merge without overwriting either',()=>{
  const base={version:1,trip:{title:'test'},days:[{id:'d',date:'2027-01-02'}],flights:[],places:[],expenses:[],tasks:[],notices:[]};
  const local=structuredClone(base),remote=structuredClone(base);
  local.trip.rentalRestrictions='yes-voucher-v1';
  remote.days[0].plan='walking';
  const {trip,conflict}=merge(base,local,remote);
  assert.equal(conflict,undefined);
  assert.equal(trip.trip.rentalRestrictions,'yes-voucher-v1');
  assert.equal(trip.days[0].plan,'walking');
});
