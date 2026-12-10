$ErrorActionPreference = 'Stop'
$proyecto = $PSScriptRoot
Set-Location -LiteralPath $proyecto
New-Item -ItemType Directory -Path (Join-Path $proyecto 'data') -Force | Out-Null

function Puerto-Abierto([int]$puerto) {
    return [bool](Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue)
}

if (-not (Puerto-Abierto 7777)) {
    $servidor = Start-Process -FilePath (Join-Path $proyecto '.venv\Scripts\python.exe') -ArgumentList 'agente.py' -WorkingDirectory $proyecto -WindowStyle Hidden -RedirectStandardOutput (Join-Path $proyecto 'data\servidor.log') -RedirectStandardError (Join-Path $proyecto 'data\servidor-error.log') -PassThru
    $servidor.Id | Set-Content (Join-Path $proyecto 'data\servidor.pid')
}
if (-not (Puerto-Abierto 3000)) {
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $modo = if (Test-Path (Join-Path $proyecto 'agent-ui\.next\BUILD_ID')) { 'start' } else { 'dev' }
    $interfaz = Start-Process -FilePath (Get-Command node).Source -ArgumentList 'node_modules/next/dist/bin/next',$modo,'--hostname','localhost','--port','3000' -WorkingDirectory (Join-Path $proyecto 'agent-ui') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $proyecto 'data\interfaz.log') -RedirectStandardError (Join-Path $proyecto 'data\interfaz-error.log') -PassThru
    $interfaz.Id | Set-Content (Join-Path $proyecto 'data\interfaz.pid')
}
Write-Host 'Preparando Rumbo...'
$limite = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $limite) {
    try {
        $api = Invoke-RestMethod 'http://localhost:7777/openapi.json' -TimeoutSec 2
        if ($null -eq $api.paths.'/auth/register') {
            throw 'Sigue ejecutandose una version anterior del servidor. Cierra el servidor anterior y vuelve a iniciar.'
        }
        $web = Invoke-WebRequest 'http://localhost:3000' -UseBasicParsing -TimeoutSec 3
        if ($web.StatusCode -eq 200) {
            Write-Host 'Listo. Crea tu cuenta en http://localhost:3000'
            Start-Process 'http://localhost:3000'
            exit 0
        }
    } catch {
        if ($_.Exception.Message -like '*version anterior*') { Write-Host $_.Exception.Message; exit 1 }
    }
    Start-Sleep -Milliseconds 500
}
Write-Host 'No termino de iniciar. Revisa data\servidor-error.log y data\interfaz-error.log.'
exit 1
