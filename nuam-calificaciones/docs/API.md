# API REST — Sistema de Gestión Tributaria (módulo de calificaciones, caso NUAM)

Base: `http://127.0.0.1:8089` (directo) o `http://localhost:8088/api/...` (a través de nginx). JSON en camelCase, UTF-8.
Autenticación: cabecera `Authorization: Bearer <token>` (JWT HS256, 60 min). **Todo está denegado por defecto**; los permisos se verifican en el servidor por rol y por objeto.

**Convenciones**
- Factores y montos viajan siempre como **texto** (`"0.12345678"`, `"500000.00"`) para no perder precisión. El API también tolera números JSON en la entrada.
- Fechas: `"AAAA-MM-DD"` en el API (el CSV usa `DD-MM-AAAA`). Horas en UTC (`...Z`).
- Errores: RFC 7807 (`application/problem+json`): `{type, title, status, detail, traceId, errors?}`. `errors` = `{campo: [mensajes]}`.
  Códigos: `400` JSON mal formado · `401` sin sesión / token inválido · `403` rol sin permiso · `404` no existe (o es de otra corredora) · `409` conflicto (duplicado, ejercicio cerrado, carga ya procesada) · `413` archivo > 10 MB · `415` tipo de archivo · `422` validación · `429` límite de frecuencia. Nunca se devuelven trazas ni SQL; el `traceId` coincide con la cabecera `X-Correlation-Id` y con la bitácora.
- Roles: `ANALISTA_TRIBUTARIO` (AT), `ANALISTA_OPERACIONES` (AO), `SUPERVISOR` (SUP), `AUDITOR` (AUD), `ADMIN`.

## Matriz de permisos (Informe 2, tabla 21)

| Acción / endpoint | AT | AO | SUP | AUD | ADMIN |
|---|:-:|:-:|:-:|:-:|:-:|
| `GET /api/calificaciones`, `GET /api/calificaciones/{id}` | ● | ● (solo ejercicio vigente) | ● | ● | — |
| Consultar ejercicios anteriores | ● | — | ● | ● | — |
| `POST /api/calificaciones/calcular`, `POST /api/calificaciones` | ● | — | — | — | — |
| `PUT`/`DELETE /api/calificaciones/{id}` sobre registros locales | ● | — | ● | — | — |
| `PUT` sobre un registro de **Bolsa** (sobreescritura, doble control) | — | — | ● (con justificación) | — | — |
| `/api/cargas/**` (plantilla, formato, subir, previsualizar, confirmar, cancelar, historial) | — | ● | ● | — | — |
| `GET /api/bitacora` | — | — | — | ● | — |
| `GET /api/usuarios`, `PATCH /api/usuarios/{id}` | — | — | — | — | ● |
| `GET /api/catalogos`, `/api/auth/mfa/*` | ● | ● | ● | ● | ● |

## Autenticación

### `POST /api/auth/login` (público, límite 30/min por IP, bloqueo de 15 min tras 5 fallos por usuario)
```json
{"username":"supervisor","password":"Demo#2026","codigoMfa":"123456"}
```
Respuestas:
- `200 {"token","expiraUtc","usuario":{"username","nombre","rol"}}`
- `200 {"mfaRequerido":true}` — el usuario tiene MFA habilitado y no mandó `codigoMfa` (repetir con el código TOTP).
- `200 {"mfaConfiguracionRequerida":true,"token",...}` — solo con `MFA_OBLIGATORIO=true` y usuario sin MFA: el token es **limitado** (15 min) y solo sirve para `/api/auth/mfa/*`.
- `401` credenciales o código incorrectos (mensaje genérico) · `429` demasiados intentos.

### `POST /api/auth/mfa/habilitar` → `{"secretoBase32","otpauthUri"}` (cargar en Google Authenticator, Authy, etc.)
### `POST /api/auth/mfa/confirmar` `{"codigo":"123456"}` → `200` con un token de sesión completa (`amr: pwd,otp`). Los códigos TOTP no se pueden reutilizar.

## Catálogos
`GET /api/catalogos` → `{"mercados":[{"codigo":"AC","nombre":"Acciones"},...],"ejercicios":[2025,2024,2023],"origenes":["BOLSA","CORREDOR"],"ejercicioVigente":2025,"ejerciciosCerrados":[2024,...]}`
(AO solo ve el ejercicio vigente en `ejercicios`).

## Calificaciones (HDU-01 a HDU-05)

`GET /api/calificaciones?mercado=&origen=&ejercicio=&pagina=1&tamano=50` → `{"total","pagina","tamano","items":[Calificacion]}`
- `origen` vacío = **vista efectiva** (prevalencia local, HDU-05): por cada llave `(ejercicio, mercado, instrumento, fecha, secuencia)` se muestra el ajuste de la corredora si existe y, si no, el de Bolsa. `origen=BOLSA|CORREDOR` filtra por origen. Cada corredora ve la Bolsa y **solo sus propios** ajustes.
- `tamano` máx. 200. Un valor inválido de `origen`/`mercado` responde `422`.

`Calificacion` = `{id, ejercicio, mercado, instrumento, fechaPago, descripcion, secuenciaEvento, valorHistorico, factorActualizacion, acogidoIsfut, origen, factores:[30 textos = factor 8..37], montos:[30]|null, fechaActualizacion, usuarioActualizacion, numeroDividendo, tipoSociedad, viaIngreso, corredoraId}` (los cuatro últimos son extras del contrato original).

`GET /api/calificaciones/{id}` → `Calificacion` · `404` si no existe o es de otra corredora.

`POST /api/calificaciones/calcular` `{"montos":[30 textos]}` → `{"factores":[30],"sumaFactores8a19":"1.00000000","valido":true,"mensajes":[]}`
(montos en blanco = 0; no numéricos → `422`; total 8–19 igual a 0 → `valido:false` con mensaje explícito).

`POST /api/calificaciones` → `201 Calificacion` (origen `CORREDOR`)
```json
{"modo":"MONTOS","ejercicio":2025,"mercado":"AC","instrumento":"MI-INSTRUMENTO","fechaPago":"2025-12-15","descripcion":"...",
 "secuenciaEvento":100500,"valorHistorico":"1000","factorActualizacion":"1.0123","acogidoIsfut":false,
 "montos":["500000","300000","200000","0", "... hasta 30"]}
```
`modo:"FACTORES"` usa `factores` (30 textos). Validaciones: secuencia > 10.000 (`"Error: Secuencia de evento debe ser superior a 10.000"`), suma de los factores 8 al 19 ≤ 1 (`"Error: La suma de factores 8 al 19 no puede superar 1.00000000"`), rangos y 8 decimales → `422`; llave duplicada o dato de Bolsa existente con la misma llave → `409`; ejercicio cerrado → `409`. El instrumento nuevo se crea como **no inscrito**.

`PUT /api/calificaciones/{id}` (mismo cuerpo; la llave de negocio es de solo lectura)
- Registro **CORREDOR** propio → se actualiza (AT o SUP).
- Registro de **BOLSA** → no se toca: se crea/actualiza el ajuste local. Solo **SUP** y con `"justificacion"` (≥ 10 caracteres); AT recibe `403`. Queda `SOBREESCRITURA_BOLSA` en la bitácora.

`DELETE /api/calificaciones/{id}` → `204` (solo registros locales propios; Bolsa → `403`). Se guarda el snapshot en la bitácora. Al eliminar un ajuste local reaparece el dato de Bolsa (decisión D10 provisoria).

## Carga masiva (HDU-04) — AO y SUP

Formato del CSV (hoja «3.1 Archivo de carga» del HDU): **UTF-8**, delimitador **`;`**, decimal **`.`**, fecha **`DD-MM-AAAA`**, primera línea = cabecera exacta, máx. **5.000 filas** y **10 MB**.
Columnas: `ejercicio;mercado;instrumento;fecha;secuencia;numero_dividendo;tipo_sociedad;valor_historico` + 30 columnas `factor_08..factor_37` (carga por **FACTOR**: 1 entero y hasta 8 decimales, entre 0 y 1) o `monto_08..monto_37` (carga por **MONTO**: pesos con hasta 2 decimales; el servidor calcula los factores). Vacío = 0. Las celdas de texto no pueden empezar con `=`, `+`, `-` ni `@`.

- `GET /api/cargas/plantilla?tipo=FACTOR|MONTO` → archivo CSV (cabecera + fila de ejemplo sintética).
- `GET /api/cargas/formato?tipo=` → `[{posicion,nombre,tipo,largo,obligatorio,formato}]` (botón «Ver formato»).
- `POST /api/cargas` (multipart: `archivo`, `tipo`) → **fase 1** `201 {"cargaId","estado":"PREVISUALIZADA","sha256","filasTotal","filasValidas","filasConError","errores":[{"fila","mensajes":[]}],"previsualizacion":[{fila,estado,ejercicio,mercado,instrumento,fecha,secuencia,factores,montos,errores}],"tiempoMs"}`. No toca `calificacion`. Rechazos del archivo completo (no se crea lote): `413` > 10 MB, `415` MIME, `422` extensión/contenido/cabecera/> 5.000 filas. Una fila que pisa un dato de Bolsa es error salvo para SUP.
- `GET /api/cargas/{id}/previsualizacion?pagina=&tamano=` · `GET /api/cargas` (historial) · `GET /api/cargas/{id}`
- `POST /api/cargas/{id}/confirmar` → **fase 2**, una sola transacción: `200 {"insertadas","actualizadas","rechazadas":0}`. `422` si hay filas con error (todo o nada); `409` si la carga ya fue confirmada/cancelada (idempotente).
- `DELETE /api/cargas/{id}` → `204` cancela una carga previsualizada (vacía la tabla de paso).
Límite de frecuencia: 60 cargas/minuto por usuario.

## Bitácora (HDU-06) — solo AUDITOR
`GET /api/bitacora?desde=AAAA-MM-DD&hasta=&usuario=&accion=&entidad=&pagina=&tamano=` → `{"total",...,"items":[{id, ocurridoEn, usuario, ip, accion, entidad, entidadId, antes, despues, loteId, correlacion}]}`.
Acciones: `LOGIN_OK`, `LOGIN_FALLIDO`, `LOGIN_BLOQUEADO`, `LOGIN_MFA_PENDIENTE`, `MFA_HABILITADO`, `MFA_CODIGO_INVALIDO`, `TOKEN_INVALIDO`, `ACCESO_DENEGADO`, `CREAR`, `MODIFICAR`, `ELIMINAR`, `SOBREESCRITURA_BOLSA`, `CARGA_ANALIZADA`, `CARGA_CONFIRMADA`, `CARGA_CANCELADA`, `CARGA_FALLIDA`, `CARGA_RECHAZADA`, `SEED_DATOS`. Es de solo lectura y solo inserción (ver `DECISIONES_DISENO.md`).

## Usuarios — solo ADMIN
`GET /api/usuarios` → `[{id, username, nombre, rol, activo, mfaHabilitado, corredora}]` · `PATCH /api/usuarios/{id}` `{"activo":false}` y/o `{"rol":"SUPERVISOR"}` → `204` (no puede desactivarse a sí mismo).

## Ejemplos
```bash
T=$(curl -s -X POST localhost:8089/api/auth/login -H 'Content-Type: application/json' \
     -d '{"username":"analista.tributario","password":"Demo#2026"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s "localhost:8089/api/calificaciones?ejercicio=2025&mercado=AC&tamano=2" -H "Authorization: Bearer $T"
curl -s -X POST localhost:8089/api/calificaciones/calcular -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
     -d "$(python3 -c 'import json;print(json.dumps({"montos":["500000","300000","200000"]+["0"]*27}))')"   # siempre 30 montos

TO=$(curl -s -X POST localhost:8089/api/auth/login -H 'Content-Type: application/json' -d '{"username":"analista.operaciones","password":"Demo#2026"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s -OJ "localhost:8089/api/cargas/plantilla?tipo=FACTOR" -H "Authorization: Bearer $TO"      # plantilla_carga_factor.csv
curl -s -X POST localhost:8089/api/cargas -H "Authorization: Bearer $TO" -F tipo=FACTOR -F "archivo=@plantilla_carga_factor.csv;type=text/csv"
curl -s -X POST localhost:8089/api/cargas/<cargaId>/confirmar -H "Authorization: Bearer $TO"
```
Usuarios demo (contraseña `DEMO_PASSWORD`, por defecto `Demo#2026`): `analista.tributario`, `analista.operaciones`, `supervisor`, `auditor`, `admin` (Corredora Demo A) y `analista.b`, `supervisor.b` (Corredora Demo B, para probar el aislamiento).
