import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../dist/expenses.js',import.meta.url),'utf8');
function expenses(dayList){
  const events={};
  const form={addEventListener(type,fn){events[type]=fn}};
  const context={
    document:{getElementById:id=>id==='editorForm'?form:dayList},
    money:(cents,currency)=>currency+' '+(cents/100).toFixed(2),
    actionButtons:(kind,id)=>kind+'-'+id,
    esc:text=>String(text).replaceAll('"','&quot;').replaceAll('<','&lt;')
  };
  runInNewContext(script,context);
  return {...context,events};
}

function amount(value=''){
  const {events}=expenses();
  const field={id:'field-amount',value,defaultValue:value,dataset:{},
    selectionStart:value.length,selectionEnd:value.length,
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end}};
  function insert(data,inputType='insertText'){
    let prevented=false;
    const event={data,inputType,target:field,preventDefault(){prevented=true}};
    events.beforeinput(event);
    if(prevented)return false;
    const {value,selectionStart:start,selectionEnd:end}=field;
    field.value=value.slice(0,start)+data+value.slice(end);
    field.setSelectionRange(start+data.length,start+data.length);
    events.input(event);
    return true;
  }
  return {field,insert,events};
}

test('expense and booking inputs use decimal keyboards with required and optional validation',()=>{
  const {amountInput}=expenses();
  const required=amountInput('23.33',true);
  assert.match(required,/inputmode="decimal"/);
  for(const input of [required,amountInput('',false)])assert.doesNotMatch(input,/placeholder=|最多两位小数/);
  assert.match(required,/value="23.33" required/);
  assert.doesNotMatch(amountInput('',false),/required/);
  const pattern=new RegExp('^'+required.match(/pattern="([^"]+)"/)[1]+'$');
  for(const n of ['0.01','23.3','23.33','23'])assert.ok(pattern.test(n));
  for(const n of ['0.00','-7','1e3','23.333'])assert.ok(!pattern.test(n));
});

test('preparation charges are optional, use cents, and can be cleared without losing task details',()=>{
  const {setTaskExpense}=expenses();
  const task={id:'child',parentId:'parent',done:true,name:'电话卡'};
  const original={...task};
  assert.equal(setTaskExpense(task,'','CNY'),true);
  assert.deepEqual(task,original);
  assert.equal(setTaskExpense(task,'20.05','NZD'),true);
  assert.deepEqual(task,{...original,cents:2005,currency:'NZD'});
  assert.equal(setTaskExpense(task,'19.90','CNY'),true);
  assert.deepEqual(task,{...original,cents:1990,currency:'CNY'});
  assert.equal(setTaskExpense(task,'','CNY'),true);
  assert.deepEqual(task,original);
});

test('third fractional digit is prevented before insertion, but selection edits are accepted',()=>{
  const {field,insert}=amount();
  for(const d of '23.33')assert.equal(insert(d),true);
  for(const d of '3.9-e')assert.equal(insert(d),false);
  assert.equal(field.value,'23.33');
  field.setSelectionRange(3,4);
  assert.equal(insert('8'),true);
  assert.equal(field.value,'23.83');
  assert.equal(insert('9'),false);
  field.setSelectionRange(0,2);
  assert.equal(insert('4'),true);
  assert.equal(field.value,'4.83');
});

test('batch input cannot push existing cents out of the field',()=>{
  const {field,insert}=amount('23.33');
  assert.equal(insert('42'),false);
  assert.equal(insert('123','insertFromPaste'),false);
  field.setSelectionRange(3,3);
  assert.equal(insert('83','insertFromPaste'),false);
  assert.equal(field.value,'23.33');
  field.setSelectionRange(3,5);
  assert.equal(insert('84','insertFromPaste'),true);
  assert.equal(field.value,'23.84');
  const integer=amount('1234');
  integer.field.setSelectionRange(1,1);
  assert.equal(integer.insert('.'),false);
  assert.equal(integer.field.value,'1234');
});

test('paste, locale separators, IME and non-cancelable input preserve at most two decimals',()=>{
  const {field,insert,events}=amount();
  insert(' 23.3399 ','insertFromPaste');
  assert.equal(field.value,'23.33');
  assert.equal(field.selectionStart,5);
  field.setSelectionRange(0,5);
  insert('，');
  assert.equal(field.value,'0.');
  assert.equal(field.selectionStart,2);
  insert('5');
  insert('6');
  assert.equal(field.value,'0.56');
  field.value='１２。３４５';
  events.compositionend({target:field});
  assert.equal(field.value,'12.34');
  for(const invalid of ['12.349','1e3','-23.3','23..3']){
    field.value=invalid;
    events.input({target:field});
    assert.equal(field.value,'12.34');
  }
});

test('only nine or more purchases get a scroll region, and full text remains available',()=>{
  const {expenseRows}=expenses();
  const entries=Array.from({length:10},(_,id)=>({id,dayId:'day1',category:'交通',name:'一段很长的"消费名称"<1>',cents:2333,currency:'NZD'}));
  assert.equal(expenseRows([]),'');
  assert.doesNotMatch(expenseRows(entries.slice(0,8)),/expense-scroll|tabindex/);
  assert.match(expenseRows(entries.slice(0,9)),/expense-scroll/);
  const rows=expenseRows(entries);
  assert.match(rows,/expense-scroll/);
  assert.match(rows,/tabindex="0"/);
  assert.equal(rows.match(/class="expense-row"/g).length,10);
  assert.match(rows,/title="一段很长的&quot;消费名称&quot;&lt;1>"/);
  assert.match(rows,/NZD 23.33/);
  assert.match(rows,/expense-9/);
});

test('booking lists scroll from four per day and allow local folding in read-only mode',()=>{
  const code=readFileSync(new URL('../dist/itinerary.js',import.meta.url),'utf8');
  const listeners={},panel={hidden:false};
  const context={
    document:{addEventListener(type,fn){listeners[type]=fn},getElementById:()=>panel},
    setInterval(){},saveUiState(){},editingLocked:()=>true,
    icon:()=>'',esc:String,actionButtons:()=>'',uiState:{bookingExpansion:{}},bookingStateKey:id=>'trip:'+id,
    state:{expenses:[],bookings:[{dayId:'other'},...[3,2,1].map(id=>({dayId:'A',id,name:'项目'+id,time:'0'+id+':00'}))]}
  };
  runInNewContext(code,context);
  assert.match(context.bookingHtml('empty'),/aria-expanded="false"/);
  assert.doesNotMatch(context.bookingHtml('A'),/booking-scroll|tabindex/);
  context.state.bookings.push({dayId:'A',id:4,name:'项目4'});
  const html=context.bookingHtml('A');
  assert.match(html,/booking-scroll/);
  assert.match(html,/预订明细，共 4 条/);
  assert.match(html,/aria-expanded="true"/);
  assert.ok(html.indexOf('项目1')<html.indexOf('项目3'));
  const toggle={dataset:{bookingToggle:'A'},expanded:'true',
    getAttribute:k=>k==='aria-expanded'?toggle.expanded:'booking-list-A',
    setAttribute:(k,v)=>toggle.expanded=v};
  const click=()=>listeners.click({target:{closest:()=>toggle}});
  const before=JSON.stringify(context.state);
  click();
  assert.equal(panel.hidden,true);
  assert.match(context.bookingHtml('A'),/aria-expanded="false"/);
  assert.match(context.bookingHtml('other'),/aria-expanded="true"/);
  click();
  assert.equal(panel.hidden,false);
  assert.equal(JSON.stringify(context.state),before);
  assert.equal(context.uiState.bookingExpansion['trip:A'],true);
  context.state.bookings=[];
  assert.match(context.bookingHtml('A'),/aria-expanded="true"/);
  assert.match(context.bookingHtml('other'),/aria-expanded="false"/);
});

test('expense names fit the column, reserve three dots and keep graphemes intact',()=>{
  const {fitExpenseName}=expenses();
  const measure=s=>Array.from(s).reduce((n,c)=>n+(c==='.'?1:2),0);
  assert.equal(fitExpenseName('咖啡',4,measure),'咖啡');
  assert.equal(fitExpenseName('皇后镇湖边餐厅',10,measure),'皇后镇...');
  assert.equal(fitExpenseName('A👩‍👧家庭票',10,measure),'A...');
  assert.equal(fitExpenseName('皇后镇湖边餐厅',14,measure),'皇后镇湖边餐厅');
});

test('day reordering and edits preserve inner scroll, appending at the end keeps the latest entry visible',()=>{
  const rows=(day,top,n)=>({classList:{contains:()=>false,toggle(){}},addEventListener(){},dataset:{expenseDay:day},scrollTop:top,childElementCount:n+1,clientHeight:400,scrollHeight:n*50});
  const before=[rows('A',38,12),rows('B',100,10)];
  const after=[rows('B',0,11),rows('A',0,12)];
  const dayList={querySelectorAll:()=>dayList.innerHTML?after:before};
  expenses(dayList).renderDayList('new markup');
  assert.equal(after[0].scrollTop,after[0].scrollHeight);
  assert.equal(after[1].scrollTop,38);
});
