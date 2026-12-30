'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const JSZip = createRequire(require.resolve('docx'))('jszip');
const {buildDocx} = require('../word.cjs');

const sample = {
  available:true,date:'2026-12-29',tokens:1204098,count:18,subject:'private-subject',
  body:'untrusted',to:'private@example.test',revision:'private-revision',
  items:[
    {project:'设计 <A>',title:'包装 & 打样',time:'17:05',status:'done',result:'新版获确认。',verification:'尺寸通过。',next:'无',sessionId:'internal-id'},
    {project:'产品图册',title:'图册内页',time:'15:20',status:'blocked',result:'等待补图。',next:'核对图片。'},
    {project:'设计 <A>',title:'一组海报',time:'13:30',status:'doing',result:'已调整两版。'},
    {project:'产品图册',title:'校对',time:'10:40',status:'failed',result:'未通过。'}
  ]
};

async function unpack(data) {
  const bytes = await buildDocx(data);
  assert.ok(Buffer.isBuffer(bytes));
  const archive = await JSZip.loadAsync(bytes,{checkCRC32:true});
  const read = name => archive.file(name).async('text');
  const files = Object.keys(archive.files);
  const all = await Promise.all(files.filter(key=>/\.(xml|rels)$/.test(key)).map(read));
  return {xml:await read('word/document.xml'),footer:await read('word/footer1.xml'),all:all.join('\n')};
}

test('editable A4 report uses a native summary, grouped tasks, and page fields without transport metadata',async()=>{
  const {xml,footer,all} = await unpack(sample);
  assert.match(xml,/<w:pgSz w:w="1190[56]" w:h="1683[78]"/);
  assert.match(xml,/<w:pStyle w:val="Title"\/>/);
  assert.match(xml,/<w:tbl>.*1,204,098.*>2<.*>1 \/ 4<.*>2<.*<\/w:tbl>/s);
  assert.equal(xml.match(/w:val="Heading1"/g).length,2);
  assert.equal(xml.match(/w:val="Heading2"/g).length,4);
  assert.ok(xml.match(/<w:keepNext\/>/g).length >= 7);
  assert.equal(xml.match(/设计 &lt;A&gt;/g).length,1);
  assert.match(xml,/包装 &amp; 打样.*新版获确认。.*尺寸通过。.*一组海报.*产品图册.*核对图片。/s);
  for (const value of ['2026-12-29','17:05','已完成','进行中','受阻','未完成','下一步']) assert.ok(xml.includes(value));
  assert.match(footer,/>PAGE<.*>NUMPAGES</s);
  assert.match(all,/<dc:creator>saya-k<\/dc:creator>/);
  assert.match(all,/<dc:title>LAG Codex 工作日报 · 2026-12-29<\/dc:title>/);
  assert.doesNotMatch(all,/private-|@example\.test|untrusted|internal-id|<cp:lastModifiedBy|TargetMode="External"|<w:hyperlink|<w:altChunk/);
});

test('missing usage is distinct from zero and XML-invalid characters cannot break a report',async()=>{
  const report = {...sample,tokens:null,items:[{...sample.items[0],title:'演示\u0000标题\uFFFF 🎨',result:'',next:'无'}]};
  const {xml} = await unpack(report);
  assert.match(xml,/暂无统计/);
  assert.ok(xml.includes('演示 标题  🎨'));
  assert.match(xml,/尚未登记结果/);
  assert.doesNotMatch(xml,/下一步/);
  const zero = await unpack({...report,tokens:0});
  assert.doesNotMatch(zero.xml,/暂无统计/);
  assert.match(zero.xml,/<w:tbl>.*>0<.*<\/w:tbl>/s);
});

test('empty or unavailable days cannot create an apparently complete report',async()=>{
  await assert.rejects(buildDocx({...sample,available:false}),/empty/);
  await assert.rejects(buildDocx({...sample,items:[]}),/empty/);
});
