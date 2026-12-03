# Auditoría de promesas: lo que dijimos vs. lo que hace el sistema

**Proyecto:** NUAM, Sistema de Gestión Tributaria (módulo Mantenedor y Procesamiento de Calificaciones Tributarias)
**Fecha de la auditoría:** 1 de diciembre de 2026 · **Alcance:** solo lectura sobre el código, la base y los documentos; sondeos GET al sistema en Docker (`nuam-web`, `nuam-api`, `nuam-db`, healthy).
**Objetivo:** saber, antes de la tercera nota, qué de lo prometido en los Informes 1, 2 y 3 se puede mostrar funcionando y qué no.

> **Estado del código auditado.** Es el de la última ejecución registrada (20-nov-2026: xUnit 45/45, smoke 113/113, E2E 41/41). Otros agentes están editando `backend/`, `db/` y `frontend/` en paralelo: las filas ❌ del ID de documento y de la interfaz de carga pueden cambiar a ✅ durante el cierre. **Reauditar con el §7 antes de ensayar.**
> **Límite de la auditoría.** Las láminas de los dos PPT no se releyeron una a una: resumen los informes, así que sus afirmaciones se auditan a través de los informes. Pendiente en el plan de cierre (G-15).

## 0. Estado al 3 de diciembre de 2026 (día de la presentación): reverificado

Verificado sobre un **clon limpio de la rama `sistema-docker`**, reconstruido sin caché: xUnit **82/82**, humo y seguridad **185/185**, E2E en navegador **68/68**, benchmark **CUMPLE** (5.000 filas: mediana ≈ 74 ms por factor y ≈ 90 ms por monto, meta 2,5 s; búsquedas p95 ≤ 12 ms, meta 1,5 s). La matriz de abajo es la del 1 de diciembre; esta tabla la reemplaza para los puntos que no estaban en ✅.

**Cerrados desde el 1-dic (se pueden mostrar):** P-006 (actualización por llave: `04_factores_actualizacion.csv` muestra «a actualizar»), P-012/P-079 (MFA obligatorio: con `MFA_OBLIGATORIO=true` el primer ingreso obliga a enrolar, el token limitado recibe 403 y luego se pide el código; probado por API y por la interfaz), P-040 (**seguridad por filas real**: la política `aislamiento` del Informe 2 está en la base; RLS-1 a RLS-5), P-044 (CI en GitHub Actions, en verde), P-048 a P-058, P-062, P-063, P-065 (ID de documento, estados, informe de errores, modal, historial, «ver calificaciones de esta carga»), P-071 a P-076 (pruebas PC-01 a PC-08), P-081 (TLS 1.3 + HSTS en 8443), P-082 (respaldo y restauración probados).

**No implementado: se defiende con estas frases**

| ID | Promesa | Qué decir |
|---|---|---|
| P-013 | OAuth2 / OpenID Connect | «Usamos JWT firmados con expiración y MFA TOTP. En producción la emisión del token se delega a un proveedor OIDC de la corredora; la API ya valida emisor, audiencia y firma, así que el cambio es de configuración.» |
| P-015 | AES-256 en reposo | «PostgreSQL 16 no trae cifrado nativo; en producción se cifra el volumen (LUKS o el cifrado del proveedor cloud). En la demo los datos son sintéticos. Los secretos MFA sí se guardan cifrados (Data Protection).» |
| P-019 / P-020 | 99,5 % de disponibilidad, réplica en caliente | «Es un objetivo de producción; no se mide en una demo local. Lo que sí mostramos: reinicio automático de contenedores, healthchecks y respaldo/restauración probados.» |
| P-026 / P-080 | anti-CSRF | «No aplica: el token viaja en la cabecera Authorization, no en una cookie, así que un sitio externo no puede enviarlo. Sí hay límite de cargas por minuto (429) y permisos por rol (403).» |
| P-042 | Sin cuentas por defecto | «Las 7 cuentas demo existen solo en el entorno de demostración; la clave se define en `.env` (`DEMO_PASSWORD`) y en producción no se siembran.» |
| P-047 | CSV en almacenamiento privado | «Mejor que lo escrito: el CSV nunca se guarda en disco. Se procesa en memoria; solo quedan su SHA-256 y las filas analizadas en la base.» |
| P-077 | Cobertura ≥ 80 % del dominio | No medida con coverlet. Decir: «82 pruebas unitarias del dominio, 185 de API y 67 de navegador; la medición de cobertura queda para la siguiente iteración.» |
| P-090 | Kubernetes | Es proyección, documentada; no implementada. |
| P-093 | Concurrencia optimista al editar | Fuera del Informe 2 actual; si preguntan: «la carga masiva es todo o nada con nivel serializable y reintento (409); la edición individual usa la última escritura y queda en bitácora con antes/después.» |

**Pendiente en los informes (no en el sistema):** P-067, P-068, P-078 (llenar resultados observados), P-083 (pruebas con usuarios), P-085 (wireframes propios).

## 1. Cómo leer la matriz

| Icono | Significado |
|---|---|
| ✅ | Cumple y hay evidencia (archivo:línea, endpoint, captura o resultado de prueba). |
| 🟡 | Cumple en parte, o cumple distinto de lo escrito. |
| ❌ | Falta: no existe en el sistema. |
| ⚠ | No demostrable en una demo local tal como está escrito (ver §4). |

**Evidencia.** `E2E-nn` = fila de [capturas/RESULTADOS_E2E.md](capturas/RESULTADOS_E2E.md) (41/41 el 20-nov). `EV-nn.png` = captura en [capturas/](capturas/) (**ojo:** esa numeración EV-01…EV-26 no coincide con la de las evidencias EV-01…EV-11 del Informe 3; ver D-12). `RP` = [RESULTADOS_PRUEBAS.md](RESULTADOS_PRUEBAS.md). `DD` = [DECISIONES_DISENO.md](DECISIONES_DISENO.md). Rutas de código relativas a `backend/src/Nuam.Api/`.

## 2. Resumen por estado

| Estado | N.º |
|---|---|
| ✅ Cumple | **41** |
| 🟡 Parcial | **22** |
| ❌ Falta | **22** |
| ⚠ No demostrable local | **8** |
| **Total** | **93** |

Las brechas que más pesan en la demo: **ID de documento (0 de 10 promesas cumplidas)**, la interfaz de carga masiva del Informe 2 (confirmación, informe de errores, historial con ID), las pruebas de código PC-01 a PC-08, y los RNF de seguridad/disponibilidad que hoy dependen de una redacción (§4).

## 3. Matriz de promesas

### 3.1 Informe 1: requerimientos funcionales e historias (RF / HDU)

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-001 | Inf. 1, RF-01 / HDU-01 | Mantenedor con filtros Mercado, Origen y Ejercicio y factores 8 al 37 | Analista tributario: filtrar AC + Bolsa + 2025; LIMPIAR | ✅ | E2E-02, 03, 04; `Endpoints/CalificacionesEndpoints.cs:64-95`; EV-02, EV-03 | — |
| P-002 | Inf. 1, RF-02 / HDU-02 | Formulario de datos básicos; secuencia > 10.000 | INGRESAR con secuencia 10.000 → mensaje del cliente | ✅ | E2E-05; EV-05; test `PF01_6` | — |
| P-003 | Inf. 1, RF-03 / HDU-03 | Casilleros de montos y botón «Calcular» con 8 decimales | Montos 500.000 / 300.000 / 200.000 → CALCULAR | ✅ | E2E-06; EV-06; test `PF01_4` | La fórmula de referencia sigue pendiente de validar con el cliente (DD, D03). |
| P-004 | Inf. 1, RF-04 / HDU-03 | Suma de factores 8–19 ≤ 1,00000000, bloqueante | Factores 0,7 + 0,6 → «Error: La suma de factores 8 al 19 no puede superar 1.00000000» | ✅ | E2E-09; EV-08; restricción en BD (RP, PF-01.7) | — |
| P-005 | Inf. 1, RF-05 / HDU-04 | Carga masiva CSV por factor y por monto con previsualización | Operaciones: Carga X Monto y X Factor | ✅ | E2E-23 a 27; EV-17 a EV-21; `Endpoints/CargasEndpoints.cs:54` | — |
| P-006 | Inf. 1, RF-06 / HDU-04 | Upsert no destructivo por llave de negocio | Subir un CSV con una llave existente y valores nuevos | 🟡 | `CargaResultado` informa actualizadas; RP lo da por probado (smoke) | El E2E solo muestra inserciones (E2E-26: 0 actualizadas). Falta un paso de demo que muestre una actualización. |
| P-007 | Inf. 1, RF-07 / HDU-05 | Prevalencia local sobre Bolsa; el dato de Bolsa queda intacto | Supervisor modifica una fila de Bolsa con justificación → vista efectiva | ✅ | E2E-17, 18, 19; EV-13, 14, 15; `CalificacionesEndpoints.cs:92-95` | Falta la prueba de código PC-08 (P-076). |
| P-008 | Inf. 1, RF-08 / HDU-05 | Modificar y eliminar con confirmación modal y fecha de última actualización | MODIFICAR; ELIMINAR con diálogo de detalle | ✅ | E2E-10, 11; EV-09, EV-10 | — |
| P-009 | Inf. 1, HDU-06 | Pistas de auditoría: usuario, hora UTC, IP, valores antes/después | Auditor: bitácora, filtrar por acción | ✅ | E2E-34; EV-24; `Endpoints/SistemaEndpoints.cs` (bitácora) | — |
| P-010 | Inf. 1, HDU-05 | Aislamiento de la información entre corredoras | Dos usuarios de corredoras distintas (E2E) | ✅ | E2E-39, 40 (404 por identificador); `CalificacionesEndpoints.cs:80,114` (`corredora_id`) | El aislamiento es de aplicación, no de base (ver P-040). |

### 3.2 Informe 1: requerimientos no funcionales (RNF-01 a RNF-12)

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-011 | Inf. 1, RNF-01 | RBAC por rol (5 perfiles) | Entrar con cada rol; probar un 403 | ✅ | `Program.cs:98-105`; E2E-16, 20, 32, 33, 36, 38 | — |
| P-012 | Inf. 1, RNF-01 | **MFA** para Analista, Supervisor y Auditor | Login con código TOTP | 🟡 | `SistemaEndpoints.cs:31,76-91`; `Infrastructure/AppConfig.cs:14`; `docker-compose.yml:39` (`MFA_OBLIGATORIO: false`) | El MFA existe pero es **opcional**: ningún usuario demo lo exige. Es obligatorio en el texto (RNF = ética). |
| P-013 | Inf. 1, RNF-01 | OAuth2 / OpenID Connect con tokens JWT firmados | — | 🟡 | `Infrastructure/Security.cs:50` (JWT HS256 propio) | Hay JWT; **no hay proveedor OIDC**. Ver §4. |
| P-014 | Inf. 1, RNF-02 | TLS 1.3 con HSTS forzado | `curl -I` al sitio | ✅ (2-dic) | `frontend/nginx.conf` (`listen 8443 ssl`, `ssl_protocols TLSv1.3`), `nuam-comun.inc` (HSTS) | Verificado con `curl`; certificado autofirmado de demostración; el puerto HTTP 8088 no redirige. |
| P-015 | Inf. 1, RNF-02 | AES-256 en reposo (TDE en la BD) | — | ⚠ | Solo el secreto TOTP va cifrado con AES-256-GCM (`Infrastructure/Security.cs`); DD y README lo declaran «no incluido» | PostgreSQL 16 no trae TDE. Ver §4. |
| P-016 | Inf. 1, RNF-03 | Bitácora inmutable, append-only (usuario, UTC, IP, diferencias) | Auditor ve bitácora; intentar borrar → 404/405; UPDATE/DELETE denegado en BD | ✅ | E2E-34, 35; trigger y `REVOKE` en `db/init/01_schema.sql`; RP (PS-01.11) | — |
| P-017 | Inf. 1, RNF-04 | Búsqueda paginada ≤ 1,5 s (p95) | Mostrar tiempo de la grilla | ✅ | RP: p95 59 ms | — |
| P-018 | Inf. 1, RNF-04 | 5.000 filas de CSV en < 10 s (meta interna 2,5 s) | Cargar el CSV de 5.000 filas y leer el tiempo | ✅ | E2E-28: 129 ms en API, 240 ms hasta ver la previsualización; `scripts/bench_carga.py` | Informe dice 10 s; el equipo habla de 2,5 s: unificar (D-09). |
| P-019 | Inf. 1, RNF-05 | Disponibilidad 99,5 % en horario bursátil | — | ⚠ | README: «No verificado» | No se mide en una máquina local. Ver §4. |
| P-020 | Inf. 1, RNF-05 | Replicación en caliente / SLA | — | ⚠ | — | Un solo contenedor de BD. Ver §4. |
| P-021 | Inf. 1, RNF-06 | Aritmética decimal exacta de 8 decimales | Calcular y comparar | ✅ | `Domain/FactorCalculator.cs`; 11 métodos en `FactorCalculatorTests.cs` | — |
| P-022 | Inf. 1, RNF-07 | Solo `.csv` (extensión y MIME) con contenido UTF-8 | Subir un `.txt` y un binario renombrado | ✅ | `CargasEndpoints.cs:50,146-150`; E2E-30; test `PS01_5` | — |
| P-023 | Inf. 1, RNF-08 | Neutralizar o rechazar celdas con `=`, `+`, `-`, `@` | CSV con `=cmd` | ✅ | `Domain/CsvLote.cs:71,164`; E2E-24 | — |
| P-024 | Inf. 1, RNF-09 | Validación estricta en servidor; sin inyección SQL | CSV con `' OR 1=1 --` | ✅ | Consultas Dapper parametrizadas; test `PS01_7` | — |
| P-025 | Inf. 1, RNF-10 | Dos fases (staging) y grabación en una sola transacción | Previsualizar → GRABAR; archivo con una fila mala | ✅ | E2E-23, 26; `CargasEndpoints.cs` (`/confirmar`) | — |
| P-026 | Inf. 1, RNF-11 | Carga solo por Operaciones y Supervisor, con MFA, límite de uso y anti-CSRF | Auditor/Admin → 403; ráfaga de cargas → 429 | 🟡 | `Program.cs:103,119`; E2E-32, 36 | Roles y límite de uso ✅. MFA opcional (P-012). Anti-CSRF **no aplica**: el token va en cabecera `Authorization` (sessionStorage), no en cookie. Ajustar redacción (D-11). |
| P-027 | Inf. 1, RNF-12 | Bitácora de carga: usuario, IP, UTC, nombre, tamaño, SHA-256, filas insertadas/actualizadas/rechazadas | Auditor: ver el evento de la carga | ✅ | E2E-26, 34; DD («bitácora de carga = evento resumen») | Es un evento resumen, no uno por fila (declarado). |

### 3.3 Informe 2: funcionalidades, interfaz y arquitectura

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-028 | Inf. 2, §4.2 | Administración de usuarios y roles | Admin → Usuarios | ✅ | E2E-37; EV-26 | — |
| P-029 | Inf. 2, §6.1 (Tabla 28) | Matriz de permisos por rol, denegación por defecto | Recorrer los 5 roles | ✅ | `Program.cs:98-105`; smoke 113/113 (RP) | Sin prueba de código parametrizada (PC-07, P-075). |
| P-030 | Inf. 2, §4.6 | Mensajes de error del cliente, por campo y por fila | Provocar los dos errores canónicos | ✅ | E2E-05, 09, 23 | — |
| P-031 | Inf. 2, §4.6 | Accesibilidad: teclado, etiquetas, foco visible, estados sin depender del color | Recorrer un diálogo solo con teclado | 🟡 | E2E-13, 14, 15; EV-12 | RP: «no se probó accesibilidad» con lector de pantalla ni contraste. Declarar el alcance. |
| P-032 | Inf. 2, §4.6 | Grilla de alta densidad: columnas fijas, scroll horizontal, paginación, filtros que se mantienen | Paginar y navegar | 🟡 | E2E-02; `features/calificaciones/filtros.service.ts` | No verificado en esta auditoría que haya columnas de identificación fijas. Mirarlo en el ensayo. |
| P-033 | Inf. 2, §4.6 | Transparencia del origen (Bolsa / Corredor) en cada fila | Columna «Origen» | ✅ | E2E-03; `CalificacionesEndpoints.cs:25` | — |
| P-034 | Inf. 2, §4.6 | Eliminar pide confirmación con detalle del registro | ELIMINAR | ✅ | E2E-11; EV-10 | — |
| P-035 | Inf. 2, vista lógica | 5 capas lógicas (presentación, aplicación, dominio, acceso a datos, datos) | Mostrar estructura de carpetas | 🟡 | `Domain/`, `Infrastructure/`, `Endpoints/` | Las consultas SQL viven dentro de los endpoints (`CalificacionesEndpoints.cs:114`): no hay capa de acceso a datos separada. Ajustar el diagrama o decir «minimal API». |
| P-036 | Inf. 2, §5.1 | PostgreSQL 16 con particionamiento por ejercicio y reglas en el motor | Mostrar `\d+ calificacion` | ✅ | `db/init/01_schema.sql` | — |
| P-037 | Inf. 2, §5.1 | Diagnósticos de carga como JSONB en `carga_fila` | — | 🟡 | DD: columnas tipadas en vez de JSONB | Desvío documentado en DD; corregir el informe (D-03). |
| P-038 | Inf. 2, §5.2 (Fig. 23-24) | Modelo ER de núcleo, seguridad, carga y auditoría | Mostrar el esquema real | 🟡 | `db/init/01_schema.sql`; DD | Difiere en nombres y nulabilidad de campos (D-02). |
| P-039 | Inf. 2, §6.2 | Consultas siempre parametrizadas | — | ✅ | Dapper en todos los endpoints | — |
| P-040 | Inf. 2, §6.3 (A01) | Aislamiento entre corredoras «incluida la seguridad por filas» | — | ✅ (3-dic) | E2E-39, 40 (por aplicación); DD: sin RLS | RLS no implementada. Corregir la frase o implementarla (§4). |
| P-041 | Inf. 2, §6.2 | Errores genéricos hacia afuera; id de correlación; sin secretos en logs | Provocar un error y ver `ProblemDetails` | ✅ | `Program.cs` (ProblemDetails, correlación); E2E-01 | — |
| P-042 | Inf. 2, §6.2 | Secretos fuera del repositorio y **sin cuentas por defecto** | — | 🟡 | `Infrastructure/Seeder.cs` crea los 5 usuarios demo (`Demo#2026`); defaults en `docker-compose.yml` | Las cuentas demo son por defecto. Redactar «solo en el entorno demo». |
| P-043 | Inf. 2, §6.2 | Dependencias con versión fija y revisión de vulnerabilidades | `dotnet list package --vulnerable` | 🟡 | `*.csproj` | No hay evidencia de la revisión. Ejecutar y guardar la salida. |
| P-044 | Inf. 2, §6.2 y §6.3 (A08) | Revisión por pares, pull request obligatorio, pruebas automáticas en CI | Mostrar Actions en GitHub | ❌ | No hay `.github/workflows` en el repo del sistema | Sin CI. Evidencia EV-06 del Informe 3 queda vacía. |
| P-045 | Inf. 2, §6.3 (A05) | Cabeceras de seguridad | `curl -I http://127.0.0.1:8088` | ✅ | `frontend/nginx.conf:22-26`; `Program.cs:149-155` | — |
| P-046 | Inf. 2, §6.3 (A07) | Expiración de sesión y límite de intentos | 6 intentos fallidos → 429 | ✅ | `Infrastructure/Security.cs:109`; `SistemaEndpoints.cs:54` | El bloqueo está en memoria: se pierde al reiniciar la API (DD). |
| P-047 | Inf. 2, §6.2 | CSV: almacenamiento fuera de la ruta pública, nombre aleatorio, sin permisos de ejecución | — | 🟡 | DD: el CSV no se guarda en disco | Cumple el objetivo (no hay archivo que ejecutar) pero distinto de lo escrito. Ver §4. |
| P-048 | Inf. 2, carga masiva | Estados del lote PREVISUALIZADO / CONFIRMADO / CANCELADO / RECHAZADO / FALLIDO | Historial de cargas | 🟡 | `db/init/01_schema.sql`: PREVISUALIZADA / CONFIRMADA / CANCELADA / FALLIDA | No existe RECHAZADO; género gramatical distinto (D-01). |

### 3.4 Informe 2: ID de documento por carga (diseño pedido por el docente)

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-049 | Inf. 2, ID de documento | Cada carga recibe un ID `DOC-AAAA-NNNNNN` generado por el sistema | Subir un CSV y ver el ID en el resumen | ❌ | `grep codigo_documento\|DOC-20` sin resultados en backend, db, frontend, docs y scripts | No existe. |
| P-050 | Inf. 2, Fig. 24 | `carga_lote.codigo_documento` único y con formato validado | `\d carga_lote` | ❌ | `db/init/01_schema.sql` (`carga_lote` sin la columna) | Migración + restricción CHECK de formato. |
| P-051 | Inf. 2, Fig. 23-24 | `calificacion.lote_id`: cada calificación recuerda la carga que la creó o modificó | Calificación cargada → mostrar su carga | ❌ | `db/init/01_schema.sql` (`calificacion` sin `lote_id`) | Columna + escritura en el upsert (afecta tablas particionadas). |
| P-052 | Inf. 2, carga masiva | El ID aparece en el resumen, el resultado y el historial de la carga | Pantallas de carga | ❌ | `features/cargas/cargas.component.ts` (sin «Documento») | UI y DTO (`CargaResultado` sin `codigo`). |
| P-053 | Inf. 2, PS-01.12 / PC-05 | El ID de documento queda en la bitácora de la carga | Auditor: evento con el ID | 🟡 | `bitacora.lote_id` (uuid) existe; no hay `DOC-…` | Trazabilidad por uuid, no por el ID legible. |
| P-054 | Inf. 2, PC-04 | El ID es inmutable (la BD deniega el UPDATE) | `UPDATE carga_lote SET codigo_documento…` → error | ❌ | — | Trigger. |
| P-055 | Inf. 2, PC-03 | El ID no se reutiliza al cancelar (la cancelada sigue en el historial) | Cancelar y subir otra | ❌ | Estado CANCELADA existe; el ID no | Secuencia de BD por año. |
| P-056 | Inf. 2, PC-06 | Aviso «mismo contenido que DOC-…» al subir el mismo archivo | Subir dos veces el mismo CSV | ❌ | `sha256` se guarda (`carga_lote.sha256`) pero no se compara | Consulta por huella + aviso en pantalla. |
| P-057 | Inf. 2, §4.2 | Columna «Documento» en la grilla y filtro por carga | Mantenedor | ❌ | `features/calificaciones/` sin la columna | Depende de P-051. |
| P-058 | Inf. 2, carga masiva | Botón «Ver calificaciones de esta carga» | Tras confirmar | ❌ | grep sin resultados | Depende de P-051 y P-057. |

### 3.5 Informe 2: interfaz de la carga masiva (cuatro pantallas)

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-059 | Inf. 2, pantalla 1 | Elegir tipo, seleccionar archivo, plantilla y formato | Operaciones: VER FORMATO, DESCARGAR PLANTILLA | ✅ | E2E-22; EV-17, EV-18; `CargasEndpoints.cs:95,117` | — |
| P-060 | Inf. 2, pantalla 2 | Resumen: huella SHA-256, filas válidas e inválidas | ANALIZAR ARCHIVO | ✅ | E2E-25; EV-20 | Falta el ID (P-052). |
| P-061 | Inf. 2, pantalla 2 | Tabla de errores por fila con motivo | Subir el CSV con 5 filas malas | ✅ | E2E-23; EV-19 (muestra hasta 200 errores) | — |
| P-062 | Inf. 2, pantalla 2 | **Informe de errores** descargable | Botón «Descargar informe de errores» | ❌ | Sin endpoint ni botón (`CargasEndpoints.cs`: 8 rutas, ninguna de informe) | Endpoint CSV + botón. |
| P-063 | Inf. 2, pantalla 3 | **Modal de confirmación** antes de grabar el lote | GRABAR → diálogo con ID, huella y totales | ❌ | `cargas.component.ts` graba directo con CANCELAR/GRABAR | Diálogo accesible. |
| P-064 | Inf. 2, pantalla 4 | Resultado: insertadas, actualizadas, rechazadas | Mensaje tras GRABAR | ✅ | E2E-26; EV-21 | — |
| P-065 | Inf. 2, pantalla 4 | Historial de cargas con ID y estado; «Cargas recientes» | Tabla inferior | 🟡 | `GET /api/cargas`; tabla en `cargas.component.ts` | Existe el historial; sin ID y sin la vista «recientes». |
| P-066 | Inf. 2, pantalla 3 | Cancelar una carga previsualizada | CANCELAR | ✅ | `DELETE /api/cargas/{id}`; `CargasEndpoints.cs` | — |

### 3.6 Informe 2 e Informe 3: pruebas

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-067 | Inf. 2, §7.2 (Tabla 32) | PF-01: 8 casos con resultado observado | Mostrar la tabla completada | 🟡 | Sistema lo cumple (RP, E2E-05, 06, 09); celdas `[completar]` en el informe | Falta llenar «resultado observado» y «estado» con capturas. |
| P-068 | Inf. 2, §7.3 (Tabla 33) | PS-01: 12 casos con resultado observado | Ídem | 🟡 | RP; E2E-21, 24, 29-32, 35, 39, 40 | Ídem. PS-01.2 y PS-01.4 con captura propia. |
| P-069 | Inf. 2, §7.4 | 45 pruebas de código pasan | `dotnet test` | ✅ | RP: 45/45 el 20-nov (`FactorCalculatorTests`, `CsvLoteValidatorTests`) | Volver a ejecutar tras los cambios. |
| P-070 | Inf. 2, §7.4 | Nombres de prueba con el ID del plan (`PF01_4`, `PS01_6`) | Mostrar el código | ✅ | `FactorCalculatorTests.cs`, `CsvLoteValidatorTests.cs` | — |
| P-071 | Inf. 2, PC-01 | Formato y validación del ID (`DOC-2026-000042`) | `dotnet test` | ❌ | Tabla 35: «Por implementar» | Depende de P-049. |
| P-072 | Inf. 2, PC-02 y PC-03 | Unicidad con 100 cargas simultáneas; no reutilización | `dotnet test` | ❌ | Ídem | Requiere prueba de integración con BD. |
| P-073 | Inf. 2, PC-04 y PC-05 | Inmutabilidad y trazabilidad (`lote_id` en 5 filas) | `dotnet test` | ❌ | Ídem | Ídem. |
| P-074 | Inf. 2, PC-06 | Mismo contenido → dos ID y aviso | `dotnet test` | ❌ | Ídem | Depende de P-056. |
| P-075 | Inf. 2, PC-07 | Matriz de roles × acciones (Tabla 28) como prueba parametrizada | `dotnet test` | ❌ | Ídem. La conducta ya cumple (P-029) | Solo falta la prueba. Esfuerzo bajo. |
| P-076 | Inf. 2, PC-08 | Prevalencia local con la misma llave en Bolsa y corredora | `dotnet test` | ❌ | Ídem. La conducta ya cumple (P-007) | Solo falta la prueba. |
| P-077 | Inf. 2, §7.4 | Cobertura de líneas ≥ 80 % en el dominio | Informe de cobertura | ❌ | No hay medición en RP | Ejecutar `coverlet` y guardar el resultado. |
| P-078 | Inf. 3, §5.15 | Planilla de ejecución de los 28 casos (PF, PS, PR) con evidencia | Mostrar la planilla | 🟡 | E2E 41/41 y smoke 113/113 cubren la mayoría; EV-11 del informe pendiente | Armar la planilla mapeando casos a E2E/smoke. |
| P-079 | Inf. 3, PS-03 | Login con clave correcta y sin segundo factor no da acceso completo | Usuario con MFA habilitado, sin código | 🟡 | `SistemaEndpoints.cs:76-80` | Solo vale para usuarios con MFA habilitado (P-012). |
| P-080 | Inf. 3, PS-07 | Carga sin MFA y sin token anti-CSRF se rechaza | — | ⚠ | — | Anti-CSRF no aplica (P-026); sin MFA depende de P-012. |
| P-081 | Inf. 3, PS-08 | HTTP → HTTPS, HSTS y TLS 1.3 | — | 🟡 (2-dic) | — | TLS 1.3 y HSTS listos en 8443; falta la redirección 80→443 (se dejó HTTP para pruebas locales). |
| P-082 | Inf. 3, PR-04 | Reiniciar contenedores durante una operación y **restaurar desde un respaldo** | `REINICIAR-LIMPIO` y restore | ❌ | No hay script de respaldo/restauración (`scripts/`, `nuam.sh`, `nuam.ps1`) | Script `pg_dump`/restore + prueba. |
| P-083 | Inf. 3, EV-03 | Pruebas con usuarios: participantes por rol, tiempos, errores, valoración | Tabla de resultados | ❌ | — | No se hicieron. Pueden hacerlas los 4 integrantes. |
| P-084 | Inf. 3, EV-05 | Planes EXPLAIN antes/después y resultados de k6 | Salida de EXPLAIN | 🟡 | `scripts/bench_carga.py`; p95 de búsqueda en RP | No se usó k6 (se usó script Python) y falta EXPLAIN. Cambiar la redacción o ejecutarlos. |
| P-085 | Inf. 3, EV-01 | Wireframes propios de PNT-01, PNT-07, PNT-08 (Figma) | — | ❌ | — | Es un entregable del informe, no del sistema. |

### 3.7 Informe 3: despliegue, datos y documentación

| ID | Fuente | Promesa | Cómo se demuestra en vivo | Estado | Evidencia | Brecha |
|---|---|---|---|---|---|---|
| P-086 | Inf. 3, §5.13 | Entorno reproducible con Docker Compose y un comando | `INICIAR.bat` / `./nuam.sh` | ✅ | `docker-compose.yml`; `INICIAR.bat`; `nuam.sh`; `nuam.ps1` | — |
| P-087 | Inf. 3, §5.14 | Despliegue desde cero y lista de validación | `REINICIAR-LIMPIO.bat` y login | ✅ | `REINICIAR-LIMPIO.bat`; README | Falta registrar la corrida (EV-10 del informe). |
| P-088 | Inf. 3, §5.13 | Entorno de pruebas separado del de desarrollo | — | 🟡 | Un único `docker-compose.yml` | Declarar que es el mismo compose con volumen distinto, o crear `docker-compose.test.yml`. |
| P-089 | Inf. 2 §7.1, Inf. 3 | Solo datos sintéticos | Ver la grilla | ✅ | `Infrastructure/Seeder.cs`; E2E-02 (472 filas) | — |
| P-090 | Inf. 3, §5.13 | Proyección a Kubernetes documentada, no implementada | — | ⚠ | Informe 3 lo declara como «proyección» | Consistente; no se muestra. |
| P-091 | Inf. 3, EV-07 | Capturas de la aplicación funcionando (grilla, cálculo, carga masiva) | Mostrar `docs/capturas` | ✅ | EV-01 a EV-26 (png) | Rehacer las de carga masiva cuando cambie la interfaz. |
| P-092 | Inf. 3, §5.7 | Esquema y scripts de BD en el repositorio | `db/init/` | ✅ | `db/init/01_schema.sql` | Debe incorporar el ID de documento (P-050). |
| P-093 | Inf. 2, §4.2 | Concurrencia: no pisar cambios de otro usuario | — | ⚠ | DD: sin concurrencia optimista en PUT | Limitación declarada; alcance futuro. |

## 4. Promesas que el sistema no puede cumplir tal como están escritas

Los RNF son obligatorios por ética (criterio del equipo y del docente). Para cada uno se recomienda **implementar** lo que cabe en la demo local, y **corregir la redacción** en lo que no. Nada se declara «meta propuesta».

| N.º | Promesa escrita | Por qué no se cumple hoy | Recomendación | Acción |
|---|---|---|---|---|
| 1 | TLS 1.3 y HSTS (RNF-02, PS-08) | El compose sirve HTTP en 127.0.0.1; la API solo emite HSTS si la solicitud es HTTPS. | **Implementar** en nginx: certificado autofirmado, `ssl_protocols TLSv1.3`, redirección 80→443 y `Strict-Transport-Security`. Es chico y deja PS-08 demostrable. | Código (M) |
| 2 | Cifrado AES-256 en reposo / TDE (RNF-02) | PostgreSQL 16 no trae TDE; solo el secreto TOTP está cifrado. | **Corregir informe**: cifrado de volumen del servidor (BitLocker/LUKS) en producción + columnas sensibles con AES-256-GCM (ya implementado para MFA). Mostrar el secreto TOTP cifrado en la BD. | Informe (S) |
| 3 | Disponibilidad 99,5 % (RNF-05) | No es medible en una máquina local; no hay réplica. | **Corregir informe**: en la demo se verifica el procedimiento de recuperación (reinicio + restauración); la cifra se proyecta a producción. Implementar el script de respaldo (P-082). | Informe + código (S) |
| 4 | MFA obligatorio (RNF-01, RNF-11) | `MFA_OBLIGATORIO=false` por defecto; los usuarios demo entran sin segundo factor. | **Implementar**: activar `MFA_OBLIGATORIO=true` en la demo con enrolamiento guiado, o dejar MFA habilitado en los usuarios Supervisor y Auditor. Decidir y ensayar con una app de autenticación. | Código (S) |
| 5 | CSV en almacenamiento privado, nombre aleatorio, sin permisos de ejecución (Informe 2 §6.2) | El archivo no se guarda: se procesa en memoria y solo se conserva la huella. | **Corregir informe**: es más seguro que lo prometido (no queda archivo). Mantener la huella SHA-256. | Informe (S) |
| 6 | OIDC / OAuth2 (RNF-01) | Hay JWT propio (HS256), sin proveedor de identidad. | **Corregir informe**: «JWT firmado emitido por la propia API; OIDC con IdP corporativo queda como evolución». | Informe (S) |
| 7 | Kubernetes / replicación en caliente (RNF-05) | Fuera de alcance de la entrega (el Informe 3 ya lo llama proyección). | **Alcance futuro**: mantener la frase de proyección; quitarla de las tablas de verificación. | Informe (S) |
| 8 | 5.000 filas en < 10 s (Informe) frente a la meta de 2,5 s | Se cumple con holgura (129 ms). El problema es que el informe y el equipo dicen cifras distintas. | **Corregir informe**: dejar «< 10 s (RNF) con meta interna de 2,5 s; medido 0,13 s». | Informe (S) |
| 9 | Seguridad por filas (RLS) entre corredoras (Informe 2, A01) | El aislamiento está en la aplicación (`corredora_id` en cada consulta). | **Corregir informe** o implementar RLS (L). Para la demo basta E2E-39/40. | Informe (S) |
| 10 | Anti-CSRF en la carga (PS-07) | No aplica: el token va en cabecera y no en cookie. | **Corregir informe**: reemplazar por «el token no viaja en cookie, por lo que no es vulnerable a CSRF». | Informe (S) |
| 11 | Sin cuentas por defecto (Informe 2, §6.2) | Los 5 usuarios demo existen con `Demo#2026`. | **Corregir informe**: «sin cuentas por defecto en producción; el entorno demo usa usuarios sintéticos». | Informe (S) |
| 12 | Pruebas con k6 y EXPLAIN (EV-05) | Se midió con `scripts/bench_carga.py`. | Cambiar la redacción a «script de carga propio» o correr EXPLAIN y guardarlo. | Informe (S) |

## 5. Discrepancias de nombres y estados entre informes y código

| N.º | Tema | Informe dice | Código hace | Qué corregir |
|---|---|---|---|---|
| D-01 | Estados del lote | PREVISUALIZADO, CONFIRMADO, CANCELADO, RECHAZADO, FALLIDO | PREVISUALIZADA, CONFIRMADA, CANCELADA, FALLIDA (sin RECHAZADO) | Informe, o agregar RECHAZADA (archivo rechazado antes de crear lote) en el código. Un solo criterio en ambos. |
| D-02 | Tablas y campos | `bitacora.usuario_id` obligatorio; `accion` de largo fijo; JSONB en `carga_fila` | `usuario_id` admite nulo (logins fallidos), `accion VARCHAR(30)`, columnas tipadas en `carga_fila` | Actualizar Figuras 23-24 y la Tabla de datos con el esquema real (DD ya lo explica). |
| D-03 | JSONB | «Los diagnósticos de carga se guardan como JSONB» (§5.1) | No hay JSONB en `carga_fila` (sí en bitácora, valores antes/después) | Redactar «JSONB solo en la bitácora». |
| D-04 | Baja de registros | Eliminación con confirmación (sin precisar) | Baja **física** (`DELETE`, `CalificacionesEndpoints.cs:399`), con evento en bitácora | Aclarar en el informe que la baja es física y queda auditada. |
| D-05 | Roles y permisos | Tabla 28: Analista tributario modifica o elimina «registros locales»; Supervisor sobrescribe Bolsa | Coincide (Edición = Analista tributario + Supervisor; el analista no toca Bolsa: E2E-12) | Sin discrepancia; mantener PC-07 como prueba. |
| D-06 | Mensajes de error | «Error: Secuencia de evento debe ser superior a 10.000»; «Error: La suma de factores 8 al 19 no puede superar 1.00000000» | Mismos textos (E2E-05, E2E-09) | Sin discrepancia. |
| D-07 | Factores | Informe 2 habla de «30 factores» (08–37); RF-03 de «29 casilleros» | 30 factores; 29 o 30 según D02 (DD) | Unificar a una cifra y citar DD. |
| D-08 | Ejercicio vigente | No se menciona | Variable `EJERCICIO_VIGENTE`; ejercicio cerrado → 409 | Añadir una línea al informe. |
| D-09 | Meta de rendimiento | RNF-04: 10 s; el equipo: 2,5 s | 129 ms medidos | Una sola cifra (ver §4, n.º 8). |
| D-10 | Bitácora de carga | Evento por carga y por fila (PS-01.12) | Un evento resumen por carga | Declarar «evento resumen» (DD) o registrar por fila. |
| D-11 | Anti-CSRF | PS-07 exige token anti-CSRF | JWT en cabecera, sin cookie | Ver §4, n.º 10. |
| D-12 | Numeración de evidencias | EV-01 a EV-11 del Informe 3 (por sección) | Capturas `EV-01…EV-26` por pantalla | Renombrar las capturas (por ejemplo `CAP-01…CAP-26`) o aclararlo en el informe. |
| D-13 | Informe de errores | Se menciona como entregable de la pantalla 2 | No existe (P-062) | Código (G-02). |
| D-14 | Límite de errores en pantalla | No se especifica | Muestra hasta 200 errores | Una línea en el informe; el informe descargable debe traer todos. |

## 6. Cobertura de la auditoría

- **Informe 1:** 8 RF, 6 HDU y 12 RNF revisados (P-001 a P-027).
- **Informe 2:** funcionalidades (§4.2), interfaz (§4.6), modelo de datos (cap. 5), seguridad (cap. 6), pruebas (cap. 7), ID de documento y pantallas de carga (P-028 a P-076).
- **Informe 3:** pruebas PF/PS/PR, evidencias EV-01 a EV-11, despliegue y datos (P-077 a P-093).
- **No auditado:** láminas de los PPT (resumen de los informes) y los audios. Los audios antiguos aún mencionan el antivirus: regenerar o no usarlos (G-14).

## 7. Cómo reverificar rápido (5 minutos)

```bash
cd nuam-calificaciones
grep -rIn "codigo_documento" backend db frontend | head      # ID de documento
grep -n "carga_lote" -A25 db/init/01_schema.sql | grep -i codigo
curl -s http://127.0.0.1:8089/health                         # 200 = API viva
docker compose ps                                            # contenedores healthy
dotnet test backend/tests/Nuam.Api.Tests                     # xUnit
python3 scripts/smoke_test.py                                # 113 comprobaciones
```
