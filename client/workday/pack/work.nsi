Unicode true
RequestExecutionLevel user
SetCompressor /SOLID zlib
SetDatablockOptimize on
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "Win\COM.nsh"
!include "${PAYLOAD}"
!define PRODUCT "LAG Codex"
!define ENTRY "LAG Codex.exe"
!define LEGACY_ENTRY "Token Monitor Work.exe"
!define LEGACY_LINK "Open Token Monitor 工作版.lnk"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenTokenMonitorWork"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define LOGIN_NAME "local.opentokenmonitor.workday"
Name "${PRODUCT}"
OutFile "${TARGET}"
InstallDir "${ROOT}"
VIProductVersion "0.63.1.16"
VIAddVersionKey /LANG=2052 "CompanyName" "saya-k"
VIAddVersionKey /LANG=2052 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=2052 "ProductVersion" "0.63.1-work.16"
VIAddVersionKey /LANG=2052 "FileDescription" "${PRODUCT} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "0.63.1.16"
VIAddVersionKey /LANG=2052 "LegalCopyright" "LAG Codex by saya-k; original authors credited in LICENSE and THIRD_PARTY_NOTICES.md"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 ${PRODUCT}"
!define MUI_WELCOMEPAGE_TEXT "仅为当前用户安装，不替换原版。默认登录启动、跟随 Codex，关闭 LAG 时收至托盘。$\r$\nWindows 开启「跟随 Codex」后使用当前用户的计划任务随 Codex 启动，最后一个窗口关闭后自动退出；可在常规中关闭。$\r$\n按本机用量归集项目和对话标题，不发邮件。详细记录需本人确认接入，无需另装 Pw-Ai。定期向 GitHub 检查版本，普通提醒可关；跨主版本需更新，确认后才下载安装。$\r$\n$INSTDIR"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!ifndef TRIAL
    !define MUI_FINISHPAGE_RUN "$INSTDIR\${ENTRY}"
    !define MUI_FINISHPAGE_RUN_TEXT "打开 ${PRODUCT}"
!endif
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "请先退出工作版。将移除工作版、快捷方式及本程序登记的启动项和未被修改的接入规则。个人数据及原版应用会保留。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro SetScope
  SetShellVarContext current
  SetRegView 64
  !ifdef TRIAL
    StrCpy $0 "${ROOT}\desktop-test.lnk"
    StrCpy $1 "${ROOT}\menu-test.lnk"
  !else
    StrCpy $0 "$DESKTOP\${PRODUCT}.lnk"
    StrCpy $1 "$SMPROGRAMS\${PRODUCT}.lnk"
  !endif
!macroend

; Touch only plain shortcuts pointing at this installation. Do not resolve
; broken links, run their targets, or overwrite another app with the same name.
!macro CheckShortcut Link Entry
  StrCpy $R9 "free"
  ${If} ${FileExists} "${Link}"
    StrCpy $R9 "other"
    StrCpy $R0 0
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} R0 ""
    ${If} $R0 P<> 0
      StrCpy $R1 0
      ${IUnknown::QueryInterface} $R0 '("${IID_IPersistFile}",.R1)'
      ${If} $R1 P<> 0
        ${IPersistFile::Load} $R1 '("${Link}",0).R2'
        ${If} $R2 = 0
          ${IShellLink::GetPath} $R0 '(.R3,${NSIS_MAX_STRLEN},0,4).R2'
          ${If} $R2 = 0
          ${AndIf} $R3 == "$INSTDIR\${Entry}"
            ${IShellLink::GetArguments} $R0 '(.R3,${NSIS_MAX_STRLEN}).R2'
            ${If} $R2 = 0
            ${AndIf} $R3 == ""
              StrCpy $R9 "ours"
            ${EndIf}
          ${EndIf}
        ${EndIf}
        ${IUnknown::Release} $R1 ""
      ${EndIf}
      ${IUnknown::Release} $R0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro InstallLink Link
  !insertmacro CheckShortcut "${Link}" "${ENTRY}"
  ${If} $R9 != "other"
    CreateShortCut "${Link}" "$INSTDIR\${ENTRY}" "" "$2" 0
  ${EndIf}
!macroend

!macro RemoveLink Link Entry
  !insertmacro CheckShortcut "${Link}" "${Entry}"
  ${If} $R9 == "ours"
    Delete "${Link}"
  ${EndIf}
!macroend

Var UpgradeFrom
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  !insertmacro SetScope
  StrCpy $INSTDIR "${ROOT}"
  StrCpy $UpgradeFrom ""
  IfFileExists "$INSTDIR\*.*" 0 ready
  !ifndef TRIAL
    ReadRegStr $2 HKCU "${KEY}" "InstallLocation"
    StrCmp $2 $INSTDIR 0 conflict
    ReadRegStr $2 HKCU "${KEY}" "DisplayVersion"
    StrCmp $2 "0.63.1-work.1" known
    StrCmp $2 "0.63.1-work.2" known
    StrCmp $2 "0.63.1-work.3" known
    StrCmp $2 "0.63.1-work.4" known
    StrCmp $2 "0.63.1-work.5" known
    StrCmp $2 "0.63.1-work.6" known
    StrCmp $2 "0.63.1-work.7" known
    StrCmp $2 "0.63.1-work.8" known
    StrCmp $2 "0.63.1-work.9" known
    StrCmp $2 "0.63.1-work.10" known
    StrCmp $2 "0.63.1-work.11" known
    StrCmp $2 "0.63.1-work.12" known
    StrCmp $2 "0.63.1-work.13" known
    StrCmp $2 "0.63.1-work.14" known
    StrCmp $2 "0.63.1-work.15" known
    StrCmp $2 "0.63.1-work.16" known conflict
    known:
    StrCpy $UpgradeFrom $2
    IfFileExists "$INSTDIR\Uninstall.exe" 0 conflict
    IfFileExists "$INSTDIR\resources\app\workday\entry.cjs" 0 conflict
    StrCpy $5 "${ENTRY}"
    ${If} $UpgradeFrom != "0.63.1-work.8"
    ${AndIf} $UpgradeFrom != "0.63.1-work.9"
    ${AndIf} $UpgradeFrom != "0.63.1-work.10"
    ${AndIf} $UpgradeFrom != "0.63.1-work.11"
    ${AndIf} $UpgradeFrom != "0.63.1-work.12"
    ${AndIf} $UpgradeFrom != "0.63.1-work.13"
    ${AndIf} $UpgradeFrom != "0.63.1-work.14"
    ${AndIf} $UpgradeFrom != "0.63.1-work.15"
    ${AndIf} $UpgradeFrom != "0.63.1-work.16"
      StrCpy $5 "${LEGACY_ENTRY}"
      IfFileExists "$INSTDIR\${ENTRY}" conflict
    ${EndIf}
    IfFileExists "$INSTDIR\$5" 0 conflict
    ; OPEN_EXISTING, no sharing: refuse an in-use application before extraction.
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\$5", i 0x40000000, i 0, p 0, i 3, i 128, p 0) p.r3'
    StrCmp $3 -1 busy
    System::Call 'kernel32::CloseHandle(p r3)'
    Goto ready
    busy:
    MessageBox MB_OK|MB_ICONEXCLAMATION "请从托盘退出工作版，再运行安装程序。无需退出 Codex。" /SD IDOK
    Abort
    conflict:
  !endif
  MessageBox MB_OK|MB_ICONEXCLAMATION "安装目录已存在，且不是可升级的工作版。请检查目录。" /SD IDOK
  Abort
  ready:
FunctionEnd

Section "安装工作版"
  !insertmacro SetScope
  StrCpy $INSTDIR "${ROOT}"
  AllowSkipFiles off
  SetOverwrite on
  !insertmacro InstallFiles
  SetOutPath "$INSTDIR"
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  !ifdef TRIAL
    StrCpy $2 "$INSTDIR\${ENTRY}"
  !else
    StrCpy $2 "$INSTDIR\resources\app\assets\icon.ico"
  !endif
  !insertmacro InstallLink "$0"
  !insertmacro InstallLink "$1"
  !ifndef TRIAL
    WriteRegStr HKCU "${KEY}" "DisplayName" "${PRODUCT}"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "0.63.1-work.16"
    WriteRegStr HKCU "${KEY}" "Publisher" "saya-k"
    WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${KEY}" "DisplayIcon" '"$2",0'
    WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
    WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${INSTALL_KB}
  !endif
  IfErrors 0 +2
  Abort "安装未完成，请检查目录权限。"
  !ifndef TRIAL
    ${If} $UpgradeFrom != ""
    ${AndIf} $UpgradeFrom != "0.63.1-work.8"
    ${AndIf} $UpgradeFrom != "0.63.1-work.9"
    ${AndIf} $UpgradeFrom != "0.63.1-work.10"
    ${AndIf} $UpgradeFrom != "0.63.1-work.11"
    ${AndIf} $UpgradeFrom != "0.63.1-work.12"
    ${AndIf} $UpgradeFrom != "0.63.1-work.13"
    ${AndIf} $UpgradeFrom != "0.63.1-work.14"
    ${AndIf} $UpgradeFrom != "0.63.1-work.15"
    ${AndIf} $UpgradeFrom != "0.63.1-work.16"
      ; Preserve the value name (and Windows' StartupApproved state). Do not
      ; create a Run value when absent or rewrite a customized command.
      ReadRegStr $6 HKCU "${RUN_KEY}" "${LOGIN_NAME}"
      ${If} $6 == '"$INSTDIR\${LEGACY_ENTRY}"'
      ${OrIf} $6 == '$INSTDIR\${LEGACY_ENTRY}'
        ClearErrors
        WriteRegStr HKCU "${RUN_KEY}" "${LOGIN_NAME}" '"$INSTDIR\${ENTRY}"'
        IfErrors 0 +2
        Abort "无法更新登录启动项，请检查系统权限。"
      ${EndIf}
      !insertmacro RemoveLink "$DESKTOP\${LEGACY_LINK}" "${LEGACY_ENTRY}"
      !insertmacro RemoveLink "$SMPROGRAMS\${LEGACY_LINK}" "${LEGACY_ENTRY}"
      ClearErrors
      Delete "$INSTDIR\${LEGACY_ENTRY}"
      IfErrors 0 +2
      Abort "请退出旧版工作程序后重新安装。"
    ${EndIf}
    ${If} $UpgradeFrom != ""
    ${AndIf} $UpgradeFrom != "0.63.1-work.4"
    ${AndIf} $UpgradeFrom != "0.63.1-work.5"
    ${AndIf} $UpgradeFrom != "0.63.1-work.6"
    ${AndIf} $UpgradeFrom != "0.63.1-work.7"
    ${AndIf} $UpgradeFrom != "0.63.1-work.8"
    ${AndIf} $UpgradeFrom != "0.63.1-work.9"
    ${AndIf} $UpgradeFrom != "0.63.1-work.10"
    ${AndIf} $UpgradeFrom != "0.63.1-work.11"
    ${AndIf} $UpgradeFrom != "0.63.1-work.12"
    ${AndIf} $UpgradeFrom != "0.63.1-work.13"
    ${AndIf} $UpgradeFrom != "0.63.1-work.14"
    ${AndIf} $UpgradeFrom != "0.63.1-work.15"
    ${AndIf} $UpgradeFrom != "0.63.1-work.16"
      !insertmacro RetireTransport
    ${EndIf}
  !endif
SectionEnd

Section "Uninstall"
  !insertmacro SetScope
  StrCmp $INSTDIR "${ROOT}" +2
  Abort "卸载目录不匹配。"
  SetOutPath "$TEMP"
  IfFileExists "$INSTDIR\${ENTRY}" 0 remove
  !ifndef TRIAL
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${ENTRY}", i 0x40000000, i 0, p 0, i 3, i 128, p 0) p.r3'
    StrCmp $3 -1 stillRunning
    System::Call 'kernel32::CloseHandle(p r3)'
    ExecWait '"$INSTDIR\${ENTRY}" --workday-detach'
  !endif
  ClearErrors
  Delete "$INSTDIR\${ENTRY}"
  IfErrors 0 remove
  !ifndef TRIAL
    stillRunning:
  !endif
  MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出工作版，再执行卸载。" /SD IDOK
  Abort
  remove:
  !insertmacro RemoveLink "$0" "${ENTRY}"
  !insertmacro RemoveLink "$1" "${ENTRY}"
  !insertmacro RemoveFiles
  !ifndef TRIAL
    ReadRegStr $2 HKCU "${RUN_KEY}" "${LOGIN_NAME}"
    ${If} $2 == '"$INSTDIR\${ENTRY}"'
    ${OrIf} $2 == '$INSTDIR\${ENTRY}'
      DeleteRegValue HKCU "${RUN_KEY}" "${LOGIN_NAME}"
    ${EndIf}
    DeleteRegKey HKCU "${KEY}"
  !endif
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
