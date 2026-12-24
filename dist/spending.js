function totals(list){
  const sums={NZD:0,CNY:0};
  for(const {currency,cents} of list){
    if((currency==='NZD'||currency==='CNY')&&Number.isSafeInteger(cents))sums[currency]+=cents;
  }
  return sums;
}

// One quote in CNY per NZD. Sum the original cents first and round the conversion once.
function spendingCents(sums,currency,rate){
  const foreign=currency==='CNY'?sums.NZD:sums.CNY;
  if(!foreign)return sums[currency];
  if(!validRate(rate))return null;
  const unit=1000000n,quote=BigInt(Math.round(rate*Number(unit)));
  const [numerator,denominator]=currency==='CNY'?[quote,unit]:[unit,quote];
  return sums[currency]+Number((BigInt(foreign)*numerator+denominator/2n)/denominator);
}
function validRate(rate){
  return Number.isFinite(rate)&&rate>=0.000001&&rate<10000;
}
function manualQuote(text){
  const input=text.trim().normalize('NFKC').replace(/[,。]/g,'.');
  return /^\d+(?:\.\d{1,6})?$/.test(input)&&validRate(Number(input))?Number(input):null;
}
function validQuote(q){
  return q?.base==='NZD'&&q.quote==='CNY'&&validRate(q.rate)&&/^\d{4}-\d{2}-\d{2}$/.test(q.date);
}
function setupSpending(){
  const preferenceKey='travel-plan-spending-v1',cacheKey='travel-plan-ecb-nzd-cny-v1';
  const dialog=$('#spendingDialog'),input=$('#manualRate'),options=dialog.querySelectorAll('[data-currency]');
  const read=key=>{try{return JSON.parse(localStorage.getItem(key))}catch{return null}};
  const saved=read(preferenceKey),stored=read(cacheKey);
  let currency=saved?.currency==='NZD'?'NZD':'CNY';
  let manual=validRate(saved?.rate)?saved.rate:null;
  let quote=validQuote(stored)?stored:null;
  let sums={CNY:0,NZD:0},loading=false,failed=false,lastAttempt=0;
  let selection,custom;
  function display(code,rate){
    if(!sums.CNY&&!sums.NZD)return '暂无消费';
    const cents=spendingCents(sums,code,rate);
    if(cents===null)return loading?'换算中…':'待设置汇率';
    const converted=code==='CNY'?sums.NZD:sums.CNY;
    return (converted?'≈':'')+money(cents,code);
  }
  function draw(){
    $('#spendingCode').textContent=currency;
    $('#totalSummary').textContent=display(currency,manual??quote?.rate);
    if(!dialog.open)return;
    for(const button of options)button.setAttribute('aria-pressed',String(button.dataset.currency===selection));
    const rate=custom?manualQuote(input.value):quote?.rate;
    $('#spendingPreview').textContent=display(selection,rate);
    $('#manualRateField').hidden=!custom;
    input.disabled=!custom;
    $('#toggleRate').textContent=custom?'自动获取':'手动设置';
    $('#rateLabel').textContent=custom?'手动汇率':quote?'1 NZD ≈ '+quote.rate+' CNY':loading?'正在获取汇率…':'暂无可用汇率';
    $('#rateSource').textContent=custom?'仅在此浏览器生效':quote?
      '欧洲央行 · '+quote.date+(!navigator.onLine||failed?' · 缓存':''):
      loading?'欧洲央行参考汇率':'可手动填写汇率';
  }
  async function refresh(force=false){
    if(loading||!navigator.onLine)return;
    const now=Date.now();
    if(quote&&now>=quote.checked&&now-quote.checked<6*3600000)return;
    if(!force&&now-lastAttempt<60000)return;
    lastAttempt=now;
    loading=true;
    draw();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7500);
    try{
      const response=await fetch('https://api.frankfurter.dev/v2/rates?base=NZD&quotes=CNY&providers=ECB',
        {signal:controller.signal,referrerPolicy:'no-referrer',credentials:'omit'});
      if(!response.ok)throw Error();
      const [row]=await response.json();
      if(!validQuote(row)||(quote&&row.date<quote.date))throw Error();
      quote={...row,checked:Date.now()};
      failed=false;
      try{localStorage.setItem(cacheKey,JSON.stringify(quote))}catch{}
    }catch{failed=true}
    finally{clearTimeout(timer);loading=false;draw()}
  }
  function update(next=sums,force=false){
    sums=next;
    if((!manual&&(currency==='CNY'?sums.NZD:sums.CNY))||(dialog.open&&!custom))refresh(force);
    draw();
  }
  $('#spendingButton').onclick=()=>{
    selection=currency;
    custom=manual!==null;
    input.value=manual??quote?.rate??'';
    clearFieldError(input);
    dialog.showModal();
    update(sums,true);
  };
  $('#closeSpending').onclick=$('#cancelSpending').onclick=()=>dialog.close();
  for(const button of options)button.onclick=()=>{selection=button.dataset.currency;draw()};
  input.oninput=()=>{clearFieldError(input);draw()};
  $('#toggleRate').onclick=()=>{
    custom=!custom;
    clearFieldError(input);
    if(custom&&!input.value&&quote)input.value=quote.rate;
    if(!custom)refresh(true);
    draw();
    if(custom)input.focus();
  };
  $('#spendingForm').onsubmit=event=>{
    event.preventDefault();
    const rate=custom?manualQuote(input.value):null;
    if(custom&&!rate)return fieldError('manualRate','请输入有效汇率，最多 6 位小数。');
    currency=selection;
    manual=rate;
    dialog.close();
    try{localStorage.setItem(preferenceKey,JSON.stringify({currency,rate}))}
    catch{flash('本次已切换，浏览器未保存设置')}
    update();
  };
  window.addEventListener('online',()=>update(sums,true));
  window.addEventListener('offline',draw);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()});
  setInterval(()=>{if(!document.hidden)update()},3600000);
  return {update};
}
