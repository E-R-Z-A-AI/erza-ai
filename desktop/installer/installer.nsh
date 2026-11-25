!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "WinMessages.nsh"

; Beyond the unpacked app: the archive's copy in TEMP and the first start's data.
!define ERZA_SPACE_MARGIN_MB 512
!define ERZA_EXIT_NO_SPACE 3

; Stops before anything is written when the target drive is short, so a full disk never leaves half an install.
!macro customInit
  Push $0
  Push $1
  Push $2
  Push $3
  ; Section 0 is the install section; .onInit has already sized it to the unpacked app, in KB.
  SectionGetSize 0 $0
  IntOp $0 $0 / 1024
  IntOp $0 $0 + ${ERZA_SPACE_MARGIN_MB}
  ${GetRoot} "$INSTDIR" $1
  ClearErrors
  ${DriveSpace} "$1\" "/D=F /S=M" $2
  ${IfNot} ${Errors}
  ${AndIf} $2 < $0
    FileOpen $3 "$TEMP\ERZA-Setup.log" a
    FileSeek $3 0 END
    FileWrite $3 "ERZA was not installed: $2 MB free on $1, it needs $0 MB.$\r$\n"
    FileClose $3
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "Not enough free space on $1 to install ERZA.$\r$\n$\r$\nERZA needs $0 MB and $2 MB is free. Free some space, then run the installer again. Nothing was installed.$\r$\n$\r$\nلا توجد مساحة كافية على $1 لتثبيت ERZA. يحتاج $0 ميغابايت والمتاح $2 ميغابايت. أفرغ بعض المساحة ثم شغّل المثبّت مرة أخرى. لم يُثبَّت شيء."
    ${EndIf}
    ; .onInit made the folder its working directory; step out, then RMDir without /r removes it only when empty.
    SetOutPath "$TEMP"
    RMDir "$INSTDIR"
    SetErrorLevel ${ERZA_EXIT_NO_SPACE}
    Quit
  ${EndIf}
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; The user's saved Path without the app folder, in $R2; $R4 is 1 when Path is too long to edit safely.
!macro ERZA_PATH_WITHOUT_APP
  StrCpy $R4 0
  ReadRegStr $R2 HKCU "Environment" "Path"
  StrLen $R3 $R2
  ; ReadRegStr cuts a longer value without saying so; writing that back would lose the rest of Path.
  IntOp $R5 ${NSIS_MAX_STRLEN} - 512
  ${If} $R3 > $R5
    StrCpy $R4 1
  ${Else}
    StrCpy $R2 ";$R2;"
    ${WordReplace} "$R2" ";$INSTDIR;" ";" "+" $R2
    erza_trim_front:
      StrCpy $R3 $R2 1
      StrCmp $R3 ";" 0 erza_trim_back
      StrCpy $R2 $R2 "" 1
      Goto erza_trim_front
    erza_trim_back:
      StrCpy $R3 $R2 "" -1
      StrCmp $R3 ";" 0 erza_trim_done
      StrCpy $R2 $R2 -1
      Goto erza_trim_back
    erza_trim_done:
  ${EndIf}
!macroend

; The data folder ERZA uses: ACC_DATA_DIR when the person set it, else the default.
!macro ERZA_DATA_DIR OUT
  ReadEnvStr ${OUT} ACC_DATA_DIR
  ${If} ${OUT} == ""
    StrCpy ${OUT} "$LOCALAPPDATA\agent-command-center"
  ${EndIf}
  ; RMDir /r refuses a path written with forward slashes, which ACC_DATA_DIR may hold.
  ${WordReplace} "${OUT}" "/" "\" "+" ${OUT}
!macroend

; erza on PATH only when asked: a Yes here, or --add-to-path on a silent install. An update keeps what was chosen.
!macro customInstall
  ${ifNot} ${isUpdated}
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "--add-to-path" $R1
    ${If} ${Errors}
      IfSilent erza_path_done
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Add the erza command to your PATH?$\r$\n$\r$\nThen a terminal can run erza status, erza backup and the other commands. You can say No and run $INSTDIR\erza.cmd instead.$\r$\n$\r$\nهل تريد إضافة الأمر erza إلى PATH؟ عندها يمكن تشغيل أوامر erza من أي طرفية." IDNO erza_path_done
    ${EndIf}
    !insertmacro ERZA_PATH_WITHOUT_APP
    ${If} $R4 == 1
      DetailPrint "PATH is too long to change safely; erza was not added. Run $INSTDIR\erza.cmd instead."
      Goto erza_path_done
    ${EndIf}
    ${If} $R2 == ""
      StrCpy $R2 "$INSTDIR"
    ${Else}
      StrCpy $R2 "$R2;$INSTDIR"
    ${EndIf}
    WriteRegExpandStr HKCU "Environment" "Path" "$R2"
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
    erza_path_done:
  ${endIf}
!macroend

; Uninstall asks one question, default No; a silent uninstall deletes the data only with --delete-erza-data.
; An update runs the old uninstaller: it keeps the data, the login item and the PATH entry. Project folders are never touched.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ERZA"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "ERZA"
    nsExec::Exec 'schtasks.exe /Delete /TN "ERZA" /F'
    Pop $R0
    !insertmacro ERZA_PATH_WITHOUT_APP
    ${If} $R4 == 0
      ReadRegStr $R3 HKCU "Environment" "Path"
      ${If} $R2 != $R3
        WriteRegExpandStr HKCU "Environment" "Path" "$R2"
        SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=500
      ${EndIf}
    ${EndIf}
    !insertmacro ERZA_DATA_DIR $R6
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "--delete-erza-data" $R1
    ${IfNot} ${Errors}
      Goto erza_delete_data
    ${EndIf}
    IfSilent erza_keep_data
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your ERZA data?$\r$\n$\r$\nThis removes your projects list, sessions, memory, settings and saved keys from $R6. Your project folders are not touched.$\r$\n$\r$\nهل تريد حذف بيانات ERZA أيضًا؟ تُحذف قائمة المشاريع والجلسات والذاكرة والإعدادات والمفاتيح المحفوظة. مجلدات مشاريعك لا تُمس." IDYES erza_delete_data IDNO erza_keep_data
    erza_delete_data:
      RMDir /r "$R6"
    erza_keep_data:
  ${endIf}
!macroend
