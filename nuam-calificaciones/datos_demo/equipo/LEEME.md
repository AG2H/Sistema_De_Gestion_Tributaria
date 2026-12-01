# Archivos de prueba para el equipo

Se suben como **ANALISTA_OPERACIONES** (`analista.operaciones` / `Demo#2026`), menú **Cargas**, tipo **Por monto**.

| Archivo | Qué contiene | Resultado esperado |
|---|---|---|
| `1_carga_CORRECTA_monto.csv` | 20 filas válidas (secuencias 200001–200020) | Documento **PREVISUALIZADO** con código `DOC-AAAA-NNNNNN`, 20 válidas, 0 errores, 20 a insertar. Al confirmar queda **CONFIRMADO** con 20 insertadas |
| `2_carga_CON_ERRORES_monto.csv` | 24 filas con 9 errores (fecha ISO, fórmula `=HYPERLINK`, secuencia 9000, mercado XYZ, monto negativo, ejercicio 2023 cerrado, fila duplicada, valor histórico con coma, montos en cero) | Documento **RECHAZADO** con código propio, 15 válidas y 9 con error; no se puede confirmar; se descarga `errores.csv` |

Subir otra vez el archivo 1 muestra el aviso «mismo contenido» y recibe un código nuevo (0 a insertar, 20 a actualizar).
