@echo off
setlocal DisableDelayedExpansion

:: Zero-install Windows CMD worker for fleet-check (uses built-in cmd.exe, curl.exe, ssh.exe).
:: No PowerShell, Python, or Node.js required on Windows.
::
:: Usage:
::   fleet-worker.bat --url https://bots-inspection.vercel.app --token YOUR_TOKEN --jump-user USER --jump-host 172.28.117.13 --key-path KEY.txt --target-user gor --target-host 10.175.48.31 --target-pass PASS [--once]

set "URL=%FLEET_SYNC_URL%"
set "TOKEN=%FLEET_SYNC_TOKEN%"
set "WORKER_NAME=%COMPUTERNAME%"
set "REMOTE_SCRIPT=~/helper_scripts/script_fetch_only.py"
set "REMOTE_EXCEL=~/helper_scripts/bot_details_fetch.xlsx"
set "JUMP_USER=%FLEET_SSH_JUMP_USER%"
set "JUMP_HOST=%FLEET_SSH_JUMP_HOST%"
set "JUMP_PORT=22"
set "KEY_PATH=%FLEET_SSH_KEY_PATH%"
set "TARGET_USER=%FLEET_SSH_TARGET_USER%"
set "TARGET_HOST=%FLEET_SSH_TARGET_HOST%"
set "TARGET_PORT=22"
set "TARGET_PASS=%FLEET_SSH_TARGET_PASS%"
set "POLL_SEC=3"
set "ONCE=0"

:parse_args
if "%~1"=="" goto after_args
if /i "%~1"=="--url" (set "URL=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--token" (set "TOKEN=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--worker-name" (set "WORKER_NAME=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--script" (set "REMOTE_SCRIPT=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--excel" (set "REMOTE_EXCEL=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--jump-user" (set "JUMP_USER=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--jump-host" (set "JUMP_HOST=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--jump-port" (set "JUMP_PORT=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--key-path" (set "KEY_PATH=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--target-user" (set "TARGET_USER=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--target-host" (set "TARGET_HOST=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--target-port" (set "TARGET_PORT=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--target-pass" (set "TARGET_PASS=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--poll-sec" (set "POLL_SEC=%~2" & shift & shift & goto parse_args)
if /i "%~1"=="--once" (set "ONCE=1" & shift & goto parse_args)
echo Unknown argument: %~1
exit /b 1

:after_args
if "%URL%"=="" (echo Missing --url & exit /b 1)
if "%TOKEN%"=="" (echo Missing --token & exit /b 1)
if "%TARGET_USER%"=="" (echo Missing --target-user & exit /b 1)
if "%TARGET_HOST%"=="" (echo Missing --target-host & exit /b 1)

if "%URL:~-1%"=="/" set "URL=%URL:~0,-1%"

where curl.exe >nul 2>nul || (echo curl.exe not found in PATH. & exit /b 1)
where ssh.exe >nul 2>nul || (echo ssh.exe not found in PATH. & exit /b 1)

echo [worker] Started "%WORKER_NAME%" polling %URL% (Ctrl+C to stop)

:poll_loop
set "TMPDIR=%TEMP%\fleet-bat-%RANDOM%%RANDOM%"
mkdir "%TMPDIR%" 2>nul
set "POLLFILE=%TMPDIR%\poll.txt"

curl.exe -s --connect-timeout 10 --max-time 20 -X POST -H "Authorization: Bearer %TOKEN%" "%URL%/api/sync/worker?action=poll&format=text&workerName=%WORKER_NAME%" > "%POLLFILE%" 2>nul
if errorlevel 1 (
  echo [worker] Poll connection error, retrying...
  rmdir /s /q "%TMPDIR%" 2>nul
  timeout /t %POLL_SEC% /nobreak >nul
  goto poll_loop
)

set "JOB_ID="
set "WANTED_COLS="
set "WANTED_PREFIXES="
set "POLL_ERR="
for /f "usebackq tokens=1* delims==" %%A in (`findstr /b "JOB_ID= WANTED_COLS= WANTED_PREFIXES= ERROR=" "%POLLFILE%" 2^>nul`) do (
  if "%%A"=="JOB_ID" set "JOB_ID=%%B"
  if "%%A"=="WANTED_COLS" set "WANTED_COLS=%%B"
  if "%%A"=="WANTED_PREFIXES" set "WANTED_PREFIXES=%%B"
  if "%%A"=="ERROR" set "POLL_ERR=%%B"
)

if defined POLL_ERR (
  echo [worker] Poll error: %POLL_ERR%
  rmdir /s /q "%TMPDIR%" 2>nul
  timeout /t %POLL_SEC% /nobreak >nul
  goto poll_loop
)

if "%JOB_ID%"=="" (
  rmdir /s /q "%TMPDIR%" 2>nul
  timeout /t %POLL_SEC% /nobreak >nul
  goto poll_loop
)

if "%JOB_ID%"=="NONE" (
  rmdir /s /q "%TMPDIR%" 2>nul
  timeout /t %POLL_SEC% /nobreak >nul
  goto poll_loop
)

echo [worker] Picked up job #%JOB_ID%
call :run_job
rmdir /s /q "%TMPDIR%" 2>nul

if "%ONCE%"=="1" (
  echo [worker] --once specified; exiting.
  goto :eof
)
echo [worker] Waiting for next job...
timeout /t %POLL_SEC% /nobreak >nul
goto poll_loop

:run_job
set "KEY_OPT="
set "PROXY_KEY="
if not "%KEY_PATH%"=="" (
  if not exist "%KEY_PATH%" (
    call :fail_job "SSH key file not found: %KEY_PATH%"
    goto :eof
  )
  copy /y "%KEY_PATH%" "%TMPDIR%\jump_key" >nul
  icacls "%TMPDIR%\jump_key" /inheritance:r /grant:r "%USERNAME%:R" >nul
  set "PROXY_KEY=-i \"%TMPDIR%\jump_key\""
  if "%JUMP_HOST%"=="" set "KEY_OPT=-i "%TMPDIR%\jump_key" -o BatchMode=yes"
)

set "AUTH_OPT="
if not "%TARGET_PASS%"=="" (
  > "%TMPDIR%\askpass.cmd" (
    echo @echo off
    echo setlocal EnableDelayedExpansion
    echo echo(^^!FLEET_SSH_PASS^^!
  )
  set "SSH_ASKPASS=%TMPDIR%\askpass.cmd"
  set "SSH_ASKPASS_REQUIRE=force"
  set "DISPLAY=:0"
  set "FLEET_SSH_PASS=%TARGET_PASS%"
  set "AUTH_OPT=-o PreferredAuthentications=password -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1"
)

set "PROXY_OPT="
if not "%JUMP_HOST%"=="" (
  set "PROXY_OPT=-o "ProxyCommand=ssh -p %JUMP_PORT% -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=12 %PROXY_KEY% -W %%h:%%p %JUMP_USER%@%JUMP_HOST%""
)

set "SSH_BASE=ssh.exe -T -e none -p %TARGET_PORT% -o StrictHostKeyChecking=accept-new -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 %PROXY_OPT% %AUTH_OPT% %KEY_OPT% %TARGET_USER%@%TARGET_HOST%"

set "MSGFILE=%TMPDIR%\msg.txt"
> "%MSGFILE%" echo Connecting via SSH to %TARGET_USER%@%TARGET_HOST%...
curl.exe -s -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: text/plain; charset=utf-8" --data-binary "@%MSGFILE%" "%URL%/api/sync/worker?action=update&format=text&jobId=%JOB_ID%&phase=running_script&workerName=%WORKER_NAME%" >nul

for %%F in ("%REMOTE_SCRIPT%") do set "SCRIPT_NAME=%%~nxF"
call set "SCRIPT_DIR=%%REMOTE_SCRIPT:/%SCRIPT_NAME%=%%"
if "%SCRIPT_DIR%"=="%REMOTE_SCRIPT%" set "SCRIPT_DIR=."

set "RUNLOG=%TMPDIR%\run.log"
set "DONEFILE=%TMPDIR%\done.txt"
set "CHUNK=%TMPDIR%\chunk.txt"
set "UPDRESP=%TMPDIR%\upd.txt"
set "RUNCMD=%TMPDIR%\run_ssh.cmd"
type nul > "%RUNLOG%"

set "REMOTE_CMD=bash -lc 'cd %SCRIPT_DIR% && python3 -u %SCRIPT_NAME%'"

> "%RUNCMD%" (
  echo @echo off
  echo %%SSH_BASE%% "%%REMOTE_CMD%%" ^< nul ^> "%%RUNLOG%%" 2^>^&1
  echo ^>"%%DONEFILE%%" echo %%ERRORLEVEL%%
)

start /b "" cmd.exe /c call "%RUNCMD%"

set "LASTLINE=0"
set "WAS_CANCELLED=0"

:stream_wait
timeout /t 2 /nobreak >nul
call :flush_logs
if "%WAS_CANCELLED%"=="1" (
  echo [worker] Job #%JOB_ID% cancelled from UI.
  goto :eof
)
if not exist "%DONEFILE%" goto stream_wait

call :flush_logs
set "SSH_RC="
for /f "usebackq tokens=1" %%R in ("%DONEFILE%") do set "SSH_RC=%%R"
if not "%SSH_RC%"=="0" (
  call :fail_job "Remote script SSH exited with code %SSH_RC%. Check Live logs."
  goto :eof
)

> "%MSGFILE%" echo Extracting fleet columns from %REMOTE_EXCEL%...
curl.exe -s -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: text/plain; charset=utf-8" --data-binary "@%MSGFILE%" "%URL%/api/sync/worker?action=update&format=text&jobId=%JOB_ID%&phase=parsing&workerName=%WORKER_NAME%" >nul

call :write_extractor_b64

set "PAYLOAD=%TMPDIR%\payload.json"
set "EXTERR=%TMPDIR%\exterr.txt"
%SSH_BASE% "tr -d '\015\012' | base64 -d > /tmp/.fw_ext_%JOB_ID%.py && python3 /tmp/.fw_ext_%JOB_ID%.py %REMOTE_EXCEL% %JOB_ID% '%WORKER_NAME%' '%WANTED_COLS%' '%WANTED_PREFIXES%'; rc=$?; rm -f /tmp/.fw_ext_%JOB_ID%.py; exit $rc" < "%TMPDIR%\extract.b64" > "%PAYLOAD%" 2> "%EXTERR%"
if errorlevel 1 (
  type "%EXTERR%"
  call :fail_job "Failed to extract Excel data on remote host."
  goto :eof
)

for %%A in ("%PAYLOAD%") do set "PAYLOAD_SIZE=%%~zA"
if "%PAYLOAD_SIZE%"=="0" (
  call :fail_job "Extracted JSON payload is empty."
  goto :eof
)

set "COMPRESP=%TMPDIR%\comp.txt"
curl.exe -s -f -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: application/json; charset=utf-8" --data-binary "@%PAYLOAD%" "%URL%/api/sync/worker" > "%COMPRESP%" 2> "%EXTERR%"
if errorlevel 1 (
  type "%EXTERR%"
  call :fail_job "Failed to upload parsed records to %URL%."
  goto :eof
)

echo [worker] Job #%JOB_ID% completed successfully.
goto :eof

:flush_logs
set "SKIPOPT="
if %LASTLINE% gtr 0 set "SKIPOPT=skip=%LASTLINE% "
> "%CHUNK%" (
  for /f "%SKIPOPT%tokens=1* delims=:" %%K in ('findstr /n "^" "%RUNLOG%"') do (
    echo(%%L
    set /a LASTLINE+=1
  )
)
for %%A in ("%CHUNK%") do set "CHUNK_SIZE=%%~zA"
if "%CHUNK_SIZE%"=="0" goto :eof
type "%CHUNK%"
curl.exe -s -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: text/plain; charset=utf-8" --data-binary "@%CHUNK%" "%URL%/api/sync/worker?action=update&format=text&jobId=%JOB_ID%&phase=running_script&workerName=%WORKER_NAME%" > "%UPDRESP%" 2>nul
for /f "usebackq tokens=1* delims==" %%A in (`findstr /b "CANCELLED=" "%UPDRESP%" 2^>nul`) do (
  if "%%A"=="CANCELLED" if "%%B"=="1" set "WAS_CANCELLED=1"
)
goto :eof

:fail_job
set "ERRMSG=%~1"
echo [worker] ERROR: %ERRMSG%
> "%TMPDIR%\err.txt" echo %ERRMSG%
curl.exe -s -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: text/plain; charset=utf-8" --data-binary "@%TMPDIR%\err.txt" "%URL%/api/sync/worker?action=update&format=text&jobId=%JOB_ID%&status=failed&workerName=%WORKER_NAME%" >nul
goto :eof

:write_extractor_b64
> "%TMPDIR%\extract.b64" (
echo aW1wb3J0IGlvLCBqc29uLCBvcywgcmUsIHN5cywgemlwZmlsZSwgeG1sLmV0cmVlLkVsZW1lbnRUcmVlIGFzIEVUCmV4Y2VsX3BhdGggPSBvcy5wYXRoLmV4cGFuZHVzZXIoc3lzLmFyZ3ZbMV0pCmpvYl9pZCA9IGludChzeXMuYXJndlsyXSkKd29ya2VyX25hbWUgPSBzeXMuYXJndlszXQp3YW50ZWQgPSBzZXQoeCBmb3IgeCBpbiBzeXMuYXJndls0XS5zcGxpdCgiLCIpIGlmIHgpCnByZWZpeGVzID0gdHVwbGUoeCBmb3IgeCBpbiBzeXMuYXJndls1XS5zcGxpdCgiLCIpIGlmIHgpCmx0ID0gbGFtYmRhIHQ6IHQucnNwbGl0KCJ9IiwgMSlbLTFdIGlmICJ9IiBpbiB0IGVsc2UgdApjb2xfcmUgPSByZS5jb21waWxlKHIiXihbQS1aXSspIikKZGVmIGNpZHgocmVmKToKICAgIG0gPSBjb2xfcmUubWF0Y2gocmVmIG9yICIiKQogICAgaWYgbm90IG06IHJldHVybiAtMQogICAgbiA9IDAKICAgIGZvciBjaCBpbiBtLmdyb3VwKDEpOiBuID0gbiAqIDI2ICsgb3JkKGNoKSAtIDY0CiAgICByZXR1cm4gbiAtIDEKd2l0aCB6aXBmaWxlLlppcEZpbGUoZXhjZWxfcGF0aCwgInIiKSBhcyB6ZjoKICAgIG5hbWVzID0gc2V0KHpmLm5hbWVsaXN0KCkpCiAgICBzaGVldCA9IE5vbmUKICAgIGlmICJ4bC93b3JrYm9vay54bWwiIGluIG5hbWVzIGFuZCAieGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHMiIGluIG5hbWVzOgogICAgICAgIHdiID0gRVQuZnJvbXN0cmluZyh6Zi5yZWFkKCJ4bC93b3JrYm9vay54bWwiKSkKICAgICAgICByaWQgPSBOb25lCiAgICAgICAgZm9yIGVsIGluIHdiLml0ZXIoKToKICAgICAgICAgICAgaWYgbHQoZWwudGFnKSA9PSAic2hlZXQiIGFuZCBlbC5hdHRyaWIuZ2V0KCJuYW1lIikgPT0gIkJvdHMiOgogICAgICAgICAgICAgICAgZm9yIGssIHYgaW4gZWwuYXR0cmliLml0ZW1zKCk6CiAgICAgICAgICAgICAgICAgICAgaWYgayA9PSAiaWQiIG9yIGsuZW5kc3dpdGgoIn1pZCIpOiByaWQgPSB2OyBicmVhawogICAgICAgICAgICAgICAgYnJlYWsKICAgICAgICBpZiByaWQ6CiAgICAgICAgICAgIHJlbHMgPSBFVC5mcm9tc3RyaW5nKHpmLnJlYWQoInhsL19yZWxzL3dvcmtib29rLnhtbC5yZWxzIikpCiAgICAgICAgICAgIGZvciBlbCBpbiByZWxzLml0ZXIoKToKICAgICAgICAgICAgICAgIGlmIGx0KGVsLnRhZykgPT0gIlJlbGF0aW9uc2hpcCIgYW5kIGVsLmF0dHJpYi5nZXQoIklkIikgPT0gcmlkOgogICAgICAgICAgICAgICAgICAgIHRndCA9IChlbC5hdHRyaWIuZ2V0KCJUYXJnZXQiKSBvciAiIikubHN0cmlwKCIvIikKICAgICAgICAgICAgICAgICAgICBpZiB0Z3QgYW5kIG5vdCB0Z3Quc3RhcnRzd2l0aCgieGwvIik6IHRndCA9ICJ4bC8iICsgdGd0CiAgICAgICAgICAgICAgICAgICAgaWYgdGd0IGluIG5hbWVzOiBzaGVldCA9IHRndAogICAgICAgICAgICAgICAgICAgIGJyZWFrCiAgICBpZiBub3Qgc2hlZXQ6CiAgICAgICAgc2ggPSBbemYuZ2V0aW5mbyhuKSBmb3IgbiBpbiBuYW1lcyBpZiByZS5tYXRjaChyIl54bC93b3Jrc2hlZXRzL3NoZWV0XGQrXC54bWwkIiwgbildCiAgICAgICAgc2guc29ydChrZXk9bGFtYmRhIGk6IGkuZmlsZV9zaXplLCByZXZlcnNlPVRydWUpCiAgICAgICAgc2hlZXQgPSBzaFswXS5maWxlbmFtZQogICAgc2hhcmVkID0gTm9uZQogICAgaWYgInhsL3NoYXJlZFN0cmluZ3MueG1sIiBpbiBuYW1lczoKICAgICAgICBzaGFyZWQgPSBbXQogICAgICAgIHdpdGggemYub3BlbigieGwvc2hhcmVkU3RyaW5ncy54bWwiKSBhcyBmOgogICAgICAgICAgICBmb3IgXywgZWwgaW4gRVQuaXRlcnBhcnNlKGYsIGV2ZW50cz0oImVuZCIsKSk6CiAgICAgICAgICAgICAgICBpZiBsdChlbC50YWcpID09ICJzaSI6CiAgICAgICAgICAgICAgICAgICAgc2hhcmVkLmFwcGVuZCgiIi5qb2luKHMudGV4dCBmb3IgcyBpbiBlbC5pdGVyKCkgaWYgbHQocy50YWcpID09ICJ0IiBhbmQgcy50ZXh0KSkKICAgICAgICAgICAgICAgICAgICBlbC5jbGVhcigpCiAgICBpZHhfbmFtZSwgYWxsX25hbWVzLCBzZWVuLCByZWNvcmRzID0gTm9uZSwgW10sIHNldCgpLCBbXQogICAgd2l0aCB6Zi5vcGVuKHNoZWV0KSBhcyBmOgogICAgICAgIGZvciBfLCBlbCBpbiBFVC5pdGVycGFyc2UoZiwgZXZlbnRzPSgiZW5kIiwpKToKICAgICAgICAgICAgaWYgbHQoZWwudGFnKSAhPSAicm93IjogY29udGludWUKICAgICAgICAgICAgaGRyID0gaWR4X25hbWUgaXMgTm9uZQogICAgICAgICAgICBpZiBoZHI6IGlkeF9uYW1lLCByZWMgPSB7fSwgTm9uZQogICAgICAgICAgICBlbHNlOiByZWMgPSB7fQogICAgICAgICAgICBmb3IgYyBpbiBlbDoKICAgICAgICAgICAgICAgIGlmIGx0KGMudGFnKSAhPSAiYyI6IGNvbnRpbnVlCiAgICAgICAgICAgICAgICBjaSA9IGNpZHgoYy5hdHRyaWIuZ2V0KCJyIiwgIiIpKQogICAgICAgICAgICAgICAgdHAgPSBjLmF0dHJpYi5nZXQoInQiLCAibiIpCiAgICAgICAgICAgICAgICBpZiB0cCA9PSAiaW5saW5lU3RyIjoKICAgICAgICAgICAgICAgICAgICB2YWwgPSAiIi5qb2luKHMudGV4dCBmb3IgcyBpbiBjLml0ZXIoKSBpZiBsdChzLnRhZykgPT0gInQiIGFuZCBzLnRleHQpCiAgICAgICAgICAgICAgICBlbHNlOgogICAgICAgICAgICAgICAgICAgIHJhdyA9IG5leHQoKHMudGV4dCBvciAiIiBmb3IgcyBpbiBjIGlmIGx0KHMudGFnKSA9PSAidiIpLCAiIikKICAgICAgICAgICAgICAgICAgICBpZiBub3QgcmF3OiB2YWwgPSAiIgogICAgICAgICAgICAgICAgICAgIGVsaWYgdHAgPT0gInMiOiB2YWwgPSBzaGFyZWRbaW50KHJhdyldIGlmIHNoYXJlZCBhbmQgaW50KHJhdykgPCBsZW4oc2hhcmVkKSBlbHNlICIiCiAgICAgICAgICAgICAgICAgICAgZWxpZiB0cCA9PSAiYiI6IHZhbCA9ICJUUlVFIiBpZiByYXcgPT0gIjEiIGVsc2UgIkZBTFNFIgogICAgICAgICAgICAgICAgICAgIGVsc2U6IHZhbCA9IHJhdwogICAgICAgICAgICAgICAgaWYgaGRyOgogICAgICAgICAgICAgICAgICAgIGlmIHZhbDoKICAgICAgICAgICAgICAgICAgICAgICAgaWYgdmFsIG5vdCBpbiBzZWVuOiBzZWVuLmFkZCh2YWwpOyBhbGxfbmFtZXMuYXBwZW5kKHZhbCkKICAgICAgICAgICAgICAgICAgICAgICAgaWYgdmFsIGluIHdhbnRlZCBvciB2YWwuc3RhcnRzd2l0aChwcmVmaXhlcyk6IGlkeF9uYW1lW2NpXSA9IHZhbAogICAgICAgICAgICAgICAgZWxpZiBjaSBpbiBpZHhfbmFtZSBhbmQgdmFsICE9ICIiOgogICAgICAgICAgICAgICAgICAgIHJlY1tpZHhfbmFtZVtjaV1dID0gdmFsCiAgICAgICAgICAgIGlmIG5vdCBoZHIgYW5kIHJlYyBhbmQgc3RyKHJlYy5nZXQoImlkIiwgIiIpKS5zdHJpcCgpOiByZWNvcmRzLmFwcGVuZChyZWMpCiAgICAgICAgICAgIGVsLmNsZWFyKCkKcHJpbnQoanNvbi5kdW1wcyh7ImFjdGlvbiI6InVwZGF0ZSIsImpvYklkIjpqb2JfaWQsIndvcmtlck5hbWUiOndvcmtlcl9uYW1lLCJzdGF0dXMiOiJjb21wbGV0ZWQiLCJmaWxlTmFtZSI6b3MucGF0aC5iYXNlbmFtZShleGNlbF9wYXRoKSwicmVjb3JkcyI6cmVjb3JkcywiY29sdW1uTmFtZXMiOmFsbF9uYW1lc30pKQo=
)
goto :eof
