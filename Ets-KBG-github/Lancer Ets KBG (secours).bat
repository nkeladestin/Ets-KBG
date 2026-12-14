@echo off
chcp 65001 >nul
title Ets KBG - serveur (ne pas fermer cette fenetre)
cd /d "%~dp0"
if exist "%~dp0runtime\node.exe" ( "%~dp0runtime\node.exe" server.js --open & goto fin )
where node >nul 2>nul
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" ( "%ProgramFiles%\nodejs\node.exe" server.js --open & goto fin )
  echo Node.js est introuvable. Installez-le depuis https://nodejs.org
  pause
  exit /b 1
)
node server.js --open
:fin
pause
