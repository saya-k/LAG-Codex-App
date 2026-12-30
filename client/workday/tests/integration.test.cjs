'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createIntegration,submit}=require('../integration.cjs');
const {createRecords}=require('../records.cjs');
const {todayKey}=require('../daily.cjs');
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wd-integration-'));
  const home=path.join(dir,'codex');
  const agent=path.join(home,'AGENTS.md');
  const skill=path.join(home,'skills','lag-local-workday','SKILL.md');
  const exe=path.join(dir,"user's app.exe");
  fs.mkdirSync(home);
  t.after(()=>{
    const entries=fs.readdirSync(dir,{recursive:true,withFileTypes:true});
    for (const e of entries.reverse()) {
      const item=path.join(e.parentPath,e.name);
      if(e.isDirectory())fs.rmdirSync(item);else fs.unlinkSync(item);
    }
    fs.rmdirSync(dir);
  });
  return {agent,skill,dir,home,link:createIntegration({profile:dir,home,exe,platform:'win32'})};
}
test('explicitly link and detach without replacing other Codex rules or concurrent user additions',t=>{
  const {link,agent,skill,dir}=setup(t);
  const original='\ufeff## 我的项目\r\n请保留。';
  fs.writeFileSync(agent,original);
  assert.equal(link.status(),'off');
  link.change('off');
  assert.equal(link.status(),'linked');
  assert.match(fs.readFileSync(skill,'utf8'),/user''s app\.exe/);
  assert.throws(()=>link.change('off'));
  const backup=fs.readdirSync(dir).find(n=>n.endsWith('.bak'));
  assert.equal(fs.readFileSync(path.join(dir,backup),'utf8'),original);
  fs.appendFileSync(agent,'\n新增');
  link.change('linked');
  assert.equal(fs.readFileSync(agent,'utf8'),original+'\n新增');
  assert.equal(fs.existsSync(skill),false);
});
test('the macOS skill uses a literal POSIX path and quoted JSON stdin, including when the app path contains apostrophes',t=>{
  const {agent,skill,dir,home}=setup(t);
  const exe="/Applications/团队 A's $Demo.app/Contents/MacOS/Token Monitor Work";
  const make=()=>createIntegration({profile:dir,exe,home,platform:'darwin'});
  const link=make();
  assert.equal(link.status(),'off');
  link.change('off');
  const text=fs.readFileSync(skill,'utf8');
  assert.doesNotMatch(text,/PowerShell|ConvertTo-Json|Out-String/i);
  const code=text.split('~~~sh\n')[1].split('\n~~~')[0].split('\n');
  assert.equal(code[0],"'"+exe.replaceAll("'","'\\''")+"' --workday-append <<'LAG_EVENT'");
  assert.equal(JSON.parse(code[1]).tool,'codex');
  assert.equal(code[2],'LAG_EVENT');
  assert.equal(make().status(),'linked');
  make().change('linked');
  assert.equal(fs.existsSync(agent),false);
  assert.equal(fs.existsSync(skill),false);
});
test('preserve an existing Pw-Ai link, flag partial or user-edited installations without deleting them',t=>{
  const {link,agent,skill,home}=setup(t);
  const legacy=path.join(home,'skills','pw-ai-usage-monitor','SKILL.md');
  fs.mkdirSync(path.dirname(legacy),{recursive:true});
  fs.writeFileSync(legacy,'existing');
  fs.writeFileSync(agent,'<!-- pw-ai-usage-monitor:start -->');
  assert.equal(link.status(),'legacy');
  assert.throws(()=>link.change('off'));
  assert.equal(fs.readFileSync(legacy,'utf8'),'existing');
  assert.equal(fs.existsSync(skill),false);
});
test('fresh install, a modified skill cannot be removed by uninstall',t=>{
  const {link,agent,skill}=setup(t);
  link.change('off');
  link.change('linked');
  assert.equal(fs.existsSync(agent),false);
  link.change('off');
  fs.appendFileSync(skill,'my note');
  assert.equal(link.status(),'conflict');
  assert.throws(()=>link.change('linked'));
  assert.match(fs.readFileSync(skill,'utf8'),/my note$/);
});
test('an opted-in Windows link follows only a verified same-folder executable rename',t=>{
  const {dir,home,agent,skill}=setup(t);
  const attach=name=>createIntegration({profile:dir,home,exe:path.join(dir,name),platform:'win32'});
  const old=attach('Token Monitor Work.exe');
  old.change('off');
  const before=fs.readFileSync(agent);
  const receipt=path.join(dir,'workday-link.json'),saved=fs.readFileSync(receipt);
  assert.equal(attach('other/LAG Codex.exe').status(),'conflict');
  assert.equal(old.status(),'linked');
  assert.equal(attach('LAG Codex.exe').status(),'linked');
  assert.match(fs.readFileSync(skill,'utf8'),/LAG Codex\.exe/);
  assert.deepEqual(fs.readFileSync(agent),before);
  fs.writeFileSync(receipt,saved);
  const recovered=attach('LAG Codex.exe');
  assert.equal(recovered.status(),'linked');
  recovered.change('linked');
  assert.equal(fs.existsSync(agent),false);
});
test('a renamed Windows installation leaves edited or revoked links alone',t=>{
  const {dir,home,agent,skill}=setup(t);
  const attach=name=>createIntegration({profile:dir,home,exe:path.join(dir,name),platform:'win32'});
  attach('Token Monitor Work.exe').change('off');
  const receipt=path.join(dir,'workday-link.json'),saved=fs.readFileSync(receipt);
  const original=fs.readFileSync(skill);
  fs.appendFileSync(skill,'edited');
  assert.equal(attach('LAG Codex.exe').status(),'conflict');
  assert.match(fs.readFileSync(skill,'utf8'),/edited$/);
  fs.writeFileSync(skill,original);
  fs.unlinkSync(agent);
  assert.equal(attach('LAG Codex.exe').status(),'conflict');
  assert.deepEqual(fs.readFileSync(skill),original);
  assert.deepEqual(fs.readFileSync(receipt),saved);
});
test('CLI receipt deduplicates a retry; completion supersedes the matching local activity',t=>{
  const {dir}=setup(t);
  const db=createRecords({file:path.join(dir,'workday.sqlite3'),legacy:''});
  try {
    db.observe({date:todayKey(),projects:[{name:'包装',chats:[{title:'样品',tokens:18,id:'a'}]}]});
    const body=JSON.stringify({work_id:'work.a',id:'work.a.1',session_id:'other',project:'包装',title:'样品',
      stage:'finish',result:'交付打样',verification:'复核通过',next_action:'无'});
    assert.equal(submit(dir,body,'a').recorded,true);
    assert.equal(submit(dir,body,'a').duplicate,true);
    const result=db.readDay(todayKey());
    assert.equal(result.items.length,1);
    assert.equal(result.items[0].source,'agent');
    assert.equal(result.items[0].status,'done');
    assert.equal(submit(dir,' '.repeat(65537),'a').ok,false);
    assert.equal(submit(dir,'[]','a').ok,false);
  }finally{db.close();}
});
