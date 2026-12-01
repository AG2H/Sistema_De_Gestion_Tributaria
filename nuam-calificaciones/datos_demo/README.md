# Archivos CSV de demostración (100 % sintéticos)

Se generan con `python3 scripts/generar_datos_demo.py` (semilla fija: siempre salen iguales). Entrar como **analista.operaciones** o **supervisor** (contraseña `Demo#2026`) → «Carga masiva». Formato: UTF-8, `;`, fecha `DD-MM-AAAA`.

| Archivo | Tipo | Qué ocurre al subirlo |
|---|---|---|
| `01_factores_validos.csv` | FACTOR, 30 filas | Documento **PREVISUALIZADO** con su código `DOC-AAAA-NNNNNN`, 0 errores. Al confirmar: **CONFIRMADO**, 30 insertadas |
| `02_montos_validos.csv` | MONTO, 20 filas | Igual, pero el sistema **calcula los factores** a partir de los montos |
| `03_factores_con_errores.csv` | FACTOR, 20 filas | Documento **RECHAZADO** de inmediato (5 filas con error: secuencia ≤ 10.000, suma de factores > 1, fecha mal escrita, mercado inexistente, inyección de fórmulas). Se descarga `errores.csv` |
| `04_factores_actualizacion.csv` | FACTOR, 30 filas | Mismas llaves que el 01 con otros factores: tras confirmar el 01, al confirmar este quedan **30 actualizadas** (0 insertadas) y esas filas pasan a figurar bajo este documento |
| `05_factores_mismo_contenido_que_01.csv` | FACTOR, 30 filas | Contenido idéntico al 01: se registra como un **documento nuevo** (otro código) y el sistema advierte «mismo contenido que DOC-…» |
| `06_montos_con_errores.csv` | MONTO, 12 filas | **RECHAZADO**: monto negativo, total en cero y nemotécnico vacío |
| `07_factores_5000_filas.csv` | FACTOR, 5.000 filas | Límite del sistema: el análisis responde en una fracción de segundo (meta ≤ 2,5 s) |
| `08_cabecera_incorrecta.csv` | FACTOR | Rechazo **sin código** (no llega a ser un documento): queda solo en la bitácora del auditor |

Guion sugerido para la demostración: 01 → confirmar → 05 (advertencia de contenido repetido) → cancelar el 05 → 03 (rechazado + `errores.csv`) → 04 → confirmar → ver en «Calificaciones» el código del documento de cada fila y, como **auditor**, la bitácora filtrada por `DOC-…`.

El sistema trae además 6 documentos sembrados (`DOC-AAAA-000001` a `000006`: 3 confirmados, 1 cancelado, 1 rechazado con informe de errores y 1 fallido), de modo que el historial no está vacío al entrar.
Los instrumentos `DEMO-*` quedan como **no inscritos** (los crea la carga). Para volver al estado inicial: `docker compose down -v && docker compose up -d --build db api`.
