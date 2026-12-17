export default function ({parentElement, data, setTriggerValue}) {
  const root = parentElement.querySelector("#app");
  const $ = selector => root.querySelector(selector);
  const {page, busy, rows, hour, fetched, fresh, stations, failed} = data;
  const icon = path => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="${path}"/></svg>`;
  const logo = '<svg viewBox="0 0 40 40"><rect width="40" height="40" rx="12" fill="#006d60"/><path d="M8 15h12a3 3 0 1 0-3-3M7 21h21a3 3 0 1 0-3-3M10 27h10a3 3 0 1 1-3 3" fill="none" stroke="white" stroke-width="2.6" stroke-linecap="round"/></svg>';
  const control = label => `<button data-action="${label}" class="${page===label?'active':''}" aria-pressed="${page===label}">${label}</button>`;
  root.innerHTML = `<header><div class="brand">${logo}AirSight</div>
    <nav>${['Overview','Stations','Research'].map(control).join('')}</nav>
    <button class="refresh" data-action="Refresh" ${busy?'disabled':''}>${icon('M20 11a8 8 0 1 0-2 6M20 5v6h-6')}${busy?'Updating…':'Refresh'}</button></header><section></section>`;
  root.onclick = e => {
    const action = e.target.closest('button')?.dataset.action;
    if (action && action !== page) setTriggerValue('action',action);
  };
  if(page!=='Overview') return;
  const levels = [
    [50,'Good','#309464'],[100,'Moderate','#d8a51d'],[150,'Unhealthy for sensitive groups','#db7328'],
    [200,'Unhealthy','#c13d40'],[300,'Very unhealthy','#813f8e'],[500,'Hazardous','#762438']
  ];
  const band = n => Math.min(5,levels.filter(([limit])=>n>limit).length);
  const rounded = n => Number.isFinite(n)? Math.round(n):'—';
  const now = rows.find(r=>r.timestamp.startsWith(hour)) || {};
  const aqi = rounded(now.us_aqi);
  const index = band(aqi);
  const [end,label,color] = levels[index];
  const start = levels[index-1]?.[0] || 0;
  const pct = 100*(index+Math.min(1,(aqi-start)/(end-start)))/6;
  const particle = (title,n) => `<span>${title} &nbsp;<b>${Number.isFinite(n)?n.toFixed(1):'—'}</b> µg/m³</span>`;
  const options = (group,items) => `<div class="switch">${items.map((v,i)=>`<button data-${group}="${i}">${v}</button>`).join('')}</div>`;
  $('section').innerHTML = `<div class="hero">
    <div class="art">${data.skyline}</div>
    <div class="location">${icon('M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0')}New Delhi, India</div>
    <small>${fetched?(fresh?'Fetched':'Stale · fetched')+' '+fetched+' IST':busy?'Fetching forecast…':'No verified refresh time'}${failed.includes('forecast')?' · Refresh failed':''}</small>
    <div class="big"><strong>${aqi}</strong><div>
      ${Number.isFinite(aqi)?`<span class="badge" style="--badge:${color};--ink:${index===1?'#28200d':'white'}">${label}</span>`:'AQI unavailable'}
      <small>US AQI · Modelled · ${hour.slice(-2)}:00 IST</small></div></div>
    <div class="track">${Number.isFinite(aqi)?`<i style="left:${pct}%"></i>`:''}</div>
    <div class="scale"><span>0</span><span>50</span><span>100</span><span>150</span><span>200</span><span>300</span><span>500+</span></div>
    <div class="particles">${particle('PM2.5',now.pm25_forecast)}${particle('PM10',now.pm10_forecast)}</div>
    </div>
    <div class="grid">
      <article><div class="row"><h2>Hourly forecast</h2>${options('metric',['US AQI','PM2.5','PM10'])}</div>
        <div class="row"><div class="legend"></div>${options('period',['24h','48h','5d'])}</div>
        <div class="chart"></div><div class="note"></div></article>
      <article><h2>Daily outlook</h2><p class="muted"></p><div class="days"></div></article>
    </div>
    <div class="source muted"><span>CPCB · ${stations?stations+' recent stations':'No recent stations'}${failed.includes('stations')?' · Refresh failed':''}</span>
    <button data-action="Stations">Explore stations →</button></div>`;
  const keys = ['us_aqi','pm25_forecast','pm10_forecast'];
  let metric = root.metric ?? (rows.some(r=>Number.isFinite(r.us_aqi))?0:1);
  let period = root.period ?? 0;
  const day = t => new Date(t).toLocaleDateString('en-GB',{weekday:'short', day:'numeric', month:'short'});
  const time = t => t.slice(11,16);
  const localHour = t => Date.parse(t.slice(0,13)+':00:00+05:30')/3600000;
  function draw(){
    root.metric = metric;
    root.period = period;
    for(const [group,choice] of [['metric',metric],['period',period]]){
      root.querySelectorAll('[data-'+group+']').forEach(btn=>{
        const i = +btn.dataset[group];
        btn.classList.toggle('active',choice===i);
        btn.setAttribute('aria-pressed',choice===i);
        btn.onclick = ()=>{if(group==='metric')metric=i;else period=i;draw()};
      });
    }
    const unit = ['US AQI','PM2.5 · µg/m³','PM10 · µg/m³'][metric];
    const all = rows.filter(r=>Number.isFinite(r[keys[metric]])).map(r=>({
      t:r.timestamp, h:localHour(r.timestamp)-localHour(hour), v:r[keys[metric]]
    }));
    const horizon = [24,48,120][period];
    const points = all.filter(p=>p.h>=0 && p.h<horizon);
    const chart = $('.chart');
    const days = new Map();
    all.forEach(p=>{
      const d = day(p.t);
      if(!days.has(d)) days.set(d,[]);
      days.get(d).push(p.v);
    });
    const min = Math.min(...all.map(p=>p.v)), max = Math.max(...all.map(p=>p.v));
    $('.grid p').textContent = unit+' · Low to high · Available hours';
    $('.days').innerHTML = [...days].map(([d,vs])=>{
      const low = Math.min(...vs), high = Math.max(...vs);
      const paint = metric?'#138577':levels[band(Math.round(high))][2];
      return `<div class="day"><span>${d===day(hour+':00')?'Today':d}</span><b>${rounded(low)}</b>
        <div class="range"><i style="background:${paint};left:${94*(low-min)/(max-min||1)}%;width:${6+94*(high-low)/(max-min||1)}%"></i></div><b>${rounded(high)}</b></div>`;
    }).join('') || 'No forecast available';
    if(!points.length){
      chart.innerHTML='';
      $('.legend').textContent=unit;
      $('.note').textContent=busy?'Loading forecast…':'No values for this period. Refresh or choose another pollutant.';
      return;
    }
    const lowest = points.reduce((a,b)=>b.v<a.v?b:a);
    $('.note').textContent = `Lowest forecast · ${day(lowest.t)}, ${time(lowest.t)} · ${rounded(lowest.v)} ${metric?'µg/m³':'US AQI'}`;
    const w = Math.max(220,chart.clientWidth), left=34, right=w-18, base=174;
    const top = Math.max(...points.map(p=>p.v));
    const step = Math.max(1,Math.ceil((top-lowest.v)/20))*5;
    const floor = Math.max(0,Math.floor(lowest.v/step)*step-step);
    const x = p => left+(right-left)*p.h/Math.max(1,points.at(-1).h);
    const y = p => base-(p.v-floor)*160/(step*6);
    let grid='', line='', area='';
    for(let i=0;i<=6;i+=2){
      const yy=base-i*160/6;
      grid+=`<path d="M${left} ${yy}H${right}" stroke="#e2eae7" stroke-dasharray="4 4"/><text x="0" y="${yy+4}">${floor+i*step}</text>`;
    }
    let last=-100;
    points.forEach((p,i)=>{
      const move = !i || points[i-1].h+1!==p.h;
      line+=(move?'M':'L')+x(p)+' '+y(p);
      area+=(move?'M'+x(p)+' '+base:'')+'L'+x(p)+' '+y(p);
      if(points[i+1]?.h!==p.h+1)area+='L'+x(p)+' '+base+'Z';
      if(x(p)-last>(w<400?66:88)){
        grid+=`<text x="${x(p)}" y="197" text-anchor="middle">${horizon===120?day(p.t).split(',')[0]+' '+time(p.t).slice(0,2)+'h':time(p.t)}</text>`;
        last=x(p);
      }
    });
    chart.innerHTML = `<svg viewBox="0 0 ${w} 206" aria-hidden="true" fill="#627575" font-size="11">
      <defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#35b898" stop-opacity=".32"/><stop offset="1" stop-color="#35b898" stop-opacity=".02"/></linearGradient></defs>
      ${grid}<path d="${area}" fill="url(#fill)"/><path d="${line}" fill="none" stroke="#00786b" stroke-width="3" stroke-linejoin="round"/>
      ${points.map(p=>`<circle cx="${x(p)}" cy="${y(p)}" r="1.6" fill="#00786b"/>`).join('')}
      <g id="cursor"></g></svg><input type="range" min="0" max="${points.length-1}" value="0" aria-label="Explore hourly forecast">`;
    const slider = $('input');
    function select(i){
      const p=points[i];
      slider.value=i;
      $('#cursor').innerHTML=`<path d="M${x(p)} 12V174" stroke="#008679" stroke-dasharray="4 3"/><circle cx="${x(p)}" cy="${y(p)}" r="6" fill="#00786b" stroke="white" stroke-width="2"/>`;
      $('.legend').textContent=`${day(p.t)} · ${time(p.t)} · ${rounded(p.v)} ${unit}`;
      slider.setAttribute('aria-valuetext',$('.legend').textContent);
    }
    slider.oninput=()=>select(+slider.value);
    slider.onpointermove=e=>{
      const position=e.clientX-chart.getBoundingClientRect().left;
      select(points.reduce((best,p,i)=>Math.abs(x(p)-position)<Math.abs(x(points[best])-position)?i:best,0));
    };
    select(0);
  }
  draw();
  let width = $('.chart').clientWidth;
  const observer = new ResizeObserver(()=>{
    if($('.chart') && width!==$('.chart').clientWidth){width=$('.chart').clientWidth;draw()}
  });
  observer.observe($('.chart'));
  return ()=>observer.disconnect();
}
