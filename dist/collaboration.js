// Invitation links grant entry only. Each browser receives its own editing credential.
function setupSharing(){
  const dialog=$('#shareDialog'),form=$('#joinCollabForm'),ownerPanel=$('#ownerCollabPanel');
  const nameInput=$('#memberName');
  let inviteUrl='',members=[],managing=false,joining=false;
  const owner=()=>!!sharedTripId&&shareOwner?.id===sharedTripId;
  function takeInvite(){
    if(!sharedTripId||!location.hash.startsWith('#invite='))return '';
    const value=new URLSearchParams(location.hash.slice(1)).get('invite')||'';
    history.replaceState(null,'',location.pathname+location.search);
    return value;
  }
  let invite=takeInvite(),promptPending=!!invite;
  function note(message='',error=false){
    const el=$('#accessMessage');
    el.textContent=message;
    el.hidden=!message;
    el.classList.toggle('error',error);
  }
  function showRole(){
    const invited=!!invite&&readonlyMode;
    $('.share-dialog').classList.toggle('invited',invited);
    $('#shareTitle').textContent=invited?'加入共同编辑':'分享与协作';
    $('#shareLinkRow').hidden=!sharedTripId||invited;
    ownerPanel.hidden=!owner()||offlineView;
    form.hidden=!invited||offlineView;
    $('#joinHeading').textContent=state.trip.title||'旅行计划';
    $('#currentMember').hidden=!member;
    $('#currentMember').textContent=member?member.name+' · 可编辑':'';
  }
  function drawMembers(){
    $('#memberCount').textContent=`${members.length+1} 人`;
    const row=(name,detail,action)=>`<div class="access-row">
      <span class="member-avatar" aria-hidden="true">${detail?esc([...name][0]):icon('person')}</span>
      <span class="member-info"><span title="${esc(name)}">${esc(name)}</span>${detail?`<small>${esc(detail)}</small>`:''}</span>${action}</div>`;
    $('#memberList').innerHTML=row('当前设备','','<span class="member-role">创建者</span>')+
      members.map(m=>row(m.name,'可编辑 · '+new Date(m.joinedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})+' 加入',
        `<button class="access-action member-remove" type="button" data-remove-member="${esc(m.id)}" aria-label="移除 ${esc(m.name)}">移除</button>`)).join('');
  }
  async function manage(action='members',memberId){
    if(managing||!owner()||offlineView)return;
    managing=true;
    $('#copyFallback').hidden=true;
    note(action==='members'?'正在加载协作信息…':'正在更新…');
    ownerPanel.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{
      const result=await shareRequest('PATCH',{action,memberId,id:sharedTripId,token:shareOwner.token});
      inviteUrl=shareUrl(sharedTripId)+'#invite='+result.invite;
      members=result.members;
      drawMembers();
      note(action==='reset'?'邀请已重置，已加入成员不受影响。':action==='remove'?'已移除成员，邀请链接已更新。':'');
    }catch(error){
      inviteUrl='';
      note(error.message+' 请刷新成员列表。',true);
    }finally{
      managing=false;
      ownerPanel.querySelectorAll('button').forEach(b=>b.disabled=!inviteUrl&&b.id!=='refreshMembers');
    }
  }
  async function openShare(){
    if(!dialog.open)dialog.showModal();
    showRole();
    note();
    $('#copyFallback').hidden=true;
    if(offlineView||!navigator.onLine){note('联网后可管理邀请或加入编辑。');return}
    if(location.protocol==='file:'){note('请在网站中打开后分享。');return}
    if(!sharedTripId){
      if(shareCreating)return;
      shareCreating=true;$('#shareButton').disabled=true;
      try{
        note('正在生成分享链接…');
        const snapshot=JSON.stringify(state);
        const result=await shareRequest('POST',{trip:JSON.parse(snapshot)});
        const credentials={id:result.id,token:result.token};
        localStorage.setItem(SHARE_KEY,JSON.stringify(credentials));
        shareOwner=credentials;
        sharedTripId=result.id;remoteRevision=result.revision;
        cacheCloudTrip(sharedTripId,JSON.parse(snapshot),remoteRevision);
        const url=new URL(location.href);url.searchParams.set('trip',sharedTripId);history.replaceState(null,'',url);
        showRole();
        if(JSON.stringify(state)!==snapshot)scheduleRemoteSave();
        else shareStatus('已同步到云端');
      }catch(error){note('生成链接失败。'+error.message,true);return}
      finally{shareCreating=false;$('#shareButton').disabled=false}
    }
    if(owner())await manage();
  }
  function promptInvite(){
    if(dialog.open){
      showRole();
      if(!offlineView&&!managing)note();
      if(owner()&&!inviteUrl&&!offlineView)manage();
    }
    if(!invite||offlineView||!navigator.onLine)return;
    if(!readonlyMode){invite='';return}
    if(promptPending){
      promptPending=false;
      openShare();
    }
  }
  window.addEventListener('hashchange',()=>{
    if(!location.hash.startsWith('#invite='))return;
    invite=takeInvite();
    promptPending=!!invite;
    if(!$('main').hidden)promptInvite();
  });
  async function copy(text,message){
    if(!text)return;
    const fallback=$('#copyFallback');
    fallback.hidden=true;
    try{await navigator.clipboard.writeText(text);note('');flash(message)}
    catch{
      fallback.hidden=false;fallback.value=text;fallback.focus();fallback.select();
      note('请手动复制已选中的内容。');
    }
  }
  window.addEventListener('offline',()=>{
    if(!dialog.open)return;
    ownerPanel.hidden=true;
    form.hidden=true;
    note('联网后可管理邀请或加入编辑。');
  });
  window.addEventListener('online',()=>{
    if(dialog.open&&sharedTripId)openShare();
  });
  $('#shareButton').onclick=openShare;
  $('#closeShare').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    $('#copyFallback').value='';
    note();
  });
  $('#copyShareLink').onclick=()=>copy(shareUrl(sharedTripId),'已复制只读链接。');
  $('#copyInvite').onclick=()=>copy(inviteUrl,'已复制邀请链接，持有链接的人可加入编辑。');
  $('#refreshMembers').onclick=()=>manage();
  $('#resetInvite').onclick=async()=>{
    if(await confirmAction({title:'重置邀请？',detail:'旧邀请链接将失效，已加入的成员仍可编辑。',action:'重置',symbol:'refresh'}))manage('reset');
  };
  $('#memberList').onclick=async event=>{
    const id=event.target.closest('[data-remove-member]')?.dataset.removeMember;
    const person=members.find(m=>m.id===id);
    if(person&&await confirmAction({title:'移除协作成员？',subject:person.name,detail:'对方仍可查看。邀请链接会同时更新，其他成员不受影响。',action:'移除',symbol:'person'}))manage('remove',id);
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(joining||!sharedTripId||!readonlyMode||offlineView)return;
    if(!invite)return;
    const name=nameInput.value.trim();
    if(!name){note('请填写昵称。',true);return}
    const button=form.querySelector('button');
    joining=true;button.disabled=true;
    try{
      note('正在加入…');
      const result=await shareRequest('PATCH',{action:'join',id:sharedTripId,invite,name});
      const credentials={memberToken:result.memberToken,name:result.name};
      let persisted=true;
      try{localStorage.setItem(memberKey(),JSON.stringify(credentials))}catch{persisted=false}
      member=credentials;
      invite='';readonlyMode=false;syncAccessState();
      dialog.close();form.reset();
      await loadSharedTrip();
      if(!readonlyMode)flash(persisted?'已加入共同编辑':'浏览器无法保存权限，仅本次打开可编辑。');
    }catch(error){
      if(error.status===403){invite='';showRole()}
      note(error.message,true);
    }finally{joining=false;button.disabled=false}
  };
  return {showRole,promptInvite};
}
