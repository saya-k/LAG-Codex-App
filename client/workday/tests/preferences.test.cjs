'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {upstream} = require('../../../upstream.js');
const fs = require('node:fs');
const {settingsHtml,settingsRenderer} = require('../focus.cjs');
const {validateSelection,moveModule,connection,updateView} = require('../preferences.js');
const original = file => fs.readFileSync(upstream('src/electron/renderer/'+file),'utf8').replace(/\r\n/g,'\n');

test('six native settings cards keep upstream animation, controls and summaries', () => {
  const html = settingsHtml(original('index.html'));
  assert.deepEqual([...html.matchAll(/data-settings-section="(\w+)"/g)].map(m=>m[1]),
    ['general','main','window','appearance','workday','updates']);
  for (const id of ['themePresetChips','glassInput','windowBehaviorInput','interfaceFontPreset','displayFontPreset',
    'workdaySettingsDetails','wdIntegration','wdOpenReport','wdAutoStart','wdCloseToTray','wdRecording','wdChooseFolder',
    'wdVersion','wdAutoUpdate','wdCheckUpdates','wdUpdateNote','wdUpdateBadge','wdReleaseNotes',
    'wdInstallUpdate','wdCancelUpdate','wdQuitUpdate','wdOpenRelease','wdUpdateProgress']) {
    assert.equal(html.split('id="'+id+'"').length,2,id);
  }
  const general=html.slice(html.indexOf('id="wdGeneral"'),html.indexOf('id="wdHome"'));
  assert.doesNotMatch(general,/wdVersion|wdAutoUpdate|wdCheckUpdates/);
  const src = settingsRenderer(original('app.js'));
  assert.match(src,/SETTINGS_SECTION_IDS = \['general', 'main', 'window', 'appearance', 'workday', 'updates'\]/);
  assert.ok(src.includes('setupSettingsSections();'));
  assert.ok(src.includes('anchorSettingsScroll(toggle, mutate)'));
  assert.ok(src.includes("details?.toggleAttribute('inert', !open)"));
  assert.ok(src.includes("settings?.windowBehavior ?? state.settings?.windowBehavior"));
  assert.ok(!src.includes("const SETTINGS_SECTION_IDS = ['general', 'main', 'window', 'appearance', 'tools'"));
});

test('release controls are idle by default and never imply a silent installation',()=>{
  for(const phase of ['idle','current','error']){
    const ui=updateView({phase});
    assert.equal(ui.badge,'');
    assert.equal(ui.canInstall,false);
    assert.equal(ui.canCancel,false);
    assert.equal(ui.prompt,false);
  }
  const state={available:true,version:'0.63.1-work.11',phase:'available',canInstall:true};
  const ui=updateView(state);
  assert.match(ui.label,/0\.63\.1-work\.11/);
  assert.equal(ui.badge,'NEW');
  assert.equal(ui.prompt,false);
  assert.equal(ui.canInstall,true);
  assert.equal(ui.canCancel,true);
  assert.equal(updateView({...state,canInstall:false}).canInstall,false);
  assert.equal(updateView({...state,show:true}).prompt,true);
  const downloading=updateView({...state,phase:'downloading',progress:36.9});
  assert.equal(downloading.percent,37);
  assert.equal(downloading.canInstall,false);
  assert.equal(downloading.canCancel,true);
  const installing=updateView({...state,phase:'installing'});
  assert.equal(installing.canCancel,false);
  assert.equal(installing.canInstall,false);
  assert.equal(installing.prompt,true);
});

test('required updates keep a modal gate even on retry or missing assets',()=>{
  for(const phase of ['available','error','checking','downloading','installing']){
    const ui=updateView({phase,required:true,canInstall:false});
    assert.equal(ui.badge,'必更');
    assert.equal(ui.prompt,true);
    assert.equal(ui.canInstall,false);
    assert.equal(ui.canCancel,false);
  }
  assert.equal(updateView({phase:'error',required:true,canInstall:true}).canInstall,true);
});

test('home controls preserve at least one usable module in every time range', () => {
  assert.equal(validateSelection(['quota','models']),true);
  assert.equal(validateSelection(['quota','models','projects']),false);
  assert.equal(validateSelection(['quota','models','activity','trend']),false);
  assert.equal(validateSelection(['quota','models','activity']),true);
  const order=['quota','models','projects','activity','trend'];
  assert.deepEqual(moveModule(order,'projects',-1),['quota','projects','models','activity','trend']);
  assert.deepEqual(moveModule(order,'trend',1),order);
  assert.deepEqual(moveModule(order,'quota',-1),order);
  assert.deepEqual(moveModule(order,'missing',1),order);
  assert.equal(order[2],'projects');
});

test('existing integrations and custom rules stay protected', () => {
  for (const mode of ['legacy','conflict','unexpected',null]) assert.equal(connection(mode).disabled,true);
  assert.equal(connection('off').disabled,false);
  assert.equal(connection('linked').disabled,false);
  assert.match(connection('linked').label,/撤销/);
});
