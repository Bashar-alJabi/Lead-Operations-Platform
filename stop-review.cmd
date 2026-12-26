@echo off
call "%~dp0scripts\local-platform.cmd" stop review
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
