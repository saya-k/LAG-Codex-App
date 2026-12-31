[CmdletBinding()]
param([switch]$Trial)
$ErrorActionPreference='Stop'
$here=$PSScriptRoot
$env:TEMP=$env:TMP=$here
$env:NSISDIR=Join-Path $here 'nsis-bundle\windows'
$compiler=Join-Path $env:NSISDIR 'Bin\makensis.exe'
if(!(Test-Path -LiteralPath $compiler)){throw 'Run fetch.ps1 to prepare the pinned compiler first'}
$source=[IO.Path]::GetFullPath((Join-Path $here '..\portable'))
$stem='LAG-Codex-Setup'
if($Trial){$source=Join-Path $here 'fixture';$stem='LAG-Codex-Fixture'}
$entry='LAG Codex.exe'
if(!(Test-Path -LiteralPath "$source\$entry" -PathType Leaf)){throw "Expected entry $entry"}
if(!(Test-Path -LiteralPath "$source\resources\app.asar" -PathType Leaf) -and !(Test-Path -LiteralPath "$source\resources\app\package.json" -PathType Leaf)){throw 'Missing Electron application'}
if((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'No linked root'}
$all=@(Get-ChildItem -LiteralPath $source -Recurse -Force)
if(@($all|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count){throw 'No linked files in the payload'}
$files=@($all|Where-Object {!$_.PSIsContainer}|Sort-Object FullName)
$dirs=@($all|Where-Object {$_.PSIsContainer}|Sort-Object {$_.FullName.Length} -Descending)
$dest=Join-Path $here "$stem.exe"
$inc=Join-Path $here "$stem.nsh"
if(($source+$here) -match '["$\r\n]'){throw 'Invalid source or output directory name'}
$size=[int][math]::Ceiling((($files |Measure-Object Length -Sum).Sum)/1024.0)
$ns=@('!define TARGET "'+$dest+'"')
$ns+=('!define INSTALL_KB '+$size)
if(!$Trial){
  # Do not accidentally ship the legacy auto-enrolling payload with this notice.
  $app=Join-Path $source 'resources\app'
  $manifest=Get-Content -LiteralPath (Join-Path $app 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json
  if($manifest.version -cne '0.63.1-work.17' -or $manifest.lagCompanyMode -cne 'optin-review-v1' -or
     (Test-Path -LiteralPath "$source\resources\app.asar") -or
     !(Test-Path -LiteralPath "$app\workday\unified-v1.txt" -PathType Leaf) -or
     !(Test-Path -LiteralPath "$app\workday\company\connector.cjs" -PathType Leaf)){
    throw 'Expected the work.17 unified opt-in application'
  }
  $ico=Join-Path $source 'resources\app\assets\icon.ico'
  if(!(Test-Path -LiteralPath $ico -PathType Leaf)){throw 'Missing local icon'}
  $ns+=('!define MUI_ICON "'+$ico+'"')
  $ns+=('!define MUI_UNICON "'+$ico+'"')
}
if($Trial){$ns+='!define TRIAL';$ns+=('!define ROOT "'+$here+'\trial-target"')}
else{$ns+='!define ROOT "$LOCALAPPDATA\Programs\OpenTokenMonitorWork"'}
$ns+='!macro InstallFiles'
$last=$null
foreach($f in $files){
    $relative=$f.FullName.Substring($source.Length+1)
    if($relative -match '[\x00-\x1f"$]' -or $relative -in @('Uninstall.exe','Token Monitor Work.exe','.otm-work.install')){throw "Disallowed file name: $relative"}
    $dir=$f.DirectoryName.Substring($source.Length)
    if($last -ne $dir){$ns+=('  SetOutPath "$INSTDIR'+$dir+'"');$last=$dir}
    $ns+=('  File "'+$f.FullName+'"')
}
$ns+='!macroend'
# Only retire files installed by work.1 through work.3, never recursively
# delete a user's directory or follow additional files during an upgrade.
$ns+='!macro RetireTransport'
$ns+='  Delete "$INSTDIR\resources\app\workday\mailer.cjs"'
$oldRoot='$INSTDIR\resources\app\node_modules\nodemailer'
$legacy=@('CHANGELOG.md','LICENSE','package.json','README.md','SECURITY.md','SECURITY.txt','dist\well-known\services.json')
$modules=@'
errors nodemailer package-info addressparser\index addressparser\parser base64\index
dkim\index dkim\message-parser dkim\relaxed-body dkim\sign fetch\index json-transport\index
mail-composer\index mailer\index mailer\list-headers mailer\mail-message mime-funcs\index
mime-funcs\mime-types mime-node\index mime-node\last-newline mime-node\le-unix mime-node\le-windows
punycode\index qp\index sendmail-transport\index ses-transport\index shared\config shared\index
shared\line-breaks shared\objects shared\skip-above shared\url smtp-connection\data-stream
smtp-connection\http-proxy-client smtp-connection\index smtp-connection\server-message-id
smtp-pool\index smtp-pool\pool-resource smtp-transport\index stream-transport\index
well-known\index well-known\services xoauth2\index
'@
foreach($variant in 'cjs','esm'){
    $legacy+="dist\$variant\package.json"
    foreach($m in ($modules.Trim() -split '\s+')){
        $legacy+="dist\$variant\$m.js","dist\$variant\$m.d.ts"
    }
}
foreach($leaf in $legacy){$ns+=('  Delete "'+$oldRoot+'\'+$leaf+'"')}
foreach($parent in ($legacy | ForEach-Object {[IO.Path]::GetDirectoryName($_)} | Sort-Object -Unique -Descending)){
    if($parent){$ns+=('  RMDir "'+$oldRoot+'\'+$parent+'"')}
}
$ns+=('  RMDir "'+$oldRoot+'\dist"'),('  RMDir "'+$oldRoot+'"')
$ns+='!macroend'
$ns+='!macro RemoveFiles'
foreach($f in $files){$ns+=('  Delete "$INSTDIR\'+$f.FullName.Substring($source.Length+1)+'"')}
foreach($d in $dirs){$ns+=('  RMDir "$INSTDIR\'+$d.FullName.Substring($source.Length+1)+'"')}
$ns+='!macroend'
[IO.File]::WriteAllLines($inc,[string[]]$ns,[Text.UTF8Encoding]::new($true))
Push-Location -LiteralPath $here
try{
  & $compiler '/V2' '/WX' '/INPUTCHARSET' 'UTF8' "/DPAYLOAD=$inc" "$here\work.nsi"
  if($LASTEXITCODE){throw "Compiler exit $LASTEXITCODE"}
}finally{Pop-Location}
$report=[ordered]@{Product='LAG Codex';Publisher='saya-k';Version='0.63.1-work.17';Trial=[bool]$Trial;Files=$files.Count;SourceKiB=$size;Setup=$dest;Bytes=(Get-Item -LiteralPath $dest).Length;SHA256=(Get-FileHash -LiteralPath $dest).Hash;EntrySHA256=(Get-FileHash -LiteralPath "$source\$entry").Hash}
[IO.File]::WriteAllText("$here\$stem.json",($report|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
$report|ConvertTo-Json
