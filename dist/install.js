(()=>{
  const button=document.getElementById('install');
  const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  if(standalone){
    const dialog=document.getElementById('openPlan');
    const input=document.getElementById('planUrl');
    button.innerHTML='<svg><use href="#i-share"/></svg>';
    button.title='打开共享行程';
    button.setAttribute('aria-label',button.title);
    button.onclick=()=>dialog.showModal();
    document.getElementById('cancelPlan').onclick=()=>dialog.close();
    input.oninput=()=>input.setCustomValidity('');
    dialog.querySelector('form').onsubmit=event=>{
      event.preventDefault();
      const url=new URL(input.value);
      const id=url.searchParams.get('trip');
      if(url.origin!==location.origin||!SHARE_ID_PATTERN.test(id||'')){
        input.setCustomValidity('请粘贴本站的行程分享链接。');
        input.reportValidity();return;
      }
      dialog.close();
      location.assign('./?trip='+id+(url.hash.startsWith('#invite=')?url.hash:''));
    };
  }
  if(standalone&&!location.search){
    try{
      const id=localStorage.getItem('travel-plan-launch');
      if(id&&/^(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16}|[a-f0-9]{32})$/.test(id)){
        history.replaceState(null,'','?trip='+id+location.hash);
      }
    }catch{}
  }
  if(standalone)return;
  let prompt=null;
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    prompt=event;
  });
  window.addEventListener('appinstalled',()=>{button.hidden=true;prompt=null});
  button.onclick=async()=>{
    if(prompt){
      const current=prompt;
      prompt=null;
      await current.prompt();
      return;
    }
    const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    document.getElementById('installSteps').textContent=ios?
      '在 Safari 中点「共享」，选择「添加到主屏幕」，打开「作为网页 App 打开」后点「添加」。':
      '打开浏览器菜单，选择「安装 Travel Plan」或「添加到主屏幕」。如果没有安装选项，可以用 Chrome 或 Edge 打开。';
    document.getElementById('installHelp').showModal();
  };
})();
