; Keep electron-builder's installation, update, shortcut and uninstaller logic.
!ifndef BUILD_UNINSTALLER
  ; Continue directly from the file-copy page to StudioFinish.
  AutoCloseWindow true
  !addplugindir /x86-unicode "${PROJECT_DIR}\release\setup"
  !macro customInstallMode
    StrCpy $isForceCurrentInstall 1
  !macroend

  !macro customPageAfterChangeDir
    Page custom StudioWelcome
    Function StudioWelcome
      nsDialogs::Create 1018
      Pop $0
      StudioSetup::Stage /NOUNLOAD 0 "$INSTDIR" "v${VERSION} · x64"
      nsDialogs::Show
    FunctionEnd

    !define MUI_PAGE_CUSTOMFUNCTION_SHOW StudioInstalling
    Function StudioInstalling
      StudioSetup::Stage /NOUNLOAD 1 "$INSTDIR" "v${VERSION} · x64"
    FunctionEnd
  !macroend

  !macro customFinishPage
    Page custom StudioFinish
    Function StudioFinish
      nsDialogs::Create 1018
      Pop $0
      StudioSetup::Stage /NOUNLOAD 2 "$INSTDIR" "v${VERSION} · x64"
      nsDialogs::Show
    FunctionEnd
  !macroend
!else
  !macro customUnInstall
    ; The default recursive removal drops the registration even if the EXE
    ; is busy. Remove it first. Updates have their own rollback procedure.
    ${IfNot} ${isUpdated}
      Push $R0
      studioRetryRemoval:
        ; Allow up to five seconds for a transient file handle to close.
        StrCpy $R0 25
      studioRemoveExe:
        ClearErrors
        IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 studioRemoved
        Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        IfErrors 0 studioRemoved
        IntOp $R0 $R0 - 1
        ${If} $R0 == 0
          MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY studioRetryRemoval
          SetErrorLevel 1
          Abort
        ${EndIf}
        Sleep 200
        Goto studioRemoveExe
      studioRemoved:
        Pop $R0
    ${EndIf}
  !macroend
!endif
