'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {ROOT}=require('../../../upstream.js');
const {workManifest}=require('../stage.cjs');
const pkg=require('../package.json');
const root=require('../../../package.json');

test('work edition keeps its installed identity but never inherits upstream author or support URLs',()=>{
  const original={author:'Other',homepage:'https://example.org/',bugs:{url:'https://example.org/issues'},
    dependencies:{runtime:'1'},engines:{node:'>=22'},main:'old.cjs',version:'0.0.0'};
  const manifest=workManifest(original);
  assert.equal(manifest.name,'open-token-monitor-work');
  assert.equal(manifest.productName,'LAG Codex');
  assert.equal(manifest.main,'workday/entry.cjs');
  assert.equal(manifest.version,pkg.version);
  assert.deepEqual(manifest.dependencies,original.dependencies);
  assert.deepEqual(manifest.engines,original.engines);
  for(const m of [root,pkg,manifest]){
    assert.equal(m.author,'saya-k');
    assert.equal(m.homepage,'https://github.com/saya-k/LAG-Codex-App');
    assert.equal(m.bugs.url,m.homepage+'/issues');
    assert.equal(m.repository.url,m.homepage+'.git');
  }
  assert.equal(original.author,'Other');
  assert.ok(fs.readFileSync(path.join(ROOT,'LICENSE'),'utf8').includes('Copyright (c) 2026 markku636'));
});

test('both landing pages offer the two installers and credit original projects',()=>{
  for(const name of ['README.md','README.en.md']){
    const page=fs.readFileSync(path.join(ROOT,name),'utf8');
    for(const file of ['LAG-Codex-Setup.exe','LAG-Codex-macOS-universal.dmg']){
      assert.ok(page.includes(pkg.homepage+'/releases/latest/download/'+file));
    }
    for(const person of ['saya-k','markku636','Javis603'])assert.ok(page.includes('github.com/'+person));
  }
});
