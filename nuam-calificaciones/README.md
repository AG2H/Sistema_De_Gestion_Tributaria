# Sistema de Gestión Tributaria para Corredora de Bolsa (caso NUAM)

Módulo **Mantenedor y Procesamiento de Calificaciones Tributarias** — Proyecto Integrado TIHV43, INACAP.
Prototipo funcional en Docker: Angular 17 (nginx) + API .NET 8 + PostgreSQL 16. **Datos 100 % sintéticos.**

> **Equipo:** lean primero [`RESUMEN_PARA_EL_EQUIPO.md`](RESUMEN_PARA_EL_EQUIPO.md) y luego sigan la [`guía de pruebas`](docs/GUIA_DE_PRUEBAS_EQUIPO.md). Archivos de prueba en [`datos_demo/equipo/`](datos_demo/equipo/LEEME.md).

## Cómo ejecutarlo

### Windows (lo más simple)

1. Instala **Docker Desktop** (https://www.docker.com/products/docker-desktop/ o `winget install -e --id Docker.DockerDesktop`) y ábrelo una vez. Si te pide activar WSL 2 o reiniciar, hazlo.
2. Clona el repositorio y entra a la carpeta `nuam-calificaciones`.
3. Haz **doble clic en `INICIAR.bat`**.

El script hace todo solo: revisa Docker (y lo abre si está cerrado), crea el archivo `.env` con claves aleatorias, busca puertos libres si los suyos están ocupados, construye y levanta los contenedores, espera a que el sistema responda y abre el navegador en http://localhost:8088.
**La primera vez tarda entre 5 y 15 minutos** (descarga imágenes y compila); las siguientes, segundos.

| Archivo | Para qué sirve |
|---|---|
| `INICIAR.bat` | levanta todo (crea el `.env` si falta) |
| `DETENER.bat` | detiene el sistema; los datos de la base se conservan |
| `REINICIAR-LIMPIO.bat` | borra los datos de demostración y empieza desde cero (pide confirmar) |
| `nuam.ps1 logs` | muestra los registros en vivo: `powershell -File nuam.ps1 logs` |
| `nuam.ps1 respaldar` / `restaurar` | copia de la base en la carpeta `respaldos/` y vuelta a un respaldo (ver «Respaldo y restauración») |

Si Windows muestra «no se puede ejecutar scripts», los `.bat` ya usan `-ExecutionPolicy Bypass` solo para este script; no hace falta cambiar nada en el sistema.

### macOS y Linux

```bash
./nuam.sh            # iniciar (equivale a INICIAR.bat)
./nuam.sh detener | estado | logs | respaldar | restaurar [archivo] | limpio
```

### Manual (cualquier sistema)

```bash
cp .env.example .env        # y cambia las claves
docker compose up -d --build
```

| Servicio | Dirección | Notas |
|---|---|---|
| Web (Angular + nginx) | http://localhost:8088 | proxy a `/api` y `/health` |
| Web con HTTPS | https://localhost:8443 | TLS 1.3 y HSTS; certificado autofirmado de demostración (el navegador mostrará una advertencia: es esperado) |
| API (.NET 8) | http://localhost:8089 | solo para depuración; en uso normal pasa por la web |
| PostgreSQL 16 | localhost:55432 | usuario dueño `nuam_owner`; la API usa el rol `nuam_app` |

Los puertos (`WEB_PORT`, `API_PORT`, `DB_PORT`, `HTTPS_PORT`) se pueden cambiar en `.env` y solo escuchan en `127.0.0.1`.

### Respaldo y restauración

```bash
./nuam.sh respaldar              # crea respaldos/nuam_AAAAMMDD_HHMMSS.dump
./nuam.sh restaurar              # vuelve al respaldo más reciente (pide escribir SI)
./nuam.sh restaurar respaldos/nuam_20261202_091916.dump
```
En Windows: `powershell -File nuam.ps1 respaldar` y `powershell -File nuam.ps1 restaurar`. Antes de restaurar se guarda sola una copia de lo que había (`respaldos/antes_de_restaurar_*.dump`). Los respaldos no se suben a git.

### Segundo factor (MFA) en la demostración

Por defecto está apagado para no exigir un autenticador a quien solo quiere probar. Para exigirlo (RNF-01): en `.env` cambia `MFA_OBLIGATORIO=true` y ejecuta `docker compose up -d`. El primer inicio de sesión de cada usuario muestra el código QR/secreto para enrolar una app de autenticación (Google Authenticator, Microsoft Authenticator, etc.) y pide el primer código de 6 dígitos. La hora del computador y del teléfono debe estar correcta. Para volver al modo sin MFA, deja `MFA_OBLIGATORIO=false`; los usuarios ya enrolados siguen pidiendo su código.

### Para subirlo a git

El `.env` (con las claves) **no se sube**: está en `.gitignore` y cada persona genera el suyo al ejecutar `INICIAR.bat`. `.gitattributes` fija los finales de línea (los scripts de la base y de nginx deben ser LF aunque se clonen en Windows). Si el repositorio ya existía con otro contenido, copia esta carpeta completa y haz commit.

Problemas frecuentes: Docker Desktop sin iniciar (espera a «Engine running»), poca memoria (da al menos 4 GB a Docker en Settings → Resources), sin internet en la primera construcción, o una VPN o proxy bloqueando las descargas de imágenes.

## Usuarios de demostración

Contraseña de todos: `Demo#2026` (variable `DEMO_PASSWORD` del `.env`).

| Usuario | Rol | Qué puede hacer (matriz del Informe 2) |
|---|---|---|
| `analista.tributario` | Analista Tributario | consultar, ingresar, calcular, modificar |
| `analista.operaciones` | Analista de Operaciones | cargas masivas CSV; solo ve el ejercicio vigente |
| `supervisor` | Supervisor | modificar (con justificación sobre Bolsa), eliminar, autorizar |
| `auditor` | Oficial de Cumplimiento | solo lectura; bitácora |
| `admin` | Administrador TI | gestión de usuarios |
| `analista.b`, `supervisor.b` | Corredora B | para probar el aislamiento entre corredoras |

## Estructura

```
backend/      API .NET 8 (Npgsql + Dapper), pruebas xUnit en backend/tests
frontend/     Angular 17 standalone, Dockerfile (build + nginx), e2e/ (Chrome + puppeteer-core)
db/init/      esquema, catálogos y permisos (se ejecutan al crear el volumen)
scripts/      smoke_test.py (humo y seguridad), bench_carga.py (rendimiento), gen_schema.py
docs/         API.md, DECISIONES_DISENO.md, RESULTADOS_PRUEBAS.md, evidencia/, capturas/ (EV-01…EV-26)
```

## Pruebas (resultados reales en `docs/RESULTADOS_PRUEBAS.md`)

```bash
python3 scripts/smoke_test.py      # ~2 min: roles, permisos, cargas, inyecciones, bitácora de solo inserción
python3 scripts/bench_carga.py     # ~4 min: 5.000 filas, búsqueda paginada (mediana y p95)
```

Las capturas de pantalla de los flujos de extremo a extremo están en `docs/capturas/` y sirven de evidencia para el Informe 3.

## Requerimientos no funcionales

Son **obligatorios** por ética profesional y se verifican con pruebas.

## Limitaciones y decisiones pendientes (honestas)

- **No verificado:** disponibilidad 99,5 %, TLS 1.3/HSTS (el compose es HTTP local; se terminaría en un proxy inverso), cifrado en reposo (PostgreSQL 16 no trae TDE; se plantea cifrado de volumen o `pgcrypto`), respaldo y restauración, concurrencia de varios usuarios, lector de pantalla real.
- **MFA:** implementado (TOTP), pero `MFA_OBLIGATORIO=false` en la demo local. En un entorno real debe ser `true`.
- **Reglas por confirmar con el cliente:** fórmula de conversión de montos a factores (D03), suma de factores 8–19 frente a 8–16 (D01), secuencia mayor a 10.000 (D09).
- **Límites en memoria:** el bloqueo por intentos de login y el límite de frecuencia valen para una sola instancia del API; el límite de cargas es por IP.
- Credenciales y claves de este repositorio son **solo de desarrollo**; no usar en producción.
