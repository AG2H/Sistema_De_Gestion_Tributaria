<#
  NUAM - Sistema de Gestión Tributaria (calificaciones tributarias)
  Levanta, detiene y administra el proyecto en Docker. Compatible con Windows PowerShell 5.1 y PowerShell 7.

  Uso (normalmente se llama desde INICIAR.bat):
    nuam.ps1 iniciar   crea el .env si falta, construye y levanta todo, espera a que responda y abre el navegador
    nuam.ps1 detener   detiene y elimina los contenedores (los datos se conservan)
    nuam.ps1 estado    muestra el estado de los contenedores
    nuam.ps1 logs      muestra los registros en vivo (Ctrl+C para salir)
    nuam.ps1 respaldar            guarda una copia de la base de datos en la carpeta respaldos
    nuam.ps1 restaurar [archivo]  vuelve a un respaldo (por defecto el más reciente)
    nuam.ps1 limpio    borra TAMBIÉN los datos de la base de demostración y vuelve a empezar
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('iniciar', 'detener', 'estado', 'logs', 'respaldar', 'restaurar', 'limpio')]
    [string]$Accion = 'iniciar',
    [Parameter(Position = 1)]
    [string]$Archivo = ''
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$Raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Raiz
$EsWindows = ($env:OS -eq 'Windows_NT')
$Proyecto = 'nuam-calificaciones'
$ArchivoEnv = Join-Path $Raiz '.env'

function Info($m)  { Write-Host "[NUAM] $m" -ForegroundColor Cyan }
function Ok($m)    { Write-Host "[ OK ] $m" -ForegroundColor Green }
function Aviso($m) { Write-Host "[AVISO] $m" -ForegroundColor Yellow }
function Falla($m) { Write-Host "[ERROR] $m" -ForegroundColor Red; exit 1 }

function Titulo {
    Write-Host ''
    Write-Host '=============================================================' -ForegroundColor DarkCyan
    Write-Host '  NUAM · Sistema de Gestión Tributaria (calificaciones)' -ForegroundColor White
    Write-Host '  Proyecto Integrado TIHV43 · INACAP' -ForegroundColor Gray
    Write-Host '=============================================================' -ForegroundColor DarkCyan
    Write-Host ''
}

# ------------------------------------------------------------------ utilidades de .env
function Escribir-Texto($ruta, $texto) {
    $utf8 = New-Object System.Text.UTF8Encoding($false)   # UTF-8 sin BOM (Docker Compose no tolera BOM en .env)
    [System.IO.File]::WriteAllText($ruta, $texto, $utf8)
}

function Leer-Env {
    $d = @{}
    if (Test-Path $ArchivoEnv) {
        foreach ($l in Get-Content $ArchivoEnv) {
            if ($l -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $d[$Matches[1]] = $Matches[2].Trim() }
        }
    }
    return $d
}

function Set-EnvVar($clave, $valor) {
    $lineas = @()
    if (Test-Path $ArchivoEnv) { $lineas = @(Get-Content $ArchivoEnv) }
    $nuevo = @(); $hecho = $false
    foreach ($l in $lineas) {
        if ($l -match ('^\s*' + [regex]::Escape($clave) + '\s*=')) { $nuevo += "$clave=$valor"; $hecho = $true } else { $nuevo += $l }
    }
    if (-not $hecho) { $nuevo += "$clave=$valor" }
    Escribir-Texto $ArchivoEnv (($nuevo -join "`n") + "`n")
}

function Nuevo-Hex([int]$bytes) {
    $b = New-Object 'byte[]' $bytes
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($b); $rng.Dispose()
    return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}

# Crea .env con claves aleatorias si no existe. Devuelve $true si lo creó.
function Asegurar-Env {
    if (Test-Path $ArchivoEnv) { return $false }
    Info 'No existe el archivo .env: se crea uno nuevo con claves aleatorias (solo para desarrollo).'
    $texto = @(
        '# Generado automáticamente por nuam.ps1. NO subir a git (está en .gitignore).',
        ('POSTGRES_PASSWORD=' + (Nuevo-Hex 16)),
        ('APP_DB_PASSWORD=' + (Nuevo-Hex 16)),
        ('JWT_KEY=' + (Nuevo-Hex 48)),
        '# En un entorno real debe ser true (RNF-01). En la demo local queda en false para no exigir un autenticador.',
        'MFA_OBLIGATORIO=false',
        'DEMO_PASSWORD=Demo#2026',
        'WEB_PORT=8088',
        'API_PORT=8089',
        'DB_PORT=55432',
        'HTTPS_PORT=8443'
    ) -join "`n"
    Escribir-Texto $ArchivoEnv ($texto + "`n")
    Ok '.env creado.'
    return $true
}

# ------------------------------------------------------------------ Docker
function Docker-Instalado { return [bool](Get-Command docker -ErrorAction SilentlyContinue) }

function Docker-Listo {
    & docker info *> $null
    return ($LASTEXITCODE -eq 0)
}

function Asegurar-Docker {
    if (-not (Docker-Instalado)) {
        Aviso 'Docker no está instalado en este equipo.'
        Write-Host '  1) Instala Docker Desktop: https://www.docker.com/products/docker-desktop/'
        Write-Host '  2) O desde una consola:    winget install -e --id Docker.DockerDesktop'
        Write-Host '  Si Docker pide reiniciar el equipo o activar WSL 2, hazlo y vuelve a ejecutar INICIAR.bat.'
        Falla 'Falta Docker Desktop.'
    }
    if (-not (Docker-Listo)) {
        Aviso 'Docker está instalado pero aún no está iniciado. Intentando abrir Docker Desktop...'
        if ($EsWindows) {
            $ruta = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
            if (Test-Path $ruta) { Start-Process $ruta | Out-Null }
        }
        $limite = (Get-Date).AddMinutes(4)
        $listo = $false
        while ((Get-Date) -lt $limite) {
            Start-Sleep -Seconds 5
            if (Docker-Listo) { $listo = $true; break }
            Write-Host -NoNewline '.'
        }
        Write-Host ''
        if (-not $listo) { Falla 'Docker no respondió en 4 minutos. Ábrelo manualmente, espera a que diga "Engine running" y vuelve a intentar.' }
    }
    & docker compose version *> $null
    if ($LASTEXITCODE -ne 0) { Falla 'Se necesita Docker Compose v2 (viene incluido en Docker Desktop reciente). Actualiza Docker Desktop.' }
    Ok 'Docker listo.'
}

function Proyecto-Corriendo {
    $ids = & docker compose ps -q 2>$null
    return [bool]($ids -and (@($ids).Count -gt 0))
}

function Puerto-Libre([int]$p) {
    try {
        $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $l.Start(); $l.Stop(); return $true
    } catch { return $false }
}

# Si algún puerto está ocupado por otro programa (o repetido entre los tres), busca uno libre y lo guarda en .env.
function Asegurar-Puertos {
    if (Proyecto-Corriendo) { return }
    $cfg = Leer-Env
    $usados = @()
    foreach ($par in @(@('WEB_PORT', 8088), @('API_PORT', 8089), @('DB_PORT', 55432), @('HTTPS_PORT', 8443))) {
        $clave = $par[0]; $p = [int]$par[1]
        if ($cfg.ContainsKey($clave)) { $p = [int]$cfg[$clave] }
        if (($usados -contains $p) -or (-not (Puerto-Libre $p))) {
            $q = $p + 1
            while ((($usados -contains $q) -or (-not (Puerto-Libre $q))) -and ($q -lt ($p + 200))) { $q++ }
            Aviso "El puerto $p ($clave) está ocupado por otro programa. Se usará el $q."
            Set-EnvVar $clave $q
            $p = $q
        }
        $usados += $p
    }
}

# Si el .env es nuevo pero quedó un volumen de base de datos de una ejecución anterior, las claves no calzan: se reinicia la base (son datos de demostración).
function Limpiar-VolumenAnterior {
    $vol = & docker volume ls -q --filter "name=${Proyecto}_nuam_pgdata" 2>$null
    if ($vol) {
        Aviso 'Había una base de datos de una ejecución anterior con otras claves. Se reinicia (son datos de demostración).'
        & docker compose down -v *> $null
    }
}

function Esperar-Web([int]$puerto) {
    $url = "http://127.0.0.1:$puerto/health"
    $limite = (Get-Date).AddSeconds(240)
    while ((Get-Date) -lt $limite) {
        try {
            $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
            if ($r.StatusCode -eq 200) { Write-Host ''; return $true }
        } catch { }
        Start-Sleep -Seconds 3
        Write-Host -NoNewline '.'
    }
    Write-Host ''
    return $false
}

function Mostrar-Resumen {
    $cfg = Leer-Env
    $web = '8088'; if ($cfg.ContainsKey('WEB_PORT')) { $web = $cfg['WEB_PORT'] }
    $pass = 'Demo#2026'; if ($cfg.ContainsKey('DEMO_PASSWORD')) { $pass = $cfg['DEMO_PASSWORD'] }
    Write-Host ''
    Write-Host '=============================================================' -ForegroundColor Green
    Write-Host "  Listo. Abre:  http://localhost:$web" -ForegroundColor Green
    Write-Host '=============================================================' -ForegroundColor Green
    Write-Host ''
    Write-Host "  Usuarios de demostración (contraseña de todos: $pass)"
    Write-Host '    analista.tributario   Analista Tributario   (consulta, ingresa, calcula)'
    Write-Host '    analista.operaciones  Analista de Operaciones (cargas masivas CSV)'
    Write-Host '    supervisor            Supervisor            (modifica con justificación, elimina)'
    Write-Host '    auditor               Auditor               (solo lectura y bitácora)'
    Write-Host '    admin                 Administrador TI      (usuarios)'
    Write-Host ''
    Write-Host '  Otros scripts:  DETENER.bat  ·  REINICIAR-LIMPIO.bat  ·  nuam.ps1 logs'
    Write-Host '  Son datos 100 % sintéticos y claves solo de desarrollo.' -ForegroundColor DarkGray
    Write-Host ''
}

# ------------------------------------------------------------------ acciones
function Iniciar {
    Asegurar-Docker
    $nuevo = Asegurar-Env
    if ($nuevo) { Limpiar-VolumenAnterior }
    Asegurar-Puertos
    Info 'Construyendo y levantando los contenedores.'
    Info 'La primera vez tarda de 5 a 15 minutos (descarga imágenes y compila); las siguientes, segundos.'
    & docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { Falla 'docker compose falló. Revisa el mensaje de arriba (¿sin internet, sin espacio en disco o puerto ocupado?).' }
    $cfg = Leer-Env
    $web = 8088; if ($cfg.ContainsKey('WEB_PORT')) { $web = [int]$cfg['WEB_PORT'] }
    Info 'Esperando a que el sistema responda...'
    if (-not (Esperar-Web $web)) {
        & docker compose ps
        Falla 'El sistema no respondió a tiempo. Mira los registros con:  powershell -File nuam.ps1 logs'
    }
    Mostrar-Resumen
    if ($EsWindows) { Start-Process "http://localhost:$web" | Out-Null }
}

Titulo
switch ($Accion) {
    'iniciar' { Iniciar }
    'detener' {
        Asegurar-Docker
        & docker compose down
        Ok 'Detenido. Los datos de la base se conservan (usa REINICIAR-LIMPIO.bat para borrarlos).'
    }
    'estado' {
        Asegurar-Docker
        & docker compose ps
    }
    'logs' {
        Asegurar-Docker
        & docker compose logs -f --tail 100
    }
    'respaldar' {
        Asegurar-Docker
        if (-not (& docker compose ps -q db)) { Falla 'El sistema no está levantado. Inicia con INICIAR.bat y vuelve a intentar.' }
        $dir = Join-Path $Raiz 'respaldos'
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
        $destino = Join-Path $dir ('nuam_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump')
        & docker compose exec -T db sh -c 'pg_dump -U nuam_owner -d calificaciones -Fc -f /tmp/respaldo.dump'
        if ($LASTEXITCODE -ne 0) { Falla 'No se pudo generar el respaldo.' }
        & docker compose cp db:/tmp/respaldo.dump $destino *> $null
        & docker compose exec -T db rm -f /tmp/respaldo.dump
        Ok ('Respaldo creado: ' + $destino + ' (' + [math]::Round((Get-Item $destino).Length / 1KB) + ' KB)')
    }
    'restaurar' {
        Asegurar-Docker
        $f = $Archivo
        if (-not $f) {
            $ult = Get-ChildItem (Join-Path $Raiz 'respaldos') -Filter *.dump -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if ($ult) { $f = $ult.FullName }
        }
        if ((-not $f) -or (-not (Test-Path $f))) { Falla 'No hay respaldo. Uso: powershell -File nuam.ps1 restaurar [archivo.dump]' }
        Aviso "Se reemplazarán TODOS los datos actuales por los de $f."
        $r = Read-Host 'Escribe SI para continuar'
        if ($r -ne 'SI') { Info 'Cancelado.'; exit 0 }
        $seg = Join-Path $Raiz ('respaldos\antes_de_restaurar_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump')
        & docker compose exec -T db sh -c 'pg_dump -U nuam_owner -d calificaciones -Fc -f /tmp/seg.dump'
        if ($LASTEXITCODE -eq 0) { & docker compose cp db:/tmp/seg.dump $seg *> $null; Info "Copia de lo que había antes: $seg" }
        & docker compose stop api *> $null
        & docker compose cp $f db:/tmp/restaurar.dump *> $null
        & docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -q -U nuam_owner -d calificaciones -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO nuam_app;" && pg_restore -U nuam_owner -d calificaciones --no-owner --exit-on-error /tmp/restaurar.dump && rm -f /tmp/restaurar.dump'
        $codigo = $LASTEXITCODE
        & docker compose start api *> $null
        if ($codigo -ne 0) { Falla "La restauración falló. Para volver a lo anterior: nuam.ps1 restaurar $seg" }
        $cfg = Leer-Env; $web = 8088; if ($cfg.ContainsKey('WEB_PORT')) { $web = [int]$cfg['WEB_PORT'] }
        if (Esperar-Web $web) { Ok "Restaurado desde $f." } else { Falla 'Restaurado, pero el sistema no responde. Mira los registros.' }
    }
    'limpio' {
        Asegurar-Docker
        Aviso 'Esto elimina los contenedores y TODOS los datos de la base de datos de demostración.'
        $r = Read-Host 'Escribe SI para continuar'
        if ($r -ne 'SI') { Info 'Cancelado.'; exit 0 }
        & docker compose down -v
        Iniciar
    }
}
