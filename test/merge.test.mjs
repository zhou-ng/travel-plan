import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const merge=runInNewContext(readFileSync(new URL('../dist/merge.js',import.meta.url),'utf8')+'\nmergeTrip');
function versions(){
  const base={version:1,trip:{title:'南岛'},days:[{id:'day',date:'2027-01-03'}],flights:[],notices:[],tasks:[],expenses:[],places:[]};
  return [base,structuredClone(base),structuredClone(base)];
}
test('completion, bookings, lodging and section order merge independently on legacy trips',()=>{
  const [base,a,b]=versions();
  a.days[0].completed=true;
  b.days[0].stay='凯库拉';
  b.bookings=[{id:'b',dayId:'day',name:'观鲸'}];
  a.sectionOrder=['days','map'];
  const {trip}=merge(base,a,b);
  assert.equal(trip.days[0].stay,'凯库拉');
  assert.equal(trip.days[0].completed,true);
  assert.equal(trip.bookings[0].name,'观鲸');
  assert.equal(trip.sectionOrder[0],'days');
  assert.equal(base.days[0].completed,undefined);
});
test('preparation costs merge with checkmarks and remain independent of day deletion',()=>{
  const [base,a,b]=versions();
  for(const data of [base,a,b])data.tasks=[{id:'p',done:false},{id:'c',parentId:'p',done:false}];
  a.days=[];
  Object.assign(a.tasks[1],{currency:'CNY',cents:10020});
  b.tasks[1].done=true;
  const {trip}=merge(base,a,b);
  assert.equal(trip.days.length,0);
  assert.equal(trip.expenses.length,0);
  assert.equal(trip.tasks[1].done,true);
  assert.equal(trip.tasks[1].cents,10020);
  assert.equal(trip.tasks[1].currency,'CNY');
  Object.assign(b.tasks[1],{currency:'NZD',cents:3000});
  assert.equal(merge(base,a,b).conflict,'出发准备');
});

test('same-field conflicts need a choice and keep independent edits',()=>{
  const [base,a,b]=versions();
  a.days[0].stay='A';
  b.days[0].stay='B';
  b.days[0].plan='观鲸';
  assert.equal(merge(base,a,b).conflict,'每日行程');
  const result=merge(base,a,b,true);
  assert.equal(result.trip.days[0].stay,'A');
  assert.equal(result.trip.days[0].plan,'观鲸');
});
test('concurrent booking conversion only creates one expense, independent expenses survive',()=>{
  const [base,a,b]=versions();
  const record={id:'booking-a',dayId:'day',cents:100,currency:'NZD'};
  a.expenses.push(record,{...record,id:'gas'});
  b.expenses.push(record,{...record,id:'lunch'});
  const merged=merge(base,a,b).trip;
  assert.equal(merged.expenses.length,3);
  assert.equal(merged.expenses.filter(x=>x.id==='booking-a').length,1);
  b.expenses[0]={...record,cents:200};
  assert.equal(merge(base,a,b).conflict,'消费');
});
test('cannot silently mix a currency conversion with an amount edit',()=>{
  const [base,a,b]=versions();
  for(const data of [base,a,b])data.expenses.push({id:'a',dayId:'day',currency:'NZD',cents:500});
  a.expenses[0].currency='CNY';b.expenses[0].cents=999;
  assert.equal(merge(base,a,b).conflict,'消费');
});
test('deleting a day cannot orphan new children or erase concurrent edits',()=>{
  const [base,a,b]=versions();
  a.days=[];
  b.bookings=[{id:'b',dayId:'day',name:'观鲸'}];
  assert.equal(merge(base,a,b).conflict,'预订');
  b.days[0].plan='观鲸';
  assert.equal(merge(base,a,b).conflict,'每日行程');
});
test('duplicate dates require resolution and reorders preserve both edits',()=>{
  const [base,a,b]=versions();
  a.days.push({id:'a',date:'2027-01-04'});
  b.days.push({id:'b',date:'2027-01-04'});
  assert.equal(merge(base,a,b).conflict,'每日行程');
  b.days[1].date='2027-01-05';
  for(const data of [base,a,b])data.places=[{id:'p',dayId:'day'},{id:'q',dayId:'day'}];
  a.places.reverse();
  b.places[1].name='湖';
  const {trip}=merge(base,a,b);
  assert.equal(trip.places[0].name,'湖');
  assert.equal(trip.days.length,3);
});

test('simultaneous drive calculations keep the newest result alongside independent edits',()=>{
  const [base,a,b]=versions();
  a.days[0].drive={key:'route',savedAt:200,legs:[[5000,240]]};
  b.days[0].drive={key:'route',savedAt:100,legs:[[4800,260]]};
  b.days[0].stay='奥克兰';
  for(const {trip} of [merge(base,a,b),merge(base,b,a)]){
    assert.equal(trip.days[0].drive.savedAt,200);
    assert.equal(trip.days[0].stay,'奥克兰');
  }
});

test('independent historical records survive a simultaneous trip edit without a conflict',()=>{
  const [base,a,b]=versions();
  a.weatherHistory={first:{rain:0}};
  b.weatherHistory={second:{rain:1.1}};
  b.days[0].plan='观鲸';
  const {trip}=merge(base,a,b);
  assert.equal(trip.days[0].plan,'观鲸');
  assert.equal(trip.weatherHistory.first.rain,0);
  assert.equal(trip.weatherHistory.second.rain,1.1);
});
