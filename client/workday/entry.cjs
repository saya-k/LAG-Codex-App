'use strict';
const {app}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
app.setName('LAG Codex');
const root=process.platform==='win32'&&fs.existsSync('D:\\CodexData')?'D:\\CodexData':app.getPath('appData');
const profile=path.join(root,'OpenTokenMonitorWork');
fs.mkdirSync(profile,{recursive:true,mode:0o700});
app.setPath('userData',profile);app.setPath('sessionData',profile);
app.commandLine.appendSwitch('disable-background-networking');
// Do not pass obsolete workday delivery settings to any child process.
for(const k of Object.keys(process.env))if(/^(?:TOKEN_MONITOR_|OTM_WORK_)/i.test(k))delete process.env[k];
Object.assign(process.env,{TOKEN_MONITOR_SHARED_DIR:profile,TOKEN_MONITOR_CLIENTS:'codex',
  TOKSCALE_CONFIG_DIR:path.join(profile,'tokscale-config'),TOKEN_MONITOR_LIMIT_PROVIDERS:'',
  TOKEN_MONITOR_LIMITS_ENABLED:'0',TOKEN_MONITOR_OPENCODE_AMBIENT:'0',TOKEN_MONITOR_WSL_SCAN:'0'});
const command=process.argv[1];
if(command==='--workday-append'||command==='--workday-detach'){
  require('./integration.cjs').runLocalCommand(app,profile,command);
}else if(process.platform==='win32' && process.argv.includes('--workday-follow-codex') &&
    !require('./follow-task.cjs').shouldLaunch(app,profile)){
  app.exit(0);
}else require('../src/electron/main.js');
