'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {upstream,UPSTREAM_ROOT} = require('../../../upstream.js');
const {applyOverlay} = require('../widget.cjs');
const {applyBranding} = require('../branding.cjs');
const {applyFocus} = require('../focus.cjs');

test('pinned renderer keeps native limit/model modules, model drilldown and return for all ranges', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'codex-ui-'));
  const root = fs.realpathSync(base);
  const app = path.join(root,'src','electron');
  const files = ['main.js','tray.js','preload.js','renderer/app.js','renderer/index.html','renderer/styles.css','renderer/i18n.js'];
  t.after(() => {
    for (const file of files) if (fs.existsSync(path.join(app,file))) fs.unlinkSync(path.join(app,file));
    for (const dir of [path.join(app,'renderer'),app,path.join(root,'src'),root]) fs.rmdirSync(dir);
  });
  fs.mkdirSync(path.join(app,'renderer'),{recursive:true});
  for (const name of files) fs.copyFileSync(upstream('src/electron/'+name),path.join(app,name));
  for (const transform of [applyOverlay,applyBranding,applyFocus]) transform(root);
  const load = file => fs.readFileSync(path.join(app,file),'utf8');
  const html = load('renderer/index.html');
  assert.ok(html.includes('<title>LAG Codex</title>'));
  assert.ok(html.includes('aria-label="Show LAG Codex"'));
  assert.doesNotMatch(html,/Token Monitor/);
  assert.doesNotMatch(load('renderer/styles.css'),/token-monitor\.svg/);
  assert.ok(load('main.js').includes("const APP_NAME = 'LAG Codex';"));
  assert.ok(load('main.js').includes("app.setAppUserModelId('local.opentokenmonitor.workday')"));
  const translated=load('renderer/i18n.js');
  assert.doesNotMatch(translated,/Token Monitor/);
  assert.ok(translated.includes('退出 LAG Codex'));
  assert.ok(translated.includes('Quit LAG Codex'));
  assert.ok(load('renderer/app.js').includes("const TOKEN_MONITOR_REPOSITORY_URL = 'https://github.com/saya-k/LAG-Codex-App';"));
  assert.ok(load('main.js').includes("parsed.pathname === '/saya-k/LAG-Codex-App'"));
  assert.ok(fs.readFileSync(path.join(__dirname,'../report.html'),'utf8').includes('<title>工作日报 · LAG Codex</title>'));
  assert.match(html,/class="app-title"><img class="workday-logo"[^>]*><\/div>/);
  assert.doesNotMatch(html,/id="(liveDot|tokenRateReveal)"/);
  assert.match(html,/<footer class="footer">\s*<button id="workdayOpen"/);
  assert.equal(html.match(/id="workdayOpen"/g).length,1);
  assert.doesNotMatch(load('preload.js'),/tray:setIcons/);
  assert.ok(load('tray.js').includes("tray.setToolTip('')"));
  assert.ok(load('main.js').includes("clients: 'codex'"));
  const js = load('renderer/app.js');
  assert.doesNotMatch(js,/iconClass: 'row-icon-token-monitor'/);
  const fixedPeriodRangesApi = require(upstream('src/electron/renderer/fixedPeriodRanges.js'));
  const snapshot = vm.runInNewContext(
    js.slice(js.indexOf('function buildFixedPeriodSnapshot() {'),js.indexOf('async function performFixedPeriodHistoryLoad('))+
    '\nbuildFixedPeriodSnapshot', {
      fixedPeriodRangesApi, fixedPeriodTodayKey:()=> '2026-12-29', currentCalendarLocale:()=> 'en',
      buildFixedPeriodSourcesSnapshot:()=>({status:'ready',period:{totalTokens:0}}),
      state:{period:'last7',fixedPeriodHistoryRequested:true,
        fixedPeriodHistory:{deviceHistories:[],daily:[{date:'2026-12-20',tokens:12},{date:'2026-12-27',tokens:40},{date:'2026-12-29',tokens:8}]},
        stats:{periods:{today:{totalTokens:0}}}}
    })();
  assert.equal(snapshot.daily.length,7);
  assert.equal(snapshot.period.totalTokens,48);
  assert.ok(html.includes('id="backHomeButton"'));
  assert.ok(js.includes("return ['home', 'model'];"));
  assert.ok(js.includes("renderBreakdownChange(viewId, { fromHome: true })"));
  assert.ok(js.includes('window.workdayMetrics.detailRows(modelRowsForPeriod('));
  assert.ok(js.includes('homeOverviewApi.homeModelRows(known.length ? known : ranked, period.totalTokens, 1)'));
  assert.ok(js.includes('window.workdayUsage.providers().map'));
  assert.ok(load('preload.js').includes("ipcRenderer.invoke('workday:model-history')"));
  for(const op of ['mini','mini-data','check-updates'])assert.ok(load('preload.js').includes("ipcRenderer.invoke('workday:"+op+"'"));
  assert.ok(html.includes('src="mini.js"'));
  assert.ok(load('main.js').includes("workdayLifecycle?.mini.active(mainWindow)"));
  const body = js.slice(js.indexOf('function renderHome(period) {'),js.indexOf('function render() {'));
  const log = [];
  const state = {period:'today'};
  const window = {workdayUsage:{home:(a,b,rows)=>log.push(a,b,rows.length)}};
  const context = {window,state,hideHomeActivityTooltip(){},
    renderHomeLimitModule:()=> 'limits',renderHomeModelModule:()=> 'models'};
  const draw = vm.runInNewContext(body+'\nrenderHome',context);
  for (const count of [1,7,30]) draw({daily:Array(count)});
  assert.deepEqual(log,['limits','models',1,'limits','models',7,'limits','models',30]);
});

test('all display transforms refuse the read-only source directory', () => {
  for (const transform of [applyOverlay,applyBranding,applyFocus]) assert.throws(()=>transform(UPSTREAM_ROOT),/upstream/);
});
