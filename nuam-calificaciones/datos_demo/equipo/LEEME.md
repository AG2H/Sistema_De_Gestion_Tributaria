# Archivos de prueba para el equipo

Se suben como **ANALISTA_OPERACIONES** (`analista.operaciones` / `Demo#2026`) en **Carga masiva**, eligiendo el tipo indicado.
El detalle de cada error (fila, columna, valor y qué se prueba) está en [`ERRORES_ESPERADOS.md`](ERRORES_ESPERADOS.md).
Los archivos 3, 4 y 5 se regeneran con `python3 scripts/generar_archivos_equipo.py` (siempre iguales).

| Archivo | Tipo | Contenido | Resultado esperado |
|---|---|---|---|
| `1_carga_CORRECTA_monto.csv` | Por monto | 20 filas válidas | PREVISUALIZADO, 20 a insertar → GRABAR → CONFIRMADO |
| `2_carga_CON_ERRORES_monto.csv` | Por monto | 24 filas, 9 con error | RECHAZADO: 15 válidas, 9 con error |
| `3_carga_ERRORES_monto_12_celdas.csv` | Por monto | 25 filas, **12 celdas con error** | RECHAZADO: 13 válidas, 12 con error |
| `3_carga_CORREGIDA_monto.csv` | Por monto | las mismas 25 filas, corregidas | PREVISUALIZADO, 25 a insertar → GRABAR → CONFIRMADO |
| `4_carga_ERRORES_factor_15_celdas.csv` | Por factor | 30 filas, **15 celdas con error** | RECHAZADO: 15 válidas, 15 con error |
| `4_carga_CORREGIDA_factor.csv` | Por factor | las mismas 30 filas, corregidas | PREVISUALIZADO, 30 a insertar → GRABAR → CONFIRMADO |
| `5_carga_CORRECTA_factor.csv` | Por factor | 15 filas válidas | PREVISUALIZADO, 15 a insertar → GRABAR → CONFIRMADO |

## Recorrido sugerido para la demo (2 minutos)

1. Subir `3_carga_ERRORES_monto_12_celdas.csv` → **ANALIZAR ARCHIVO**. La ventana de paso muestra las 12 filas con error; en la previsualización cada **celda mala aparece con su valor original resaltado** (por ejemplo `20X5`, `XYZ`, `=HYPERLINK(...)`, `2025-09-11`). GRABAR queda bloqueado.
2. Aparece el aviso **«Documento registrado como RECHAZADO»**: el documento `DOC-AAAA-NNNNNN` quedó guardado con usuario, fecha y hora, archivo, huella e informe de errores. Pulsar **DESCARGAR INFORME DE ERRORES** (un CSV con documento, fila, campo y mensaje) y luego **NUEVA CARGA**.
3. Subir `3_carga_CORREGIDA_monto.csv` → sin errores → **GRABAR** → **CONFIRMAR**: «25 filas insertadas».
4. En **Cargas recientes** se ven los dos documentos: el CONFIRMADO y el RECHAZADO (que sigue ahí, con su botón INFORME DE ERRORES).
5. Entrar como `auditor` → **Bitácora**: aparecen `CARGA_RECHAZADA` y `CARGA_CONFIRMADA` con usuario, IP, hora y el ID de cada documento.

Repetir con los archivos 4 (por factor, 15 errores) si se quiere mostrar el otro tipo de carga.
