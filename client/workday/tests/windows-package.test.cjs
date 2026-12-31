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
  const version=require('../package.json').version;
  const pe=version.replace('-work.','.');
  const lock=require('../package-lock.json');
  assert.equal(lock.version,version);
  assert.equal(lock.packages[''].version,version);
  assert.ok(installer.includes('VIProductVersion "'+pe+'"'));
  assert.ok(installer.includes('"FileVersion" "'+pe+'"'));
  assert.ok(installer.includes('"ProductVersion" "'+version+'"'));
  assert.ok(installer.includes('"DisplayVersion" "'+version+'"'));
  assert.ok(build.includes("Version='"+version+"'"));
  assert.ok(read('../stage.cjs').includes("'--set-file-version','"+pe+"','--set-product-version','"+pe+"'"));
  assert.ok(read('mac.cjs').includes("buildVersion:'"+pe+"'"));
  assert.ok(build.includes('!define MUI_ICON') && build.includes('!define MUI_UNICON'));
});

test('upgrades verify installed version, locked executable, exact Run command and shortcut ownership',()=>{
  const latest=Number(require('../package.json').version.split('-work.')[1]);
  assert.ok(latest>=16);
  for(let i=1;i<=latest;i++)assert.ok(installer.includes('StrCmp $2 "0.63.1-work.'+i+'"'));
  assert.ok(installer.includes('StrCmp $2 "0.63.1-work.'+latest+'" known conflict'));
  for(let version=8;version<=latest;version++)assert.equal(installer.split('$UpgradeFrom != "0.63.1-work.'+version+'"').length,4);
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
