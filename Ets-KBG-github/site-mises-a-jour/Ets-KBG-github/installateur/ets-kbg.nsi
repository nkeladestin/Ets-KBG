; Installateur Ets KBG (une seule installation, sans droits administrateur)
Unicode true
!include "MUI2.nsh"

!define APPNAME "Ets KBG"
!define VERSION "2.8.1"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\EtsKBG"

Name "${APPNAME}"
OutFile "Ets-KBG-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Ets KBG"
InstallDirRegKey HKCU "Software\EtsKBG" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Ets KBG – Gestion de la boutique"
VIProductVersion "2.8.1.0"
VIAddVersionKey "ProductName" "Ets KBG"
VIAddVersionKey "FileDescription" "Installation d'Ets KBG"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "Ets KBG"
VIAddVersionKey "LegalCopyright" "Ets KBG"

!define MUI_ICON "files\app\kbg.ico"
!define MUI_UNICON "files\app\kbg.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Installation d'Ets KBG ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Gestion de la boutique : ventes, stock, achats, dépenses, rapports.$\r$\n$\r$\nLes données sont enregistrées sur cet ordinateur (Documents\Ets KBG) et copiées automatiquement dans le cloud MongoDB Atlas (cluster Destin, base ets_kbg).$\r$\n$\r$\nVos données existantes sont conservées.$\r$\n$\r$\nCliquez sur Installer."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Ets KBG.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Lancer Ets KBG maintenant"
!define MUI_FINISHPAGE_TEXT "Ets KBG est installé.$\r$\n$\r$\nPremière connexion : identifiant admin, mot de passe admin (à changer).$\r$\n$\r$\nSi Windows demande l'autorisation du pare-feu pour Node.js, cochez « Réseaux privés » et acceptez (accès depuis les téléphones)."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

Section "Ets KBG" SecMain
  ; Fermer une version en cours d'utilisation (lanceur + serveur)
  nsExec::Exec 'taskkill /F /T /IM "Ets KBG.exe"'
  Sleep 1500

  SetOutPath "$INSTDIR"
  File /r "files\*.*"
  WriteUninstaller "$INSTDIR\Desinstaller Ets KBG.exe"

  CreateShortCut "$DESKTOP\Ets KBG.lnk" "$INSTDIR\Ets KBG.exe" "" "$INSTDIR\app\kbg.ico" 0 SW_SHOWNORMAL "" "Ets KBG – Gestion de la boutique"
  CreateDirectory "$SMPROGRAMS\Ets KBG"
  CreateShortCut "$SMPROGRAMS\Ets KBG\Ets KBG.lnk" "$INSTDIR\Ets KBG.exe" "" "$INSTDIR\app\kbg.ico" 0
  CreateShortCut "$SMPROGRAMS\Ets KBG\Désinstaller Ets KBG.lnk" "$INSTDIR\Desinstaller Ets KBG.exe"

  WriteRegStr HKCU "Software\EtsKBG" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "Ets KBG"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "Ets KBG"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\app\kbg.ico"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Desinstaller Ets KBG.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
SectionEnd

; Mise à jour automatique (mode silencieux /S) : relancer Ets KBG à la fin
Function .onInstSuccess
  IfSilent 0 +2
  Exec '"$INSTDIR\Ets KBG.exe"'
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /T /IM "Ets KBG.exe"'
  Sleep 1000
  ; Les données (Documents\Ets KBG) et le cloud ne sont PAS supprimés
  RMDir /r "$INSTDIR"
  Delete "$DESKTOP\Ets KBG.lnk"
  RMDir /r "$SMPROGRAMS\Ets KBG"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\EtsKBG"
SectionEnd
