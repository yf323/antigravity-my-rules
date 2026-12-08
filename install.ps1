$ErrorActionPreference = 'Stop'

function Find-UvExecutable {
  $cmd = Get-Command uv -CommandType Application -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }

  $candidates = @()
  $pyScripts = Get-ChildItem -Path "$env:USERPROFILE\AppData\Local\Programs\Python" -Filter "uv.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($pyScripts) { $candidates += $pyScripts.FullName }
  $candidates += @(
    (Join-Path $env:USERPROFILE ".local\bin\uv.exe"),
    (Join-Path $env:USERPROFILE ".cargo\bin\uv.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\uv\uv.exe")
  )
  foreach ($p in $candidates) {
    if ($p -and (Test-Path -LiteralPath $p)) { return $p }
  }
  return $null
}

$uvExe = Find-UvExecutable
if (-not $uvExe) {
  $pyCmd = Get-Command py -CommandType Application -ErrorAction SilentlyContinue
  if ($pyCmd) {
    Write-Host "未检测到 uv，正在尝试通过 py -m pip install uv 安装..."
    & $pyCmd.Source -m pip install uv
    if ($LASTEXITCODE -eq 0) {
      $uvExe = Find-UvExecutable
    }
  }
}

if (-not $uvExe) {
  Write-Error "未找到 uv。请先参考 https://docs.astral.sh/uv/ 安装 uv 后再运行本脚本。"
  exit 1
}

$srcRoot = $PSScriptRoot
$destRoot = Join-Path $env:USERPROFILE ".gemini\config\plugins\my-rules"
$dataRules = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\my-rules\rules.json"
$existingAgents = Join-Path $destRoot "rules\AGENTS.md"
$preserveAgents = (Test-Path -LiteralPath $dataRules) -and (Test-Path -LiteralPath $existingAgents)
$preservedContent = $null
if ($preserveAgents) {
  $preservedContent = [System.IO.File]::ReadAllText($existingAgents, [System.Text.Encoding]::UTF8)
}

New-Item -ItemType Directory -Path $destRoot -Force | Out-Null

$copyItems = @(
  "plugin.json",
  "mcp_config.json",
  "README.md",
  "LICENSE",
  "assets",
  "rules",
  "server",
  "ui"
)

foreach ($item in $copyItems) {
  $from = Join-Path $srcRoot $item
  if (-not (Test-Path -LiteralPath $from)) { continue }
  $to = Join-Path $destRoot $item
  if (Test-Path -LiteralPath $from -PathType Container) {
    if ($item -eq "server") {
      New-Item -ItemType Directory -Path $to -Force | Out-Null
      foreach ($sf in @("pyproject.toml", "uv.lock", "server.py")) {
        $sfPath = Join-Path $from $sf
        if (Test-Path -LiteralPath $sfPath) {
          Copy-Item -LiteralPath $sfPath -Destination (Join-Path $to $sf) -Force
        }
      }
    } elseif ($item -eq "ui") {
      $uiDist = Join-Path $from "dist"
      if (Test-Path -LiteralPath $uiDist) {
        $destUiDist = Join-Path $to "dist"
        New-Item -ItemType Directory -Path $destUiDist -Force | Out-Null
        Copy-Item -Path (Join-Path $uiDist "*") -Destination $destUiDist -Recurse -Force
      }
    } else {
      Copy-Item -LiteralPath $from -Destination $destRoot -Recurse -Force
    }
  } else {
    Copy-Item -LiteralPath $from -Destination $to -Force
  }
}

if ($preserveAgents -and $null -ne $preservedContent) {
  [System.IO.File]::WriteAllText($existingAgents, $preservedContent, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "已检测到已有个人规则数据，保留原有 rules/AGENTS.md。"
}

Write-Host "正在同步 Python 依赖..."
& $uvExe --directory (Join-Path $destRoot "server") sync
if ($LASTEXITCODE -ne 0) {
  Write-Error "uv sync 执行失败，请检查网络或 Python 环境。"
  exit $LASTEXITCODE
}

Write-Host ""
Write-Host "安装完成！插件目录：$destRoot"
Write-Host "请重启 Antigravity（或在「自定义」页面禁用后再启用「我的个人规则」）使其生效。"
