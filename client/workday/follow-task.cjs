'use strict';
// User-visible, current-user Task Scheduler event, not a login job. The action
// opens this installed application directly; it never runs a shell on activation.
const path = require('node:path');
const {execFile} = require('node:child_process');
const flag = '--workday-follow-codex';
const install = 'Programs\\OpenTokenMonitorWork\\LAG Codex.exe';
function installed(app, exe=process.execPath, local=process.env.LOCALAPPDATA, platform=process.platform) {
  return platform==='win32' && app.isPackaged===true && !!local &&
    path.win32.isAbsolute(local) && path.win32.join(local,install).toLowerCase()===exe.toLowerCase();
}
// No event data or user strings are interpolated into PowerShell. Use COM for
// create-only and refuse to modify a task not matching this exact action.
const scheduler = String.raw`
$ErrorActionPreference='Stop'
$enable=$env:LAG_DESKTOP_MODE -eq 'on'
$id=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$root=[Environment]::GetFolderPath('LocalApplicationData')
$exe=Join-Path $root 'Programs\OpenTokenMonitorWork\LAG Codex.exe'
if ($env:LAG_DESKTOP_TARGET -ne $exe) {throw 'Location mismatch'}
$taskName="LAG Codex - Follow desktop ($id)"
$owned='saya-k/LAG-Codex-App:follow-v1'
$arg='--workday-follow-codex'
$service=New-Object -ComObject 'Schedule.Service'
$service.Connect()
$folder=$service.GetFolder('\')
$subscription='<QueryList><Query Id="0" Path="Microsoft-Windows-AppModel-Runtime/Admin"><Select Path="Microsoft-Windows-AppModel-Runtime/Admin">*[System[EventID=201] and EventData[Data[@Name=''ApplicationName'']=''OpenAI.Codex_2p2nqsd0c76g0!App'' or Data[@Name=''ApplicationName'']=''openai.codex_2p2nqsd0c76g0!App'']]</Select></Query></QueryList>'
function lookup {
  try {return $folder.GetTask($taskName)}
  catch {if ($_.Exception.GetBaseException().HResult -ne -2147024894) {throw};return $null}
}
function ours($job) {
  $d=$job.Definition
  $a=$d.Actions.Item(1)
  if ($d.RegistrationInfo.Source -cne $owned -or $d.Actions.Count -ne 1 -or
      $a.Type -ne 0 -or $a.Path -ne $exe -or $a.Arguments -cne $arg -or
      $a.WorkingDirectory -ne (Split-Path -Parent $exe) -or
      $d.Principal.LogonType -ne 3 -or $d.Principal.RunLevel -ne 0 -or
      $d.Triggers.Count -ne 1 -or $d.Triggers.Item(1).Type -ne 0 -or
      $d.Triggers.Item(1).Subscription -cne $subscription) {throw 'Different task'}
}
$job=lookup
if ($job) {ours $job}
if (!$enable) {
  if ($job) {$folder.DeleteTask($taskName,0)}
  if (lookup) {throw 'Removal failed'}
  'off'
  return
}
if (!$job) {
  $d=$service.NewTask(0)
  $d.RegistrationInfo.Source=$owned
  $d.RegistrationInfo.Description='Starts LAG Codex with Codex Desktop. Manage in LAG Codex > Settings > General.'
  $d.Principal.UserId=$id
  $d.Principal.LogonType=3
  $d.Principal.RunLevel=0
  $d.Settings.DisallowStartIfOnBatteries=$false
  $d.Settings.StopIfGoingOnBatteries=$false
  $d.Settings.ExecutionTimeLimit='PT0S'
  $d.Settings.MultipleInstances=2
  $d.Settings.Hidden=$false
  $d.Settings.Enabled=$true
  $d.Settings.StartWhenAvailable=$false
  $trigger=$d.Triggers.Create(0)
  $trigger.Subscription=$subscription
  $trigger.Delay='PT3S'
  $trigger.Enabled=$true
  $action=$d.Actions.Create(0)
  $action.Path=$exe
  $action.Arguments=$arg
  $action.WorkingDirectory=Split-Path -Parent $exe
  $null=$folder.RegisterTaskDefinition($taskName,$d,2,$id,$null,3)
  $job=lookup
  ours $job
}
if (!$job.Enabled -or !$job.Definition.Triggers.Item(1).Enabled) {'disabled'} else {'on'}
`;

function manage(enabled) {
  return new Promise((resolve,reject)=>{
    const program=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    execFile(program,['-NoLogo','-NonInteractive','-NoProfile','-Command',scheduler],
      {windowsHide:true,timeout:15000,maxBuffer:16384,
        env:{...process.env,LAG_DESKTOP_MODE:enabled?'on':'off',LAG_DESKTOP_TARGET:process.execPath}},
      (err,stdout)=>err?reject(new Error('Task Scheduler unavailable')):resolve(stdout.trim()));
  });
}
function createFollowTask(app, {supported=installed(app), run=manage}={}) {
  let state='off', tail=Promise.resolve(), revision=0;
  function sync(enabled) {
    if (!supported) return Promise.resolve();
    const token=++revision;
    state='pending';
    tail=tail.then(async()=>{
      if (token!==revision) return;
      let result;
      try { result=await run(enabled); } catch { result='failed'; }
      if (token!==revision) return;
      if (enabled) state=['on','disabled'].includes(result)?result:'failed';
      else state=result==='off'?'off':'remove-failed';
    });
    return tail;
  }
  const notice=()=>({
    failed:'无法启用计划任务，当前只随 Codex 显示或隐藏。可关闭再开启“跟随 Codex”重试。',
    disabled:'系统已停用联动任务，当前仅跟随显示或隐藏。',
    'remove-failed':'跟随已关闭，但未能删除任务。请在任务计划程序中核对 LAG Codex - Follow desktop。'
  }[state]||'');
  return {sync,notice,ready:()=>state==='on',supported};
}

function shouldLaunch(app, profile, tools={}) {
  if (!(tools.supported??installed(app))) return false;
  try {
    const get=tools.read||require('./options.cjs').createOptions(profile).read;
    if (!get().followCodex) return false;
    const probe=tools.probe||require('./lifecycle.cjs').desktopProbe(require('koffi'));
    const wait=tools.wait||(()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500));
    // Only this event-started instance waits, before the Electron UI is created.
    for (let i=0;i<32;i++) {
      if (probe()===true) return true;
      if (i<31) wait();
    }
  } catch { return false; }
  return false;
}
module.exports={createFollowTask,shouldLaunch,installed,flag,scheduler};
