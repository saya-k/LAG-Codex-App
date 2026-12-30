'use strict';

// Main process only. No directory discovery, conversations, settings, credentials,
// remote/received facts, or mail transport. Optional DB path is for trusted callers.
const path = require('node:path');
function localDatabase({ platform = process.platform, home = require('node:os').homedir(), configured = process.env.PW_AI_HOME } = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  let dir = configured;
  if (!dir && platform === 'win32') dir = 'D:\\CodexData\\Pw-Ai Usage Monitor';
  if (!dir && platform === 'darwin') dir = paths.join(home, 'Library', 'Application Support', 'Pw-Ai Usage Monitor');
  if (!dir || !paths.isAbsolute(dir) || /^[\\/]{2}/.test(dir)) return null;
  return paths.join(dir, 'monitor.sqlite3');
}
const DAY = 86400000;
const BEIJING = 8 * 3600000;
const STAGES = new Map([
  ['begin', 'doing'], ['progress', 'doing'], ['finish', 'done'],
  ['blocked', 'blocked'], ['failed', 'failed'], ['cancelled', 'failed'],
  ['correction', null],
]);

// The calendar and the report share the same source and inclusion rules.
// No content fields for calendar reads. Only the combined calendar needs
// the session keys, to suppress duplicate observations on the same day.
const WORK = `
  WITH work AS (
    SELECT seq, CASE WHEN json_valid(body) THEN body ELSE '{}' END AS j
    FROM facts WHERE local = 1 AND kind = 'work'
  )
  SELECT json_extract(j,'$.at') AS stamp,
    json_extract(j,'$.work_id') AS workId, json_extract(j,'$.stage') AS stage
`;
const DETAILS = `, seq,
    json_extract(j,'$.project') AS project, json_extract(j,'$.title') AS title,
    json_extract(j,'$.session_id') AS sessionId,
    json_extract(j,'$.result') AS result, json_extract(j,'$.summary') AS summary,
    json_extract(j,'$.verification') AS verification,
    json_extract(j,'$.blocker') AS blocker, json_extract(j,'$.next_action') AS next
`;
const FILTER = `
  FROM work WHERE json_extract(j,'$.tool') = 'codex'
    AND json_extract(j,'$.provenance') IN ('agent_reported','recovered_agent_submission')
    AND NOT EXISTS (
      SELECT 1 FROM json_each(j,'$.tags')
      WHERE lower(trim(value)) IN ('simulation','simulated','test','mock','demo')
    )
    AND substr(json_extract(j,'$.at'),1,10) BETWEEN ? AND ?
`;

function clip(text, limit) {
  const chars = Array.from(text);
  return chars.length <= limit ? text : chars.slice(0, limit - 1).join('') + '…';
}

function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, 4096)
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/(?:https?|file|sftp):\/\/[^\s，。；]+/gi, '[链接]')
    .replace(/(?:[a-z]:[\\/]|\\\\|~[\\/]|\.{1,2}[\\/]|(?:^|\s)\/|\/(?:Users|home|var|tmp|mnt|opt|private)\/)[^，。；、]*/gi, '[路径]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[邮箱]')
    .replace(/(?:密码|密钥|授权码|验证码|口令|password|passwd|secret|bearer|cookie|session[_ -]?token|refresh[_ -]?token|authorization|api[_ -]?key|access[_ -]?token|token\s*[:=])[^，。；、]*/gi, '[敏感信息]')
    .replace(/\b(?:(?:sk|ghp|xoxb)[_-][\w-]{6,}|[\w-]{40,})\b/g, '[已隐藏]')
    .replace(/\s+/g, ' ').trim();
  return clip(text, limit);
}

function identifier(value) {
  return typeof value === 'string' && /^[\w.:-]{1,64}$/.test(value) &&
    !/^(?:sk|ghp|xoxb)[_-]/i.test(value) ? value : '';
}

function combine(events, index) {
  const latest = events.at(-1);
  const current = events.findLast(e => e.stage !== 'correction') || latest;
  const status = STAGES.get(current.stage) || 'doing';
  const evidence = events.filter(e => e.stage !== 'begin');
  const last = evidence.at(-1);
  const results = new Set();
  for (let i = evidence.length - 1; i >= 0 && results.size < 3; i--) {
    const event = evidence[i];
    const text = clean(event.result, 132) || clean(event.summary, 132);
    if (text) results.add(text);
    // A correction supersedes earlier claims, rather than repeating them.
    if (event.stage === 'correction') break;
  }
  let result = [...results].join('；');
  if (latest.stage === 'begin' && result) result = '本轮待更新。此前：' + result;
  if (current.stage === 'cancelled') result = '已取消。' + result;
  if (status === 'blocked' || status === 'failed') {
    const blocker = clean(latest.blocker, 88);
    if (blocker && !result.includes(blocker)) result = blocker + '。' + result;
  }
  return {
    id: identifier(latest.workId) || 'work-' + index,
    project: clean(latest.project, 56) || '未标注项目',
    title: clean(latest.title, 80) || '未命名工作',
    status,
    result: clip(result, 260),
    verification: last ? (latest.stage === 'begin' && last.verification ? '此前：' : '') + clean(last.verification, 132) : '',
    next: clean(latest.next, 120),
    time: new Date(latest.ms + BEIJING).toISOString().slice(11, 16),
    sessionId: identifier(latest.sessionId),
  };
}

const iso = t => new Date(t).toISOString().slice(0, 10);
function dayMillis(day) {
  // Reject normalized dates such as February 30 rather than lighting March 2.
  const date = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(date) && iso(date) === day ? date : NaN;
}
function parseDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError('日期格式应为 YYYY-MM-DD');
  const date = dayMillis(day);
  if (!Number.isFinite(date)) throw new RangeError('无效日期');
  return date;
}

// The SQL date prefilter allows for UTC offsets. Do the final check in
// milliseconds: SQLite can round 23:59:59.999999 into the following day.
function scan(dbPath, details, start, end, visit) {
  if (!dbPath || !path.isAbsolute(dbPath) || /^[\\/]{2}/.test(dbPath)) return false;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;');
    const select = details === 'identity' ? ", json_extract(j,'$.session_id') AS sessionId" : details ? DETAILS : '';
    const query = db.prepare(WORK + select + FILTER);
    for (const row of query.iterate(start, end)) {
      if (!STAGES.has(row.stage) || typeof row.workId !== 'string' || !row.workId.trim()) continue;
      if (typeof row.stamp !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/i.test(row.stamp)) continue;
      const origin = dayMillis(row.stamp.slice(0, 10));
      row.ms = Date.parse(row.stamp);
      const local = row.ms + BEIJING;
      if (local >= origin - DAY && local < origin + 2 * DAY) visit(row);
    }
    return true;
  } catch {
    // Never pass a SQLite exception (often containing full paths) to the renderer.
    return false;
  } finally {
    try { db?.close(); } catch { /* best effort */ }
  }
}

function legacyGroups(day, dbPath, calendar = false) {
  const date = parseDay(day);
  const midnight = date - BEIJING;
  const days = new Map();
  const first = calendar ? '0000-01-01' : iso(date - DAY);
  const available = scan(dbPath, calendar ? 'identity' : true, first, iso(date + DAY), row => {
    if (row.ms >= midnight + DAY || (!calendar && row.ms < midnight)) return;
    const key = iso(row.ms + BEIJING);
    if (!days.has(key)) days.set(key,new Map());
    const groups = days.get(key);
    if (!groups.has(row.workId)) groups.set(row.workId,{sessions:new Set(),events:[]});
    const group = groups.get(row.workId);
    const session = identifier(row.sessionId);
    if (session) group.sessions.add(session);
    if (!calendar) group.events.push(row);
  });
  return {available,days:available ? days : new Map()};
}

function readDay(day, dbPath = localDatabase()) {
  const {available,days} = legacyGroups(day,dbPath);
  if (!available) return { items: [], count: 0, available: false };
  const groups = [...(days.get(day)?.values() || [])].map(g=>g.events.sort((a,b)=>a.ms-b.ms || a.seq-b.seq));
  const items = groups.sort((a, b) => b.at(-1).ms - a.at(-1).ms || b.at(-1).seq - a.at(-1).seq)
    .map(combine);
  return { items, count: groups.reduce((sum,g)=>sum+g.length,0), available: true };
}

function readCalendar(todayKey, dbPath = localDatabase()) {
  const tomorrow = parseDay(todayKey) + DAY;
  const groups = new Map();
  const available = scan(dbPath, false, '0000-01-01', iso(tomorrow), row => {
    const local = row.ms + BEIJING;
    if (local >= tomorrow) return;
    const date = iso(local);
    if (!groups.has(date)) groups.set(date, new Set());
    groups.get(date).add(row.workId);
  });
  if (!available) return { available: false, days: [] };
  const days = [...groups.keys()].sort().map(date => ({ date, count: groups.get(date).size }));
  return { available: true, days };
}

module.exports = { readDay, readCalendar, localDatabase, legacyGroups, combine, clean, parseDay, identifier, STAGES };
