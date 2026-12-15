// Forecasts belong to the browser, never to the editable/shared trip.
window.tripWeather = (() => {
  const cacheKey = 'travel-plan-forecast-v1';
  const hour = 3600000;
  const nzDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Pacific/Auckland'});
  const nzTime = new Intl.DateTimeFormat('zh-CN', {
    timeZone:'Pacific/Auckland', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  });
  const pending = new Set();
  const failures = new Map();
  let cache = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    cache = new Map(saved.filter(([,v]) => v?.savedAt > Date.now()-16*24*hour && v.days));
  } catch {}

  function pointKey({lat,lng}) {
    if (lat==null || lng==null || lat==='' || lng==='') return '';
    lat = Number(lat);
    lng = Number(lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) return '';
    return lat.toFixed(3)+','+lng.toFixed(3);
  }

  function dateRange(now) {
    const today = nzDate.format(now);
    const end = new Date(today+'T00:00:00Z');
    end.setUTCDate(end.getUTCDate()+15);
    return [today,end.toISOString().slice(0,10)];
  }

  function readDays(daily) {
    const days = {};
    if (!Array.isArray(daily?.time)) return days;
    const value = (series,i) => Number.isFinite(series?.[i]) ? Math.round(series[i]) : null;
    daily.time.forEach((date,i) => {
      const low = value(daily.temperature_2m_min,i), high = value(daily.temperature_2m_max,i);
      if (low===null || high===null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      days[date] = {low,high,code:value(daily.weather_code,i),
        rain:value(daily.precipitation_probability_max,i),wind:value(daily.wind_speed_10m_max,i)};
    });
    return days;
  }

  async function request(keys) {
    keys.forEach(key => pending.add(key));
    const points = keys.map(key => key.split(','));
    const query = new URLSearchParams({
      latitude:points.map(p=>p[0]).join(','), longitude:points.map(p=>p[1]).join(','),
      timezone:'auto',forecast_days:16,
      daily:'weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max,wind_speed_10m_max'
    });
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),10000);
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?'+query,
        {signal:controller.signal,referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store'});
      if (!response.ok) throw new Error('Weather unavailable');
      const result = await response.json();
      const rows = Array.isArray(result) ? result : [result];
      if (rows.length!==keys.length) throw new Error('Incomplete forecast');
      keys.forEach((key,i) => {
        const days = readDays(rows[i]?.daily);
        if (!Object.keys(days).length) return;
        cache.delete(key);
        cache.set(key,{days,savedAt:Date.now()});
        failures.delete(key);
      });
      try { localStorage.setItem(cacheKey, JSON.stringify([...cache].slice(-100))) } catch {}
    } catch {
      // Keep the last valid forecast when a request times out or the device goes offline.
    } finally {
      clearTimeout(timeout);
      keys.forEach(key => {
        pending.delete(key);
        if (!fresh(cache.get(key))) failures.set(key,Date.now());
      });
      paint();
    }
  }

  const labels = {0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'冻雾',51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',
    56:'冻毛毛雨',57:'冻毛毛雨',61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'冻雨',71:'小雪',73:'中雪',75:'大雪',
    77:'雪粒',80:'阵雨',81:'阵雨',82:'强阵雨',85:'阵雪',86:'阵雪',95:'雷暴',96:'雷暴伴冰雹',97:'强雷暴',99:'雷暴伴冰雹'};
  function symbol(code) {
    const name = code===0 ? 'sun' : [1,2].includes(code) ? 'partly' : [45,48].includes(code) ? 'fog' :
      code>=95 ? 'storm' : [71,73,75,77,85,86].includes(code) ? 'snow' : code>=51 ? 'rain' : 'cloud';
    return icon('wx-'+name);
  }
  const fresh = entry => entry && Date.now()-entry.savedAt < hour;
  const temp = f => esc(f.low)+'–'+esc(f.high)+'°C';
  const rain = f => f.rain==null ? '' : `<span class="wx-rain" title="最高降水概率">${icon('wx-drop')}${esc(f.rain)}%</span>`;
  function card({name,forecast:f}) {
    return `<div class="wx-card"><strong>${esc(name)}</strong>
      ${f ? `<div class="wx-sky">${symbol(f.code)}${esc(labels[f.code]||'')}<b>${temp(f)}</b></div>
      <div class="wx-stats">${rain(f)}${f.wind==null?'':`<span title="最大风速">${icon('wx-wind')}${esc(f.wind)} km/h</span>`}</div>`
        : '<span class="wx-missing">暂无预报</span>'}</div>`;
  }

  let groups = [];
  function paint() {
    let visible = false;
    for (const {date,route,stops,summary,detail} of groups) {
      const items = stops.map(({name,key}) => {
        const entry = cache.get(key);
        return {name,forecast:entry?.days[date],savedAt:entry?.savedAt};
      });
      const loading = stops.some(p=>pending.has(p.key));
      const available = items.filter(p=>p.forecast);
      const last = items[items.length-1];
      const offline = !navigator.onLine;
      const stale = offline || available.some(p=>!fresh(p));
      const condition = labels[last.forecast?.code] || '';
      const showName = !String(route||'').trim().endsWith(last.name);
      summary.innerHTML = last.forecast ? `${showName?`<span class="wx-end">${esc(last.name)}</span>`:''}
        <span class="wx-temp" title="${esc(condition)}">${symbol(last.forecast.code)}${showName?'':esc(condition)} ${temp(last.forecast)}</span>
        ${rain(last.forecast)}${stale?'<span class="wx-tag">缓存</span>':''}` : '';
      if (!available.length) {
        detail.innerHTML = `<div class="wx-note">${loading?'正在获取天气…':offline?'离线 · 暂无天气缓存':'天气暂不可用'}</div>`;
        continue;
      }
      visible = true;
      const savedAt = Math.min(...available.map(p=>p.savedAt));
      const status = offline?'离线缓存':stale?'上次获取':'更新';
      const content = `<div class="wx-track" aria-label="各地点天气" role="group" tabindex="0">${items.map(card).join('')}</div>
        <div class="wx-note">${status} · ${nzTime.format(savedAt)} 新西兰时间</div>`;
      if (detail._weatherContent!==content || !detail.firstElementChild?.classList.contains('wx-track')) {
        detail._weatherContent = content;
        const left = detail.firstElementChild?.scrollLeft || 0;
        detail.innerHTML = content;
        detail.firstElementChild.scrollLeft = left;
      }
    }
    document.getElementById('weatherCredit').hidden = !visible;
  }

  function render(days,places) {
    const [today,end] = dateRange(Date.now());
    const needed = new Set();
    groups = [];
    for (const day of days) {
      const root = document.getElementById('day-'+day.id);
      if (!root) continue;
      const summary = root.querySelector('.wx-summary'), detail = root.querySelector('.wx-detail');
      const stops = day.date>=today && day.date<=end ? places.filter(p=>p.dayId===day.id)
        .map(p=>({name:p.name,key:pointKey(p)})).filter(p=>p.key) : [];
      if (!stops.length) {
        summary.replaceChildren();
        detail.replaceChildren();
        continue;
      }
      groups.push({date:day.date,route:day.route,stops,summary,detail});
      for (const {key} of stops) {
        const entry = cache.get(key);
        const justFailed = Date.now()-(failures.get(key)||0)<60000;
        const newDay = entry && nzDate.format(entry.savedAt)!==today;
        if (navigator.onLine && !pending.has(key) && !justFailed && (!fresh(entry) || newDay)) needed.add(key);
      }
    }
    const keys = [...needed];
    for (let i=0;i<keys.length;i+=10) request(keys.slice(i,i+10));
    paint();
  }
  window.addEventListener('online',()=>failures.clear());
  return {render};
})();
