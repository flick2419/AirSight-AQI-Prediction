export default function ({parentElement, data, setTriggerValue}) {
  const root = parentElement.querySelector("#app");
  const $ = selector => root.querySelector(selector);
  const {page, busy, rows, hour, fetched, fresh, stations} = data;
  const failed = Array.isArray(data.failed) ? data.failed : [];
  const icon = path => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="${path}"/></svg>`;
  const logo = '<svg aria-hidden="true" viewBox="0 0 40 40"><rect width="40" height="40" rx="12" fill="#006d60"/><path d="M8 15h12a3 3 0 1 0-3-3M7 21h21a3 3 0 1 0-3-3M10 27h10a3 3 0 1 1-3 3" fill="none" stroke="white" stroke-width="2.6" stroke-linecap="round"/></svg>';
  const control = label => `<button data-action="${label}" class="${page===label?'active':''}" ${page===label?'aria-current="page"':''}>${label}</button>`;
  // Restore focus after Streamlit replaces the component following a navigation action.
  const pending = root.pendingAction;
  root.innerHTML = `<header><div class="brand" role="heading" aria-level="1">${logo}AirSight</div>
    <nav aria-label="Dashboard">${['Overview','Stations','Research'].map(control).join('')}</nav>
    <button class="refresh" data-action="Refresh" aria-live="polite" ${busy?'disabled':''}>${icon('M20 11a8 8 0 1 0-2 6M20 5v6h-6')}${busy?'Updating…':'Refresh'}</button></header><section></section>`;
  root.onclick = e => {
    const action = e.target.closest('button')?.dataset.action;
    if (!action || action === page) return;
    root.pendingAction = action;
    setTriggerValue('action',action);
  };
  if (pending === page || (pending === 'Refresh' && !busy)) {
    root.pendingAction = null;
    if (!document.hasFocus() || document.activeElement === document.body || root.matches(':focus-within')) {
      $(pending === page ? 'nav .active' : '.refresh')?.focus({preventScroll:true});
    }
  }
  if(page!=='Overview') return;

  // Naive timestamps are IST wall-clock values. Use UTC math throughout to avoid
  // the viewer's timezone and daylight-saving transitions changing the labels.
  const hourMs = 3600000;
  const epoch = t => Date.parse(t.slice(0,13)+':00:00Z');
  const origin = epoch(hour);
  const at = h => new Date(origin + h * hourMs);
  const dateFmt = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
  const day = h => dateFmt.format(at(h));
  const time = h => at(h).toISOString().slice(11,16);
  const dateKey = h => at(h).toISOString().slice(0,10);
  const maxHours = 120 - at(0).getUTCHours();
  const byHour = new Map(rows.map(row => [(epoch(row.timestamp)-origin)/hourMs, row]));
  const levels = [
    [50,'Good','#20794f'],[100,'Moderate','#d8a51d'],[150,'Unhealthy for sensitive groups','#b44d13'],
    [200,'Unhealthy','#b83639'],[300,'Very unhealthy','#813f8e'],[500,'Hazardous','#762438']
  ];
  const band = n => Math.min(5,levels.filter(([limit])=>n>limit).length);
  const now = byHour.get(0) || {};
  const aqi = Number.isFinite(now.us_aqi) ? Math.round(now.us_aqi) : null;
  const index = band(aqi);
  const [end,label,color] = levels[index];
  const start = levels[index-1]?.[0] || 0;
  const pct = 100*(index+Math.min(1,(aqi-start)/(end-start)))/6;
  const particle = (title,n) => `<span>${title} &nbsp;<b>${Number.isFinite(n)?n.toFixed(1):'—'}</b> µg/m³</span>`;
  const options = (group,items) => `<div class="switch" role="group" aria-label="${group==='metric'?'Forecast measure':'Forecast period'}">${items.map((v,i)=>`<button data-${group}="${i}">${v}</button>`).join('')}</div>`;
  $('section').innerHTML = `<div class="hero">
    <div class="art" aria-hidden="true">${data.skyline}</div>
    <div class="location">${icon('M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0')}New Delhi, India</div>
    <small class="freshness" role="status"></small>
    <div class="big"><strong>${aqi??'—'}</strong><div>
      ${aqi!==null?`<span class="badge" style="--badge:${color};--ink:${index===1?'#28200d':'white'}">${label}</span>`:'AQI unavailable'}
      <small>US AQI · Modelled · ${time(0)} IST</small></div></div>
    <div class="track" aria-hidden="true">${aqi!==null?`<i style="left:${pct}%"></i>`:''}</div>
    <div class="scale" aria-hidden="true"><span>0</span><span>50</span><span>100</span><span>150</span><span>200</span><span>300</span><span>500+</span></div>
    <div class="particles">${particle('PM2.5',now.pm25_forecast)}${particle('PM10',now.pm10_forecast)}</div>
    </div>
    <div class="grid">
      <article><div class="row"><h2>Hourly forecast</h2>${options('metric',['US AQI','PM2.5','PM10'])}</div>
        <div class="row"><div class="legend"></div>${options('period',['24h','48h','5d'])}</div>
        <div class="chart"></div><div class="coverage muted"></div><div class="note" role="status"></div></article>
      <article><h2>Daily outlook</h2><p class="muted"></p><div class="days" role="list"></div></article>
    </div>
    <div class="source muted"><span>CPCB · ${stations?stations+' recent station'+(stations===1?'':'s'):'No recent stations'}${failed.includes('stations')?' · Refresh failed':''}</span>
    <button data-action="Stations">Explore stations →</button></div>`;
  const source = fetched ? (fresh?'Fetched':'Stale · fetched')+' '+fetched+' IST'
                         : busy?'Fetching forecast…':'No verified refresh time';
  $('.freshness').textContent = source + (failed.includes('forecast')?' · Refresh failed':'');
  const keys = ['us_aqi','pm25_forecast','pm10_forecast'];
  const firstMetric = keys.findIndex(k => rows.some(r => Number.isFinite(r[k])));
  let metric = root.metric ?? Math.max(0,firstMetric);
  let period = root.period ?? 0;
  const chart = $('.chart');
  function draw(){
    const refocus = chart.matches(':focus-within');
    for(const [group,choice] of [['metric',metric],['period',period]]){
      root.querySelectorAll('[data-'+group+']').forEach(btn=>{
        const i = +btn.dataset[group];
        btn.classList.toggle('active',choice===i);
        btn.setAttribute('aria-pressed',choice===i);
        btn.onclick = ()=>{
          root[group] = i;
          if(group==='metric') metric=i;
          else period=i;
          draw();
        };
      });
    }
    const unit = ['US AQI','PM2.5 · µg/m³','PM10 · µg/m³'][metric];
    const format = n => Number.isFinite(n) ? n.toFixed(metric?1:0) : '—';
    // Preserve the time axis even when a source is missing a whole day or
    // several trailing samples. Missing values must never be plotted as zero.
    const slots = Array.from({length:maxHours},(_,h)=>({h,v:byHour.get(h)?.[keys[metric]]}));
    const available = p => Number.isFinite(p.v);
    const all = slots.filter(available);
    const horizon = [24,48,maxHours][period];
    const points = slots.slice(0,horizon).filter(available);
    const days = new Map();
    slots.forEach(p=>{
      const d = dateKey(p.h);
      if(!days.has(d)) days.set(d,[]);
      days.get(d).push(p);
    });
    const min = Math.min(...all.map(p=>p.v)), max = Math.max(...all.map(p=>p.v));
    $('.grid p').textContent = unit+' · Low to high · 5 calendar days';
    $('.days').innerHTML = all.length ? [...days.values()].map(entries=>{
      const vs = entries.filter(available).map(p=>p.v);
      const h = entries[0].h;
      const low = Math.min(...vs), high = Math.max(...vs);
      const paint = metric?'#138577':levels[band(Math.round(high))][2];
      const marker = vs.length ? `<i style="background:${paint};left:${94*(low-min)/(max-min||1)}%;width:${6+94*(high-low)/(max-min||1)}%"></i>` : '';
      return `<div class="day" role="listitem"><span>${h===0?'Today':day(h)}<small>${vs.length} of ${entries.length} h</small></span><b>${format(low)}</b>
        <div aria-hidden="true" class="range">${marker}</div><b>${format(high)}</b></div>`;
    }).join('') : 'No forecast available';
    $('.coverage').textContent = points.length ? `${points.length} of ${horizon} hours · IST${points.length<horizon?' · Gaps indicate missing data':''}` : '';
    if(!points.length){
      chart.innerHTML='';
      $('.legend').textContent=unit;
      $('.note').textContent=busy?'Loading forecast…':'No values for this period. Refresh or choose another measure.';
      return;
    }
    const lowest = points.reduce((a,b)=>b.v<a.v?b:a);
    $('.note').textContent = `Lowest forecast · ${day(lowest.h)}, ${time(lowest.h)} · ${format(lowest.v)} ${metric?'µg/m³':'US AQI'}`;
    const w = Math.max(170,chart.clientWidth), left=metric && Math.max(...points.map(p=>p.v))>=1000 ? 53:38, right=w-12, base=174;
    const top = Math.max(...points.map(p=>p.v));
    const precision = metric?10:1;
    const step = Math.max(1,Math.ceil((top-lowest.v)*precision/4));
    const floor = Math.max(0,Math.floor(lowest.v*precision/step)*step-step);
    const x = h => left+(right-left)*h/(horizon-1);
    const y = p => base-(p.v*precision-floor)*160/(step*6);
    let grid='', line='', area='';
    for(let i=0;i<=6;i+=2){
      const yy=base-i*160/6;
      grid+=`<path d="M${left} ${yy}H${right}" stroke="#e2eae7" stroke-dasharray="4 4"/><text x="0" y="${yy+4}">${(floor+i*step)/precision}</text>`;
    }
    const count = Math.max(2,Math.floor((right-left)/(period?82:55))+1);
    for(let i=0;i<count;i++){
      const h = Math.round(i*(horizon-1)/(count-1));
      const axisLabel = period ? day(h).slice(0,3)+' '+time(h).slice(0,2)+'h' : time(h);
      grid+=`<text x="${x(h)}" y="197" text-anchor="${i===count-1?'end':i===0?'start':'middle'}">${axisLabel}</text>`;
    }
    points.forEach((p,i)=>{
      const move = !i || points[i-1].h+1!==p.h;
      line+=(move?'M':'L')+x(p.h)+' '+y(p);
      area+=(move?'M'+x(p.h)+' '+base:'')+'L'+x(p.h)+' '+y(p);
      if(points[i+1]?.h!==p.h+1)area+='L'+x(p.h)+' '+base+'Z';
    });
    chart.innerHTML = `<svg viewBox="0 0 ${w} 206" aria-hidden="true" fill="#506866" font-size="11">
      <defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#35b898" stop-opacity=".32"/><stop offset="1" stop-color="#35b898" stop-opacity=".02"/></linearGradient></defs>
      ${grid}<path d="${area}" fill="url(#fill)"/><path d="${line}" fill="none" stroke="#00786b" stroke-width="3" stroke-linejoin="round"/>
      ${points.map(p=>`<circle cx="${x(p.h)}" cy="${y(p)}" r="1.6" fill="#00786b"/>`).join('')}
      <g id="cursor"></g></svg><input type="range" min="0" max="${horizon-1}" aria-label="Explore hourly forecast">`;
    const slider = $('.chart input');
    function select(h){
      const p=slots[h];
      slider.value=h;
      root.selectedTime = at(h).getTime();
      const marker = available(p) ? `<circle cx="${x(h)}" cy="${y(p)}" r="6" fill="#00786b" stroke="white" stroke-width="2"/>` : '';
      $('#cursor').innerHTML=`<path d="M${x(h)} 12V174" stroke="#008679" stroke-dasharray="4 3"/>${marker}`;
      const value = available(p) ? format(p.v)+' '+unit : 'No data';
      $('.legend').textContent=`${day(h)} · ${time(h)} · ${value}`;
      slider.setAttribute('aria-valuetext',$('.legend').textContent+' IST');
    }
    slider.oninput=()=>select(+slider.value);
    const inspect = e => {
      const rect = chart.getBoundingClientRect();
      const position = (e.clientX-rect.left)*w/rect.width;
      const h = Math.round((position-left)*(horizon-1)/(right-left));
      select(Math.max(0,Math.min(horizon-1,h)));
    };
    slider.onpointerdown = e => {
      if(!e.isPrimary || e.button!==0) return;
      e.preventDefault();
      slider.focus({preventScroll:true});
      slider.setPointerCapture(e.pointerId);
      inspect(e);
    };
    slider.onpointermove = e => {if(e.isPrimary)inspect(e)};
    const previous = (root.selectedTime-origin)/hourMs;
    select(previous>=0 && previous<horizon ? previous : points[0].h);
    if(refocus) slider.focus({preventScroll:true});
  }
  draw();
  let width = chart.clientWidth;
  const observer = new ResizeObserver(()=>{
    if(chart.isConnected && width!==chart.clientWidth){width=chart.clientWidth;draw()}
  });
  observer.observe(chart);
  return ()=>observer.disconnect();
}
