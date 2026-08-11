!macro customInstall
  ; Security software can remove an unsigned Start Menu shortcut after NSIS
  ; selects it as the post-install launch target. Always launch the installed
  ; executable directly so the Finish action remains reliable.
  StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
!macroend
