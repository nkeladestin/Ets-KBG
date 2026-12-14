@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Ets KBG - publication sur GitHub
echo ==========================================
echo   Publier Ets KBG sur GitHub
echo ==========================================
echo.
where git >nul 2>nul || (echo Git n'est pas installe : https://git-scm.com/download/win & pause & exit /b 1)
if exist ".env" echo [OK] Le fichier .env ^(mot de passe Atlas^) reste sur ce PC : il est exclu par .gitignore.
echo.
echo 1. Sur https://github.com/new creez un depot PRIVE nomme par ex. "ets-kbg" (sans README).
echo 2. Copiez son adresse, ex. https://github.com/VOTRE-COMPTE/ets-kbg.git
echo.
set /p "REPO=Adresse du depot : "
if "%REPO%"=="" (echo Adresse vide. & pause & exit /b 1)
if not exist ".git" git init -b main
git add -A
git commit -m "Ets KBG 2.1 : gestion de la boutique, stockage cloud MongoDB Atlas" || echo ^(rien de nouveau a enregistrer^)
git remote remove origin >nul 2>nul
git remote add origin "%REPO%"
git push -u origin main
if errorlevel 1 (echo. & echo Echec de l'envoi : verifiez l'adresse et votre connexion GitHub. & pause & exit /b 1)
echo.
echo TERMINE : le code est sur GitHub. Les donnees de la boutique et le mot de passe Atlas n'y sont pas.
pause
