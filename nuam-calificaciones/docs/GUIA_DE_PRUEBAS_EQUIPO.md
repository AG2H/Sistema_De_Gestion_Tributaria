# Guía de pruebas para el equipo

Objetivo: que cada integrante pruebe el sistema como lo haría el profesor y anote qué funciona y qué no, **antes** de la demostración.
Contraseña de todos los usuarios: `Demo#2026`. Dirección: http://localhost:8088.

**Antes de empezar:** levanten el sistema con `INICIAR.bat` (o `./nuam.sh`) y, si ya lo usaron, empiecen con datos limpios: `REINICIAR-LIMPIO.bat`.
**Reparto sugerido:** cada integrante prueba un rol completo (A: analista tributario · B: analista de operaciones · C: supervisor y auditor · D: administrador y pruebas transversales).
Anoten en la columna **R.** ✔ (funciona) o ✖ (falla) y, si falla, los detalles en el formato del final.

## A. Analista tributario (`analista.tributario`)

| ID | Qué hacer | Resultado esperado | R. |
|---|---|---|---|
| A-01 | Entrar con una clave incorrecta y luego con la correcta | Mensaje genérico «Usuario o contraseña incorrectos»; con la correcta entra al mantenedor | |
| A-02 | Filtrar Mercado AC, Origen BOLSA, Ejercicio 2025 → **BUSCAR**; luego **LIMPIAR** | Lista paginada solo con origen BOLSA y factores 8–37; LIMPIAR vuelve a la vista general | |
| A-03 | **INGRESAR**: secuencia 10.000 → continuar | «Error: Secuencia de evento debe ser superior a 10.000» (no deja avanzar) | |
| A-04 | Corregir la secuencia a 10.001, ingreso por montos 500000, 300000 y 200000 en los 3 primeros casilleros → **CALCULAR** | Factores 0,5 / 0,3 / 0,2 (8 decimales); suma válida; **GRABAR** habilitado | |
| A-05 | **GRABAR** y buscar la calificación nueva | Aparece con origen CORREDOR | |
| A-06 | Ingreso por factores con factor 0,7 y factor 0,6 (suma 1,3) → grabar | «Error: La suma de factores 8 al 19 no puede superar 1.00000000»; no graba | |
| A-07 | **MODIFICAR** una calificación propia y **ELIMINAR** otra (confirmación) | Cambio guardado; diálogo de confirmación antes de borrar | |
| A-08 | Intentar modificar una fila de origen BOLSA | No se puede (botón deshabilitado o explicación): solo el supervisor puede crear un ajuste local | |
| A-09 | Probar solo con el teclado (Tab, Enter, Esc) el ingreso de una calificación | Todo se puede operar; el foco se ve y vuelve al botón al cerrar el diálogo | |
| A-10 | Intentar abrir «Carga masiva» | No debería poder cargar archivos (403 o sin acceso) | |

## B. Analista de operaciones (`analista.operaciones`) — carga masiva

Archivos: `datos_demo/` y `datos_demo/equipo/`. Menú **Carga masiva**.

| ID | Qué hacer | Resultado esperado | R. |
|---|---|---|---|
| B-01 | **VER FORMATO** y **DESCARGAR PLANTILLA** | Ventana con las columnas del archivo; se descarga una plantilla CSV | |
| B-02 | Carga **X Monto** con `equipo/2_carga_CON_ERRORES_monto.csv` → **ANALIZAR ARCHIVO** | Se asigna un ID `DOC-AAAA-NNNNNN`; 24 filas: 15 válidas y 9 con error; filas con error resaltadas con su mensaje; documento **RECHAZADO**; **GRABAR** bloqueado | |
| B-03 | **DESCARGAR INFORME DE ERRORES** | CSV con el ID de documento, la fila y el mensaje de cada error | |
| B-04 | Carga **X Monto** con `equipo/1_carga_CORRECTA_monto.csv` → analizar | 20 filas válidas, 0 errores; **PREVISUALIZADO**; el sistema calcula los factores; **GRABAR** habilitado | |
| B-05 | **GRABAR** → leer la ventana de confirmación → **CONFIRMAR** | La ventana muestra el ID y avisa que es una sola transacción; el foco parte en VOLVER; al confirmar queda **CONFIRMADO** con filas insertadas | |
| B-06 | **VER CALIFICACIONES DE ESTA CARGA** | El mantenedor se abre filtrado por el ID; todas las filas muestran ese documento | |
| B-07 | Subir otra vez el mismo archivo correcto | Aviso «mismo contenido que DOC-…»; recibe un código nuevo; la previsualización indica 0 a insertar y 20 a actualizar | |
| B-08 | Analizar un archivo y pulsar **CANCELAR CARGA** | Queda **CANCELADO** en el historial (el ID no se reutiliza) | |
| B-09 | Historial: filtrar por estado (RECHAZADO, CONFIRMADO, CANCELADO) | La lista cambia y cada documento muestra su ID, huella abreviada y filas | |
| B-09b | Historial: filtrar por **FALLIDO**, abrir su INFORME DE ERRORES (documento de ejemplo `DOC-2026-000006`) | El CSV no queda vacío: dos líneas con fila 0 y campo `confirmacion` que explican la causa (conflicto de concurrencia, código SQL 40001) y que no se aplicó ninguna fila | |
| B-02c | Subir `3_carga_ERRORES_monto_12_celdas.csv` (por monto) y luego `4_carga_ERRORES_factor_15_celdas.csv` (por factor) | RECHAZADO con 12 y 15 errores; en la previsualización cada celda mala se ve con su valor original resaltado; aviso «Documento registrado como RECHAZADO»; botón NUEVA CARGA (no CANCELAR) | |
| B-05b | Después de cada rechazo, subir el archivo `…_CORREGIDA_…` correspondiente y GRABAR | 25 y 30 filas insertadas; en «Cargas recientes» siguen los RECHAZADOS con su informe; en la bitácora (auditor) aparecen CARGA_RECHAZADA y CARGA_CONFIRMADA | |
| B-10 | `datos_demo/07_factores_5000_filas.csv` (tipo X Factor) | Se analiza en una fracción de segundo | |
| B-11 | Un archivo con más de 5.000 filas, uno que no sea CSV (por ejemplo un .txt renombrado) o uno de más de 10 MB | Mensaje de rechazo claro; no se crea documento | |
| B-12 | Con X Monto, subir un archivo de tipo factor (`datos_demo/08_cabecera_incorrecta.csv`) | Rechazo por cabecera incorrecta | |

## C. Supervisor (`supervisor`) y auditor (`auditor`)

| ID | Qué hacer | Resultado esperado | R. |
|---|---|---|---|
| C-01 | Supervisor: modificar una fila de **Bolsa** sin justificación | Se rechaza: la justificación es obligatoria (mínimo 10 caracteres) | |
| C-02 | Supervisor: repetir con una justificación válida | Se crea un ajuste local (origen CORREDOR); la vista general muestra el ajuste y la fila de Bolsa sigue intacta | |
| C-03 | Supervisor: eliminar un ajuste propio | Se elimina con confirmación; Bolsa no se toca | |
| C-04 | Auditor: abrir el mantenedor | Solo lectura (sin botones de ingresar, modificar o eliminar) | |
| C-05 | Auditor: **Bitácora**: filtrar por usuario, por acción y por documento (ID) | Eventos con usuario, IP, fecha UTC, antes y después; los de carga muestran el ID de documento | |
| C-06 | Auditor: intentar abrir «Carga masiva» | Acceso denegado (403) | |

## D. Administrador (`admin`) y pruebas transversales

| ID | Qué hacer | Resultado esperado | R. |
|---|---|---|---|
| D-01 | Admin: **Usuarios** (activar/desactivar, cambiar rol) | Lista de usuarios y roles; los cambios se aplican | |
| D-02 | Admin: intentar ver calificaciones | Sin acceso (separación de funciones) | |
| D-03 | Cinco intentos de login fallidos seguidos | El sistema limita los intentos (mensaje de espera) | |
| D-04 | Abrir una dirección protegida sin iniciar sesión | Redirige al login | |
| D-05 | Corrida de pruebas: `python3 scripts/smoke_test.py` (tarda ≈ 1 a 2 minutos) | Todas pasan (185) | |
| D-06 | Apagar y volver a encender: `DETENER.bat` y `INICIAR.bat` | Los datos siguen; el sistema vuelve a responder en menos de 1 minuto | |
| D-08 | Abrir https://localhost:8443 (aceptar la advertencia del certificado de demostración) | La aplicación carga igual que en 8088; en el candado se ve TLS 1.3 | |
| D-09 | `./nuam.sh respaldar`, luego hacer una carga confirmada, luego `./nuam.sh restaurar` | La base vuelve al punto del respaldo (la carga confirmada desaparece) y el sistema responde | |
| D-10 | Poner `MFA_OBLIGATORIO=true` en `.env`, `docker compose up -d` e iniciar sesión con `supervisor` | Pide enrolar una app de autenticación y luego un código de 6 dígitos en cada ingreso (volver a `false` al terminar) | |
| D-07 | `REINICIAR-LIMPIO.bat` | Vuelve al estado inicial (con los 6 documentos de ejemplo en el historial) | |

## Cómo reportar una falla

Copien esta tabla en un mensaje o en un issue de GitHub por cada falla:

| Campo | Detalle |
|---|---|
| ID del caso | (por ejemplo, B-05) |
| Usuario / rol | |
| Pasos exactos | |
| Qué esperaban | |
| Qué pasó | |
| Captura de pantalla | (adjuntar) |
| Sistema operativo y navegador | |

Si el sistema no levanta, adjunten la salida de `docker compose logs --tail 100` (desde la carpeta `nuam-calificaciones`).
