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
!endif
