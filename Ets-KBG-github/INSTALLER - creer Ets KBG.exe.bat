@echo off
chcp 65001 >nul
title Installation Ets KBG
cd /d "%~dp0"
echo.
echo  ===============================================
echo   Ets KBG - creation de l'executable
echo  ===============================================
echo.
if not exist "%~dp0server.js" (
  echo  [ERREUR] Decompressez d'abord le fichier ZIP ^(clic droit ^> Extraire tout^).
  pause
  exit /b 1
)
if exist "%~dp0runtime\node.exe" (
  echo  [OK] Node.js fourni avec l'application ^(dossier runtime^).
) else (
  where node >nul 2>nul
  if errorlevel 1 if not exist "%ProgramFiles%\nodejs\node.exe" (
    echo  [ERREUR] Node.js introuvable : retelechargez Ets KBG complet ^(avec le dossier runtime^)
    echo  ou installez Node.js LTS depuis https://nodejs.org puis relancez ce fichier.
    pause
    exit /b 1
  )
)
if not exist "%~dp0node_modules\mongodb\package.json" (
  echo  Installation du module MongoDB ^(Internet necessaire, une seule fois^)...
  call npm install --omit=dev --no-audit --no-fund
  if not exist "%~dp0node_modules\mongodb\package.json" (
    echo  [ATTENTION] Module MongoDB absent : le stockage cloud sera indisponible.
    echo  Relancez ce fichier quand Internet est disponible.
  )
  echo.
)
if not exist "%~dp0.env" if exist "%~dp0.env.example" (
  echo  [INFO] Pour le cloud : copiez .env.example en .env et collez la chaine MONGODB_URI
  echo         ^(ou configurez-la dans Parametres ^> Stockage cloud^).
  echo.
)
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if exist "%CSC%" (
  "%CSC%" /nologo /codepage:65001 /target:winexe /optimize+ /out:"Ets KBG.exe" /win32icon:"app\kbg.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll "app\launcher.cs"
  if errorlevel 1 (
    echo  [ATTENTION] La compilation a echoue : utilisation de l'executable fourni.
  ) else (
    echo  [OK] Ets KBG.exe cree dans ce dossier.
  )
) else (
  echo  [INFO] Compilateur .NET introuvable : utilisation de l'executable fourni.
)
if not exist "Ets KBG.exe" (
  echo  [ERREUR] Ets KBG.exe introuvable. Utilisez "Lancer Ets KBG (secours).bat".
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Ets KBG.lnk'); $s.TargetPath='%~dp0Ets KBG.exe'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0app\kbg.ico'; $s.Description='Ets KBG - Gestion de la boutique'; $s.Save()" >nul 2>nul
echo  [OK] Raccourci "Ets KBG" place sur le Bureau.
echo.
echo  Si Windows demande l'autorisation du pare-feu pour Node.js,
echo  acceptez pour les reseaux PRIVES (acces depuis les telephones).
echo.
echo  Lancement de l'application...
start "" "Ets KBG.exe"
timeout /t 4 >nul
