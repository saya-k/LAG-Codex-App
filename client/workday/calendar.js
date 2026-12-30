'use strict';

// All keys are already local calendar dates. Calculate on UTC midnights
// so daylight saving and the desktop's own timezone cannot shift a cell.
window.reportCalendar = (() => {
  const DAY = 86400000;
  const iso = ms => new Date(ms).toISOString().slice(0,10);
  const weekdays = ['日','一','二','三','四','五','六'];
  const dateOf = key => Date.parse(key+'T00:00:00Z');
  function shiftMonth(month, delta) {
    const d = new Date(dateOf(month+'-01'));
    d.setUTCMonth(d.getUTCMonth()+delta);
    return d.toISOString().slice(0,7);
  }
  function model(report) {
    const {today,date,calendar} = report;
    const days = calendar.days.filter(day => day.date <= today && day.count > 0);
    const counts = new Map(days.map(day => [day.date,day.count]));
    const keys = [...counts.keys()].sort();
    function around(cursor) {
      return {prev:keys.findLast(key => key < cursor), next:keys.find(key => key > cursor)};
    }
    function cells(first, length) {
      const rows = Array.from({length},(_,i) => {
        const ms = first + i * DAY;
        const key = iso(ms);
        return {key, count:counts.get(key)||0, weekday:weekdays[new Date(ms).getUTCDay()]};
      });
      const peak = Math.max(1,...rows.map(row => row.count));
      return rows.map(row => ({...row, selected:row.key === date && row.count > 0,
        level:Math.ceil(4*row.count/peak)}));
    }
    // Keep the seven cells still when selecting another day within the strip.
    function week() {
      const end = dateOf(today) - Math.floor((dateOf(today)-dateOf(date))/(7*DAY))*7*DAY;
      return cells(end-6*DAY,7);
    }
    function month(key) {
      const start = dateOf(key+'-01');
      const following = shiftMonth(key,1);
      const list = cells(start,(dateOf(following+'-01')-start)/DAY);
      return {offset:(new Date(start).getUTCDay()+6)%7, list,
        count:list.filter(day=>day.count).length, canBack:key>(keys[0]||date).slice(0,7),
        canForward:key<today.slice(0,7)};
    }
    return {week,month,around,...around(date),hasToday:counts.has(today)};
  }
  return Object.freeze({model,shiftMonth});
})();
