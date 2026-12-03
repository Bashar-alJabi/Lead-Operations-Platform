@echo off
call "%~dp0scripts\local-platform.cmd" start development
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
