'use strict';

// No session identifiers cross the widget boundary. Only the main process
// writes local, explicitly marked activity records when recording is on.
window.workdayUsage = (() => {
  const { document } = window;
  const panel = document.getElementById('homePanel');
  const total = document.getElementById('workdayTotal');
  const meta = document.getElementById('workdayMeta');
  const list = document.createElement('section');
  list.className = 'wd-projects';
  const quota = document.createElement('div'), ranking = document.createElement('div');
  quota.className = ranking.className = 'wd-overview';
  let order = ['quota','models','projects','activity','trend'], hidden = [], interval = 15000;
  const metrics = window.workdayMetrics;
  let live = null, prior = {days:[],quota:null}, pending = false, historyRead = 0;
  const number = new Intl.NumberFormat('en-US');
  const fmt = n => number.format(n);
  const date = key => key.slice(5).replace('-', '/');
  const closed = new Set();
  let selected = '', signature = '', busy = false, day = '', stale = true, lastRead = 0;
  let todayMeta = '';
  let rangeView = null;

  function el(tag, cls, text) {
    const item = document.createElement(tag);
    item.className = cls;
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function svg(tag, attrs) {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, value);
    return item;
  }
  function glyph(kind) {
    const paths = {
      chat: 'M5 4h14q2 0 2 2v9q0 2-2 2H10l-5 4v-4q-2 0-2-2V6q0-2 2-2Z',
      chevron: 'm6 9 6 6 6-6'
    };
    const icon = svg('svg', {viewBox:'0 0 24 24', 'aria-hidden':'true', class:'wd-'+kind});
    icon.append(svg('path', {d:paths[kind]}));
    return icon;
  }
  function setFoldLabel() {
    const toggle = list.querySelector('.wd-fold');
    if (toggle) toggle.textContent = list.querySelector('details[open]') ? '全部收起' : '全部展开';
  }
  function row(project, daily) {
    const item = el('details','wd-group');
    item.open = !closed.has(project.name);
    const summary = el('summary','wd-line');
    const name = el('span','wd-name',project.name);
    const percent = daily ? project.total / daily * 100 : 0;
    const share = el('span','wd-share',percent > 0 && percent < .5 ? '<1%' : Math.round(percent)+'%');
    share.setAttribute('aria-label','占今日用量 '+share.textContent);
    summary.append(glyph('chevron'),name,el('span','wd-count',fmt(project.total)),share);
    const bar = el('div','wd-rail');
    const fill = el('i','');
    fill.style.width = percent+'%';
    bar.setAttribute('aria-hidden','true');
    bar.append(fill);
    summary.append(bar);
    item.append(summary);
    item.addEventListener('toggle', () => {
      if (!item.isConnected) return;
      if (item.open) closed.delete(project.name);
      else closed.add(project.name);
      setFoldLabel();
    });
    for (const chat of project.chats) {
      const entry = el('div','wd-line wd-thread');
      const amount = el('span','wd-count',fmt(chat.tokens));
      // A single thread owns its entire project total. Show it once, but
      // keep the thread's exact count available to assistive technology.
      if (project.chats.length === 1) amount.classList.add('wd-same');
      entry.append(glyph('chat'),el('span','wd-name',chat.title),amount);
      item.append(entry);
    }
    return item;
  }
  function paint(data) {
    const next = JSON.stringify([data.date,data.incomplete,data.projects]);
    if (next === signature) return;
    if (data.date !== day) {
      closed.clear();
      day = data.date;
    }
    const top = panel.scrollTop;
    const focused = list.querySelector('summary:focus .wd-name')?.textContent;
    const foldFocused = document.activeElement?.classList.contains('wd-fold');
    const count = data.projects.reduce((n,p) => n + p.chats.length,0);
    const head = el('div','wd-head');
    todayMeta = data.projects.length+' 个项目  ·  '+count+' 个对话';
    meta.textContent = todayMeta;
    head.append(el('strong','','项目与对话'));
    if (count) {
      const toggle = el('button','wd-fold');
      toggle.type = 'button';
      toggle.addEventListener('click', () => {
        const open = !list.querySelector('details[open]');
        for (const group of list.querySelectorAll('details')) group.open = open;
        setFoldLabel();
      });
      head.append(toggle);
    }
    const items = [head];
    if (data.incomplete) items.push(el('p','wd-note','部分本机记录暂不可用，仅列出已读取的用量。'));
    if (count) items.push(...data.projects.map(p => row(p,data.total)));
    else if (!data.incomplete) items.push(el('p','wd-empty','今天还没有 Codex 用量'));
    list.replaceChildren(...items);
    setFoldLabel();
    total.textContent = data.incomplete && !count ? '—' : fmt(data.total);
    total.style.fontSize = data.total >= 1e9 ? 'min(9.5vw, 40px)' : '';
    if (foldFocused) head.querySelector('button')?.focus({preventScroll:true});
    if (focused) [...list.querySelectorAll('summary')].find(s => s.querySelector('.wd-name').textContent === focused)?.focus({preventScroll:true});
    panel.scrollTop = top;
    signature = next;
  }
  function visible() {
    return !!selected && !document.hidden && !document.querySelector('.shell.settings-open');
  }
  function notify() {
    window.dispatchEvent(new Event('workday-change'));
  }
  async function refreshHistory() {
    if (pending || (Date.now()-historyRead < 60000 && prior.date === live?.date)) return;
    pending = true;
    const date = live?.date;
    try {
      const value = await window.workday.modelHistory();
      prior = {...value,date};
      historyRead = Date.now();
      if (visible()) notify();
    } catch { /* Use the original period data while historical labels are unavailable. */ }
    finally { pending = false; }
  }
  async function refresh() {
    if (!visible() || busy) return;
    busy = true;
    try {
      const data = await window.workday.today();
      live = data;
      lastRead = Date.now();
      stale = false;
    } catch {
      live = null;
      lastRead = Date.now();
      stale = false;
      list.replaceChildren(el('p','wd-empty','暂时无法读取今日明细，请点击下方刷新。'));
      total.textContent = '—';
      todayMeta = signature = '';
    } finally { busy = false; }
    if (!live?.quota || selected !== 'today') void refreshHistory();
    if (visible()) notify();
  }
  function select(period) {
    const changed = period !== selected;
    selected = period;
    document.documentElement.dataset.workPeriod = period;
    if (changed) {
      rangeView = null;
      meta.textContent = period === 'today' ? todayMeta : '';
      panel.scrollTop = 0;
      stale = true;
    }
    if (stale || Date.now() - lastRead >= interval) void refresh();
  }
  function period(days) {
    if (selected === 'today') {
      if (live) paint(live);
      meta.textContent = todayMeta;
    } else if (days?.length) {
      meta.textContent = date(days[0].date)+' – '+date(days.at(-1).date);
    }
    return metrics.period(live,prior.days,selected === 'today' ? null : days || []);
  }
  function providers() { return metrics.providers(live?.quota,prior.quota); }
  function home(limits,models,days) {
    const focused = ranking.contains(document.activeElement);
    const top = panel.scrollTop;
    quota.replaceChildren(limits);
    ranking.replaceChildren(models);
    if (!list.childNodes.length) list.append(el('p','wd-empty','正在读取今日用量…'));
    const entries = {quota,models:ranking,...(selected === 'today' ? {projects:list} : history(days))};
    const nodes = order.filter(id=>entries[id] && !hidden.includes(id)).map(id=>{
      entries[id].dataset.wdModule=id;
      return entries[id];
    });
    if (panel.children.length!==nodes.length || nodes.some((node,i)=>node!==panel.children[i]))
      panel.replaceChildren(...nodes);
    if (focused && models.isConnected) models.focus({preventScroll:true});
    panel.scrollTop = top;
  }
  document.getElementById('refreshButton').addEventListener('click',refresh);
  document.addEventListener('visibilitychange',refresh);
  let timer = setInterval(refresh,interval);
  window.addEventListener('workday-settings',e=>{
    const options=e.detail;
    if (!options?.order || !options.hidden) return;
    const changed=order.join()!==options.order.join() || hidden.join()!==options.hidden.join();
    order=options.order;
    hidden=options.hidden;
    if (interval!==options.refreshSeconds*1000) {
      interval=options.refreshSeconds*1000;
      clearInterval(timer);
      timer=setInterval(refresh,interval);
    }
    if(changed) notify();
  });

  function history(days) {
    if (!days?.length) {
      const wrap = el('section','wd-history');
      wrap.append(el('p','wd-empty','所选时段暂无数据'));
      return {activity:wrap,trend:wrap.cloneNode(true)};
    }
    // A refresh can land between pointerdown and click. Reuse the activity
    // buttons while the calendar range matches, even when token counts change.
    const key = days.map(d => d.date).join(',');
    if (rangeView?.key !== key) rangeView = makeRange(days,key);
    rangeView.update(days);
    return rangeView.nodes;
  }
  function makeRange(days,key) {
    const wrap = el('section','wd-history');
    let values = [], peak = 0, summary = '', model, pinned = -1, preview = -1;
    const n = days.length;
    const head = el('div','wd-head');
    const info = el('span','');
    head.append(el('strong','','活动'),info);
    const cells = el('div','wd-days');
    cells.style.setProperty('--columns',String(n === 30 ? 10 : n));
    const trend = el('div','wd-head');
    const value = el('span','');
    trend.append(el('strong','','趋势'),value);
    const charts = window.TokenMonitorUsageCharts;
    const graph = el('div','wd-graph home-area-chart');
    const marker = svg('circle',{r:3.5});
    function inspect(index) {
      preview = index;
      const i = pinned < 0 ? preview : pinned;
      const detail = i < 0 ? '' : date(days[i].date)+'  ·  '+fmt(values[i])+' Token';
      info.textContent = detail && hidden.includes('trend') ? detail : summary;
      value.textContent = detail || '峰值  '+fmt(peak);
      marker.style.display = i < 0 ? 'none' : '';
      if (i >= 0) {
        marker.setAttribute('cx',String(model.points[i].x));
        marker.setAttribute('cy',String(model.points[i].y));
      }
      [...cells.children].forEach((c,j) => {
        c.classList.toggle('is-day',j === i);
        c.setAttribute('aria-pressed',String(j === pinned));
      });
    }
    function pin(index) {
      pinned = index === pinned ? -1 : index;
      inspect(-1);
    }
    days.forEach((d,i) => {
      const cell = el('button','wd-day',d.date.slice(-2));
      cell.type = 'button';
      cell.dataset.date = d.date;
      for (const evt of ['pointerenter','focus']) cell.addEventListener(evt, () => inspect(i));
      cell.addEventListener('click', () => pin(i));
      cell.addEventListener('blur', () => inspect(-1));
      cells.append(cell);
    });
    cells.addEventListener('keydown', e => {
      if (e.key === 'Escape' && pinned >= 0) {
        e.preventDefault();
        pin(-1);
      }
    });
    cells.addEventListener('pointerleave', () => inspect(-1));
    function nearest(e) {
      const rect = graph.getBoundingClientRect();
      if (!rect.width) return -1;
      const ratio = ((e.clientX-rect.left)*model.width/rect.width-model.plot.x)/model.plot.w;
      return Math.min(n-1,Math.max(0,Math.round(ratio*(n-1))));
    }
    graph.addEventListener('pointermove', e => inspect(nearest(e)));
    graph.addEventListener('click', e => pin(nearest(e)));
    graph.addEventListener('pointerleave', () => inspect(-1));
    const scale = el('div','wd-scale');
    for (const i of [0,Math.floor(n/2),n-1]) scale.append(el('span','',date(days[i].date)));
    const line=el('section','wd-history');
    wrap.append(head,cells);
    line.append(trend,graph,scale);
    function update(rows) {
      const next = rows.map(d => Math.max(0,Number(d.tokens)||0));
      if (next.some((v,i) => v !== values[i])) {
        values = next;
        peak = Math.max(...values);
        summary = '活跃 '+values.filter(Boolean).length+' / '+n+' 天';
        const heat = charts.computeHeatmapIntensities(rows);
        rows.forEach((d,i) => {
          const cell = cells.children[i];
          cell.setAttribute('aria-label',date(d.date)+' · '+fmt(values[i])+' Token');
          cell.dataset.level = String(heat[i].tokenIntensity);
        });
        model = charts.areaLineChart(rows,{width:300,height:78,padTop:5,padBottom:5,
          padLeft:4,padRight:4,metric:'tokens',curve:true});
        // The upstream SVG generator emits just the numeric series geometry.
        graph.innerHTML = charts.areaLineSvg(model);
        graph.firstElementChild.append(marker);
      }
      inspect(preview);
    }
    return {key,update,nodes:{activity:wrap,trend:line}};
  }
  return Object.freeze({select,period,providers,home});
})();
