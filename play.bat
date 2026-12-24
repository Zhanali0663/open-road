@echo off
rem Starts Open Road and opens it in the browser. Closing this window stops the game.
cd /d "%~dp0"
title Open Road - do not close while playing
curl -s -o nul http://localhost:5173 && (start "" http://localhost:5173 & exit /b)
call npx vite --host --port 5173 --strictPort --open
if errorlevel 1 pause
