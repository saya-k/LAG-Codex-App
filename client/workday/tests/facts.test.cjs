'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { readDay, readCalendar, localDatabase } = require('../facts.cjs');

const date = '2026-12-29';
function sample(t, build) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otm-synthetic-'));
  const file = path.join(dir, 'monitor.sqlite3');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE facts (seq INTEGER PRIMARY KEY, kind TEXT, local INTEGER, body TEXT)');
    const insert = db.prepare('INSERT INTO facts(kind,local,body) VALUES(?,?,?)');
    build((props, local = 1, kind = 'work') => {
      const data = {
        at: '2026-12-29T02:03:04.111222Z', stage: 'finish', tool: 'codex', provenance: 'agent_reported',
        work_id: 'job01', project: '包装', title: '复核版式', session_id: 'session-1',
        ...props,
      };
      insert.run(kind, local, props === null ? '{' : JSON.stringify(data));
    });
  } finally {
    db.close();
  }
  return file;
}

test('Beijing half-open local day, only Codex local work, readonly', t => {
  const file = sample(t, add => {
    add({ at: '2026-12-28T15:59:59.999999+00:00' });
    add({ at: '2026-12-28T16:00:00.000000+00:00', stage: 'begin' });
    add({ at: '2026-12-29T23:59:59.999999+08:00', result: '版式已修订', verification: '印前检查通过', next_action: '待确认' });
    add({ at: '2026-12-29T16:00:00.000000Z' });
    add({ tool: 'claude' });
    add({ provenance: 'simulation' });
    add({ provenance: 'mock' });
    add({ tags: ['Simulation'] });
    add({ tags: ['test'] });
    add({ provenance: 'remote' });
    add({ stage: 'unknown' });
    add({ work_id: ' ' });
    add({ at: 'broken' });
    add(null);
    add({}, 0);
    add({}, 1, 'usage');
  });
  const before = fs.readFileSync(file);
  assert.deepEqual(readDay(date, file), {
    available: true, count: 2,
    items: [{
      id: 'job01', sessionId: 'session-1', title: '复核版式', project: '包装', status: 'done',
      result: '版式已修订', verification: '印前检查通过', next: '待确认', time: '23:59',
    }],
  });
  assert.deepEqual(readDay('2026-12-01', file), { available: true, count: 0, items: [] });
  assert.deepEqual(fs.readFileSync(file), before);
});

test('sort on event timestamp, combine by work_id and keep historical evidence separate from current status', t => {
  const file = sample(t, add => {
    add({ stage: 'begin', at: '2026-12-29T02:30:00Z', title: '复核第二版' });
    add({ result: '完成初稿', verification: '初稿已核' });
    add({ result: '完成初稿', verification: '初稿已核' });
    add({ stage: 'blocked', work_id: 'job02', blocker: '等待样品' });
    add({ stage: 'failed', work_id: 'job03', summary: '试样不合格' });
    add({ stage: 'progress', work_id: 'job04', summary: '处理中' });
    add({ stage: 'cancelled', work_id: 'job05' });
    add({ stage: 'finish', work_id: 'job06', result: '旧结果' });
    add({ stage: 'correction', work_id: 'job06', result: '更正后' });
  });
  const out = readDay(date, file);
  assert.equal(out.count, 9);
  assert.equal(out.items.length, 6);
  assert.equal(out.items[0].id, 'job01');
  const map = Object.fromEntries(out.items.map(e => [e.id, e]));
  assert.equal(map.job01.status, 'doing');
  assert.equal(map.job01.title, '复核第二版');
  assert.equal(map.job01.result, '本轮待更新。此前：完成初稿');
  assert.equal(map.job01.verification, '此前：初稿已核');
  assert.equal(map.job02.status, 'blocked');
  assert.match(map.job02.result, /等待样品/);
  assert.equal(map.job03.status, 'failed');
  assert.equal(map.job03.result, '试样不合格');
  assert.equal(map.job04.status, 'doing');
  assert.equal(map.job05.status, 'failed');
  assert.match(map.job05.result, /已取消/);
  assert.equal(map.job06.status, 'done');
  assert.equal(map.job06.result, '更正后');
});

test('limited projection, short strings, redaction of paths and common secrets', t => {
  const file = sample(t, add => {
    add({
      title: '修订\n说明', work_id: 'C:/sample/private', session_id: 'sk-maskthis',
      working_directory: 'never_select', goal: 'never_select', artifacts: ['never_select'],
      result: '输出 C:\\Work Files\\private.pdf，检查 /Users/sample/private.pdf。API_KEY=maskthis',
      verification: '见 https://example.test/private。发送 user@example.test。Bearer maskthis',
      next_action: '测试'.repeat(1000),
    });
  });
  const { items } = readDay(date, file);
  assert.equal(items[0].title, '修订 说明');
  assert.equal(items[0].next.length, 120);
  assert.doesNotMatch(JSON.stringify(items), /private|example|maskthis|never_select|Work Files/);
});

test('missing database stays missing; invalid dates are rejected', () => {
  const missing = path.join(os.tmpdir(), 'not-present-' + process.pid + '-otm.sqlite');
  assert.equal(fs.existsSync(missing), false);
  assert.deepEqual(readDay(date, missing), { available: false, count: 0, items: [] });
  assert.deepEqual(readCalendar(date, missing), { available: false, days: [] });
  assert.equal(fs.existsSync(missing), false);
  assert.throws(() => readDay('2026-02-30', missing), RangeError);
  assert.throws(() => readDay('2026-12-29T00:00Z', missing), RangeError);
  assert.throws(() => readCalendar('2026-02-30', missing), RangeError);
  assert.throws(() => readCalendar('2026-12-29T00:00Z', missing), RangeError);
});

test('macOS discovers the original Pw-Ai data directory, without overriding an explicit home', () => {
  const mac = { platform: 'darwin', home: '/Users/测试 Team', configured: '' };
  assert.equal(localDatabase(mac), '/Users/测试 Team/Library/Application Support/Pw-Ai Usage Monitor/monitor.sqlite3');
  assert.equal(localDatabase({ ...mac, configured: '/Users/测试 Team/自选' }), '/Users/测试 Team/自选/monitor.sqlite3');
  assert.equal(localDatabase({ ...mac, configured: '../nonlocal' }), null);
  assert.equal(localDatabase({ ...mac, configured: '//example.test/share' }), null);
});

test('only resolves the configured local directory; real recovered records are counted', t => {
  const file = sample(t, add => add({ provenance: 'recovered_agent_submission' }));
  const old = process.env.PW_AI_HOME;
  t.after(() => {
    if (old === undefined) delete process.env.PW_AI_HOME;
    else process.env.PW_AI_HOME = old;
  });
  process.env.PW_AI_HOME = path.dirname(file);
  assert.equal(readDay(date).count, 1);
  assert.deepEqual(readCalendar(date), { available: true, days: [{ date, count: 1 }] });
  process.env.PW_AI_HOME = './relative-path';
  assert.equal(readDay(date).available, false);
  assert.equal(readCalendar(date).available, false);
  process.env.PW_AI_HOME = '//server.example.test/share';
  assert.equal(readDay(date).available, false);
  assert.equal(readCalendar(date).available, false);
});

test('calendar counts unique work per Beijing day, not event rows, across months and years', t => {
  const file = sample(t, add => {
    add({ at: '2026-12-30T00:00:00+08:00', work_id: 'future' });
    add({ at: '2026-11-30T16:00:00Z', stage: 'begin' });
    add({ at: '2026-11-30T15:59:59.999999+00:00' });
    add({ at: '2026-12-30T05:59:59.999999+14:00', work_id: 'job02', stage: 'blocked' });
    add({ at: '2026-12-28T16:00:00.000000Z', stage: 'begin' });
    add({ at: '2026-12-29T22:00:00+08:00', stage: 'finish' });
    add({ at: '2026-12-29T22:01:00+08:00', stage: 'correction' });
    add({ at: '2024-02-29T12:00:00Z', stage: 'progress', provenance: 'recovered_agent_submission' });
  });
  const bytes = fs.readFileSync(file);
  const calendar = readCalendar(date, file);
  assert.deepEqual(calendar, { available: true, days: [
    { date: '2024-02-29', count: 1 },
    { date: '2026-11-30', count: 1 },
    { date: '2026-12-01', count: 1 },
    { date, count: 2 },
  ] });
  for (const day of calendar.days) assert.equal(day.count, readDay(day.date, file).items.length);
  assert.equal(readDay(date, file).count, 4);
  assert.equal(readCalendar('2026-12-30', file).days.at(-1).date, '2026-12-30');
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test('calendar never lights a day for usage alone, remote work, demos or invalid rows', t => {
  const file = sample(t, add => {
    add({}, 1, 'usage');
    add({}, 0);
    add({ tool: 'claude' });
    add({ provenance: 'received' });
    add({ provenance: 'simulation' });
    for (const tag of ['test', ' mock ', 'SIMULATION', 'demo', 'simulated']) add({ tags: ['work', tag] });
    add({ stage: 'other' });
    add({ work_id: '  ' });
    add({ work_id: 1 });
    add({ at: '2026-12-29T01:00:00' });
    add({ at: '2026-02-30T01:00:00Z' });
    add({ at: 'invalidZ' });
    add(null);
  });
  assert.deepEqual(readCalendar(date, file), { available: true, days: [] });
  assert.equal(readDay(date, file).items.length, 0);
});

test('calendar distinguishes an empty database from an unavailable schema', t => {
  const file = sample(t, () => {});
  assert.deepEqual(readCalendar(date, file), { available: true, days: [] });
  const db = new DatabaseSync(file);
  try { db.exec('ALTER TABLE facts RENAME TO other_facts'); } finally { db.close(); }
  assert.deepEqual(readCalendar(date, file), { available: false, days: [] });
});
