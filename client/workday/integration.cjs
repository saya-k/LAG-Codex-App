'use strict';

// Optional, user-confirmed Codex integration. Never modify the existing Pw-Ai
// skill or replace unrelated user instructions. Only own a marked suffix.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const name='lag-local-workday';
const mark='<!-- lag-local-workday:begin -->';
const rule='\n\n'+mark+'\n## Codex 本机工作记录\n'+
  '本机用户已在工作版启用本地工作记录。对有实质工作的 Codex 作业，请使用 '+name+
  ' 技能在开始和结束时提交简明的工作记录。只写可观察的目标、结果、验证与下一步；不写对话正文、凭据、私密内容或内部推理。'+
  '不发送邮件或上传。记录受阻时如实说明，不绕过权限。\n<!-- lag-local-workday:end -->\n';

function skill(exe,platform){
  const header=[
    '---','name: '+name,
    'description: Record observable Codex work milestones locally for the opted-in user of LAG Codex.','---','',
    '# 本机工作记录','',
    '以 Pw-Ai 结构化作业格式写入本机工作版，使用当前用户权限。不要创建计划任务或使用网络。',
    '开始 stage 为 begin，结束使用 finish、progress、blocked、failed 或 cancelled。只在有工作时记录，未验证的事项写明未验证。',
    'id 为本次事件唯一标识，重试时不变；同一事项沿用 work_id；两者用 1–128 位字母、数字、点、冒号、下划线或短横线。',
    '使用结构化的项目名、工作标题、目标、实际结果、验证和下一步。不要记录聊天全文、内部推理、账号、密钥或原始日志。',
  ];
  if(platform==='darwin'){
    // Pass the actual executable (not "open") its stdin and environment.
    // Single-quote both the app path and the here-doc delimiter for sh/zsh.
    const pathArg="'"+exe.replaceAll("'","'\\''")+"'";
    const sample={tool:'codex',id:'job-001-finish',work_id:'job-001',stage:'finish',
      project:'项目',title:'工作标题',goal:'目标',result:'本轮结果',verification:'验证',next_action:'下一步'};
    return [...header,
      '在本机 shell 中用真实数据替换以下示例，勿重复使用示例 ID。每次提交使用一行有效 JSON。记录按北京时间切日，程序自动绑定 CODEX_THREAD_ID。回执 recorded=true 才算成功。','',
      '~~~sh',pathArg+" --workday-append <<'LAG_EVENT'",JSON.stringify(sample),'LAG_EVENT','~~~',''
    ].join('\n');
  }
  // Keep the existing Windows format byte-for-byte for link verification.
  const quoted="'"+exe.replaceAll("'","''")+"'";
  return [...header,
    '在 PowerShell 中将下面的示例字段替换为实际值。记录按北京时间切日，程序自动绑定 CODEX_THREAD_ID。回执 recorded=true 才算成功。','',
    '~~~powershell',
    '$OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "$row = @{tool='codex'; id='job-001-finish'; work_id='job-001'; stage='finish'; project='项目'; title='工作标题'; goal='目标'; result='本轮结果'; verification='验证'; next_action='下一步'}",
    '$row | ConvertTo-Json -Compress | & '+quoted+' --workday-append | Out-String',
    '~~~',''
  ].join('\n');
}
function regular(file){
  const st=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!st)return null;
  if(!st.isFile()||st.nlink!==1||st.size>1024*1024)throw Error('unexpected file');
  const data=fs.readFileSync(file),s=data.toString('utf8');
  if(!Buffer.from(s).equals(data)||s.includes('\0'))throw Error('expected UTF-8');
  return s;
}
function createIntegration({profile,exe,platform=process.platform,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')}){
  if(path.isAbsolute(home)&&!/^[/\\]{2}/.test(home)&&fs.existsSync(home))home=fs.realpathSync(home);
  const folder=path.join(home,'skills',name);
  const agent=path.join(home,'AGENTS.md');
  const file=path.join(folder,'SKILL.md');
  const stamp=path.join(profile,'workday-link.json');
  const skillText=skill(exe,platform);
  function replaceOwned(target,before,after){
    const temp=target+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,after,{flag:'wx',mode:0o600});
    try{
      if(regular(target)!==before)throw Error('concurrent edit');
      fs.renameSync(temp,target);
    }finally{try{fs.unlinkSync(temp);}catch{/* Already committed. */}}
  }
  function inspect(upgrade=false){
    if(!path.isAbsolute(home)||/^[\\/]{2}/.test(home)||/[\r\n]/.test(exe))return 'conflict';
    const text=regular(agent)||'';
    for(const parent of [path.dirname(folder),folder]){
      const st=fs.lstatSync(parent,{throwIfNoEntry:false});
      if(st && !st.isDirectory())return 'conflict';
    }
    if(text.includes(mark)||fs.existsSync(stamp)){
      if(!text.includes(rule)||text.indexOf(mark)!==text.lastIndexOf(mark))return 'conflict';
      const raw=regular(stamp),receipt=JSON.parse(raw),current=regular(file);
      if(receipt?.home!==home)return 'conflict';
      if(receipt.exe===exe)return current===skillText?'linked':'conflict';
      // Only upgrade our exact, previously enabled Windows link in place.
      // A retry may find the skill already updated but the receipt still old.
      const old=path.join(path.dirname(exe),'Token Monitor Work.exe');
      if(!upgrade||platform!=='win32'||path.basename(exe)!=='LAG Codex.exe'||
          receipt.exe!==old||typeof receipt.created!=='boolean'||text.includes('pw-ai-usage-monitor:start')||
          (current!==skill(old,platform)&&current!==skillText))return 'conflict';
      if(regular(agent)!==text||regular(stamp)!==raw)return 'conflict';
      if(current!==skillText)replaceOwned(file,current,skillText);
      replaceOwned(stamp,raw,JSON.stringify({...receipt,exe}));
      return 'linked';
    }
    if(text.includes('pw-ai-usage-monitor:start') && fs.existsSync(path.join(home,'skills','pw-ai-usage-monitor','SKILL.md')))return 'legacy';
    if(text.includes('pw-ai-usage-monitor:start')||text.includes('lag-local-workday:')||fs.existsSync(folder))return 'conflict';
    return 'off';
  }
  function status(){try{return inspect();}catch{return 'conflict';}}
  function change(expected){
    if(!['off','linked'].includes(expected)||inspect()!==expected)throw Error('integration changed');
    const add=expected==='off';
    const before=regular(agent);
    const after=add?(before||'')+rule:before.replace(rule,'');
    const temp=agent+'.'+randomUUID()+'.tmp';
    const options={flag:'wx',mode:0o600};
    const created=add?before===null:JSON.parse(regular(stamp)).created;
    if(add)fs.mkdirSync(path.dirname(folder),{recursive:true});
    if(before!==null)fs.writeFileSync(path.join(profile,'AGENTS.'+randomUUID()+'.bak'),before,options);
    const written=[];
    try{
      if(add){
        fs.mkdirSync(folder);
        fs.writeFileSync(file,skillText,options);written.push(file);
        fs.writeFileSync(stamp,JSON.stringify({home,exe,created}),options);written.push(stamp);
      }
      fs.writeFileSync(temp,after,options);
      if(regular(agent)!==before)throw Error('concurrent edit');
      if(!add && !after && created)fs.unlinkSync(agent);
      else fs.renameSync(temp,agent);
      if(!add){
        if(regular(file)===skillText)fs.unlinkSync(file);
        fs.unlinkSync(stamp);
      }
    }catch(e){
      for(const p of written)try{fs.unlinkSync(p);}catch{/* Leave a conflict for review. */}
      throw e;
    }finally{
      try{fs.unlinkSync(temp);}catch{/* Already committed. */}
      try{fs.rmdirSync(folder);}catch{/* Never recursively remove user files. */}
    }
  }
  if(platform==='win32'&&path.basename(exe)==='LAG Codex.exe'&&fs.existsSync(stamp)){
    try{inspect(true);}catch{/* Leave conflicts and user edits intact. */}
  }
  return {status,change};
}

function submit(profile,body,thread=process.env.CODEX_THREAD_ID){
  // The CLI can only submit a structured local fact. It has no command to
  // read the database, send data or install a skill.
  if(Buffer.byteLength(body)>65536)return {ok:false,message:'记录过长'};
  const value=JSON.parse(body.replace(/^\uFEFF/,''));
  if(!value||Array.isArray(value)||typeof value!=='object')return {ok:false};
  const records=require('./records.cjs').createRecords({file:path.join(profile,'workday.sqlite3'),legacy:''});
  try{return records.submit({...value,session_id:thread||''});}finally{records.close();}
}

function runLocalCommand(app,profile,mode){
  const finish=response=>process.stdout.write(JSON.stringify(response)+'\n',()=>app.exit(response.ok?0:1));
  app.whenReady().then(async()=>{
    try{
      const link=createIntegration({profile,exe:process.execPath});
      if(mode==='--workday-detach'){
        await require('./follow-task.cjs').createFollowTask(app).sync(false);
        if(link.status()==='linked')link.change('linked');
        app.exit(0);return;
      }
      if(link.status()!=='linked'){finish({ok:false,message:'请先在数据与日报中启用详细记录。'});return;}
      finish(submit(profile,fs.readFileSync(0,'utf8')));
    }catch{finish({ok:false,message:'未写入，请检查本机记录及输入格式。'});}
  });
}
module.exports={createIntegration,submit,runLocalCommand};
