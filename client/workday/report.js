'use strict';

(() => {
  const { document, workday } = window;
  const el = id => document.getElementById(id);
  const names = new Map([
    ['done', '已完成'], ['doing', '进行中'], ['blocked', '受阻'], ['failed', '未完成']
  ]);
  let report = null;
  let model = null;
  let month = '';
  const calendar = window.reportCalendar;
  let exporting = false;
  let pending = null;
  const busy = () => exporting || !!pending;
  const cursor = () => pending?.date || report?.date;

  function set(id, value) {
    el(id).textContent = value;
  }

  function note(text, warning = false) {
    set('status', text);
    el('status').classList.toggle('warning', warning);
  }

  function element(tag, value, kind) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    if (kind) node.className = kind;
    return node;
  }

  function task(item) {
    const article = element('article');
    const heading = element('div', '', 'task-heading');
    const status = names.has(item.status) ? item.status : 'doing';
    const pending = item.source === 'auto';
    const origin = {legacy:'Pw-Ai',agent:'Codex',manual:'手动',auto:'本机活动'};
    heading.append(element('span', pending ? '待确认' : names.get(status), 'badge ' + (pending?'pending':status)),
      element('h3', item.title || '未命名工作'), element('span',origin[item.source] || '','record-origin'),
      element('time', item.time));
    if (item.work_id) {
      const edit = element('button',pending?'补充成果':'更新','edit-work');
      edit.type='button';
      edit.addEventListener('click',()=>editWork(item));
      heading.append(edit);
    }
    const values = element('dl');
    for (const [label, text] of [
      [pending?'活动':'成果', pending?'检测到本机 Codex 用量，实际成果待确认。':item.result || '尚未记录成果'],
      ['验证', item.verification],
      ['下一步', item.next]
    ]) {
      if (text && !(label === '下一步' && text === '无')) values.append(element('dt', label), element('dd', text));
    }
    article.append(heading, values);
    return article;
  }

  function fill() {
    const items = report.available ? report.items : [];
    const groups = new Map();
    for (const item of items) {
      const name = item.project || '未分类项目';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    const done = items.filter(i => i.status === 'done').length;
    const blocked = items.filter(i => i.status === 'blocked' || i.status === 'failed').length;
    model = calendar.model(report);
    set('dateText', report.date.replaceAll('-', '/'));
    drawDays(el('week'),model.week(),0,true);
    if (!el('calendar').hidden) paintMonth();
    set('tokens', Number.isFinite(report.tokens) ? report.tokens.toLocaleString('en-US') : '—');
    el('tokens').title = Number.isFinite(report.tokens) ? '当日 Codex 用量' : '该日期暂无可用的用量统计';
    set('projects', report.available ? groups.size : '—');
    set('completion', report.available ? done + ' / ' + items.length : '—');
    set('blocked', report.available ? blocked : '—');
    el('blocked').classList.toggle('warning', blocked > 0);
    set('count', report.available ? report.count + ' 条记录 · ' + items.length + ' 项工作' : '数据源不可用');

    const list = el('details');
    list.replaceChildren();
    for (const [name, members] of groups) {
      const project = element('section', '', 'project');
      const heading = element('div', '', 'project-heading');
      heading.append(element('h2', name), element('small', members.length + ' 项工作'));
      project.append(heading);
      for (const member of members) project.append(task(member));
      list.append(project);
    }
    const empty = items.length === 0;
    el('details').hidden = empty;
    el('blank').hidden = !empty;
    if (empty) {
      set('blankTitle', report.available ? '当天没有工作记录' : '本机工作记录不可用');
      set('blankText', report.available ? '使用 Codex 后自动归集活动，也可点「登记工作」手动添加。' : '请检查本机记录目录权限，稍后刷新。');
    }
    el('content').scrollTop = 0;
  }

  // Replacing a pressed or focused date between pointerdown and click drops
  // the next selection. Keep the buttons when the week or month is unchanged.
  function drawDays(host, rows, offset, short) {
    if (host.children.length !== offset + rows.length ||
        rows.some((r,i) => host.children[i+offset].dataset.date !== r.key)) {
      const pad = Array.from({length:offset}, () => element('span'));
      host.replaceChildren(...pad, ...rows.map(row => {
        const cell = element('button', '', 'day');
        cell.type = 'button';
        cell.dataset.date = row.key;
        if (short) cell.append(element('span', '周' + row.weekday));
        cell.append(element('b', row.key.slice(-2)));
        cell.addEventListener('click', () => {
          closeCalendar(true);
          if (cursor() !== row.key) load(row.key);
        });
        return cell;
      }));
    }
    rows.forEach((row,i) => {
      const cell = host.children[i+offset];
      cell.dataset.level = String(row.level);
      cell.disabled = !row.count;
      const label = row.count ? row.count + ' 项工作' : row.key > report.today ? '未来日期' : '无记录';
      cell.title = row.key + '  ' + label;
      cell.setAttribute('aria-label', cell.title);
      cell.setAttribute('aria-pressed',String(row.selected));
      if (row.key === report.today) cell.setAttribute('aria-current','date');
      else cell.removeAttribute('aria-current');
    });
  }

  function paintMonth() {
    const grid = model.month(month);
    set('monthLabel', month.slice(0,4) + ' 年 ' + Number(month.slice(-2)) + ' 月');
    set('monthCount', grid.count + ' 天有记录');
    el('prevMonth').disabled = !grid.canBack;
    el('nextMonth').disabled = !grid.canForward;
    drawDays(el('monthDays'),grid.list,grid.offset,false);
  }

  function closeCalendar(restore = false) {
    if (el('calendar').hidden) return;
    el('calendar').hidden = true;
    el('date').setAttribute('aria-expanded','false');
    if (restore) el('date').focus({preventScroll:true});
  }

  function toggleCalendar() {
    if (!el('calendar').hidden) return closeCalendar(true);
    if (exporting || !report) return;
    month = report.date.slice(0,7);
    paintMonth();
    el('calendar').hidden = false;
    el('date').setAttribute('aria-expanded','true');
    const first = el('monthDays').querySelector('[aria-pressed="true"]') ||
      el('monthDays').querySelector('button:enabled') || el('date');
    first.focus({preventScroll:true});
  }

  function controls() {
    const disabled = exporting || !report;
    const nav = model?.around(cursor());
    el('date').disabled = disabled || (!report.calendar.available && !report.calendar.days.length);
    el('refresh').disabled = exporting;
    el('prev').disabled = disabled || !nav.prev;
    el('next').disabled = disabled || !nav.next;
    el('today').disabled = disabled || report.today === cursor();
    el('export').disabled = busy() || !report?.available || !report.items.length;
    el('newWork').disabled = busy() || !report?.available;
    el('week').inert = exporting;
    el('content').setAttribute('aria-busy',String(busy()));
  }

  async function load(date = '') {
    if (exporting) return;
    closeCalendar();
    // Browsing must stay available while the archive warms. Only the most
    // recent request may change the visible report or its export revision.
    const request = pending = {date};
    controls();
    note(date ? '正在读取 ' + date + ' 的工作记录…' : '正在读取本机工作记录…');
    let timer;
    try {
      const timeout = new Promise((_,reject) => {
        timer = setTimeout(() => reject(Error('read timeout')),20000);
      });
      const value = await Promise.race([workday.read(date),timeout]);
      if (pending !== request) return;
      report = value;
      fill();
      if (!report.available || !report.calendar.available) note('部分记录暂时无法读取，请刷新。',true);
      else if (!date && report.date !== report.today) note('今天暂无记录，已显示最近一份日报。');
      else note('工作状态以本机记录为准。');
    } catch {
      if (pending !== request) return;
      if (report && model) {
        note('读取失败，仍显示 ' + report.date + '。可重新选择日期。',true);
        return;
      }
      report = model = null;
      for (const id of ['tokens','projects','completion','blocked','dateText']) set(id,'—');
      for (const id of ['details','count','week']) set(id,'');
      el('details').hidden = true;
      el('blank').hidden = false;
      set('blankTitle','读取失败');
      set('blankText','请点击右上角刷新。');
      note('无法读取工作记录。',true);
    } finally {
      clearTimeout(timer);
      if (pending === request) {
        pending = null;
        controls();
      }
    }
  }

  async function exportWord() {
    if (busy() || el('export').disabled) return;
    closeCalendar();
    exporting = true;
    controls();
    note('请选择 Word 文档的保存位置…');
    try {
      const response = await workday.exportWord(report.date,report.revision);
      note(response.message, !response.ok && !response.canceled);
    } catch {
      note('导出未完成，请刷新后重试。',true);
    } finally {
      exporting = false;
      controls();
    }
  }

  const editor=el('workEditor');
  let editing=null;
  function feedback(text,warning=false){
    set('workFeedback',text);
    el('workFeedback').classList.toggle('warning',warning);
  }
  function editWork(item){
    if (busy() || !report) return;
    closeCalendar();
    editing=item||null;
    set('editorTitle',!item?'登记工作':item.source==='auto'?'补充成果':'更新工作');
    el('workDate').max=report.today;
    el('workDate').value=item?report.date:report.today;
    el('workDate').disabled=!!item;
    el('workProject').value=item?.project||'';
    el('workTitle').value=item?.title||'';
    el('workStage').value=({done:'finish',blocked:'blocked',failed:'failed'})[item?.status]||'progress';
    const prior=item?.source==='auto'?null:item;
    el('workResult').value=prior?.result||'';
    el('workVerification').value=prior?.verification||'';
    el('workNext').value=prior?.next||'';
    feedback('只保存在本机，请勿填写密码或个人敏感信息。');
    editor.showModal();
    el(item?'workResult':'workProject').focus();
  }
  el('newWork').addEventListener('click',()=>editWork());
  for(const id of ['cancelWork','dismiss'])el(id).addEventListener('click',()=>editor.close());
  editor.addEventListener('cancel',e=>{if(el('saveWork').disabled)e.preventDefault();});
  el('workForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(el('saveWork').disabled)return;
    const val=id=>el('work'+id).value.trim();
    const input={date:val('Date'),project:val('Project'),title:val('Title'),stage:val('Stage'),
      result:val('Result'),verification:val('Verification'),next_action:val('Next'),work_id:editing?.work_id};
    if(!input.title||!input.project||!input.result)return feedback('请填入项目、工作名称及进度。',true);
    const lock=on=>{for(const id of ['saveWork','cancelWork','dismiss'])el(id).disabled=on;};
    lock(true);
    try{
      const response=await workday.append(input);
      if(!response.ok){feedback(response.message||'保存失败，请稍后重试。',true);return;}
      editor.close();
      await load(input.date);
      if(report?.date===input.date)note('已保存到本机工作记录。');
    }catch{feedback('保存失败，请稍后重试。',true);}
    finally{lock(false);}
  });
  el('prev').addEventListener('click', () => load(model.around(cursor()).prev));
  el('next').addEventListener('click', () => load(model.around(cursor()).next));
  el('today').addEventListener('click', () => load(report.today));
  el('refresh').addEventListener('click', () => load(cursor()));
  el('date').addEventListener('click',toggleCalendar);
  for (const [id,step] of [['prevMonth',-1],['nextMonth',1]]) {
    el(id).addEventListener('click', () => {
      month = calendar.shiftMonth(month,step);
      paintMonth();
    });
  }
  document.addEventListener('pointerdown',event=>{
    if (!el('calendar').contains(event.target) && !el('date').contains(event.target)) closeCalendar();
  });
  document.addEventListener('focusin',event=>{
    if (!el('calendar').contains(event.target) && !el('date').contains(event.target)) closeCalendar();
  });
  document.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && !el('calendar').hidden) {
      event.preventDefault();
      closeCalendar(true);
    }
  });
  el('export').addEventListener('click',exportWord);
  load();
})();
