# Resultados de pruebas — backend y base de datos

**Fecha de ejecución:** 20 de noviembre de 2026 · **Qué se probó:** API .NET 8 + PostgreSQL 16 en Docker (`docker compose up -d db api`), tal como queda entregado.
**Evidencia cruda** (salida de cada ejecución, sin editar): [`evidencia/xunit_salida.txt`](evidencia/xunit_salida.txt) · [`evidencia/smoke_test_salida.txt`](evidencia/smoke_test_salida.txt) · [`evidencia/bench_carga_salida.txt`](evidencia/bench_carga_salida.txt).

## 1. Entorno
| | |
|---|---|
| Equipo | Apple M5, 10 núcleos, 24 GB de RAM, macOS 27.2 (arm64) |
| Docker | Docker Desktop, motor 29.3.1; el mismo Docker corría otros proyectos del equipo (ruido posible en las mediciones) |
| Base de datos | PostgreSQL 16.16 (`postgres:16-alpine`), volumen local, sin ajustes de rendimiento |
| API | .NET 8.0.34 (`aspnet:8.0`), Npgsql 8.0.5, Dapper 2.1.35, un solo contenedor |
| Datos | 100 % sintéticos: 405 calificaciones de Bolsa (2023–2025), 15 ajustes locales de la Corredora A y 5 de la B, 3 instrumentos no inscritos |
| Cliente | un solo cliente secuencial desde el mismo equipo (red `127.0.0.1`); **no** es una prueba de usuarios concurrentes |

## 2. Cómo reproducirlo
```bash
docker compose up -d db api                                   # desde nuam-calificaciones/
(cd backend && docker run --rm -v "$PWD":/src -w /src mcr.microsoft.com/dotnet/sdk:8.0 dotnet test)   # pruebas unitarias
python3 scripts/smoke_test.py                                 # 113 comprobaciones (tarda ~2 min por el límite de frecuencia del login)
python3 scripts/bench_carga.py --reps 30 --extra-filas 10000 --confirmar   # mediciones del RNF-04 (tarda ~4 min)
```
Los scripts usan solo la biblioteca estándar de Python y limpian lo que crean (el de humo deja huella en la bitácora y en el historial de cargas, que son de solo inserción).

## 3. Resumen
| Prueba | Resultado |
|---|---|
| Unitarias (xUnit): calculadora de factores y validador de CSV | **45 / 45 aprobadas** |
| Humo y seguridad (`smoke_test.py`) | **113 / 113 aprobadas** |
| Rendimiento (`bench_carga.py`): análisis de 5.000 filas y búsqueda | **cumple** (con amplio margen; ver 5) |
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

**PS-01 (seguridad: control de acceso y carga masiva segura; sin antivirus por indicación del docente)**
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

Cubiertos además (no están numerados en el Informe 2): prevalencia local y doble control de HDU-05 (`HDU-05.0…9`), upsert sin duplicar y confirmación idempotente (`CARGA-4…7`), cargas por factor y por monto, MFA con TOTP real (`MFA-1…7`), bloqueo por intentos (`LOGIN-429`), límite de frecuencia por IP (`RATE-1`), administración de usuarios (`ADMIN-1/2`), cabeceras de seguridad y errores sin trazas (`CABECERAS`, `ERR-400`).
Los 28 casos del Informe 3 no se cruzaron uno por uno con estos identificadores: la cobertura aquí se informa contra el Informe 2.

## 5. Rendimiento (RNF-04) — mediciones reales
Cada medición: 30 repeticiones secuenciales; `tiempoMs` es el que informa el servidor (lectura, validación, COPY, validación por conjuntos y bitácora, hasta antes de responder) y «total HTTP» incluye la subida del archivo desde el cliente. Archivos sintéticos de 5.000 filas (600 KB por factor, 649 KB por monto).

| Medición | Mediana | p95 | Máx. | Meta del equipo | Resultado |
|---|--:|--:|--:|--:|---|
| Fase 1 · 5.000 filas **por factor** · servidor | 70,0 ms | 80,0 ms | 91,0 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas por factor · total HTTP | 73,2 ms | 83,4 ms | 94,1 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas **por monto** (con cálculo) · servidor | 97,0 ms | 115,0 ms | 166,0 ms | ≤ 2.500 ms | cumple |
| Fase 1 · 5.000 filas por monto · total HTTP | 100,2 ms | 118,1 ms | 170,2 ms | ≤ 2.500 ms | cumple |
| Búsqueda, página 1 de 50 filas, **10.398 calificaciones visibles** | 40,3 ms | 59,2 ms | 62,4 ms | ≤ 1.500 ms (p95) | cumple |
| Búsqueda, página 3, ejercicio 2025 + mercado AC | 17,5 ms | 18,6 ms | 18,7 ms | ≤ 1.500 ms (p95) | cumple |
| Búsqueda, origen BOLSA, 200 filas | 10,7 ms | 11,8 ms | 12,7 ms | ≤ 1.500 ms (p95) | cumple |
| Fase 2 · confirmar 5.000 filas nuevas (informativo) | 241 ms (1 medición) | — | — | sin meta | 200, 5.000 insertadas |
| Fase 2 · reconfirmar las mismas 5.000 llaves (upsert) | 143 ms (1 medición) | — | — | sin meta | 200, 5.000 actualizadas |

Lectura honesta: el análisis tarda ~35 veces menos que la meta de 2,5 s **en este equipo y con un solo usuario**; no se puede extrapolar a un servidor distinto ni a carga concurrente. Los 10.398 registros de la búsqueda son los 408 de la semilla más 9.990 sintéticos agregados para la prueba (se borraron al terminar). La búsqueda con filtros probó la vista efectiva (`DISTINCT ON`) sobre ese volumen.
El tope de 5.000 filas es del propio diseño (RNF-07 a RNF-12): un archivo de 50.000 filas se rechaza con 422 (`PS-01.8b`), por lo que no se midió el análisis a esa escala.

## 6. Verificación manual: MFA obligatorio
Se levantó un segundo contenedor con la misma imagen y `MFA_OBLIGATORIO=true`: el login de un usuario sin autenticador devolvió `mfaConfiguracionRequerida: true` con un token **limitado**; con ese token `GET /api/calificaciones` → 403 y `POST /api/auth/mfa/habilitar` → 200. No está en el script de humo (requiere reiniciar el API con otra variable).

## 7. Defectos encontrados durante las pruebas (y corregidos)
1. El mensaje del límite de filas mostraba «5,000» (cultura invariante de .NET) en lugar de «5.000» → se escribió fijo.
2. `GET /api/cargas/formato` devolvía un objeto con las columnas dentro; el contrato pide la **lista** de columnas → corregido (los datos de delimitador, decimal y límites están en `API.md`).
3. Diseño: `RETURNING (xmax = 0)` no funciona en tablas particionadas (error de PostgreSQL al probar el upsert) → las filas insertadas/actualizadas se cuentan con una consulta previa de coincidencias.
4. Las pruebas de humo tenían dos fallas propias (no del producto): un usuario ya bloqueado de una corrida anterior y comparar texto con tildes escapadas; ahora cada corrida usa un usuario distinto y el cliente espera el límite de frecuencia.

## 8. Lo que NO se probó (y no debe darse por cumplido)
- **Disponibilidad 99,5 % (RNF-05)**, reinicios, respaldo y restauración (RPO/RTO): no hay medición ni procedimiento probado.
- **TLS 1.3 y HSTS (RNF-02):** el compose es HTTP local; solo se verificó que el API emite HSTS cuando la solicitud llega por HTTPS (`X-Forwarded-Proto`), sin probar un proxy real.
- **Cifrado en reposo:** no implementado (PostgreSQL 16 no trae TDE); solo el secreto TOTP está cifrado a nivel de aplicación.
- **Usuarios concurrentes / pruebas de estrés** del API y de la base; **seguridad por filas (RLS)** (no implementada); **escaneo de dependencias vulnerables**, fuzzing y pruebas de penetración.
- **CSRF clásico:** no aplica por diseño (JWT en cabecera, sin cookies); no hay prueba negativa.
- **Accesibilidad y usabilidad** (son del frontend) y la integración extremo a extremo con la interfaz.
- Bloqueo por intentos y anti-reutilización de TOTP en **varias instancias** del API (son locales a cada instancia).
