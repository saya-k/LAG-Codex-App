'use strict';

// Run after applyOverlay on the extracted Electron app, never on upstream.
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

function edit(text, from, replacement, until) {
  const start = text.indexOf(from);
  const stop = start + from.length;
  const end = until ? text.indexOf(until, stop) : stop;
  if (start < 0 || end < 0 || text.indexOf(from, stop) !== -1) {
    throw new Error('Review branding seam: ' + from);
  }
  return text.slice(0, start) + replacement + text.slice(end);
}

function main(text) {
  text = edit(text, "parsed.pathname.startsWith('/Javis603/token-monitor')",
    "(parsed.pathname === '/saya-k/LAG-Codex-App' || parsed.pathname.startsWith('/saya-k/LAG-Codex-App/'))");
  text = edit(text, 'Token Monitor could not safely access credentials.json',
    'LAG Codex could not safely access credentials.json');
  // The packaged upstream Windows build otherwise inherits its exe resource.
  text = edit(text, 'const WINDOWS_APP_ICON_PATH =', [
    "const WINDOWS_APP_ICON_PATH = path.join(__dirname, '..', '..', 'assets', 'icon.ico');",
    'function appWindowIcon() {',
    "  return { icon: process.platform === 'win32' ? WINDOWS_APP_ICON_PATH : APP_ICON_PATH };",
    '}', ''
  ].join('\n'), '\nconst DEFAULT_WINDOW =');
  text = edit(text, "trayContent: 'tokens',\n    periodMonthMode: 'last7'", [
    "trayContent: 'icon',",
    "    floatingBubbleContent: 'icon', showTrayProviderBadge: false,",
    "    showLiveDot: false, titleIconOnly: true, periodMonthMode: 'last7'"
  ].join('\n'));
  // Keep right-click state current. Never replace the original branded Tray
  // with a provider badge, rate bitmap, quota bar or a text title on refresh.
  text = edit(text, 'function updateTrayDisplay() {', [
    'function updateTrayDisplay() {',
    '  refreshTrayContextMenu();',
    '}', ''
  ].join('\n'), '\nfunction recordDiagnosticEvent(');
  text = edit(text, 'const providerTrayIcons = {};', '');
  text = edit(text, "  ipcMain.handle('tray:setIcons',", '', "  ipcMain.handle('stats:get',");
  return text;
}

function tray(text) {
  text = edit(text, '// icon.png is authored', '', '// Windows keeps the taskbar');
  text = edit(text, 'function buildTrayIcon(options = {}) {', [
    'function buildTrayIcon(options = {}) {',
    "  const nativeImage = options.nativeImage || require('electron').nativeImage;",
    '  const image = nativeImage.createFromPath(ICON_PATH);',
    '  return resizeTrayIconForPlatform(image, { platform: options.platform, scaleFactor: options.scaleFactor, square: true });',
    '}', ''
  ].join('\n'), '\nfunction trayUsagePeriod(');
  text = edit(text, "tray.setToolTip('Token Monitor');", "tray.setToolTip('');");
  return edit(text, "      label: t('trayMenu.trayDisplay'),", '', "      label: t('trayMenu.windowPresentation'),");
}

const mark = '<img class="workday-logo" src="../../../assets/icon.png" alt="LAG" draggable="false" />';
function html(text) {
  text = edit(text, '<div class="app-title">', '<div class="app-title">' + mark, '</div>');
  text = edit(text, ' title="Show Token Monitor" aria-label="Show Token Monitor" data-i18n-title="floatingBubble.expand"', ' aria-label="Show LAG Codex"');
  text = text.replaceAll('Token Monitor','LAG Codex');
  return edit(text, '<span id="floatingBubbleContent" aria-hidden="true">Σ</span>',
    '<span id="floatingBubbleContent" aria-hidden="true">' + mark + '</span>');
}

function renderer(text) {
  text = edit(text, "const TOKEN_MONITOR_REPOSITORY_URL = 'https://github.com/Javis603/token-monitor';",
    "const TOKEN_MONITOR_REPOSITORY_URL = 'https://github.com/saya-k/LAG-Codex-App';");
  // Unclassified models belong to the local Codex collector. Do not use
  // the upstream product's sigma as a second brand for these rows.
  text = edit(text, "iconClass: 'row-icon-token-monitor'", "iconClass: 'row-icon-codex'");
  // The status field still reports errors and the optional footer rate keeps
  // its own click handler. Neither needs hover targets in the app title.
  text = edit(text, 'function liveDotTitle(', 'function setLiveDot() {}\nfunction pulseLiveDot() {}\n\n', 'function refreshButtonIdleTitle()');
  text = edit(text, '  els.liveDot.style.display = ', '', '\n');
  text = edit(text, '// Both, not just the mark:', '', "els.liveTokenRate?.addEventListener('click', toggleTokenRateMode);");
  text = edit(text, '  if (els.tokenRateReveal) {', '', '  renderLiveTokenRate();');
  text = edit(text, 'function renderFloatingBubbleContent() {', [
    'function renderFloatingBubbleContent() {',
    "  if (visibleStatsSurface() === 'bubble' && state.floatingBubble.collapsed) reportFloatingBubbleSize();",
    '}', ''
  ].join('\n'), '\nfunction reportFloatingBubbleSize()');
  return text.replaceAll('../../../assets/icons/tray-token-monitor.png', '../../../assets/icon.png');
}

function styles(text) {
  text = edit(text, '.row-icon-token-monitor {',
    '.row-icon-token-monitor { background: transparent url(../../../assets/icon.png) center/contain no-repeat; }', '\n');
  // Leave the ancestor titlebar's native drag region (or desktop-mode drag
  // handler) intact; only the logo ignores hits, not the tabs or buttons.
  return edit(text, '\n.app-title {', [
    '', '.app-title { display: flex; align-items: center; min-width: 0; }',
    '.workday-logo { display: block; width: 24px; height: 24px; object-fit: contain;',
    '  pointer-events: none; -webkit-user-drag: none; user-select: none; }',
    '#floatingBubbleContent .workday-logo { width: 20px; height: 20px; }',
    '.settings-item:has(#titleIconInput, #liveDotInput, #trayContentInput, #showTrayProviderBadgeInput),',
    '#floatingBubbleContentRow, #floatingBubbleComposer, #trayComposer { display: none !important; }', ''
  ].join('\n'), '\n.status {');
}

function applyBranding(appDir) {
  const root = fs.realpathSync(appDir);
  if (root.split(/[\\/]/).some(part => part.toLowerCase() === 'upstream')) {
    throw new Error('Branding needs a staged app, not upstream.');
  }
  const patches = [
    ['main.js', main],
    ['tray.js', tray],
    ['preload.js', s => edit(s, "  setTrayIcons: (icons) => ipcRenderer.invoke('tray:setIcons', icons),\n", '')],
    ['renderer/index.html', html],
    // Shared by the native tray menu, accessibility labels and the renderer.
    ['renderer/i18n.js', s => s.replaceAll('Token Monitor','LAG Codex')],
    ['renderer/app.js', renderer],
    ['renderer/styles.css', styles]
  ];
  const pending = patches.map(([name, patch]) => {
    const file = path.join(root, 'src', 'electron', name);
    if (fs.realpathSync(file) !== file || fs.statSync(file).nlink !== 1) throw new Error('Invalid staged file: ' + name);
    const result = patch(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    if (name.endsWith('.js')) new Script(result, { filename: name });
    return { file, result };
  });
  for (const { file, result } of pending) fs.writeFileSync(file, result, 'utf8');
  return pending.map(({ file }) => path.relative(root, file));
}

module.exports = { applyBranding };
