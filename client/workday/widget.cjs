'use strict';

// Build-time overlay for the pinned Open Token Monitor Electron distribution.
// Nothing in this module runs in the dashboard. Only a staged copy is edited.
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

function once(source, find, into) {
  const i = source.indexOf(find);
  if (i < 0 || source.indexOf(find, i + find.length) !== -1) {
    throw new Error('Unexpected Open Token Monitor source: ' + find.slice(0, 84));
  }
  return source.slice(0, i) + into + source.slice(i + find.length);
}

function span(source, from, to, replacement) {
  const first = source.indexOf(from);
  const end = source.indexOf(to, first + from.length);
  if (first < 0 || end < 0) throw new Error('Missing overlay seam: ' + from);
  return once(source, source.slice(first, end), replacement);
}

// Whitelist user-facing display options. Do not import a system account,
// an upstream hub, alternate collectors or secrets from old settings patches.
function workPreferences(values) {
  const opts = {};
  const visible = [
    'windowBehavior', 'alwaysOnTop', 'keepAboveTaskbar', 'glassOpacity', 'glassBlur',
    'backgroundImageOpacity', 'systemGlass', 'windowsBackdrop', 'macBackdrop',
    'reduceMotion', 'showLiveDot', 'showToolIcons', 'titleIconOnly', 'showCompactTotalTokens',
    'showLiveTokenRate', 'liveTokenRateScope', 'compactTokenUnits', 'tokenRateMode',
    'sessionContextMetric', 'themeColors', 'vendorColors', 'interfaceFontFamily', 'displayFontFamily',
    'floatingBubbleEnabled', 'floatingBubbleTrigger', 'floatingBubbleContent',
    'floatingBubbleCustomLayout', 'floatingBubbleBounds', 'edgeDockEnabled', 'edgeDockMode',
    'edgeDockHaptic', 'edgeDockWarnColors', 'edgeDockMacBackdrop', 'edgeDockSide',
    'edgeDockOffset', 'edgeDockDisplayId', 'edgeDockItems', 'windowBounds', 'windowMaximized',
    'zoomFactor', 'showTrayIcon', 'trayMode', 'hideAppIcon', 'trayCustomLayout',
    'windowToggleShortcut', 'language', 'homeActiveDaysWindow'
  ];
  for (const key of visible) {
    if (Object.hasOwn(values || {}, key)) opts[key] = values[key];
  }
  return opts;
}

function workLocal(settings) {
  return {
    ...settings,
    hubMode: 'local', hubUrl: '', hubHostSecret: '', secret: '',
    clients: 'codex', customScanPaths: {}, wslScanEnabled: false,
    exportAutoEnabled: false, discordRpcEnabled: false, startAtLogin: false,
    automaticAppUpdates: false, codexResetForecastEnabled: false,
    limitsEnabled: false, limitProviders: '', opencodeAmbientEnabled: false,
    opencodeLocalLimitsEnabled: false, claudePrepaidBalanceEnabled: false,
    codexManagedAccounts: [], antigravityManagedAccounts: [], mimoManagedAccounts: [],
    sessionUsageArchiveEnabled: true, historyEnabled: true, projectsEnabled: true,
    showLiveTokenRate: false, showCompactTotalTokens: false, edgeDockEnabled: false, floatingBubbleEnabled: false,
    hiddenViews: 'tool,device,status,limits', viewDisplayOrder: 'home,project,session,model,trends',
    hiddenHomeModules: 'tool,device,limits', homeModuleOrder: 'model,trends,limits,tool,device',
    heatmapMetric: 'tokens', modelRankingMetric: 'tokens', trayContent: 'tokens',
    periodMonthMode: 'last7'
  };
}

// These are compatibility results for the existing settings renderer. No
// upstream network/credential handler is registered for the disabled channels.
function disabledWorkRequest(key) {
  if (key.endsWith(':accounts')) return [];
  if (key.endsWith(':getProfiles')) return { profiles: [], hasEnvVar: false, hasAmbientKey: false, ambientEnabled: false };
  if (key.endsWith(':status')) return { connected: false, available: false, accounts: [] };
  if (key === 'serviceStatus:get') return { providers: [], checkedAt: null };
  if (key === 'hub:getInfo') return { mode: 'local', running: false, url: '' };
  if (key === 'hub:getBuildStatus') return { status: 'notConfigured', runtime: '', hubUrl: '' };
  return { ok: false, supported: false, canceled: true, error: '本机工作版未启用此功能' };
}

function patchMain(source) {
  const name = "const APP_NAME = 'LAG Codex';";
  const helpers = [workPreferences, workLocal, disabledWorkRequest].map(fn => fn.toString()).join('\n\n');
  let s = once(source, "const APP_NAME = 'Token Monitor';", name + '\n\n' + helpers);
  s = once(s, "app.setAppUserModelId('com.javis.tokenmonitor')", "app.setAppUserModelId('local.opentokenmonitor.workday')");
  s = once(s, "if (!app.isPackaged) loadDotEnv();", '// Do not read workspace .env files in the local edition.');
  s = once(s, '    resizable: !collapsedFloatingBubble,',
    '    acceptFirstMouse: true,\n    resizable: !collapsedFloatingBubble,');
  s = once(s, "language: 'auto',", "language: 'zh-CN',");
  s = once(s, '...initialAccountSettings(process.env),', '...initialAccountSettings({}),');
  s = once(s, '...accountFieldProjection(settings, process.env),', '...accountFieldProjection(settings, {}),');
  s = once(s, '...accountStatusProjection(settings, process.env),', '...accountStatusProjection(settings, {}),');
  s = span(s, 'function regenerateTokscalePricing() {', 'async function refreshAfterPricingChange()',
    'function regenerateTokscalePricing() { /* Never overwrite the original client pricing file. */ }\n\n');
  s = once(s, 'const storedCredentials = loadCredentialSettings(saved);',
    'saved = workPreferences(saved);\n    const storedCredentials = {};');
  s = once(s, 'migrateLegacyMimoCredentialFiles(merged.mimoManagedAccounts);', '// No third-party account migration.');
  s = once(s, 'settings = readSettings();',
    "settings = workLocal(readSettings());\n  initialLimitProvidersPending = false;\n  settings.lastViewState = { period: 'today', breakdown: 'home' };");
  s = span(s, '    persistSettingsAndCredentials({', '    persistedSettingsSnapshot = cloneSettingsSnapshot(settings);',
    '    writePrivateJsonAtomic(settingsPath, workPreferences(settings));\n');
  s = once(s, '  function applySettingsPatch(patch) {',
    '  function applySettingsPatch(patch) {\n    patch = workPreferences(patch);');
  s = once(s, '    }, windowBehaviorSelection(normalizedPatch));',
    '    }, windowBehaviorSelection(normalizedPatch));\n    settings = workLocal(settings);');
  s = span(s, 'function loginItemEnabledHere() {', 'function applyLoginItem(',
    'function loginItemEnabledHere() { return false; }\nfunction currentLoginItemState() { return false; }\n\n');
  s = span(s, 'function applyLoginItem(', 'function syncLoginItemSettingFromOs()',
    'function applyLoginItem() { return false; }\n\n');
  s = once(s, '  syncLoginItemSettingFromOs();', '  // Autostart disabled in the local edition.');
  s = span(s, 'function electronLimitsConfig() {', 'function electronDeviceEnvelope()',
    "function electronLimitsConfig() {\n  return { limitsEnabled: false, limitProviders: '', opencodeAmbientEnabled: false };\n}\n\n");
  s = span(s, 'function effectiveHubConfig() {', 'function hubDataFile()',
    "function effectiveHubConfig() { return { url: null, secret: '' }; }\n\n");
  s = span(s, 'function startMode() {', 'function restartDeviceRuntimeForMode()',
    "function startMode() {\n  settings = workLocal(settings);\n  startLocalCollector();\n}\n\n");
  s = once(s, '  void hydrateCodexManagedWorkspaceLabels();', '  // Never hydrate system accounts.');
  s = once(s, "  if (settings.discordRpcEnabled) startDiscordRpc();", '  // No external presence integration.');
  s = span(s, '  refreshExchangeRates();                // non-blocking:', '  syncEdgeDock();', '');
  s = span(s, 'async function refreshExchangeRates(', 'function compactTokenDisplayOptions()',
    'async function refreshExchangeRates() { applyEffectiveRates(); }\n\n');
  s = once(s, '  setTimeout(() => { checkTokscaleNpm({ silent: true }); }, 2000);', '  // Bundled local collector only.');
  s = once(s, '  maybeRunBackgroundUpdateCheck();\n  startAppUpdateBackgroundChecks();', '  // Workday handles its own release notifications.');
  s = once(s, 'app.whenReady().then(() => {', [
    'app.whenReady().then(() => {',
    "  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },",
    '    (_request, callback) => callback({ cancel: true }));',
    "  require('../../workday/main.cjs').attach(() => latestStats, () => mainWindow);"
  ].join('\n'));
  s = once(s, "ipcMain.handle('dashboard:getHistory', (_event, options) => getDashboardHistory(options));",
    "ipcMain.handle('dashboard:getHistory', async (_event, options) => require('../../workday/archives.cjs').reconcile(await getDashboardHistory(options)));");
  const blocked = /^(?:subscriptions|pricing|serviceStatus|codexResetForecast|hub|usage|antigravity|mimo|codex|copilot|opencode|openrouter|cursor|thirdparty|limits):|^tokscale:(?!getStatus$)|^appUpdate:(?!getState$)|^app:openExternal$/;
  const count = new Set();
  s = s.replace(/ipcMain\.handle\('([^']+)',/g, (full, key) => {
    if (!blocked.test(key)) return full;
    count.add(key);
    return "disabledWorkHandler('" + key + "',";
  });
  for (const key of ['appUpdate:checkNow', 'codex:addAccount', 'hub:regenerateSecret', 'serviceStatus:get']) {
    if (!count.has(key)) throw new Error('Review new IPC contract: '+key);
  }
  s = once(s, name, name + '\nfunction disabledWorkHandler(key) {\n  ipcMain.handle(key, () => disabledWorkRequest(key));\n}');
  return require('./lifecycle.cjs').patchLifecycle(s);
}

function patchPreload(source) {
  return source + [
    '',
    '// Only named operations. No generic IPC or file paths from the page.',
    "contextBridge.exposeInMainWorld('workday', Object.freeze({",
    "  today: () => ipcRenderer.invoke('workday:today'),",
    "  modelHistory: () => ipcRenderer.invoke('workday:model-history'),",
    "  preferences: () => ipcRenderer.invoke('workday:preferences'),",
    "  updatePreferences: patch => ipcRenderer.invoke('workday:update-preferences',patch),",
    "  chooseFolder: () => ipcRenderer.invoke('workday:choose-folder'),",
    "  integration: () => ipcRenderer.invoke('workday:integration'),",
    "  mini: enabled => ipcRenderer.invoke('workday:mini',enabled),",
    "  miniData: () => ipcRenderer.invoke('workday:mini-data'),",
    "  checkUpdates: () => ipcRenderer.invoke('workday:check-updates'),",
    "  getUpdate: () => ipcRenderer.invoke('workday:get-update'),",
    "  installUpdate: () => ipcRenderer.invoke('workday:install-update'),",
    "  cancelUpdate: () => ipcRenderer.invoke('workday:cancel-update'),",
    "  openRelease: () => ipcRenderer.invoke('workday:open-release'),",
    "  ...(process.platform==='win32'?{",
    "    requestCompanyReview: () => ipcRenderer.invoke('workday:company-request'),",
    "    companyStatus: () => ipcRenderer.invoke('workday:company-status'),",
    "    pauseCompany: paused => ipcRenderer.invoke('workday:company-pause',paused),",
    "    disconnectCompany: () => ipcRenderer.invoke('workday:company-disconnect'),",
    "  }:{}),",
    "  quitForUpdate: () => ipcRenderer.invoke('workday:quit-for-update'),",
    "  onUpdate: callback => {",
    "    const notify = (_, value) => callback(value);",
    "    ipcRenderer.on('workday:update', notify);",
    "    return () => ipcRenderer.removeListener('workday:update', notify);",
    "  },",
    "  open: () => ipcRenderer.invoke('workday:open')",
    '}));', ''
  ].join('\n');
}

function patchHtml(source) {
  let s = once(source, '<title>Token Monitor</title>', '<title>LAG Codex</title>');
  s = once(s, '<link rel="stylesheet" href="styles.css" />',
    '<link rel="stylesheet" href="styles.css" />\n    <link rel="stylesheet" href="usage.css" />\n    <link rel="stylesheet" href="preferences.css" />');
  s = once(s, '<script src="app.js"></script>',
    '<script src="metrics.js"></script>\n    <script src="usage.js"></script>\n    <script src="app.js"></script>\n    <script src="preferences.js"></script>\n    <script src="company-settings.js"></script>\n    <script src="mini.js"></script>');
  s = once(s, '<div class="total-number-row">',
    '<div class="total-number-row"><div id="workdayTotal" class="total-number">—</div>');
  s = once(s, 'data-period-slot="today">DAY', 'data-period-slot="today">今日');
  s = once(s, 'data-period="month" data-period-slot="month" aria-haspopup="menu" aria-expanded="false">MONTH',
    'data-period="last7" data-period-slot="last7">7日');
  s = once(s, 'data-period="allTime" data-period-slot="allTime">TOTAL', 'data-period="last30" data-period-slot="last30">30日');
  s = once(s, '<div class="label-row"><span>TOTAL TOKENS</span></div>',
    '<div class="label-row"><span>CODEX TOKENS</span></div>');
  s = once(s, '<div id="cost" class="cost">',
    '<div id="workdayMeta"></div>\n        <div id="cost" class="cost">');
  return once(s, '<footer class="footer">', [
    '<footer class="footer">',
    '        <button id="workdayOpen" type="button" aria-haspopup="dialog">',
    '          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">',
    '            <path d="M3 1.5h6l4 4v9H3z M9 2v4h4 M5.5 8.5h5 M5.5 11h3.5"/>',
    '          </svg><span>工作日报</span>',
    '        </button>'
  ].join('\n'));
}

// Keep upstream's module shells, provider/account resolution, model ranking,
// icons, row animation, disclosure controls and navigation. Adapt only their
// data source and labels; do not enable the online limits runtime.
function localModules(source) {
  let s = once(source, '    providers: (state.stats?.limits?.providers || []).map((provider) => ({',
    '    providers: window.workdayUsage.providers().map((provider) => ({');
  s = once(s, "    empty.textContent = t('home.noLimits');",
    "    empty.textContent = 'Codex 额度 · 等待本机用量更新';");
  s = once(s, "      label.textContent = homeLimitWindowLabel(window, row.providerId, row.windows);",
    "      label.textContent = window.label + (row.windows.length > 1 ? '' : '额度');");
  s = span(s, '      const showUsed = Boolean(state.settings?.showLimitUsed);\n      value.textContent = window.value',
    '      if (state.settings?.showHomeLimitBars', [
      "      value.textContent = (row.windows.length > 1 ? '' : '剩余 ') + formatPercent(window.remainingPercent);",
      "      metric.title = 'Codex ' + window.label + '额度 · 剩余 ' + formatPercent(window.remainingPercent)",
      "        + ' · ' + globalThis.workdayMetrics.resetLabel(window.resetsAt) + ' 重置（北京时间）';", ''
    ].join('\n'));
  s = span(s, '      const resetLabel = window.resetsAt', '        metric.append(resetText);', [
    "      if (window.resetsAt) {",
    "        const resetText = document.createElement('span');",
    "        resetText.className = 'home-limit-reset';",
    "        const when = globalThis.workdayMetrics.resetLabel(window.resetsAt);",
    "        resetText.textContent = row.windows.length > 1 && window.kind === 'session' ? when.slice(-5) : when;",
    "        if (window === row.windows.at(-1)) resetText.textContent += ' 重置';", ''
  ].join('\n'));
  s = once(s, "  const rows = homeOverviewApi.homeModelRows(modelRowsForPeriod(period, 'tokens'), period?.totalTokens, 5);",
    "  const ranked = modelRowsForPeriod(period, 'tokens');\n" +
    "  const known = ranked.filter(r => r.key !== window.workdayMetrics.unknown);\n" +
    "  const rows = homeOverviewApi.homeModelRows(known.length ? known : ranked, period.totalTokens, 1);");
  s = once(s, "    item.className = 'home-list-row home-model-row';", [
    "    item.className = 'home-list-row home-model-row';",
    "    const tier = document.createElement('span');",
    "    tier.className = 'wd-effort';",
    "    tier.textContent = period.efforts.get(row.key)?.[0]?.name || '未标注';",
    "    module.title = row.name + ' · 最常用思考程度 ' + tier.textContent + ' · 查看模型明细';",
    "    module.setAttribute('aria-label', module.title);"
  ].join('\n'));
  const modelModule = s.slice(s.indexOf('function renderHomeModelModule('),s.indexOf('function homeToolSourceRows('));
  s = once(s,modelModule,once(modelModule,
    'share.textContent = formatPercent(row.share * 100);\n    item.append(mark, name, value, share);',
    'share.textContent = window.workdayMetrics.share(row.share * 100);\n    item.append(mark, name, tier, value, share);'));
  s = once(s, '        percent.textContent = `${Math.round(tool.percent)}%`;',
    '        percent.textContent = window.workdayMetrics.share(tool.percent);');
  s = once(s, "  if (state.breakdown === 'model') return modelRowsForPeriod(period);",
    "  if (state.breakdown === 'model') return window.workdayMetrics.detailRows(modelRowsForPeriod(period, 'tokens'), period);");
  s = once(s, "  const isExpanded = row.classList.contains('expanded');\n  // `running`",
    "  const isExpanded = row.classList.contains('expanded') || (kind === 'model' && !row.classList.contains('has-accordion'));\n  // `running`");
  s = once(s, "  row.querySelector('.row-cost').textContent = tokenDataUnavailable === true ? '' : formatCost(cost || 0);",
    "  row.querySelector('.row-cost').textContent = '';");
  return span(s, '  const costLabel = tokenDataUnavailable === true', '  sessionRowsApi.applyBreakdownRowSemantics',
    "  const costLabel = '';\n");
}

function patchRenderer(source) {
  let s = span(source, 'function syncPeriodTabs() {', 'function applyInitialBreakdownPreference()', [
    'function syncPeriodTabs() {',
    '  window.workdayUsage.select(state.period);',
    "  const tabs = Array.from(document.querySelectorAll('.tab'));",
    '  const active = Math.max(0, tabs.findIndex(tab => tab.dataset.period === state.period));',
    "  document.querySelector('.tabs')?.style.setProperty('--period-index', String(active));",
    '  tabs.forEach((tab, index) => {',
    "    tab.classList.toggle('active', index === active);",
    "    tab.setAttribute('aria-pressed', String(index === active));",
    '  });',
    '}',
    '',
    "document.getElementById('workdayOpen').addEventListener('click', async (event) => {",
    '  const button = event.currentTarget;',
    '  button.disabled = true;',
    '  try {',
    '    await window.workday.open();',
    "    button.querySelector('span').textContent = '工作日报';",
    '  } catch {',
    "    button.querySelector('span').textContent = '重试日报';",
    '  } finally { button.disabled = false; }',
    '});', '', ''
  ].join('\n'));
  s = span(s, '    const slot = tab.dataset.periodSlot || tab.dataset.period;', '    const snapshot = captureBreakdownMotion();',
    "    const targetPeriod = tab.dataset.period;\n    if (targetPeriod !== 'today' && !fixedPeriodRangesApi.supportsBreakdown(targetPeriod, state.breakdown)) {\n      state.openSession = null;\n      setBreakdown('home');\n    }\n");
  // Use the same 7/30 daily rows as the header instead of a rolling year.
  s = once(s, '  return buildFixedPeriodSourcesSnapshot();', [
    '  const snapshot = buildFixedPeriodSourcesSnapshot();',
    '  const local = state.fixedPeriodHistory?.daily;',
    '  if (!state.fixedPeriodHistory?.deviceHistories?.length && local?.length) {',
    '    return fixedPeriodRangesApi.fixedPeriodSnapshot(state.period, {',
    '      daily: local, historyAvailable: true, todayKey: fixedPeriodTodayKey(),',
    '      todayPeriod: state.stats?.periods?.today, locale: currentCalendarLocale()',
    '    });',
    '  }',
    '  return snapshot;'
  ].join('\n'));
  s = localModules(s);
  s = span(s, 'function renderHome() {', 'function render() {', [
    "window.addEventListener('workday-change', () => render());",
    "document.addEventListener('keydown', e => {",
    "  if (e.key !== 'Escape' || e.defaultPrevented || state.breakdown !== 'model' || isSettingsPanelOpen()) return;",
    "  e.preventDefault(); els.backHomeButton.click();",
    '});',
    'function renderHome(period) {',
    '  hideHomeActivityTooltip();',
    '  state.homeActivityResizeObserver?.disconnect();',
    '  state.homeActivityResizeObserver = null;',
    '  window.workdayUsage.home(renderHomeLimitModule(), renderHomeModelModule(period), period.daily);',
    '}', '', ''
  ].join('\n'));
  s = once(s, '  const period = state.stats.periods?.[state.period] || { totalTokens: 0, costUsd: 0, clients: {} };\n  const fixedUnavailable =',
    '  window.workdayUsage.select(state.period);\n  const period = window.workdayUsage.period(state.fixedPeriodSnapshot?.daily);\n  const fixedUnavailable =');
  return once(s,'    renderHome();','    renderHome(period);');
}

const workCss = [
  '/* LAG Codex: native variables follow the selected glass theme. */',
  '#cost, .row-cost, .detail-turn-cost, .detail-ex-cost, #monthPeriodMenu, .period-default-setting,',
  '#startupGroup, .app-update-settings, #advancedSettingsGroup, #generalSettingsDetails .settings-subgroup:has(#discordRpcInput),',
  '.settings-collapsible-group:has(> [data-settings-section="tools"]), .settings-collapsible-group:has(> [data-settings-section="limits"]),',
  '.settings-collapsible-group:has(> [data-settings-section="subscriptions"]), .settings-collapsible-group:has(> [data-settings-section="sync"]),',
  '#appUpdatePill, #appUpdatePopover, .settings-item:has(#currencyInput), .settings-item:has(#modelRankingMetricCost),',
  '.settings-item:has(#heatmapMetricCost), #currencyRateRow { display: none !important; }', ''
].join('\n');

function applyOverlay(appDir) {
  const root = fs.realpathSync(appDir);
  const under = (dir, target) => {
    const relative = path.relative(dir, target);
    return relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
  };
  const reserved = dir => dir.split(/[\\/]/).some(part => part.toLowerCase() === 'upstream');
  const target = path.join(root, 'src', 'electron');
  if (reserved(root) || fs.realpathSync(target) !== target) throw new Error('Expected a staged client copy, not upstream.');
  const patches = [
    ['main.js', patchMain],
    ['preload.js', patchPreload],
    ['renderer/index.html', patchHtml],
    ['renderer/styles.css', text => text + '\n' + workCss],
    ['renderer/app.js', patchRenderer]
  ];
  // Check every source seam and parse all JS before writing anything. Refuse
  // symlinks and hard links to avoid ever modifying the source checkout.
  const pending = patches.map(([name, transform]) => {
    const file = path.join(target,name);
    const actual = fs.realpathSync(file);
    if (!under(target, actual) || actual !== file || reserved(actual) || fs.statSync(file).nlink !== 1) throw new Error('Invalid staged file: '+name);
    const result = transform(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    if (name.endsWith('.js')) new Script(result, { filename: name });
    return { file, result };
  });
  for (const { file, result } of pending) fs.writeFileSync(file,result,'utf8');
  return pending.map(({ file }) => path.relative(root, file));
}

module.exports = { applyOverlay };
