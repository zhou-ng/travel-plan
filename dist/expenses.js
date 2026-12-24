function amountInput(value,required){
  return `<input id="field-amount" name="amount" type="text" inputmode="decimal" autocomplete="off"
    pattern="(?=.*[1-9])[0-9]+([.][0-9]{0,2})?" title="请输入大于零的金额"
    value="${esc(value)}" ${required?'required':''}>`;
}

// A text input keeps the caret accessible for decimal-keyboard and selection edits.
(()=>{
  const normalize=s=>s.normalize('NFKC').replace(/[,。]/g,'.');
  const form=document.getElementById('editorForm');
  form.addEventListener('beforeinput',event=>{
    const field=event.target;
    if(field.id!=='field-amount'||event.isComposing||!event.inputType?.startsWith('insert'))return;
    const {value,selectionStart:start,selectionEnd:end}=field;
    const dot=value.indexOf('.');
    // Block even a multi-digit paste or a mobile keyboard batch before it can displace existing cents.
    if(dot>=0&&start>dot&&start===end&&value.length-dot===3){
      event.preventDefault();
      return;
    }
    if(!event.data)return;
    const next=normalize(value.slice(0,start)+event.data+value.slice(end)).trim();
    if(!/^\d*(?:\.\d*)?$/.test(next)||(end<value.length&&/\.\d{3}/.test(next)))event.preventDefault();
  });
  function cleanAmount(event){
    const field=event.target;
    if(field.id!=='field-amount'||event.isComposing)return;
    // Covers pasted text, IME completion and keyboards with non-cancelable beforeinput.
    const previous=field.dataset.amount??field.defaultValue;
    const raw=field.value;
    const normalized=normalize(raw.trim()).replace(/^\./,'0.');
    const valid=/^\d*(?:\.\d*)?$/.test(normalized);
    const value=valid?normalized.replace(/(\.\d{2})\d+$/,'$1'):previous;
    if(value!==raw){
      const caret=field.selectionStart;
      field.value=value;
      const pos=valid?Math.min(value.length,normalize(raw.slice(0,caret).trimStart()).replace(/^\./,'0.').length):value.length;
      field.setSelectionRange(pos,pos);
    }
    field.dataset.amount=value;
  }
  form.addEventListener('input',cleanAmount);
  form.addEventListener('compositionend',cleanAmount);
})();

// Store the charge on its task so checking it off never posts a second expense.
function setTaskExpense(task,amount,currency){
  delete task.amount;
  if(!amount){
    delete task.cents;
    delete task.currency;
    return true;
  }
  const cents=Math.round(Number(amount)*100);
  if(!Number.isSafeInteger(cents)||cents<=0)return fieldError('amount','请检查消费金额。');
  task.cents=cents;
  task.currency=currency;
  return true;
}

function expenseRows(entries){
  if(!entries.length)return '';
  const scroll=entries.length>=9;
  const region=scroll?`role="region" aria-label="消费明细，共 ${entries.length} 条" tabindex="0"`:'';
  return `<div class="expense-list${scroll?' expense-scroll':''}" data-expense-day="${esc(entries[0].dayId)}" ${region}>
    <div class="expense-head"><span>类别</span><span>消费项目名称</span><span class="amount">金额</span><span></span></div>
    ${entries.map(e=>`<div class="expense-row">
      <span class="category" title="${esc(e.category)}">${esc(e.category)}</span>
      <span class="name" title="${esc(e.name)}">${esc(e.name)}</span>
      <span class="amount">${money(e.cents,e.currency)}</span>
      <span class="row-actions">${actionButtons('expense',e.id)}</span>
    </div>`).join('')}
  </div>`;
}

// Reserve three literal dots only when the full name won't fit.
const expenseGraphemes=typeof Intl.Segmenter==='function'
  ?new Intl.Segmenter('zh-CN',{granularity:'grapheme'}):null;
function fitExpenseName(name,width,measure){
  if(measure(name)<=width)return name;
  const suffix='...';
  let prefix='';
  for(const part of expenseGraphemes?.segment(name)??name){
    const next=prefix+(part.segment??part);
    if(measure(next+suffix)>width)break;
    prefix=next;
  }
  return prefix.trimEnd()+suffix;
}

// Collapsed days have no width until opened. Always refit from the original title.
const expenseNameObserver=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
  const ctx=document.createElement('canvas').getContext('2d');
  if(!ctx)return;
  for(const {target,contentRect} of entries){
    if(!contentRect.width)continue;
    const style=getComputedStyle(target);
    ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
    const text=fitExpenseName(target.title,contentRect.width,s=>ctx.measureText(s).width);
    if(target.textContent!==text)target.textContent=text;
  }
}):null;

// Booking cards vary with their details, font size and available width.
function fitBookingList(rows){
  const first=rows.firstElementChild.getBoundingClientRect();
  const third=rows.children[2].getBoundingClientRect();
  if(third.height)rows.style.setProperty('--booking-height',Math.ceil(third.bottom-first.top)+'px');
}
const bookingObserver=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
  for(const rows of new Set(entries.map(e=>e.target.parentElement))){
    if(rows?.isConnected)fitBookingList(rows);
  }
}):null;

// Rendering replaces every day. Keep each list's position by day, even after reordering.
function updateListFade(rows){
  rows.classList.toggle('more-below',rows.clientHeight>0&&rows.scrollTop+rows.clientHeight<rows.scrollHeight-1);
}
const listObserver=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
  for(const entry of entries)updateListFade(entry.target);
}):null;
function renderDayList(html){
  const list=document.getElementById('dayList');
  const positions=new Map();
  const listKey=rows=>rows.id||'expenses-'+rows.dataset.expenseDay;
  for(const rows of list.querySelectorAll('.expense-list,.booking-list')){
    if(rows.clientHeight)positions.set(listKey(rows),{
      top:rows.scrollTop,count:rows.childElementCount,
      atEnd:rows.scrollTop+rows.clientHeight>=rows.scrollHeight-1
    });
  }
  listObserver?.disconnect();
  bookingObserver?.disconnect();
  expenseNameObserver?.disconnect();
  list.innerHTML=html;
  if(expenseNameObserver){
    for(const name of list.querySelectorAll('.expense-row .name'))expenseNameObserver.observe(name);
  }
  for(const rows of list.querySelectorAll('.expense-scroll,.booking-scroll')){
    if(rows.classList.contains('booking-scroll')){
      fitBookingList(rows);
      for(let i=0;i<3;i++)bookingObserver?.observe(rows.children[i]);
    }
    if(listObserver)listObserver.observe(rows);
    rows.addEventListener('scroll',()=>updateListFade(rows),{passive:true});
    updateListFade(rows);
    const prior=positions.get(listKey(rows));
    if(prior)rows.scrollTop=prior.atEnd&&prior.count<rows.childElementCount?rows.scrollHeight:prior.top;
  }
}
