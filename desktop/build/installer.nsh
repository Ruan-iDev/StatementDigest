; The setup file asks the next Flow launch to show the install checks once.
; A shortcut launch finds no marker and stays on the black splash.
!macro customInstall
  ClearErrors
  FileOpen $0 "$INSTDIR\setup-checks.once" w
  ${IfNot} ${Errors}
    FileWrite $0 "1"
    FileClose $0
  ${EndIf}
!macroend
