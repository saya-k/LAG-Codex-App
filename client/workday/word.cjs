'use strict';

// Generate an editable OOXML document from the same sanitized snapshot as the
// report window. No document template, Office process or external resources.
const {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, Packer, PageNumber,
  Paragraph, Tab, Table, TableCell, TableLayoutType, TableRow, TabStopType,
  TextRun, WidthType, convertMillimetersToTwip: mm
} = require('docx');

const navy = '153553', teal = '007D73', text = '1F3649', muted = '526A7C';
const font = {ascii:'Calibri', hAnsi:'Calibri', eastAsia:'Microsoft YaHei', cs:'Calibri'};
const statuses = new Map([
  ['done',['已完成',teal]], ['doing',['进行中','275EA3']],
  ['blocked',['受阻','A5540D']], ['failed',['未完成','A83543']]
]);
const size = {width:mm(210),height:mm(297)};
const margin = {left:mm(21),right:mm(21),top:mm(20),bottom:mm(21),footer:mm(11)};
const width = size.width - margin.left - margin.right;
const rightTab = [{type:TabStopType.RIGHT,position:width}];
const tab = () => new TextRun({children:[new Tab()]});
function run(value,points,color=text,bold=false) {
  const clean = String(value ?? '').toWellFormed().replace(/\p{Cc}|[\uFFFE\uFFFF]/gu,' ');
  return new TextRun({text:clean,font,color,bold,size:points*2});
}

function overview(items,projectCount,tokens) {
  const done = items.filter(i=>i.status === 'done').length;
  const blocked = items.filter(i=>i.status === 'blocked' || i.status === 'failed').length;
  const hasUsage = Number.isSafeInteger(tokens) && tokens >= 0;
  const metrics = [
    ['Codex 用量（Token）',hasUsage ? tokens.toLocaleString('en-US') : '暂无统计',navy],
    ['涉及项目',projectCount,navy],
    ['已完成 / 工作项',done+' / '+items.length,teal],
    ['受阻或失败',blocked,blocked ? 'A5540D' : navy]
  ];
  const widths = [mm(58),mm(32),mm(44),width-mm(58)-mm(32)-mm(44)];
  const border = {style:BorderStyle.SINGLE,size:4,color:'DCE6EA'};
  function row(header) {
    return new TableRow({cantSplit:true,tableHeader:header,children:metrics.map(([name,value,color],i)=>
      new TableCell({
        width:{size:widths[i],type:WidthType.DXA},
        shading:{fill:header ? navy : 'F1F7F7'},
        children:[new Paragraph({
          alignment:AlignmentType.CENTER,
          spacing:{before:0,after:0,line:270},
          children:[header ? run(name,10,'FFFFFF') : run(value,13,color,true)]
        })]
      })
    )});
  }
  return new Table({
    width:{size:width,type:WidthType.DXA},columnWidths:widths,layout:TableLayoutType.FIXED,
    borders:{top:border,bottom:border,left:border,right:border,insideVertical:border,insideHorizontal:border},
    margins:{left:75,right:75,top:80,bottom:80},rows:[row(true),row(false)]
  });
}

function task(item) {
  const [status,color] = item.source==='auto' ? ['待确认',muted] : statuses.get(item.status) || ['未标注',muted];
  const lines = [[item.source==='auto'?'活动':'成果',item.result || '尚未登记结果']];
  if (item.verification) lines.push(['验证',item.verification]);
  if (item.next && item.next !== '无') lines.push(['下一步',item.next]);
  // Keep short tasks together; long narratives must still flow across pages.
  const compact = lines.reduce((sum,[,value])=>sum+value.length,0) <= 180;
  const labelWidth = mm(16);
  return [
    new Paragraph({
      heading:HeadingLevel.HEADING_2, keepLines:true, keepNext:true,
      spacing:{before:170,after:64,line:300},
      children:[run(item.time,10.5,muted),run('   '+status+'   ',10.5,color,true),
        run(item.title,12,navy,true)]
    }),
    ...lines.map(([label,value],i)=>new Paragraph({
      widowControl:true,keepNext:compact && i < lines.length-1,
      indent:{left:labelWidth,hanging:labelWidth},
      tabStops:[{type:TabStopType.LEFT,position:labelWidth}],
      spacing:{before:0,after:54,line:310},
      children:[run(label,10.5,muted,true),tab(),run(value,11)]
    }))
  ];
}

function footer() {
  const pages = new TextRun({
    font,size:18,color:muted,children:['第 ',PageNumber.CURRENT,' 页，共 ',PageNumber.TOTAL_PAGES,' 页']
  });
  return new Footer({children:[new Paragraph({
    tabStops:rightTab,spacing:{before:0,after:0},
    children:[run('北京时间  ·  状态来自本机工作记录，不代表人工验收。',9,muted),tab(),pages]
  })]});
}

async function buildDocx(report) {
  if (!report?.available || !Array.isArray(report.items) || !report.items.length) throw Error('empty');
  const {date,items,tokens} = report;
  const projects = new Map();
  for (const item of items) {
    if (!projects.has(item.project)) projects.set(item.project,[]);
    projects.get(item.project).push(item);
  }
  const children = [
    new Paragraph({
      heading:HeadingLevel.TITLE,keepNext:true,tabStops:rightTab,spacing:{after:250},
      children:[run('LAG Codex 工作日报',21,navy,true),tab(),run(date,12,teal,true)]
    }),
    overview(items,projects.size,tokens)
  ];
  let index = 0;
  for (const [name,group] of projects) {
    children.push(new Paragraph({
      heading:HeadingLevel.HEADING_1,keepLines:true,keepNext:true,
      spacing:{before:310,after:100,line:310},
      border:{bottom:{style:BorderStyle.SINGLE,color:'BFDCD9',size:6,space:4}},
      children:[run(String(++index).padStart(2,'0')+'   ',13,teal,true),
        run(name,15,navy,true),run('    '+group.length+' 项工作',10,muted)]
    }));
    for (const item of group) children.push(...task(item));
  }
  const doc = new Document({
    title:'LAG Codex 工作日报 · '+date,creator:'saya-k',lastModifiedBy:'',
    styles:{default:{
      document:{run:{font,size:22,color:text}},
      title:{run:{font,size:42,color:navy}},
      heading1:{run:{font,size:30,color:navy},paragraph:{outlineLevel:0}},
      heading2:{run:{font,size:24,color:navy},paragraph:{outlineLevel:1}}
    }},
    sections:[{properties:{page:{size,margin}},footers:{default:footer()},children}]
  });
  return Packer.toBuffer(doc);
}

module.exports = {buildDocx};
