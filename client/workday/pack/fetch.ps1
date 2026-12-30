$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$env:TEMP = $env:TMP = $root
$expected = '56997fdefe25e7928a1a68b4583d08b240b66cf660234053b20131a74cc082f4'
$url = 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%401.2.1/nsis-bundle-3.12.tar.gz'
$archive = Join-Path $root 'nsis.tar.gz'
if (!(Test-Path -LiteralPath $archive)) {
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) {
  throw 'Wrong NSIS bundle SHA-256'
}
& tar -xf $archive -C $root nsis-bundle/windows nsis-bundle/LICENSE nsis-bundle/makensis.cmd nsis-bundle/makensis.ps1 nsis-bundle/README.md
if ($LASTEXITCODE) {throw 'Cannot unpack NSIS'}
$env:NSISDIR = Join-Path $root 'nsis-bundle\windows'
& "$env:NSISDIR\Bin\makensis.exe" /VERSION
if ($LASTEXITCODE) {throw 'Cannot run compiler'}
