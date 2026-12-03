# Resultados de pruebas — backend y base de datos

**Fecha de ejecución:** 1 de diciembre de 2026 (base creada desde cero con `db/init`; reemplaza la ejecución del 20 de noviembre) · **Qué se probó:** API .NET 8 + PostgreSQL 16 en Docker (`docker compose up -d db api`), tal como queda entregado, **incluida la identificación individual de documentos (ID por carga)**.
**Evidencia cruda** (salida de cada ejecución, sin editar): [`evidencia/xunit_salida.txt`](evidencia/xunit_salida.txt) · [`evidencia/smoke_test_salida.txt`](evidencia/smoke_test_salida.txt) · [`evidencia/bench_carga_salida.txt`](evidencia/bench_carga_salida.txt).

## 1. Entorno
| | |
|---|---|
| Equipo | Apple M5, 10 núcleos, 24 GB de RAM, macOS 27.2 (arm64) |
| Docker | Docker Desktop, motor 29.3.1; el mismo Docker corría otros proyectos del equipo (ruido posible en las mediciones) |
| Base de datos | PostgreSQL 16.16 (`postgres:16-alpine`), volumen local, sin ajustes de rendimiento |
| API | .NET 8.0.34 (`aspnet:8.0`), Npgsql 8.0.5, Dapper 2.1.35, un solo contenedor |
| Datos | 100 % sintéticos: 405 calificaciones de Bolsa (2023–2025), 15 ajustes locales de la Corredora A y 5 de la B, 3 instrumentos no inscritos, y 6 documentos de carga históricos sembrados (`DOC-…-000001` a `000006`: 3 confirmados, 1 cancelado, 1 rechazado, 1 fallido) |
| Cliente | un solo cliente secuencial desde el mismo equipo (red `127.0.0.1`); **no** es una prueba de usuarios concurrentes |

## 2. Cómo reproducirlo
```bash
docker compose up -d db api                                   # desde nuam-calificaciones/
(cd backend && docker run --rm -v "$PWD":/src -w /src mcr.microsoft.com/dotnet/sdk:8.0 dotnet test)   # pruebas unitarias
python3 scripts/smoke_test.py                                 # 179 comprobaciones (tarda ~1 min; no lo repita dos veces en el mismo minuto: PC-02 gasta 50 de las 60 cargas/min de dos usuarios; la mayor parte es la espera del límite de frecuencia del login)
python3 scripts/smoke_test.py --solo-documentos               # solo los login y los casos PC-01…PC-08 / EST (~3 s)
python3 scripts/bench_carga.py --reps 30 --extra-filas 10000 --confirmar   # mediciones del RNF-04 (tarda ~4 min)
```
Los scripts usan solo la biblioteca estándar de Python y limpian lo que crean (el de humo deja huella en la bitácora y en el historial de cargas, que son de solo inserción; los documentos de carga **nunca se eliminan**, así que cada corrida suma documentos CANCELADO/RECHAZADO al historial). Para repetir la medición desde un estado limpio: `docker compose rm -sfv db api && docker volume rm nuam-calificaciones_nuam_pgdata && docker compose up -d --build db api`.

## 3. Resumen
| Prueba | Resultado |
|---|---|
| Unitarias (xUnit): calculadora de factores, validador de CSV y código de documento | **82 / 82 aprobadas** (45 anteriores + 37 de `CodigoDocumentoTests`) |
| Humo, seguridad e identificación de documentos (`smoke_test.py`) | **179 / 179 aprobadas** (113 anteriores + 56 de PC-01…PC-08/estados + 10 de conteos anunciados `CONF-1…9`) |
| Rendimiento (`bench_carga.py`): análisis de 5.000 filas y búsqueda | **cumple** (con amplio margen; ver 5); repetido tras agregar el ID por carga |
| MFA obligatorio (`MFA_OBLIGATORIO=true`) | verificación **manual** satisfactoria (ver 6) |

## 4. Plan de pruebas del Informe 2 → qué lo cubre
**PF-01 (funcional: cálculo de factores y suma ≤ 1)**
| Caso | Cubierto por | Observado |
|---|---|---|
| PF-01.1 suma = 1 | smoke `PF-01.1`; xUnit `ValidarFactores_PF01_1` | 201, origen CORREDOR |
| PF-01.2 suma < 1 | smoke `PF-01.2`; xUnit | 201 |
| PF-01.3 suma > 1 (0,50000000 + 0,30000000 + 0,20000001) | smoke `PF-01.3`; xUnit | 422 con el mensaje exacto «Error: La suma de factores 8 al 19 no puede superar 1.00000000» |
| PF-01.4 precisión por montos 500.000/300.000/200.000 | smoke `PF-01.4`, `PF-01.4b`, `PF-HDU`; xUnit (1.000 casos aleatorios: suma exactamente 1,00000000) | factores 0,50000000 / 0,30000000 / 0,20000000; con los montos de la hoja «3.2 Homologacion columnas» del HDU: 0,52277431 / 0,17400052 / 0 / 0,30322517. **La fórmula sigue por validar con el cliente (D03).** |
| PF-01.5 datos incompletos | smoke `PF-01.5a/b/c`; xUnit | total 0 → mensaje explícito (sin NaN); monto no numérico → 422 por campo; crear por montos con total 0 → 422, no se crea nada |
| PF-01.6 secuencia = 10.000 | smoke `PF-01.6`; xUnit | 422 «Error: Secuencia de evento debe ser superior a 10.000» |
| PF-01.7 saltarse la pantalla/API | smoke `PF-01.7` (INSERT directo con el rol de la aplicación) | la base rechaza por `ck_suma_factores_8_19` y no queda ninguna fila. (La API valida antes, por eso el caso se prueba directo en SQL.) |
| PF-01.8 bitácora de la operación | smoke `PF-01.8` | evento `CREAR` con usuario, IP, hora UTC (`…Z`), acción y valores después (JSON) |

**PS-01 (seguridad: control de acceso y carga masiva segura)**
| Caso | Cubierto por | Observado |
|---|---|---|
| PS-01.1 sin sesión | smoke `PS-01.1` | 401, sin datos |
| PS-01.2 token vencido o alterado | smoke `PS-01.2a–e` | payload alterado, vencido (firmado con la clave real), clave ajena y `alg=none` → 401; quedan como `TOKEN_INVALIDO` en la bitácora |
| PS-01.3 rol insuficiente | smoke `PS-01.3` (matriz M-01…M-12: 5 roles × 12 endpoints) | Auditor intenta modificar → 403; Analista Tributario intenta cargar un CSV → 403; Operaciones no ve ejercicios anteriores → 403; Admin sin acceso a calificaciones |
| PS-01.4 aislamiento entre corredoras | smoke `PS-01.4a–d` | la Corredora B pide, modifica o elimina por ID un ajuste de la A → 404 (no se revela que existe); su listado solo trae lo suyo |
| PS-01.5 archivo con formato falso | smoke `PS-01.5/5b/5c`; xUnit | binario renombrado `.csv` → 422; `.txt` → 422; MIME fuera de la lista blanca → 415 |
| PS-01.6 inyección de fórmulas | smoke `PS-01.6/6b/6c/6d`; xUnit | celdas con `=`, `+`, `@`, `-` → 4 filas rechazadas en la vista previa y 1 válida; no se guardan ni en la tabla de paso; no se puede confirmar el lote |
| PS-01.7 inyección SQL | smoke `PS-01.7`, `PS-01.7b`, `SQLI-1…4` | en el archivo se trata como dato y se rechaza; en filtros (`mercado`, `origen`, `usuario` de la bitácora) → 422 o 0 resultados; la tabla y el número de filas no cambian |
| PS-01.8 límites | smoke `PS-01.8a–d` | archivo de 10 MB + → 413; 5.001 filas → 422; ningún lote creado; ambos quedan en bitácora `CARGA_RECHAZADA` |
| PS-01.9 formato de fecha | smoke `PS-01.9`; xUnit | `2025-12-31` → error por fila, no se graba |
| PS-01.10 todo o nada | smoke `PS-01.10/10a` | un archivo con una fila inválida: confirmar → 422 y **no se inserta ninguna fila ni instrumento** |
| PS-01.11 bitácora inmutable | smoke `PS-01.11`, `PS-01.11b`, `MIN-PRIV` | `UPDATE`, `DELETE` y `TRUNCATE` con el rol de la aplicación → `permission denied`; con el dueño → lo impide el trigger; el rol de la aplicación no puede crear tablas |
| PS-01.12 trazabilidad de la carga | smoke `PS-01.12` | `CARGA_CONFIRMADA` con usuario, IP, hora UTC, nombre, tamaño, SHA-256 y filas insertadas/actualizadas/rechazadas |

**PC-01…PC-08 (identificación individual de documentos, Informe 2 sección 7.4)** — `smoke_test.py` (los de formato también en xUnit `CodigoDocumentoTests`)
| Caso | Cubierto por | Observado |
|---|---|---|
| PC-01 formato del código | smoke `PC-01a–f`; xUnit (3 válidos, 13 inválidos, patrón = CHECK de la base) | `DOC-AAAA-NNNNNN` con el año UTC; la API rechaza un código mal formado (422) y la base rechaza un `INSERT` directo con mal formato (`ck_carga_codigo`) o repetido (`uq_carga_codigo`); consulta por código 200/404 |
| PC-02 unicidad con 100 cargas simultáneas | smoke `PC-02a–c` | 100 solicitudes concurrentes (50 por usuario, 2 usuarios de 2 corredoras: el límite es de 60/min por usuario): 100 × `201`, **100 códigos distintos** y 100 filas con códigos distintos en la base. Corrida de 0,1 s en el equipo local: demuestra que `nextval` es atómico, **no** es una prueba de carga |
| PC-03 sin reutilización tras cancelar | smoke `PC-03a–c` | tras cancelar el documento A, el siguiente recibe un número mayor; el cancelado sigue consultable (CANCELADO); un RECHAZADO también consume su número |
| PC-04 inmutabilidad | smoke `PC-04a–g` | `UPDATE` del código → rechazado por el trigger con el rol de la aplicación **y** con el dueño; `DELETE` → `permission denied` (aplicación) / trigger (dueño); `TRUNCATE` bloqueado; el estado sí puede cambiar; la API no ofrece ninguna operación para cambiar el código (404/405) |
| PC-05 trazabilidad (3 nuevas + 2 actualizadas) | smoke `PC-05a–i` | el documento 2 deja 5 calificaciones con `lote_id`/`codigoDocumento`; las 2 actualizadas dejan de figurar bajo el documento 1; la bitácora (`?documento=`) trae insertadas = 3, actualizadas = 2 y los ids de las 5 filas, y en «antes» el documento 1 que reemplazó; usuario, IP y hora UTC en todos los eventos; una edición manual desvincula la fila y el `lote_id` previo queda en el «antes» |
| PC-06 mismo contenido dos veces | smoke `PC-06a–c`; xUnit | dos códigos distintos, mismo SHA-256, la segunda respuesta trae `contenidoRepetidoDe` y el mensaje «mismo contenido que DOC-…»; también en el detalle |
| PC-07 matriz de permisos (parametrizada) | smoke `PC-07.1–8` | 6 endpoints nuevos × 5 roles: `por-codigo`, `errores.csv`, `?estado=` (solo AO y SUP), `bitacora?documento=` (solo AUD), `calificaciones?documento=` (todos menos ADMIN), confirmar (AT/AUD/ADMIN → 403); formato inválido → 422 |
| PC-08 prevalencia local | smoke `PC-08a–b` | el Supervisor pisa un dato de Bolsa por CSV: queda 1 fila local ligada al documento, la de Bolsa intacta y sin lote, y la vista efectiva muestra la local con su código |
| Conteos anunciados `filasAInsertar` / `filasAActualizar` (Informe 2 tabla 18) | smoke `CONF-1…9` | archivo solo con filas nuevas → 3 / 0 y no escribe nada al analizar; archivo mixto (3 filas que coinciden con una carga ya confirmada + 4 nuevas) → 4 / 3; el detalle, `por-codigo` y el historial devuelven lo mismo; **al confirmar los conteos reales (4 insertadas, 3 actualizadas) coinciden con los anunciados**; ya confirmado, el detalle informa lo aplicado; el mismo archivo otra vez → 0 / 7; `RECHAZADO` → 0 / 0; también por MONTO |
| Estados y errores | smoke `EST-1…12a` | RECHAZADO inmediato con código; previsualización y `errores.csv` (cabecera `codigo_documento;fila;campo;mensaje`, mensajes exactos del HDU) siguen disponibles; confirmar RECHAZADO → 422 con el código; cancelar RECHAZADO → 409; historial `?estado=`; aislamiento entre corredoras (404 por código ajeno); un rechazo previo al registro (`.txt`) **no consume** número de la secuencia y queda en la bitácora sin código |

Cubiertos además (no están numerados en el Informe 2): prevalencia local y doble control de HDU-05 (`HDU-05.0…9`), upsert sin duplicar y confirmación idempotente (`CARGA-4…7`), cargas por factor y por monto, MFA con TOTP real (`MFA-1…7`), bloqueo por intentos (`LOGIN-429`), límite de frecuencia por IP (`RATE-1`), administración de usuarios (`ADMIN-1/2`), cabeceras de seguridad y errores sin trazas (`CABECERAS`, `ERR-400`).
Los 28 casos del Informe 3 no se cruzaron uno por uno con estos identificadores: la cobertura aquí se informa contra el Informe 2. **PC-02 a PC-08 se ejecutan como pruebas de integración contra la base real (script de humo), no como xUnit**, porque dependen de la secuencia y de los triggers de PostgreSQL.

## 5. Rendimiento (RNF-04) — mediciones reales
Cada medición: 30 repeticiones secuenciales; `tiempoMs` es el que informa el servidor (lectura, validación, COPY, validación por conjuntos y bitácora, hasta antes de responder) y «total HTTP» incluye la subida del archivo desde el cliente. Archivos sintéticos de 5.000 filas (600 KB por factor, 649 KB por monto). Medido el 1-dic-2026 **con el ID por carga y el conteo previo a insertar/actualizar ya implementados** (el análisis incluye ese conteo por conjuntos) (la ejecución del 20-nov daba 70 / 97 ms de mediana; ver nota abajo).

| Medición | Mediana | p95 | Máx. | Meta del equipo | Resultado |
|---|--:|--:|--:|--:|---|
| Fase 1 · 5.000 filas **por factor** · servidor | 69,5 ms | 97,0 ms | 101,0 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas por factor · total HTTP | 73,0 ms | 101,6 ms | 104,0 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas **por monto** (con cálculo) · servidor | 88,0 ms | 98,0 ms | 102,0 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas por monto · total HTTP | 91,3 ms | 101,7 ms | 106,3 ms | ≤ 2.500 ms | cumple |
| Búsqueda, página 1 de 50 filas, **10.442 calificaciones visibles** | 38,0 ms | 42,2 ms | 42,8 ms | ≤ 1.500 ms (p95) | cumple |
| Búsqueda, página 3, ejercicio 2025 + mercado AC | 16,2 ms | 18,7 ms | 19,2 ms | ≤ 1.500 ms (p95) | cumple |
| Búsqueda, origen BOLSA, 200 filas | 12,2 ms | 14,4 ms | 14,6 ms | ≤ 1.500 ms (p95) | cumple |
| Fase 2 · confirmar 5.000 filas nuevas (informativo) | 269 ms (1 medición) | — | — | sin meta | 200, 5.000 insertadas |
| Fase 2 · reconfirmar las mismas 5.000 llaves (upsert) | 186 ms (1 medición) | — | — | sin meta | 200, 5.000 actualizadas |

Lectura honesta: el análisis tarda ~30 veces menos que la meta de 2,5 s **en este equipo y con un solo usuario**; la fase 2 pasó de 241/143 ms (20-nov) a 269/186 ms por el trabajo extra de la trazabilidad (grabar `lote_id`, listar las calificaciones afectadas y los documentos reemplazados); son mediciones únicas y una corrida intermedia dio 386/315 ms, así que el orden de magnitud es el dato, no la cifra; sin meta propia; no se puede extrapolar a un servidor distinto ni a carga concurrente. Los 10.442 registros de la búsqueda son los 448 que había en la base (semilla y filas de las pruebas de humo) más 9.990 sintéticos agregados para la prueba (se borraron al terminar). La búsqueda con filtros probó la vista efectiva (`DISTINCT ON`) sobre ese volumen.
El tope de 5.000 filas es del propio diseño (RNF-07 a RNF-12): un archivo de 50.000 filas se rechaza con 422 (`PS-01.8b`), por lo que no se midió el análisis a esa escala.

## 6. Verificación manual: MFA obligatorio
Se levantó un segundo contenedor con la misma imagen y `MFA_OBLIGATORIO=true`: el login de un usuario sin autenticador devolvió `mfaConfiguracionRequerida: true` con un token **limitado**; con ese token `GET /api/calificaciones` → 403 y `POST /api/auth/mfa/habilitar` → 200. No está en el script de humo (requiere reiniciar el API con otra variable).

## 7. Defectos encontrados durante las pruebas (y corregidos)
1. El mensaje del límite de filas mostraba «5,000» (cultura invariante de .NET) en lugar de «5.000» → se escribió fijo.
2. `GET /api/cargas/formato` devolvía un objeto con las columnas dentro; el contrato pide la **lista** de columnas → corregido (los datos de delimitador, decimal y límites están en `API.md`).
3. Diseño: `RETURNING (xmax = 0)` no funciona en tablas particionadas (error de PostgreSQL al probar el upsert) → las filas insertadas/actualizadas se cuentan con una consulta previa de coincidencias.
4. Las pruebas de humo tenían dos fallas propias (no del producto): un usuario ya bloqueado de una corrida anterior y comparar texto con tildes escapadas; ahora cada corrida usa un usuario distinto y el cliente espera el límite de frecuencia.
5. Al agregar la trazabilidad de la fase 2 se volvió a usar `RETURNING (xmax = 0)` para distinguir filas nuevas de actualizadas y la confirmación falló con `0A000` (PostgreSQL: no se pueden leer columnas de sistema en tablas particionadas). La carga se revirtió completa y el documento quedó `FALLIDO` (justo lo que debe pasar), lo detectaron los casos PC-05/PC-08 y se resolvió consultando antes los ids que ya existían.
6. El caso `PC-05i` de la primera versión buscaba una acción de bitácora (`ACTUALIZAR`) que en realidad se llama `MODIFICAR`: error de la prueba, no del producto.

## 8. Lo que NO se probó (y no debe darse por cumplido)
- **Disponibilidad 99,5 % (RNF-05)**, reinicios, respaldo y restauración (RPO/RTO): no hay medición ni procedimiento probado.
- **TLS 1.3 y HSTS (RNF-02), verificado el 2 de dic. de 2026:** nginx escucha además en 8443 con `ssl_protocols TLSv1.3` y certificado autofirmado de demostración. `curl -sk -D - https://127.0.0.1:8443/` devuelve `Strict-Transport-Security: max-age=31536000; includeSubDomains` (también en `/api/`); `curl --tls-max 1.2` es rechazado; por el puerto HTTP 8088 no se emite HSTS. **Límite:** el puerto 8088 sigue sirviendo HTTP sin redirección, para no complicar las pruebas locales; en producción se redirige 80→443 y el certificado lo emite una CA.
- **Respaldo y restauración (G-06), verificado el 2 de dic. de 2026:** desde un inicio limpio (425 calificaciones, 6 lotes, secuencia 6) se respaldó, se confirmó una carga de 20 filas (445 / 7 / 7), se restauró y volvió a 425 / 6 / 6; después el sistema aceptó y confirmó una nueva carga (índices y permisos intactos). Tras el cambio se repitieron las baterías: xUnit 82/82, humo 179/179, E2E 67/67.
- **Cifrado en reposo:** no implementado (PostgreSQL 16 no trae TDE); solo el secreto TOTP está cifrado a nivel de aplicación.
- **Usuarios concurrentes / pruebas de estrés** del API y de la base (PC-02 prueba la unicidad de los códigos con 100 solicitudes simultáneas, pero no mide capacidad); **seguridad por filas (RLS)** (no implementada); **escaneo de dependencias vulnerables**, fuzzing y pruebas de penetración.
- **CSRF clásico:** no aplica por diseño (JWT en cabecera, sin cookies); no hay prueba negativa.
- **Accesibilidad y usabilidad** (son del frontend) y la integración extremo a extremo con la interfaz.
- Bloqueo por intentos y anti-reutilización de TOTP en **varias instancias** del API (son locales a cada instancia).
- **Documentos de carga:** no hay purga ni retención de las filas de análisis de los documentos `RECHAZADO`/`FALLIDO` (política pendiente con el cliente). Un archivo rechazado antes de registrarse (extensión, MIME, tamaño, cabecera, > 5.000 filas) no recibe código: decisión de diseño documentada en `DECISIONES_DISENO.md`, sección 8.

## Corrección del informe de errores de un documento FALLIDO (2 de diciembre de 2026)

**Problema:** el `errores.csv` de un documento `FALLIDO` solo traía la cabecera. Un `FALLIDO` es un archivo que pasó el análisis (0 filas con error) y cuya confirmación se revirtió; el informe leía solo los errores por fila y el motivo del fallo estaba únicamente en la bitácora.
**Corrección:** cuando el documento es `FALLIDO` y no hay errores por fila, el informe agrega líneas con `fila` 0 y `campo` `confirmacion`: la causa según el código SQL registrado y la aclaración de que no se aplicó ninguna fila. Además, la bitácora ahora guarda la restricción implicada.
**Verificación:** `DOC-2026-000006` devuelve esas dos líneas; el `RECHAZADO` `DOC-2026-000005` sigue igual; nueva comprobación EST-8b; humo 180/180.

## Seguridad por filas y verificación del día de la presentación (3 de diciembre de 2026)

**Cambio:** RLS activada en `calificacion` con la política `aislamiento` del Informe 2 (Bolsa o la corredora de la sesión). La API fija `app.corredora_id` en cada conexión con la corredora del token; la siembra inicial usa un contexto `sistema`. MFA: Enter confirma el código y el botón de habilitar se oculta tras activarlo.
**Pruebas nuevas:** RLS-1 a RLS-5 (política presente; la Corredora B ve 0 filas de la A y sí ve Bolsa; sesión sin corredora solo ve Bolsa; UPDATE directo de B sobre A afecta 0 filas).
**Resultados sobre un clon limpio de la rama:** xUnit 82/82 · humo 185/185 · E2E 67/67 · benchmark CUMPLE (5.000 filas: mediana 73,5 ms por factor y 89,5 ms por monto; búsquedas p95 entre 5,7 y 12 ms). MFA obligatorio verificado por API y por interfaz (enrolar → 403 con token limitado → código TOTP → acceso).

## Archivos de prueba con 12 y 15 errores, y ventana de paso con la celda exacta (3 de diciembre de 2026)

**Archivos:** `datos_demo/equipo/3_…` (por monto, 25 filas, 12 celdas con error) y `4_…` (por factor, 30 filas, 15 celdas con error), cada uno con su versión corregida, más `5_carga_CORRECTA_factor.csv`. Generados por `scripts/generar_archivos_equipo.py`; detalle en `ERRORES_ESPERADOS.md`.
**Verificado por API:** cada error aparece en la fila esperada con un solo mensaje (12/12 y 15/15); los corregidos quedan PREVISUALIZADO con 25, 30 y 15 filas a insertar.
**Cambio en la ventana de paso:** la tabla de paso guarda las celdas originales de las filas con error (`carga_fila.original`); la previsualización las muestra y resalta la celda que falló (también dividendo, tipo de sociedad y valor histórico). Un documento RECHAZADO muestra que quedó registrado (usuario, fecha, informe) y ofrece NUEVA CARGA en vez de CANCELAR.
**Verificado en el navegador:** rechazo → corregido grabado (25 insertadas) → ambos rechazados siguen en el historial → bitácora del auditor con CARGA_RECHAZADA y CARGA_CONFIRMADA (capturas EV-34 a EV-37). E2E 68/68 (nueva E2E-44b), humo 185/185, xUnit 82/82.
