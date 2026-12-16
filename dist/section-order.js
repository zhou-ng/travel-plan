function setupSectionOrder(onChange) {
  const main = document.querySelector('main');
  const nav = document.querySelector('.topbar nav');
  const sections = [...main.querySelectorAll(':scope > .section')];
  const links = new Map([...nav.querySelectorAll('a')].map(a => [a.hash.slice(1),a]));
  const grip = '<svg aria-hidden="true"><use href="#i-grip"/></svg>';
  const label = section => section.querySelector('h2').textContent.trim();
  let order = sections.slice();
  let locked = false;
  const known = new Map(sections.map(s=>[s.id,s]));
  function apply(ids) {
    const saved = Array.isArray(ids) ? ids : [];
    // Ignore stale IDs and include new sections without persisting a remote render.
    const next = [...new Set([...saved.map(id=>known.get(id)).filter(Boolean),...sections])];
    if (next.every((section,i)=>section===order[i])) return;
    order = next;
    for (const section of order) {
      main.append(section);
      nav.append(links.get(section.id));
    }
  }

  const panel = document.createElement('dialog');
  panel.className = 'order-panel';
  panel.setAttribute('aria-label','调整栏目顺序');
  document.body.append(panel);
  const clamp = (n,min,max) => Math.max(min,Math.min(n,max));
  let drag = null;
  let blockClick = false;

  function move(section,to) {
    const from = order.indexOf(section);
    if (locked || from===to) return;
    const head = section.querySelector('.section-head');
    const before = head.getBoundingClientRect().top;
    order.splice(from,1);
    order.splice(to,0,section);
    const next = order[to+1];
    main.insertBefore(section,next || null);
    nav.insertBefore(links.get(section.id),next ? links.get(next.id) : null);
    nav.scrollLeft = 0;
    // Keep the moved heading in view even when it crosses the tall map or day list.
    const after = head.getBoundingClientRect().top;
    window.scrollBy({top:after-clamp(before,18,innerHeight-70),behavior:'instant'});
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      head.animate([{backgroundColor:'#dceee5',borderRadius:'10px'}, {backgroundColor:'transparent',borderRadius:'10px'}],650);
    }
    onChange(order.map(s=>s.id));
  }

  function showList(section,dragging) {
    panel.classList.toggle('is-dragging',dragging);
    panel.replaceChildren();
    if (!dragging) {
      const title = document.createElement('div');
      title.className = 'order-caption';
      title.textContent = '选择「'+label(section)+'」的新位置';
      const close = document.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label','取消排序');
      close.innerHTML = '<svg aria-hidden="true"><use href="#i-close"/></svg>';
      close.onclick = () => panel.close();
      title.append(close);
      panel.append(title);
    }
    const rows = order.map((item,index) => {
      const row = document.createElement(dragging?'div':'button');
      row.className = 'order-row';
      row.innerHTML = grip+'<span></span><b></b>';
      row.querySelector('span').textContent = label(item);
      row.querySelector('b').textContent = index+1;
      row.classList.toggle('is-current',item===section);
      if (!dragging) {
        row.type = 'button';
        row.setAttribute('aria-label','第 '+(index+1)+' 位，当前为'+label(item));
        row.onclick = () => {
          panel.close();
          move(section,index);
          section.querySelector('.section-grip').focus({preventScroll:true});
        };
      }
      panel.append(row);
      return row;
    });
    if (dragging) panel.show();
    else panel.showModal();
    return rows;
  }
  panel.addEventListener('click',e=>{
    if (e.target===panel) {
      const r = panel.getBoundingClientRect();
      if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) panel.close();
    }
  });

  function start() {
    const d = drag;
    try { d.target.setPointerCapture(d.id) } catch { finish(false);return }
    d.active = true;
    blockClick = true;
    document.documentElement.classList.add('ordering');
    d.rows = showList(d.section,true);
    const rect = panel.getBoundingClientRect();
    const active = d.rows[d.from].getBoundingClientRect();
    const top = clamp(d.y-(active.top-rect.top)-active.height/2,10,innerHeight-rect.height-10);
    panel.style.top = top+'px';
    panel.style.left = clamp(d.x-38,12,innerWidth-rect.width-12)+'px';
    d.step = active.height;
  }

  function track(e) {
    const d = drag;
    if (!d || d.id!==e.pointerId) return;
    if (!d.active) {
      if (Math.hypot(e.clientX-d.x,e.clientY-d.y)>9) {
        blockClick = true;
        finish(false);
      }
      return;
    }
    const offset = e.clientY-d.y;
    // When the list is clamped against a screen edge, use the travel available
    // in each direction. A slight movement must not jump across several rows.
    const slots = offset<0 ? d.from : order.length-1-d.from;
    const room = offset<0 ? d.y : innerHeight-d.y;
    const stride = Math.max(10,Math.min(d.step,(room-8)/Math.max(1,slots)));
    const index = Math.abs(offset)<6 ? d.from : clamp(d.from+offset/stride,0,order.length-1);
    d.to = Math.round(index);
    d.rows.forEach((row,i) => {
      const dest = i===d.from ? index : i<d.from && i>=d.to ? i+1 : i>d.from && i<=d.to ? i-1 : i;
      row.style.transform = 'translateY('+((dest-i)*d.step)+'px)';
      row.querySelector('b').textContent = Math.round(dest)+1;
    });
  }

  function finish(commit) {
    const d = drag;
    if (!d) return;
    drag = null;
    clearTimeout(d.timer);
    if (!d.active) return;
    if (d.target.hasPointerCapture(d.id)) d.target.releasePointerCapture(d.id);
    panel.close();
    panel.style.removeProperty('top');
    panel.style.removeProperty('left');
    document.documentElement.classList.remove('ordering');
    if (commit) move(d.section,d.to);
  }

  for (const section of sections) {
    const head = section.querySelector('.section-head');
    const handle = document.createElement('button');
    handle.className = 'section-grip';
    handle.type = 'button';
    handle.innerHTML = grip;
    handle.title = '长按拖动排序，或点击选择位置';
    handle.setAttribute('aria-label','调整'+label(section)+'的位置');
    handle.setAttribute('aria-haspopup','dialog');
    handle.onclick = () => { if (!locked) showList(section,false) };
    head.prepend(handle);
    for (const target of [handle,head.querySelector('h2')]) {
      target.addEventListener('pointerdown',e=>{
        if (locked || e.button!==0 || !e.isPrimary || panel.open) return;
        const from = order.indexOf(section);
        drag = {section,target,from,to:from,id:e.pointerId,x:e.clientX,y:e.clientY,timer:setTimeout(start,400)};
      });
      // Allow native scrolling until the hold is confirmed, including on iOS.
      target.addEventListener('touchmove',e=>{if (drag?.active && e.cancelable) e.preventDefault()},{passive:false});
      target.addEventListener('contextmenu',e=>{if (drag) e.preventDefault()});
    }
  }
  document.addEventListener('pointerdown',()=>{finish(false);blockClick=false},true);
  document.addEventListener('pointermove',track,true);
  document.addEventListener('pointerup',e=>{if (drag?.id===e.pointerId) finish(true)},true);
  document.addEventListener('pointercancel',e=>{if (drag?.id===e.pointerId) finish(false)},true);
  document.addEventListener('click',e=>{
    if (blockClick && e.detail>0) {e.preventDefault();e.stopImmediatePropagation();blockClick=false}
  },true);
  document.addEventListener('keydown',e=>{if (drag && e.key==='Escape') finish(false)});
  window.addEventListener('blur',()=>finish(false));
  window.addEventListener('resize',()=>finish(false));
  return {
    apply,
    busy: () => !!drag || panel.open,
    setLocked(value) {
      locked = value;
      if (locked) {
        finish(false);
        if (panel.open) panel.close();
      }
    }
  };
}
