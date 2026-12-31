'use strict';

// Workday has a single Codex dashboard. Patch the staged Electron
// sources only, after the normal workday overlay and the icon overlay.
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

function edit(source, anchor, replacement, until) {
  const i = source.indexOf(anchor);
  const j = until ? source.indexOf(until, i + anchor.length) : i + anchor.length;
  if (i < 0 || j < 0 || source.lastIndexOf(anchor) !== i) {
    throw new Error('Codex focus: missing or ambiguous seam ' + anchor);
  }
  return source.slice(0, i) + replacement + source.slice(j);
}

const controls = [
  'windowBehaviorInput', 'keepAboveTaskbarInput', 'windowGlassEffectLabel',
  'windowsBackdropInput', 'macBackdropInput', 'glassInput', 'blurInput', 'zoomInput',
  'themePresetChips', 'interfaceFontPreset', 'displayFontPreset', 'resetThemeColorsButton'
];

function settingsHtml(source) {
  for (const id of controls) {
    if (!source.includes('id="' + id + '"')) throw new Error('Missing preference: ' + id);
  }
  // Reuse the collection card as the data/report card. Unavailable sections
  // keep their elements for the original renderer but are not menu options.
  let s = edit(source, 'data-settings-section="tools"', 'data-settings-section="workday"');
  s = edit(s, 'aria-controls="toolsSettingsDetails"', 'aria-controls="workdaySettingsDetails"');
  s = edit(s, 'id="toolsSettingsDetails"', 'id="workdaySettingsDetails"');
  s = edit(s, 'id="toolsSettingsSummary"', 'id="workdaySettingsSummary"');
  s = edit(s, 'data-i18n="settings.sections.collection">Collection</span>', '>数据与日报</span>');
  for (const id of ['limits','subscriptions','sync']) {
    s = edit(s, 'data-settings-section="'+id+'"', 'data-workday-inactive="'+id+'"');
  }
  s = edit(s, 'data-i18n="settings.display.windowBehaviorNote">',
    '>窗口会记住位置和尺寸。固定在桌面时，窗口位于其他应用下方，不能拖动或改变大小，仍可点击。', '</span>');
  const panel = '<section id="settingsPanel" class="settings-panel hidden">';
  const title = text => '<span class="settings-item-text"><span class="settings-item-title">'+text+'</span></span>';
  const note = text => '<span class="settings-note settings-item-desc">'+text+'</span>';
  const toggle = (id,label,info='') => '<label class="checkbox-label settings-item">'+title(label)+
    '<input id="'+id+'" type="checkbox" disabled />'+(info ? note(info) : '')+'</label>';
  const value = (id,label) => '<div class="settings-item">'+title(label)+'<span class="settings-item-value" id="'+id+'">—</span></div>';
  const button = (id,label) => '<button class="wd-setting-button" type="button" id="'+id+'">'+label+'</button>';
  const afterData = '<div class="settings-group settings-collapsible-group settings-limits-group">';
  const footerSlot = '<span id="footerActionSlot">';
  s = edit(s, footerSlot, '<button id="wdCompanyBadge" type="button" aria-controls="wdCompany" hidden>'+
    '<span class="wd-company-prefix">公司 · </span><span id="wdCompanyBadgeText"></span></button>\n        '+footerSlot);
  s = edit(s, afterData, `<div class="settings-group settings-collapsible-group">
          <button class="settings-section-toggle" type="button" data-settings-section="updates" aria-expanded="false" aria-controls="updatesSettingsDetails">
            <span class="settings-section-heading"><span class="settings-section-icon settings-section-icon-sync" aria-hidden="true"></span><span>更新</span></span>
            <span class="settings-section-meta"><span id="updatesSettingsSummary" class="settings-section-summary"></span>
              <span id="wdUpdateBadge" hidden>NEW</span><span class="settings-section-disclosure" aria-hidden="true"></span></span>
          </button>
          <div id="updatesSettingsDetails" class="settings-section-details hidden">
            <div id="wdUpdates" class="settings-subgroup">
              ${value('wdVersion','当前版本')}
              ${toggle('wdAutoUpdate','自动检查更新','启动后及每 12 小时检查。关闭提醒后仍核对大版本。确认后才会下载并重启 LAG Codex。')}
              <div id="wdReleaseSlot">
                <div id="wdRelease">
                  <div class="wd-setting-line">
                    <span id="wdReleaseLabel"></span>${button('wdCheckUpdates','检查更新')}
                  </div>
                  <p id="wdRequiredNote" hidden>此大版本需要更新后才能继续使用。无法安装时可前往发布页手动下载。</p>
                  <div id="wdReleaseNotes" hidden tabindex="0" role="region" aria-label="更新内容" dir="auto"></div>
                  <progress id="wdUpdateProgress" aria-label="下载进度" max="100" hidden></progress>
                  <span id="wdUpdateNote" role="status" aria-live="polite"></span>
                  <div class="wd-update-actions">
                    ${button('wdOpenRelease','前往发布页 ↗')}
                    ${button('wdCancelUpdate','取消')}
                    ${button('wdQuitUpdate','退出')}
                    ${button('wdInstallUpdate','更新并重启')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="wdCompanyRow" class="settings-group">
          <div class="settings-section-heading wd-company-heading">公司接入（可选）</div>
          <div id="wdCompany">
            <span id="companySettingsSummary" role="status" tabindex="-1">正在读取上报状态…</span>
            <div id="wdOptIn" hidden>
              <p>个人使用无需申请。仅限获授权的工作设备。审批后同步用量、设备与用户名、项目和标题给公司，请勿在标题中写入敏感信息。</p>
              <button class="wd-setting-button" type="button" id="wdRequestReview">了解并申请接入</button>
            </div>
            <div id="wdCompanyWaiting" hidden>
              <span id="wdCompanyDeviceRef"></span>
              <span>申请时向 stats.yzclab.cn 发送设备名、随机标识和申请凭据。请与管理员核对设备标识。</span>
              <span>管理员批准后才会自动上报用量、项目名、对话标题和工作标题。退出后不再自动申请。</span>
            </div>
            <div id="wdCompanyControls" hidden>
              <span id="wdCompanyLast"></span>
              <span id="wdCompanyScope"></span>
              <span>从管理员批准后首次接入当天起（含当天），每 5 分钟上报，按北京时间回补最近 30 天内的记录，含接入当天较早的记录。不上传正文、文件或密码。</span>
              <span>可随时暂停或退出。恢复后会补报，退出后不再自动申请。</span>
            </div>
            <div id="wdCompanyActions" class="wd-company-actions" hidden>
              ${button('wdCompanyPause','暂停上报')}
              ${button('wdCompanyDisconnect','退出公司上报')}
            </div>
            <span id="wdCompanyNote" role="status" aria-live="polite"></span>
            <button class="wd-setting-button" id="wdCompanyRetry" type="button" hidden>重新读取状态</button>
          </div>
        </div>
        ${afterData}`);
  return edit(s, panel, `
      <div id="workdayPreferences">
        <button type="button" id="workdayBack" class="back-home-button"><span class="back-home-icon" aria-hidden="true"></span>返回</button>
        <span id="wdSettingsMessage" role="status" aria-live="polite"></span>
      </div>
      ${panel}
        <div id="workdaySections"></div>
        <div id="workdayUnused" hidden inert>
          <div id="wdGeneral" class="settings-subgroup">
            ${toggle('wdAutoStart','登录时启动')}
            ${toggle('wdFollowCodex','跟随 Codex',process.platform==='win32'
              ? '标准安装版使用当前用户的计划任务随 Codex 桌面版启动。关闭最后一个窗口后自动退出，最小化不退出。'
              : 'Codex 关闭后隐藏到托盘并暂停采集，重新打开后继续。建议同时开启登录时启动。')}
            ${toggle('wdCloseToTray','关闭时收起到托盘','关闭此项后，点击 × 退出工作版。')}
          </div>
          <div id="wdHome" class="settings-subgroup">
            <div id="wdModules" aria-label="主界面模块"></div>
            <div class="wd-setting-line"><span class="settings-note">用箭头排序，每个时段至少显示一项。</span>
              ${button('wdRestoreOrder','恢复默认')}</div>
          </div>
          <div id="wdWindow" class="settings-subgroup settings-window-group">
            ${note('双击左上角 Logo 切换迷你窗，按 Esc 也可恢复。')}
          </div>
          <div id="wdPresets" class="settings-subgroup settings-theme-group"></div>
          <div id="wdAppearance" class="settings-subgroup settings-appearance-group"></div>
          <div id="wdFonts" class="settings-subgroup"></div>
          <div id="wdDefaults" class="wd-setting-line">${button('wdResetAppearance','恢复默认外观')}</div>
          <div id="wdData" class="settings-subgroup">
            <label class="settings-item">${title('用量刷新间隔')}
              <select id="wdRefreshSeconds" disabled><option value="15">15 秒</option>
                <option value="30">30 秒</option><option value="60">60 秒</option></select>
            </label>
            ${value('wdLastAt','最近采集')}
            ${toggle('wdRecording','自动归集活动','根据当天用量，在本机记录项目和对话标题，生成待确认项。不保存对话正文，不发邮件。详细记录单独管理。')}
            ${value('wdCount','内置工作记录')}
            <div class="settings-item">${title('Codex 详细作业记录')}${button('wdIntegration','检测中')}
              <span id="wdIntegrationNote" class="settings-note settings-item-desc"></span>
            </div>
            <div class="settings-item">${title('Word 默认目录')}${button('wdChooseFolder','选择目录')}
              <span id="wdFolder" class="settings-note settings-item-desc" dir="auto"></span>
            </div>
            <div class="wd-setting-line"><span class="settings-note">可在日报中手动补充成果。</span>
              ${button('wdOpenReport','打开工作日报')}</div>
          </div>
        </div>`);
}

// Runs just before upstream installs its own scroll anchors and animation
// wrappers. Preserve the actual controls; do not duplicate IDs or listeners.
function localPreferences(document, isSettingsPanelOpen, els, resetAppearance) {
  const get = id => document.getElementById(id);
  const pool = get('workdayUnused');
  const sections = get('workdaySections');
  for (const [id,items] of Object.entries({
    general:['wdGeneral'],main:['wdHome'],window:['wdWindow'],
    appearance:['wdPresets','wdAppearance','wdFonts','wdDefaults'],workday:['wdData'],updates:['wdUpdates']
  })) {
    const details = get(id+'SettingsDetails');
    const group = details.closest('.settings-collapsible-group');
    pool.append(...details.children);
    details.append(...items.map(get));
    sections.append(group);
  }
  sections.append(get('wdCompanyRow'));
  for (const id of ['windowBehaviorInput','keepAboveTaskbarInput']) {
    get('wdWindow').append(get(id).closest('.settings-item'));
  }
  for (const id of ['windowGlassEffectLabel','windowsBackdropInput','macBackdropInput','glassInput','blurInput','zoomInput']) {
    get('wdAppearance').append(get(id).closest('.settings-item'));
  }
  get('wdPresets').append(get('resetThemeColorsButton').closest('.settings-note-row'),get('themePresetChips'));
  get('wdFonts').append(get('interfaceFontPreset').closest('.settings-font-controls'));
  get('wdResetAppearance').addEventListener('click', async () => {
    try { await resetAppearance(); }
    catch { get('wdSettingsMessage').textContent = '未能恢复默认外观'; }
  });
  function close() {
    if (!isSettingsPanelOpen()) return;
    els.settingsButton.click();
    els.settingsButton.focus({preventScroll:true});
  }
  get('workdayBack').addEventListener('click', close);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && isSettingsPanelOpen()) {
      event.preventDefault();
      close();
    }
  });
}

function settingsRenderer(source) {
  let s = edit(source, 'const SETTINGS_SECTION_IDS = [',
    "const SETTINGS_SECTION_IDS = ['general', 'main', 'window', 'appearance', 'workday', 'updates'", '];');
  s = edit(s, "  details?.classList.toggle('hidden', !open);\n  group?.classList.toggle('expanded', open);",
    "  details?.classList.toggle('hidden', !open);\n  details?.toggleAttribute('inert', !open);\n  group?.classList.toggle('expanded', open);");
  // Reveal update actions instead of pinning the section header.
  s = edit(s, 'function shouldAnchorSettingsScroll(section, expanding) {',
    "function shouldAnchorSettingsScroll(section, expanding) {\n  if (section === 'updates') return false;");
  s = edit(s, 'function settingsSectionSummary(section) {', [
    'function settingsSectionSummary(section) {',
    "  if (['general','main','workday','updates'].includes(section)) return document.getElementById(section+'SettingsSummary').textContent;"
  ].join('\n'));
  s = edit(s, "  els.shell.classList.toggle('desktop-mode', settings?.windowBehavior === 'desktop');",
    "  els.shell.classList.toggle('desktop-mode', (settings?.windowBehavior ?? state.settings?.windowBehavior) === 'desktop');");
  s = edit(s, "  root.setProperty('--ui-font', interfaceFont);",
    "  root.setProperty('--ui-font', interfaceFont);\n  document.documentElement.toggleAttribute('data-wd-font', Boolean(source.interfaceFontFamily));");
  return edit(s, 'initSettingsAnimationWrappers();\nsetupSettingsSections();', [
    '(' + localPreferences.toString() + ')(document,isSettingsPanelOpen,els,()=>saveSettings({',
    '  themeColors:{}, glassOpacity:defaultAppearance.glassOpacity, glassBlur:defaultAppearance.glassBlur,',
    '  zoomFactor:defaultAppearance.zoomFactor, systemGlass:defaultAppearance.systemGlass,',
    '  windowsBackdrop:defaultAppearance.windowsBackdrop, macBackdrop:defaultAppearance.macBackdrop,',
    "  interfaceFontFamily:'', displayFontFamily:fontSettingsApi.DEFAULT_DISPLAY_FONT",
    '}));',
    'initSettingsAnimationWrappers();',
    'setupSettingsSections();'
  ].join('\n'));
}

function renderer(source) {
  // Validate restored state and all subsequent navigation, not just the DOM.
  let s = edit(source, 'const viewPeriodValues = new Set(', `const viewPeriodValues = new Set(['today', 'last7', 'last30']);
const viewBreakdownValues = new Set(['home', 'model']);
`, 'const HOME_MODULE_OPTIONS =');
  s = edit(s, 'function availableBreakdownIds() {',
    "function availableBreakdownIds() { return ['home', 'model']; }\n\n", 'function visibleBreakdownOrder()');
  s = edit(s, 'function renderViewSwitcher(', 'function renderViewSwitcher() {}\n\n', 'function homeModuleShell(');
  // Preserve the native model drilldown, keyboard navigation and back button.
  // The local limits snapshot has no account-management destination.
  s = edit(s, '  module.tabIndex = 0;', "  if (kind === 'model') {\n  module.tabIndex = 0;");
  s = edit(s, "  const head = document.createElement('div');\n  head.className = 'home-module-head';",
    "  }\n  const head = document.createElement('div');\n  head.className = 'home-module-head';");
  s = edit(s, "state.breakdown === 'home' || !state.homeReturnVisible", "state.breakdown !== 'model'");
  s = edit(s, "  if (!renderBreakdownChange('home')) return;\n  if (event.detail === 0) {",
    "  if (!renderBreakdownChange('home')) return;\n  if (event.detail === 0) {\n    els.homePanel.querySelector('.home-module-model')?.focus({preventScroll:true});");
  // The 7-day button reuses the old month button ID. Do not let the arrow
  // keys open an invisible menu or silently switch it back to a calendar month.
  s = edit(s, "for (const button of els.monthPeriodMenu?.querySelectorAll('[data-fixed-period]') || []) {",
    '', "els.breakdown.addEventListener('click',");
  return settingsRenderer(s);
}

function tray(source) {
  let s = edit(source, 'const OPEN_VIEW_MENU_ITEMS = [', '', 'function buildTrayMenuTemplate(');
  s = edit(s, '  const codexAccounts = Array.isArray(state.codexAccounts)', '',
    "  return [\n    {\n      label: t(state.refreshing");
  s = edit(s, "      label: t('trayMenu.openView'),",
    "      label: t('views.home'),\n      click: () => callback('onOpenView')('home')\n    },\n",
    "    { type: 'separator' },");
  return edit(s, '    ...(edgeDockItem ? [edgeDockItem] : []),\n', '');
}

const css = `
/* Only the home dashboard and model list are navigable. Keep runtime nodes for
   upstream's element bindings, never in the keyboard navigation order. */
#viewSwitcher, #toolDetailFooter, #liveTokenRate, #monthPeriodMenu,
#settingsPanel.hidden, #settingsPanel > :not(#workdaySections) { display: none !important; }
#homePanel .home-module { cursor: default; opacity: 1; }
.footer { display: flex; justify-content: flex-end; flex: none; }
@media (max-height: 280px) {
  .shell { gap: 4px; padding-block: 7px; overflow-y: auto; scrollbar-width: none; }
  .shell .total-panel { padding-block: 0; }
  .shell .total-number { margin-top: 0; font-size: clamp(20px, 15vh, 32px); }
}
#footerActionSlot .utility-actions { flex: 0 0 auto; width: auto; gap: 6px; }
#footerActionSlot .utility-actions::before { display: none; }
#footerActionSlot .utility-actions > button {
  position: static; opacity: 1; transform: none; pointer-events: auto;
}
`;

function applyFocus(appDir) {
  const root = fs.realpathSync(appDir);
  if (root.split(/[\\/]/).some(part => part.toLowerCase() === 'upstream')) {
    throw new Error('Expected a staged copy, not upstream');
  }
  const patches = [
    ['tray.js', tray], ['renderer/index.html', settingsHtml], ['renderer/app.js', renderer],
    ['renderer/styles.css', source => source + '\n' + css]
  ];
  const pending = patches.map(([name, transform]) => {
    const file = path.join(root, 'src', 'electron', name);
    if (fs.realpathSync(file) !== file || fs.statSync(file).nlink !== 1) {
      throw new Error('Invalid staged file: ' + name);
    }
    const output = transform(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    if (name.endsWith('.js')) new Script(output, { filename: name });
    return { file, output };
  });
  for (const { file, output } of pending) fs.writeFileSync(file, output, 'utf8');
}

module.exports = { applyFocus, settingsHtml, settingsRenderer };
