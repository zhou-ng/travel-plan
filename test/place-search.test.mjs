import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
const scripts=['place-directory','cities','place-search'].map(name=>
  readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'));
runInNewContext(scripts.join('\n'),{window});
const {local,merge,coordinates,onlineQuery,countryCode}=window.placeSearch;

test('offline suggestions prioritize the town and include multiple nearby points of interest',()=>{
  const results=local('凯库拉');
  assert.equal(results[0].name,'凯库拉');
  assert.ok(results.length>=5);
  assert.ok(results.every(p=>p.city==='凯库拉'&&Number.isFinite(p.lat)&&Number.isFinite(p.lng)));
  assert.match(local('观鲸')[0].name,/凯库拉/);
  assert.match(local('Point Kean')[0].name,/步道/);
  assert.equal(local('Kaikōura')[0].name,'凯库拉');
  assert.equal(local('凱庫拉')[0].name,'凯库拉');
  assert.equal(local('  ')[0],undefined);
  assert.ok(local('a').length<=10);
});

test('itinerary stops can be located in Chinese and English without a network request',()=>{
  for (const [zh,en] of Object.entries({
    奥克兰:'Auckland',基督城:'Christchurch',蒂卡波湖:'Lake Tekapo',普卡基湖:'Lake Pukaki',
    库克山村:'Mt Cook',瓦纳卡:'Wānaka',皇后镇:'Queenstown',但尼丁:'Dunedin',奥马鲁:'Ōamaru'
  })) {
    assert.equal(local(zh)[0].name,zh);
    assert.equal(local(en)[0].name,zh);
  }
  assert.equal(local('CHC')[0].city,'基督城');
  assert.equal(local('sky tower')[0].city,'奥克兰');
  assert.equal(local('skytower')[0].city,'奥克兰');
  assert.equal(local('sky tower')[0].name,'奥克兰天空塔');
  assert.equal(local('s').length,10);
  assert.equal(local('好牧羊人')[0].city,'蒂卡波湖');
  assert.equal(local('Lake Pukaki')[0].city,'');
});

test('online lookups translate exact local aliases and preserve arbitrary addresses',()=>{
  assert.equal(countryCode,'nz');
  assert.equal(onlineQuery('凯库拉'),'Kaikoura');
  assert.equal(onlineQuery('特卡波湖'),'Lake Tekapo');
  assert.equal(onlineQuery(' 96 West End, Kaikōura '),'96 West End, Kaikōura');
  assert.equal(onlineQuery('12 Queen Street, Auckland'),'12 Queen Street, Auckland');
});

test('pasted decimal coordinates tolerate common punctuation but reject invalid pairs',()=>{
  for(const text of ['-42.4, 173.68',' −42.4，173.68 ','-42.4° 173.68°','－４２．４ １７３．６８']){
    const point=coordinates(text);
    assert.equal(point.lat,-42.4);
    assert.equal(point.lng,173.68);
    assert.equal(point.city,'凯库拉');
    assert.equal(point.name,'');
  }
  assert.equal(coordinates('0,0').lat,0);
  assert.equal(coordinates('90,-180').lng,-180);
  for(const invalid of ['173.68,-42.4','-90.1,1','0,180.1','NaN,NaN','1 2 3','10 Main Street','',','])
    assert.equal(coordinates(invalid),null);
});

test('Nominatim rows merge with local results without duplicates or losing distinct nearby POIs',()=>{
  const nearby=local('凯库拉');
  const online=[
    {name:'Kaikōura',lat:'-42.4',lon:'173.681'},
    {name:'Whale Watch Kaikōura',lat:'-42.3956',lon:'173.6806'},
    {display_name:'Cafe, West End, Kaikōura, New Zealand',lat:'-42.401',lon:'173.681',address:{town:'Kaikōura'}},
    {name:'Cafe',lat:'-42.4011',lon:'173.6811'},null,
    {name:'invalid',lat:99,lon:13},{name:'empty',lat:'',lon:null},{lat:'0',lon:0}
  ];
  const output=merge(nearby,online);
  assert.equal(output.length,nearby.length+1);
  assert.equal(output.at(-1).name,'Cafe');
  assert.equal(output.at(-1).subtitle,'West End · Kaikōura');
  assert.equal(output.at(-1).city,'凯库拉');
  assert.equal(output.at(-1).lat,-42.401);
  assert.equal(merge([],Array.from({length:20},(_,i)=>({lat:-42-i/10,lon:173,name:'Harbour'}))).length,15);
});
