; NSIS hooks for the Smart Dock installer (Phase 6). Tauri's installer already asks the user to
; close a running Smart Dock; these make sure nothing it started is left behind.

!macro NSIS_HOOK_PREINSTALL
  ; An update or reinstall must be able to replace ExcelBridge.exe.
  nsExec::Exec 'taskkill /F /T /IM ExcelBridge.exe'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; No orphan processes: the overlay and its Excel bridge.
  nsExec::Exec 'taskkill /F /T /IM SmartDock.exe'
  nsExec::Exec 'taskkill /F /T /IM ExcelBridge.exe'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The app registers smartdock:// for the current user at start-up; remove it with the app.
  DeleteRegKey HKCU "Software\Classes\smartdock"
!macroend
