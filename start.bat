@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo   每日护理记录系统 - 启动中
echo ========================================
node server\index.js
pause
