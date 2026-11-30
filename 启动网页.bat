@echo off
chcp 936 >nul
cd /d "%~dp0"
title 天天师兄题库 - 本地服务

where python >nul 2>nul
if errorlevel 1 goto nopython

python serve.py
echo.
echo 服务已结束。若上方有红色报错，请截图反馈。
pause
exit /b

:nopython
echo.
echo 未检测到 Python，无法启动本地服务。
echo 可以改用手机 APK，功能完全一样。
echo.
pause
exit /b
