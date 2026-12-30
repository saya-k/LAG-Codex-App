'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..','pack',file),'utf8');
const installer=read('work.nsi');
const build=read('build.ps1');

test('Windows package, shortcuts and publisher use LAG Codex',()=>{
  assert.ok(build.includes("$entry='LAG Codex.exe'"));
  assert.ok(build.includes("$stem='LAG-Codex-Setup'"));
  assert.ok(installer.includes('!define PRODUCT "LAG Codex"'));
  assert.ok(installer.includes('!define ENTRY "LAG Codex.exe"'));
  assert.ok(installer.includes('"Publisher" "saya-k"'));
  assert.ok(installer.includes('"CompanyName" "saya-k"'));
  assert.ok(installer.includes('VIProductVersion "0.63.1.14"'));
  assert.ok(build.includes('!define MUI_ICON') && build.includes('!define MUI_UNICON'));
});

test('upgrades verify installed version, locked executable, exact Run command and shortcut ownership',()=>{
  for(let i=1;i<=14;i++)assert.ok(installer.includes('StrCmp $2 "0.63.1-work.'+i+'"'));
  for(const version of [8,9,10,11,12,13,14])assert.equal(installer.split('$UpgradeFrom != "0.63.1-work.'+version+'"').length,4);
  assert.ok(installer.includes('!define LEGACY_ENTRY "Token Monitor Work.exe"'));
  assert.ok(installer.includes('CreateFileW(w "$INSTDIR\\$5"'));
  assert.ok(installer.includes('StrCmp $3 -1 busy'));
  assert.ok(installer.includes('IShellLink::GetPath'));
  assert.ok(installer.includes('IShellLink::GetArguments'));
  assert.ok(installer.includes('== \'"$INSTDIR\\$'+'{LEGACY_ENTRY}"\''));
  assert.ok(installer.includes('== \'$INSTDIR\\$'+'{LEGACY_ENTRY}\''));
  assert.doesNotMatch(installer,/^\s*(?:RMDir\s+\/r\b|Delete\s+"[^"]*[*?])/im);
  assert.equal(installer.match(/WriteRegStr HKCU "\$\{RUN_KEY\}"/g)?.length,1);
});
