'use strict';

// Adapt the existing local counts to the upstream home and breakdown APIs.
// No renderer nodes, currency conversion, account access or additional scans.
(function expose(api) {
  if (typeof module === 'object') module.exports = api;
  else window.workdayMetrics = api;
})((() => {
  const unknown = '模型未标注';
  const effortName = s => s ? s.charAt(0).toUpperCase()+s.slice(1) : '未标注';
  const count = n => Number.isSafeInteger(n) && n > 0 ? n : 0;
  function period(live, history, range) {
    const models = Object.create(null), efforts = new Map();
    const byDate = new Map(history.map(d => [d.date,d.models]));
    if (live) byDate.set(live.date,live.models);
    let totalTokens = 0;
    function add(name,effort,n) {
      if (!n) return;
      const model = !name || name.endsWith(unknown) ? unknown : name;
      totalTokens += n;
      models[model] = (models[model] || 0) + n;
      if (!efforts.has(model)) efforts.set(model,new Map());
      const tiers = efforts.get(model);
      const key = effortName(effort);
      tiers.set(key,(tiers.get(key)||0)+n);
    }
    const daily = (range || (live ? [{date:live.date,tokens:live.total}] : [])).map(day => {
      const attributed = new Map();
      let recorded = 0;
      for (const r of byDate.get(day.date) || []) {
        const n = count(r.tokens);
        add(r.model,r.effort,n);
        recorded += n;
        attributed.set(r.model,(attributed.get(r.model)||0)+n);
      }
      // A native history row can outlive its source file. Fill a gap only
      // if the per-model deltas fit; never scale or guess an effort level.
      const tokens = Math.max(count(day.tokens),recorded);
      const gap = tokens-recorded;
      if (gap > 0) {
        const missing = Object.entries(day.perModel || {}).map(([name,m]) =>
          [name,Math.max(0,count(m.tokens)-(attributed.get(name)||0))]);
        const sum = missing.reduce((n,r)=>n+r[1],0);
        if (sum <= gap) {
          for (const [name,n] of missing) add(name,'',n);
          add('','',gap-sum);
        } else add('','',gap);
      }
      return {...day,tokens};
    });
    for (const [model,tiers] of efforts) {
      efforts.set(model,[...tiers].map(([name,value]) => ({name,value,percent:value/models[model]*100}))
        .sort((a,b)=>b.value-a.value || a.name.localeCompare(b.name,'en')));
    }
    return {models,efforts,totalTokens,daily};
  }

  function share(percent) {
    if (percent > 0 && percent < 0.1) return '<0.1%';
    if (percent > 99.9 && percent < 100) return '>99.9%';
    return Number(percent.toFixed(1))+'%';
  }
  function detailRows(rows,p) {
    return rows.map(({key,name,value,color}) => {
      const tiers = p.efforts.get(key) || [];
      const level = tiers.length > 1 ? tiers.length+' 档' : tiers[0]?.name || '未标注';
      const percent = value / p.totalTokens * 100;
      return {key,name,value,color,kind:'model',subtitle:'思考 '+level+'  ·  占比 '+share(percent),
        accordionRows:tiers.length > 1 ? tiers.map(t=>({...t,color})) : []};
    });
  }

  function providers(latest,previous,now=Date.now()) {
    const source = latest && (!previous || latest.at >= previous.at) ? latest : previous;
    if (!source) return [];
    const windows = source.windows.filter(w => w.resetsAt > now).map(w => {
      const kind = w.minutes === 10080 ? 'weekly' : w.minutes === 1440 ? 'daily' : 'session';
      const label = kind === 'weekly' ? '周' : kind === 'daily' ? '日'
        : w.minutes % 60 === 0 ? w.minutes/60+'h' : w.minutes+'分';
      return {...w,kind,label};
    });
    return windows.length ? [{provider:'codex',windows}] : [];
  }
  function resetLabel(ms) {
    // Use the same UTC+8 boundary as both daily counters and work reports.
    return new Date(ms + 28800000).toISOString().slice(5,16).replace('-','/').replace('T',' ');
  }
  return Object.freeze({period,detailRows,providers,resetLabel,share,unknown});
})());
