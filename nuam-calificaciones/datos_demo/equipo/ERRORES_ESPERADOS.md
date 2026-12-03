# Errores esperados en los archivos de prueba

Generado por `scripts/generar_archivos_equipo.py`. La «fila» es la fila de datos (la cabecera no se cuenta: la fila 1 es la
primera debajo de los títulos), igual que en la ventana de paso y en el informe de errores. Cada error produce exactamente un mensaje.

## `3_carga_ERRORES_monto_12_celdas.csv` (Por monto, 25 filas de datos, 12 errores, 13 válidas)

| Fila | Columna | Valor en el archivo | Qué se prueba |
|---|---|---|---|
| 2 | ejercicio | `20X5` | ejercicio con letras |
| 4 | ejercicio | `2023` | ejercicio cerrado |
| 6 | mercado | `XYZ` | mercado que no existe |
| 8 | instrumento | `=HYPERLINK("http://x")` | fórmula (CSV injection) |
| 10 | fecha | `2025-09-11` | fecha en formato ISO |
| 12 | fecha | `31-02-2025` | fecha imposible (31 de febrero) |
| 14 | secuencia | `9500` | secuencia no superior a 10.000 (HDU) |
| 16 | tipo_sociedad | `X` | tipo de sociedad inválido |
| 18 | valor_historico | `3078,75` | decimal con coma |
| 20 | monto_10 | `-500000` | monto negativo |
| 22 | monto_12 | `1500.125` | monto con 3 decimales |
| 24 | (toda la fila) | copia de la fila 3 | fila duplicada (misma llave que la fila 3) |

## `4_carga_ERRORES_factor_15_celdas.csv` (Por factor, 30 filas de datos, 15 errores, 15 válidas)

| Fila | Columna | Valor en el archivo | Qué se prueba |
|---|---|---|---|
| 1 | ejercicio | `2031` | ejercicio que no existe |
| 3 | mercado | `ACCI` | mercado de 4 letras |
| 5 | instrumento | `ACME<script>` | caracteres no permitidos |
| 7 | instrumento | (vacío) | instrumento vacío |
| 9 | fecha | `15/08/2025` | fecha con barras |
| 11 | secuencia | `12A45` | secuencia con letras |
| 13 | secuencia | `10000` | secuencia igual a 10.000 (HDU) |
| 15 | numero_dividendo | `uno` | dividendo con texto |
| 17 | tipo_sociedad | `@A` | fórmula en tipo de sociedad |
| 19 | valor_historico | `12345678901.50` | valor histórico con 11 enteros |
| 21 | factor_08 | `0.123456789` | factor con 9 decimales |
| 23 | factor_09 | `-0.25` | factor negativo |
| 25 | factor_10 | `0.95` | suma de factores 8-19 mayor que 1 (HDU) |
| 27 | factor_20 | `1,5` | factor con coma |
| 29 | (toda la fila) | copia de la fila 2 | fila duplicada (misma llave que la fila 2) |
