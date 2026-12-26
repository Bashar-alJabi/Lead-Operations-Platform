@echo off
setlocal
set "LOP_LOCAL_NODE="
pushd "%~dp0.." || exit /b 1
if defined NVM_HOME (
    for /d %%D in ("%NVM_HOME%\installs\v24.*") do call :try_node "%%~fD\node.exe"
    for /d %%D in ("%NVM_HOME%\installs\v*") do call :try_node "%%~fD\node.exe"
)
if not defined LOP_LOCAL_NODE for /f "delims=" %%N in ('where.exe node.exe 2^>nul') do call :try_node "%%N"
if not defined LOP_LOCAL_NODE (
    echo Node.js 24 or newer is required. Install or activate it once, then retry.
    popd
    exit /b 1
)
for %%D in ("%LOP_LOCAL_NODE%") do set "PATH=%%~dpD;%PATH%"
if /i "%~2"=="review" goto review
"%LOP_LOCAL_NODE%" scripts/local-platform.mjs %1 %2
set "LOP_EXIT=%errorlevel%"
if "%LOP_EXIT%"=="0" if /i "%~1"=="start" if /i not "%~3"=="--no-browser" (
    if /i "%~2"=="preview" ( start "" "http://localhost:5174" ) else ( start "" "http://127.0.0.1:5173" )
)
popd
exit /b %LOP_EXIT%

:review
if not exist node_modules\embedded-postgres call npm ci
call npm run --silent review:%~1
set "LOP_EXIT=%errorlevel%"
if "%LOP_EXIT%"=="0" if /i not "%~1"=="stop" if /i not "%~3"=="--no-browser" call npm run --silent review:status -- --open
popd
exit /b %LOP_EXIT%

:try_node
if defined LOP_LOCAL_NODE exit /b 0
if not exist "%~1" exit /b 0
"%~1" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 set "LOP_LOCAL_NODE=%~1"
exit /b 0
