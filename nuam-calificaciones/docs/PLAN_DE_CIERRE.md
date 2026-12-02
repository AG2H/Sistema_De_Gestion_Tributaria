# Plan de cierre para la tercera nota (demostración del sistema)

**Base:** [AUDITORIA_PROMESAS.md](AUDITORIA_PROMESAS.md) (93 promesas: 41 ✅, 22 🟡, 22 ❌, 8 ⚠).
**Fecha:** 1 de diciembre de 2026 · **Plazos por confirmar en clase:** E3 el 6 de diciembre; E4 el 15-16 de diciembre.
**Regla:** esfuerzo S = menos de 2 h, M = medio día, L = un día o más. «Riesgo demo» = qué tan feo se ve si falta.

> **Avance al 2 de diciembre de 2026:** G-01, G-02, G-03, G-08 y G-09 cerrados (1 de dic.); G-05 (TLS 1.3 + HSTS en el puerto 8443), G-06 (respaldo y restauración probados) y G-07 (workflow de CI escrito; falta su primera ejecución en GitHub) cerrados hoy; G-04: el MFA está implementado y probado, se activa con `MFA_OBLIGATORIO=true` (instrucciones en el README), falta ensayarlo con una app real. Pendientes: G-10 a G-15 (informes, pruebas con usuarios, audios, láminas).

## 1. Brechas priorizadas

### 1.1 Código

| ID | Brecha | Promesas | Esfuerzo | Riesgo demo | Depende de | Orden |
|---|---|---|---|---|---|---|
| G-01 | **ID de documento de punta a punta:** secuencia anual, `carga_lote.codigo_documento` único con CHECK de formato, trigger de inmutabilidad, `calificacion.lote_id`, ID en el DTO, en el resumen, en la bitácora y en la grilla (columna «Documento» y filtro por carga) | P-049 a P-058 | L | **Crítico:** es lo que pidió el docente | — | 1 |
| G-02 | **Interfaz de carga masiva del Informe 2:** informe de errores descargable (todos los errores, no solo 200), modal de confirmación con ID/huella/totales, historial con ID y «recientes», aviso «mismo contenido que DOC-…», botón «Ver calificaciones de esta carga» | P-052, 056, 058, 062, 063, 065 | M | Alto | G-01 | 2 |
| G-03 | **Pruebas de código PC-01 a PC-08** (nombres `PC01_…`), más cobertura ≥ 80 % del dominio con `coverlet` | P-071 a P-077 | M | Medio (el docente pidió «ver pruebas de código») | G-01 (PC-01 a 06); PC-07 y PC-08 se pueden hacer ya | 3 (PC-07/08 en paralelo con G-01) |
| G-04 | **MFA obligatorio en la demo:** activar `MFA_OBLIGATORIO=true` o dejar TOTP habilitado en Supervisor y Auditor; ensayar el enrolamiento con una app de autenticación | P-012, 026, 079, 080 | S | Alto (RNF-01 es obligatorio) | — | 4 |
| G-05 | **TLS 1.3 + HSTS** en nginx con certificado autofirmado, redirección 80→443, puerto 8443 en el compose; actualizar scripts de inicio y E2E | P-014, 081 | M | Medio (si no se hace, hay que defender la redacción: ver §4 de la auditoría) | — | 6 |
| G-06 | **Respaldo y restauración:** `scripts/respaldo.sh` y `.ps1` con `pg_dump`/restore; prueba PR-04 (reiniciar durante una operación y restaurar) | P-082, 019 | S | Medio | — | 5 |
| G-07 | **Integración continua:** `.github/workflows/ci.yml` con build, `dotnet test` y build del frontend; política de ramas con PR | P-044 | S | Bajo en vivo; **sí** para la evidencia EV-06 | Repo en GitHub (rama `sistema-docker`) | 7 |
| G-08 | **Alinear estados del lote:** decidir si se agrega RECHAZADA (hoy no existe) o se quita del informe; mismo género gramatical en ambos | P-048, D-01 | S | Bajo | G-01 (misma migración) | con G-01 |
| G-09 | **Reejecutar todo y regenerar capturas** tras los cambios: xUnit, smoke 113, E2E 41, bench de 5.000 filas; refrescar `RESULTADOS_PRUEBAS.md` y `capturas/` | P-069, 087, 091 | S | Alto: es la prueba de «sin errores» | G-01, 02, 03, 04, 05 | al final del código |
| G-16 | Verificar a mano columnas fijas, paginación y foco visible; corregir lo que falle | P-031, 032 | S | Bajo | — | con el ensayo |
| G-17 | Preparar los **CSV de la demo** (válido por monto, válido por factor, con 5 errores, con una llave existente para mostrar la actualización, 5.000 filas, 5.001 filas) y dejarlos en `docs/demo/` | P-006 | S | Alto (se usan 5 veces en la demo) | G-01 | con G-02 |

### 1.2 Informes y presentaciones

| ID | Brecha | Promesas | Esfuerzo | Riesgo | Depende de | Orden |
|---|---|---|---|---|---|---|
| G-10 | **Llenar «resultado observado» y «estado»** de PF-01 (8), PS-01 (12), los 28 casos del Informe 3 y las evidencias EV-01 a EV-11, con capturas y enlaces reales; planilla de ejecución | P-067, 068, 078, 087, 091 | M | Alto: son celdas `[completar]` a la vista del docente | G-09 | 8 |
| G-11 | **Corregir redacciones imposibles** (auditoría §4: OIDC, cifrado en reposo, 99,5 %, CSV privado, RLS, anti-CSRF, cuentas por defecto, 10 s vs 2,5 s, k6/EXPLAIN) y **discrepancias** (§5: estados, JSONB, baja física, ejercicio vigente, numeración EV) | P-013, 015, 019, 020, 037, 038, 040, 042, 047, 084 | M | Alto: evita que nos pregunten algo que no podemos mostrar | Decisiones de G-04, G-05 y G-06 | 9 |
| G-12 | **Pruebas con usuarios** (EV-03): cada integrante hace un rol, se cronometra una tarea por rol y se anotan errores y valoración | P-083 | M | Medio | G-09 | 10 |
| G-13 | Wireframes propios de PNT-01, PNT-07, PNT-08 (EV-01) y salida de `dotnet list package --vulnerable` (P-043) | P-043, 085 | S | Bajo | — | 11 |
| G-14 | Audios antiguos que aún mencionan el antivirus: regenerar o no usarlos | — | S | Medio (el docente pidió no mencionarlo) | — | 12 |
| G-15 | Releer las láminas de ambos PPT contra la auditoría y corregir las que prometan algo ❌ o ⚠ | — | S | Medio | G-11 | 13 |

### 1.3 Recorte si el tiempo no alcanza

1. **Nunca se recorta:** G-01, G-02 (modal, informe de errores, historial con ID), G-09, G-10.
2. **Se puede redactar en vez de implementar:** G-05 (TLS) con la corrección del informe; G-07 (CI); G-12.
3. **Plan mínimo de demo sin G-05, G-06 ni G-07:** se muestran las cabeceras reales y se declara TLS como «terminado en el proxy de producción» (auditoría §4, n.º 1).

## 2. Orden de ejecución sugerido (5 días)

| Día | Trabajo | Salida |
|---|---|---|
| 1 | G-01 (BD y API) + PC-07 y PC-08 | Migración aplicada, ID generado, pruebas verdes |
| 2 | G-01 (UI y grilla) + G-08 + G-02 (modal, historial) | ID visible en carga, historial y mantenedor |
| 3 | G-02 (informe de errores, aviso mismo contenido, «Ver calificaciones») + G-17 + G-03 (PC-01 a 06) + G-04 | Flujo de carga completo con los CSV de demo |
| 4 | G-06, G-05 (si hay tiempo), G-07, G-09 (reejecutar todo) | Resultados reales y capturas nuevas |
| 5 | G-10, G-11, G-13, G-14, G-15 + **ensayo completo** de la demo, dos veces | Informes sin `[completar]` y ensayo cronometrado |

## 3. Guion de demostración (11 minutos)

**Usuarios demo** (contraseña `Demo#2026`): `analista.tributario`, `analista.operaciones`, `supervisor`, `auditor`, `admin`. Sitio: http://127.0.0.1:8088 (https://127.0.0.1:8443 si se implementa G-05). Una persona maneja el teclado; otra narra. Pasos 6 y 8 dependen de G-01 y G-02: si no están listos, saltar al plan B.

| # | Min | Quién | Acción | Resultado esperado |
|---|---|---|---|---|
| 0 | 0:00-1:00 | Presentador | Terminal: `docker compose ps` (3 contenedores healthy) y `curl -I` al sitio | Tres servicios sanos; cabeceras de seguridad visibles (`nosniff`, `X-Frame-Options`, CSP, y HSTS si hay TLS) |
| 1 | 1:00-2:00 | Analista tributario | Login con clave incorrecta, luego correcta (y código TOTP si G-04) | Mensaje genérico «Usuario o contraseña incorrectos»; luego entra al mantenedor |
| 2 | 2:00-3:00 | Analista tributario | Filtrar Mercado AC, Origen Bolsa, Ejercicio 2025; LIMPIAR | 50 filas por página de 472 en total; todas con origen BOLSA; paginador; factores 8-37 |
| 3 | 3:00-4:30 | Analista tributario | INGRESAR: secuencia 10.000 → error; corregir a 10.001; montos 500.000 / 300.000 / 200.000 → CALCULAR; probar factores 0,7 + 0,6; GRABAR | «Error: Secuencia de evento debe ser superior a 10.000»; factores 0,5 / 0,3 / 0,2 con suma 1,00000000; error de suma > 1; fila nueva con origen CORREDOR |
| 4 | 4:30-5:15 | Analista tributario | MODIFICAR la fila propia; ELIMINAR con confirmación; intentar modificar una fila de Bolsa | Cambio guardado; diálogo con detalle del registro; MODIFICAR deshabilitado con explicación en Bolsa |
| 5 | 5:15-6:15 | Supervisor | Modificar una fila de Bolsa sin justificación y luego con ella | Rechazo (mínimo 10 caracteres); se crea un ajuste local y la vista efectiva muestra el ajuste, con la fila de Bolsa intacta |
| 6 | 6:15-8:30 | Analista de operaciones | **Carga X Monto:** VER FORMATO → CSV con 5 errores (incluye `=cmd`) → descargar informe de errores → CSV válido → resumen con **ID `DOC-2026-NNNNNN`** y SHA-256 → modal → GRABAR → «Ver calificaciones de esta carga» → subir el mismo archivo de nuevo | Errores por fila y GRABAR bloqueado; informe CSV con todos los errores; ID visible; resultado «N insertadas, M actualizadas, 0 rechazadas»; el mantenedor filtra por ese documento; aviso «mismo contenido que DOC-…» con un ID nuevo |
| 7 | 8:30-9:15 | Analista de operaciones | Subir el CSV de **5.000 filas**; luego uno de 5.001 | Tiempo informado (≈ 0,13 s, meta 2,5 s, RNF < 10 s); el de 5.001 se rechaza con mensaje y sin lote |
| 8 | 9:15-10:15 | Auditor | Mantenedor en solo lectura; Bitácora: filtrar por la acción de carga; abrir antes/después; intentar entrar a Cargas | Sin botones de edición; evento con usuario, IP, UTC, nombre, tamaño, SHA-256, filas y **ID de documento**; 403 en Cargas |
| 9 | 10:15-10:45 | Admin | Usuarios; intentar abrir calificaciones | Lista de usuarios y roles; 403 en calificaciones (separación de funciones) |
| 10 | 10:45-11:00 | Presentador | `dotnet test` (45 + 8 pruebas PC) y mostrar `RESULTADOS_E2E.md` (41/41) | Todo en verde; cada prueba lleva su ID de plan |

**Cierre (30 s, fuera del conteo):** limitaciones declaradas: TLS en el proxy, cifrado de volumen, disponibilidad proyectada (auditoría §4).

## 4. Lista de verificación previa a la demo

**El día anterior**
- [ ] `git pull` de la rama `sistema-docker` en el computador de la demo; Docker Desktop abierto y con memoria suficiente.
- [ ] `docker compose down -v` y arranque limpio con `INICIAR.bat` o `./nuam.sh`; esperar a que los tres contenedores estén `healthy`.
- [ ] Datos semilla: la grilla muestra 472 filas con el filtro AC + Bolsa + 2025 en 50 por página (si cambia el número, actualizar el guion).
- [ ] Los 6 CSV de `docs/demo/` están en el escritorio (válido monto, válido factor, 5 errores, llave existente, 5.000 filas, 5.001 filas).
- [ ] Los 5 usuarios entran con `Demo#2026`; el MFA de los usuarios que lo exigen está enrolado en el teléfono del presentador y la hora del computador es la correcta (TOTP falla con la hora desfasada).
- [ ] xUnit, smoke y E2E ejecutados **después** del último cambio y guardados en `docs/`.

**Una hora antes**
- [ ] Puertos libres: 8088 (web), 8089 (API), 55432 (BD) y 8443 si hay TLS. En esta máquina hay otros contenedores de otros proyectos en marcha: confirmar que ninguno usa esos puertos.
- [ ] Reinicio limpio con `REINICIAR-LIMPIO.bat` y ensayo rápido de los pasos 1, 3 y 6.
- [ ] Sin sesiones abiertas de ensayos previos; navegador en ventana nueva, zoom al 100 % o 110 %, pestañas cerradas, notificaciones desactivadas.
- [ ] Internet conectado solo si hace falta para la presentación; el sistema no lo necesita.

**Plan B**
- **Si Docker no arranca:** mostrar las capturas `docs/capturas/` (EV-01 a EV-26 más las nuevas) y los resultados guardados (`RESULTADOS_E2E.md`, `RESULTADOS_PRUEBAS.md`).
- **Si una pantalla falla:** repetir el paso desde `REINICIAR-LIMPIO.bat` (menos de 2 minutos) o seguir con el paso siguiente y volver al final.
- **Si falla el TOTP:** usar el usuario sin MFA obligatorio (si se decide así) o el código de respaldo; tener el secreto de enrolamiento anotado.
- **Respaldo en video:** grabar el ensayo completo (pasos 1 a 10) el día anterior y dejarlo en el escritorio.
- **Segundo computador:** clonar el repositorio y dejarlo levantado en otro integrante.
- **Preguntas incómodas:** responder con la tabla del §4 de la auditoría (qué es implementación, qué es proyección y por qué).
