<#
.SYNOPSIS
Zero-install fleet-check sync worker for Windows (PowerShell 5.1+, built-in OpenSSH & .NET).

.DESCRIPTION
Polls a fleet-check server (e.g. https://bots-inspection.vercel.app) for queued sync jobs,
runs script_fetch_only.py over SSH (with optional jump host), extracts only the columns
fleet-check uses from bot_details_fetch.xlsx, and uploads the compact JSON back to Vercel.
#>
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$WorkerName = $env:COMPUTERNAME,
  [string]$Script = "~/helper_scripts/script_fetch_only.py",
  [string]$Excel = "~/helper_scripts/bot_details_fetch.xlsx",
  [string]$JumpUser = "",
  [string]$JumpHost = "",
  [int]$JumpPort = 22,
  [string]$KeyPath = "",
  [Parameter(Mandatory = $true)][string]$TargetUser,
  [Parameter(Mandatory = $true)][string]$TargetHost,
  [int]$TargetPort = 22,
  [string]$TargetPass = "",
  [int]$PollSec = 3,
  [switch]$Once
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$BaseUrl = $Url.TrimEnd("/")

function Invoke-WorkerApi {
  param([hashtable]$Payload, [int]$TimeoutSec = 30)
  $json = ($Payload | ConvertTo-Json -Depth 10 -Compress)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $headers = @{
    "Authorization" = "Bearer $Token"
    "User-Agent"    = "fleet-check-ps-worker/1.0"
  }
  return Invoke-RestMethod `
    -Uri "$BaseUrl/api/sync/worker" `
    -Method Post `
    -Headers $headers `
    -ContentType "application/json; charset=utf-8" `
    -Body $bytes `
    -TimeoutSec $TimeoutSec
}

function ConvertTo-ShSingleQuote {
  param([string]$Value)
  return "'" + ($Value -replace "'", "'\\''") + "'"
}

function Get-RemotePathExpr {
  param([string]$Path)
  if ($Path -eq "~") { return '"$HOME"' }
  if ($Path.StartsWith("~/")) {
    return '"$HOME"/' + (ConvertTo-ShSingleQuote $Path.Substring(2))
  }
  return (ConvertTo-ShSingleQuote $Path)
}

function Get-ColIndex {
  param([string]$Ref)
  if ($Ref -notmatch "^([A-Z]+)") { return -1 }
  $letters = $Matches[1]
  $n = 0
  for ($i = 0; $i -lt $letters.Length; $i++) {
    $n = $n * 26 + ([int][char]$letters[$i] - 64)
  }
  return $n - 1
}

function Parse-XlsxFile {
  param([string]$FilePath, [string[]]$WantedColumns, [string[]]$WantedPrefixes)

  $wantedSet = New-Object 'System.Collections.Generic.HashSet[string]'
  foreach ($c in ($WantedColumns | Where-Object { $_ })) { [void]$wantedSet.Add($c) }

  $zip = [System.IO.Compression.ZipFile]::OpenRead($FilePath)
  try {
    $entryMap = @{}
    foreach ($e in $zip.Entries) { $entryMap[$e.FullName] = $e }

    # Locate "Bots" sheet if present, else largest xl/worksheets/sheet*.xml
    $sheetName = $null
    if ($entryMap.ContainsKey("xl/workbook.xml") -and $entryMap.ContainsKey("xl/_rels/workbook.xml.rels")) {
      $wbDoc = New-Object System.Xml.XmlDocument
      $s = $entryMap["xl/workbook.xml"].Open()
      try { $wbDoc.Load($s) } finally { $s.Dispose() }
      $relId = $null
      foreach ($node in $wbDoc.GetElementsByTagName("sheet")) {
        if ($node.GetAttribute("name") -eq "Bots") {
          $relId = $node.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
          if (-not $relId) { $relId = $node.GetAttribute("id") }
          break
        }
      }
      if ($relId) {
        $relsDoc = New-Object System.Xml.XmlDocument
        $rs = $entryMap["xl/_rels/workbook.xml.rels"].Open()
        try { $relsDoc.Load($rs) } finally { $rs.Dispose() }
        foreach ($node in $relsDoc.GetElementsByTagName("Relationship")) {
          if ($node.GetAttribute("Id") -eq $relId) {
            $t = $node.GetAttribute("Target").TrimStart("/")
            if ($t -and -not $t.StartsWith("xl/")) { $t = "xl/" + $t }
            if ($entryMap.ContainsKey($t)) { $sheetName = $t }
            break
          }
        }
      }
    }

    if (-not $sheetName) {
      $sheetEntry = $zip.Entries |
        Where-Object { $_.FullName -match '^xl/worksheets/sheet\d+\.xml$' } |
        Sort-Object Length -Descending |
        Select-Object -First 1
      if (-not $sheetEntry) { throw "No worksheet found inside Excel file." }
      $sheetName = $sheetEntry.FullName
    }

    # Load sharedStrings if present
    $shared = $null
    if ($entryMap.ContainsKey("xl/sharedStrings.xml")) {
      $shared = New-Object 'System.Collections.Generic.List[string]'
      $ssStream = $entryMap["xl/sharedStrings.xml"].Open()
      $ssReader = [System.Xml.XmlReader]::Create($ssStream)
      try {
        $inSi = $false
        $sb = New-Object System.Text.StringBuilder
        while ($ssReader.Read()) {
          if ($ssReader.NodeType -eq [System.Xml.XmlNodeType]::Element -and $ssReader.LocalName -eq "si") {
            $inSi = $true
            [void]$sb.Clear()
          } elseif ($inSi -and $ssReader.NodeType -eq [System.Xml.XmlNodeType]::Element -and $ssReader.LocalName -eq "t") {
            [void]$sb.Append($ssReader.ReadElementContentAsString())
          } elseif ($ssReader.NodeType -eq [System.Xml.XmlNodeType]::EndElement -and $ssReader.LocalName -eq "si") {
            [void]$shared.Add($sb.ToString())
            $inSi = $false
          }
        }
      } finally {
        $ssReader.Dispose()
        $ssStream.Dispose()
      }
    }

    # Stream worksheet rows
    $idxName = $null
    $allNames = New-Object 'System.Collections.Generic.List[string]'
    $seenNames = New-Object 'System.Collections.Generic.HashSet[string]'
    $records = New-Object 'System.Collections.Generic.List[hashtable]'

    $sheetStream = $entryMap[$sheetName].Open()
    $settings = New-Object System.Xml.XmlReaderSettings
    $settings.IgnoreWhitespace = $false
    $reader = [System.Xml.XmlReader]::Create($sheetStream, $settings)
    try {
      $inRow = $false
      $isHeader = $false
      $rowObj = $null
      $inCell = $false
      $cellColIdx = -1
      $cellType = "n"
      $cellSb = New-Object System.Text.StringBuilder

      while ($reader.Read()) {
        if ($reader.NodeType -eq [System.Xml.XmlNodeType]::Element) {
          $ln = $reader.LocalName
          if ($ln -eq "row") {
            $inRow = $true
            if ($null -eq $idxName) {
              $isHeader = $true
              $idxName = @{}
              $rowObj = $null
            } else {
              $isHeader = $false
              $rowObj = @{}
            }
          } elseif ($inRow -and $ln -eq "c") {
            $cellColIdx = Get-ColIndex ($reader.GetAttribute("r"))
            $tAttr = $reader.GetAttribute("t")
            $cellType = if ($tAttr) { $tAttr } else { "n" }
            [void]$cellSb.Clear()
            if (-not $reader.IsEmptyElement) {
              $inCell = $true
            }
          } elseif ($inCell -and $ln -eq "t" -and $cellType -eq "inlineStr") {
            [void]$cellSb.Append($reader.ReadElementContentAsString())
          } elseif ($inCell -and $ln -eq "v" -and $cellType -ne "inlineStr") {
            [void]$cellSb.Append($reader.ReadElementContentAsString())
          }
        } elseif ($reader.NodeType -eq [System.Xml.XmlNodeType]::EndElement) {
          $ln = $reader.LocalName
          if ($ln -eq "c" -and $inCell) {
            $inCell = $false
            $rawVal = $cellSb.ToString()
            $val = ""
            if ($rawVal -ne "") {
              if ($cellType -eq "s") {
                $sIdx = 0
                if ([int]::TryParse($rawVal, [ref]$sIdx) -and $null -ne $shared -and $sIdx -ge 0 -and $sIdx -lt $shared.Count) {
                  $val = $shared[$sIdx]
                }
              } elseif ($cellType -eq "b") {
                $val = if ($rawVal -eq "1") { "TRUE" } else { "FALSE" }
              } else {
                $val = $rawVal
              }
            }

            if ($isHeader) {
              if ($val -ne "") {
                if ($seenNames.Add($val)) { [void]$allNames.Add($val) }
                $keep = $wantedSet.Contains($val)
                if (-not $keep) {
                  foreach ($px in $WantedPrefixes) {
                    if ($px -and $val.StartsWith($px)) { $keep = $true; break }
                  }
                }
                if ($keep) { $idxName[$cellColIdx] = $val }
              }
            } elseif ($idxName.ContainsKey($cellColIdx) -and $val -ne "") {
              $rowObj[$idxName[$cellColIdx]] = $val
            }
          } elseif ($ln -eq "row" -and $inRow) {
            $inRow = $false
            if (-not $isHeader -and $null -ne $rowObj -and $rowObj.ContainsKey("id") -and ($rowObj["id"].ToString().Trim() -ne "")) {
              [void]$records.Add($rowObj)
            }
          }
        }
      }
    } finally {
      $reader.Dispose()
      $sheetStream.Dispose()
    }

    if ($null -eq $idxName -or $idxName.Count -eq 0) {
      throw "No known columns found in Excel header row."
    }
    if ($records.Count -eq 0) {
      throw "No bot rows found in Excel file."
    }
    return @{
      records     = $records.ToArray()
      columnNames = $allNames.ToArray()
    }
  } finally {
    $zip.Dispose()
  }
}

function New-SshContext {
  $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("fleet-ps-ssh-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

  $keyCopy = $null
  if ($KeyPath) {
    $resolvedKey = [System.IO.Path]::GetFullPath($KeyPath)
    if (-not (Test-Path $resolvedKey)) {
      Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
      throw "SSH key file not found: $resolvedKey"
    }
    $keyCopy = Join-Path $tmpDir "jump_key"
    Copy-Item -Path $resolvedKey -Destination $keyCopy -Force
    $userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls $keyCopy /inheritance:r /grant:r "${userId}:R" | Out-Null
  }

  $askpass = $null
  if ($TargetPass) {
    $askpass = Join-Path $tmpDir "askpass.cmd"
    [System.IO.File]::WriteAllText($askpass, "@echo off`r`npowershell -NoProfile -Command `"[Environment]::GetEnvironmentVariable('FLEET_SSH_PASS')`"`r`n", [System.Text.Encoding]::ASCII)
  }

  return @{
    TempDir = $tmpDir
    KeyCopy = $keyCopy
    Askpass = $askpass
  }
}

function Get-SshArgList {
  param($Ctx, [string]$RemoteCmd)
  $args = New-Object 'System.Collections.Generic.List[string]'
  foreach ($item in @(
    "-T", "-e", "none",
    "-p", "$TargetPort",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "ConnectTimeout=30",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3"
  )) { [void]$args.Add($item) }

  if ($JumpHost) {
    $proxyParts = New-Object 'System.Collections.Generic.List[string]'
    [void]$proxyParts.Add("ssh")
    [void]$proxyParts.Add("-p"); [void]$proxyParts.Add("$JumpPort")
    [void]$proxyParts.Add("-o"); [void]$proxyParts.Add("BatchMode=yes")
    [void]$proxyParts.Add("-o"); [void]$proxyParts.Add("StrictHostKeyChecking=accept-new")
    [void]$proxyParts.Add("-o"); [void]$proxyParts.Add("ConnectTimeout=12")
    if ($Ctx.KeyCopy) {
      [void]$proxyParts.Add("-i")
      [void]$proxyParts.Add('"' + $Ctx.KeyCopy + '"')
    }
    [void]$proxyParts.Add("-W"); [void]$proxyParts.Add("%h:%p")
    [void]$proxyParts.Add("${JumpUser}@${JumpHost}")
    [void]$args.Add("-o")
    [void]$args.Add("ProxyCommand=" + ($proxyParts -join " "))
  }

  if ($TargetPass) {
    foreach ($item in @(
      "-o", "PreferredAuthentications=password",
      "-o", "PubkeyAuthentication=no",
      "-o", "NumberOfPasswordPrompts=1"
    )) { [void]$args.Add($item) }
  } elseif ($Ctx.KeyCopy -and -not $JumpHost) {
    [void]$args.Add("-i"); [void]$args.Add($Ctx.KeyCopy)
    [void]$args.Add("-o"); [void]$args.Add("BatchMode=yes")
  }

  [void]$args.Add("${TargetUser}@${TargetHost}")
  [void]$args.Add($RemoteCmd)
  return @($args)
}

function Format-WinArg {
  param([string]$Arg)
  if ($Arg -notmatch '[\s"]') { return $Arg }
  $escaped = $Arg -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function Start-SshTextJob {
  param($Ctx, [string]$RemoteCmd, [int]$JobId, [string]$Phase)

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "ssh"
  $psi.Arguments = ((Get-SshArgList $Ctx $RemoteCmd) | ForEach-Object { Format-WinArg $_ }) -join " "
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  if ($Ctx.Askpass) {
    $psi.EnvironmentVariables["SSH_ASKPASS"] = $Ctx.Askpass
    $psi.EnvironmentVariables["SSH_ASKPASS_REQUIRE"] = "force"
    $psi.EnvironmentVariables["DISPLAY"] = ":0"
    $psi.EnvironmentVariables["FLEET_SSH_PASS"] = $TargetPass
  }

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi

  $queue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()
  $errTail = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()

  $outSub = Register-ObjectEvent -InputObject $proc -EventName OutputDataReceived -Action {
    if ($EventArgs.Data) {
      $Event.MessageData.Enqueue($EventArgs.Data)
    }
  } -MessageData $queue

  $errSub = Register-ObjectEvent -InputObject $proc -EventName ErrorDataReceived -Action {
    if ($EventArgs.Data) {
      $Event.MessageData.Q.Enqueue($EventArgs.Data)
      $Event.MessageData.E.Enqueue($EventArgs.Data)
    }
  } -MessageData @{ Q = $queue; E = $errTail }

  try {
    [void]$proc.Start()
    $proc.StandardInput.Close()
    $proc.BeginOutputReadLine()
    $proc.BeginErrorReadLine()

    $cancelled = $false
    while (-not $proc.HasExited) {
      Start-Sleep -Milliseconds 1500
      $batch = New-Object 'System.Collections.Generic.List[string]'
      $line = $null
      while ($queue.TryDequeue([ref]$line)) {
        Write-Host $line
        [void]$batch.Add($line)
      }
      try {
        $res = Invoke-WorkerApi @{
          action     = "update"
          jobId      = $JobId
          workerName = $WorkerName
          script     = $Script
          phase      = $Phase
          logsAppend = @($batch)
        }
        if ($res.cancelled) {
          $cancelled = $true
          $proc.Kill()
          break
        }
      } catch {
        Write-Warning "Log flush warning: $_"
      }
    }

    $proc.WaitForExit()
    $tail = New-Object 'System.Collections.Generic.List[string]'
    $line = $null
    while ($queue.TryDequeue([ref]$line)) {
      Write-Host $line
      [void]$tail.Add($line)
    }
    if ($tail.Count -gt 0) {
      try {
        Invoke-WorkerApi @{
          action     = "update"
          jobId      = $JobId
          workerName = $WorkerName
          script     = $Script
          phase      = $Phase
          logsAppend = @($tail)
        } | Out-Null
      } catch {}
    }

    if ($cancelled) { throw "Job cancelled from web UI." }
    if ($proc.ExitCode -ne 0) {
      $errs = New-Object 'System.Collections.Generic.List[string]'
      $el = $null
      while ($errTail.TryDequeue([ref]$el)) { [void]$errs.Add($el) }
      $msg = ($errs | Select-Object -Last 4) -join " | "
      throw "SSH exited with code $($proc.ExitCode)$(if ($msg) { ': ' + $msg } else { '' })"
    }
  } finally {
    Unregister-Event -SourceIdentifier $outSub.Name -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier $errSub.Name -ErrorAction SilentlyContinue
    Remove-Job -Id $outSub.Id -Force -ErrorAction SilentlyContinue
    Remove-Job -Id $errSub.Id -Force -ErrorAction SilentlyContinue
    $proc.Dispose()
  }
}

function Invoke-SshBinaryDownload {
  param($Ctx, [string]$RemoteCmd, [string]$DestPath)

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "ssh"
  $psi.Arguments = ((Get-SshArgList $Ctx $RemoteCmd) | ForEach-Object { Format-WinArg $_ }) -join " "
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  if ($Ctx.Askpass) {
    $psi.EnvironmentVariables["SSH_ASKPASS"] = $Ctx.Askpass
    $psi.EnvironmentVariables["SSH_ASKPASS_REQUIRE"] = "force"
    $psi.EnvironmentVariables["DISPLAY"] = ":0"
    $psi.EnvironmentVariables["FLEET_SSH_PASS"] = $TargetPass
  }

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()
  $proc.StandardInput.Close()

  $fs = [System.IO.File]::Create($DestPath)
  try {
    $errTask = $proc.StandardError.ReadToEndAsync()
    $proc.StandardOutput.BaseStream.CopyTo($fs)
    $proc.WaitForExit()
    $errText = $errTask.GetAwaiter().GetResult().Trim()
    if ($proc.ExitCode -ne 0) {
      throw "Failed to download Excel over SSH (code $($proc.ExitCode)): $errText"
    }
  } finally {
    $fs.Dispose()
    $proc.Dispose()
  }
}

function Invoke-SyncJob {
  param($Payload)
  $jobId = [int]$Payload.job.id
  $wantedCols = @($Payload.wantedColumns)
  $wantedPrefixes = @($Payload.wantedPrefixes)

  $ctx = $null
  $tmpXlsx = $null
  try {
    $ctx = New-SshContext
    $scriptPosixDir = ($Script -replace '\\', '/')
    $lastSlash = $scriptPosixDir.LastIndexOf('/')
    $dirPart = if ($lastSlash -gt 0) { $scriptPosixDir.Substring(0, $lastSlash) } elseif ($lastSlash -eq 0) { "/" } else { "." }
    $filePart = if ($lastSlash -ge 0) { $scriptPosixDir.Substring($lastSlash + 1) } else { $scriptPosixDir }

    $inner = "cd $(Get-RemotePathExpr $dirPart) && python3 -u $(ConvertTo-ShSingleQuote $filePart)"
    $remoteCmd = "bash -lc $(ConvertTo-ShSingleQuote $inner)"

    Invoke-WorkerApi @{
      action     = "update"
      jobId      = $jobId
      workerName = $WorkerName
      script     = $Script
      phase      = "running_script"
      logsAppend = @("Connecting via SSH to ${TargetUser}@${TargetHost}...")
    } | Out-Null

    Start-SshTextJob -Ctx $ctx -RemoteCmd $remoteCmd -JobId $jobId -Phase "running_script"

    Invoke-WorkerApi @{
      action     = "update"
      jobId      = $jobId
      workerName = $WorkerName
      script     = $Script
      phase      = "downloading_excel"
      logsAppend = @("Downloading $Excel...")
    } | Out-Null

    $tmpXlsx = Join-Path $ctx.TempDir "bot_details_fetch.xlsx"
    $dlCmd = "sh -c $(ConvertTo-ShSingleQuote ("cat " + (Get-RemotePathExpr $Excel)))"
    Invoke-SshBinaryDownload -Ctx $ctx -RemoteCmd $dlCmd -DestPath $tmpXlsx

    $sizeBytes = (Get-Item $tmpXlsx).Length
    if ($sizeBytes -le 0) { throw "Downloaded Excel file is empty." }

    Invoke-WorkerApi @{
      action     = "update"
      jobId      = $jobId
      workerName = $WorkerName
      script     = $Script
      phase      = "parsing"
      logsAppend = @("Extracting fleet columns from $([Math]::Round($sizeBytes / 1MB, 2)) MB sheet...")
    } | Out-Null

    $parsed = Parse-XlsxFile -FilePath $tmpXlsx -WantedColumns $wantedCols -WantedPrefixes $wantedPrefixes
    $excelBaseName = [System.IO.Path]::GetFileName(($Excel -replace '\\', '/'))
    if (-not $excelBaseName) { $excelBaseName = "bot_details_fetch.xlsx" }

    Invoke-WorkerApi -TimeoutSec 60 -Payload @{
      action      = "update"
      jobId       = $jobId
      workerName  = $WorkerName
      script      = $Script
      status      = "completed"
      fileName    = $excelBaseName
      records     = $parsed.records
      columnNames = $parsed.columnNames
      logsAppend  = @("Uploaded $($parsed.records.Count) bot(s) ($($parsed.columnNames.Count) columns).")
    } | Out-Null

    Write-Host "[worker] Job #$jobId completed ($($parsed.records.Count) bots)."
  } catch {
    $errMsg = $_.Exception.Message
    Write-Error "[worker] Job #$jobId failed: $errMsg" -ErrorAction Continue
    try {
      Invoke-WorkerApi @{
        action     = "update"
        jobId      = $jobId
        workerName = $WorkerName
        script     = $Script
        status     = "failed"
        error      = $errMsg
      } | Out-Null
    } catch {}
  } finally {
    if ($ctx -and $ctx.TempDir) {
      Remove-Item -Path $ctx.TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

Write-Host "[worker] Started '$WorkerName' polling $BaseUrl (Ctrl+C to stop)"
while ($true) {
  try {
    $res = Invoke-WorkerApi @{
      action     = "poll"
      workerName = $WorkerName
      script     = $Script
    }
    if ($res.job) {
      Write-Host "[worker] Picked up job #$($res.job.id)"
      Invoke-SyncJob -Payload $res
      if ($Once) { break }
      continue
    }
  } catch {
    Write-Warning "[worker] Poll error: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds $PollSec
}
