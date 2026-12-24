import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../dist/spending.js',import.meta.url),'utf8');
const {spendingCents,manualQuote,validQuote,totals}=runInNewContext(
  source+'\n({spendingCents,manualQuote,validQuote,totals})');

test('combine tasks and daily expenses in either display currency without changing records',()=>{
  const rows=Object.freeze([
    Object.freeze({currency:'NZD',cents:28000,dayId:'a'}),
    Object.freeze({currency:'CNY',cents:1234567,done:true}),
    Object.freeze({done:false})
  ]);
  const sums=totals(rows);
  assert.equal(spendingCents(sums,'CNY',4),1346567);
  assert.equal(spendingCents(sums,'NZD',4),336642);
  assert.equal(spendingCents(sums,'CNY',3.6022),1335429);
  assert.equal(sums.NZD,28000);
  assert.equal(sums.CNY,1234567);
});

test('round once at the subtotal and handle half cents in both directions',()=>{
  const sums=totals([{currency:'NZD',cents:1},{currency:'NZD',cents:1}]);
  assert.equal(spendingCents(sums,'CNY',3.5),7);
  assert.equal(spendingCents({CNY:0,NZD:100},'CNY',4.015),402);
  assert.equal(spendingCents({CNY:2,NZD:0},'NZD',4),1);
});

test('missing exchange rate never silently drops foreign charges',()=>{
  assert.equal(spendingCents({NZD:0,CNY:120},'CNY',null),120);
  assert.equal(spendingCents({NZD:10,CNY:120},'CNY',null),null);
  assert.equal(spendingCents({NZD:10,CNY:120},'NZD',0),null);
  assert.equal(spendingCents({NZD:0,CNY:0},'NZD',null),0);
});

test('validate the quote direction and support decimal keyboards',()=>{
  const row={base:'NZD',quote:'CNY',rate:4.0171,date:'2026-09-23'};
  assert.equal(validQuote(row),true);
  assert.equal(validQuote({...row,base:'CNY',quote:'NZD'}),false);
  assert.equal(validQuote({...row,rate:NaN}),false);
  assert.equal(manualQuote('４，０１２３'),4.0123);
  assert.equal(manualQuote('3.123456'),3.123456);
  for(const text of ['','0','-4','1e3','4.1234567','four'])assert.equal(manualQuote(text),null);
});
