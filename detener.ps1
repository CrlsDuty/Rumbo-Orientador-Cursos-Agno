$ErrorActionPreference = 'Stop'
$proyecto = $PSScriptRoot
foreach ($nombre in @('interfaz', 'servidor')) {
    $registro = Join-Path $proyecto "data\$nombre.pid"
    if (-not (Test-Path -LiteralPath $registro)) { continue }
    $numero = [int](Get-Content -LiteralPath $registro)
    $proceso = Get-CimInstance Win32_Process -Filter "ProcessId=$numero" -ErrorAction SilentlyContinue
    # Comprobar el tipo de proceso antes de usar un identificador guardado.
    if ($proceso -and (($nombre -eq 'servidor' -and $proceso.CommandLine -match 'agente.py') -or ($nombre -eq 'interfaz' -and $proceso.CommandLine -match 'next.*(start|dev)'))) {
        $hijos = Get-CimInstance Win32_Process -Filter "ParentProcessId=$numero" -ErrorAction SilentlyContinue
        $hijos | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
        Stop-Process -Id $numero -ErrorAction SilentlyContinue
        Write-Host "$nombre detenido."
    }
    Remove-Item -LiteralPath $registro
}
Write-Host 'Listo.'
