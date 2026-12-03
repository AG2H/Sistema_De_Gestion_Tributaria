"""Genera los archivos CSV de prueba del equipo en datos_demo/equipo/ (datos 100 % sintéticos).

Cada archivo con errores tiene su versión CORREGIDA (mismas filas, ya arregladas), para mostrar en la demo:
  1) se sube el archivo con errores -> la ventana de paso los muestra y el documento queda RECHAZADO (con su ID,
     usuario, fecha e informe de errores);
  2) se sube la versión corregida -> se previsualiza sin errores, se confirma y se guarda;
  3) el documento rechazado sigue en el historial y en la bitácora.

Cada error está en UNA celda y produce exactamente UN mensaje, así el conteo esperado es exacto.
Uso: python3 scripts/generar_archivos_equipo.py   (también escribe datos_demo/equipo/ERRORES_ESPERADOS.md)
"""
import os, random

RAIZ = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "datos_demo", "equipo")
COLS_BASE = ["ejercicio", "mercado", "instrumento", "fecha", "secuencia", "numero_dividendo", "tipo_sociedad", "valor_historico"]
INSTRUMENTOS = [("AC", "ACME-B01"), ("AC", "ANDES-ENERGIA"), ("AC", "PACIFICO-RETAIL"), ("CFI", "FONDO-DEUDA-C02"),
                ("CFI", "FONDO-RENTAS-INMOB"), ("FM", "FM-AHORRO-PLUS"), ("AC", "MINERA-NORTE"), ("AC", "BANCO-AUSTRAL"),
                ("CFI", "FONDO-INFRA-SUR"), ("FM", "FM-RENTA-FIJA")]


def cabecera(tipo):
    pref = "factor_" if tipo == "FACTOR" else "monto_"
    return COLS_BASE + [f"{pref}{n:02d}" for n in range(8, 38)]


def fila_monto(rnd, i, seq):
    merc, inst = INSTRUMENTOS[i % len(INSTRUMENTOS)]
    montos = ["0"] * 30
    for k in rnd.sample(range(12), rnd.randint(2, 4)):          # casilleros 8 a 19 (base de los factores)
        montos[k] = str(rnd.randint(5, 95) * 1_000_000)
    for k in rnd.sample(range(12, 30), rnd.randint(0, 2)):      # algunos casilleros 20 a 37
        montos[k] = str(rnd.randint(1, 9) * 500_000)
    fecha = f"{rnd.randint(1, 28):02d}-{rnd.randint(1, 12):02d}-2025"
    return ["2025", merc, inst, fecha, str(seq), str(rnd.randint(1, 4)), rnd.choice("AC"), f"{rnd.randint(1000, 4000)}.{rnd.randint(0, 99):02d}"] + montos


def fila_factor(rnd, i, seq):
    merc, inst = INSTRUMENTOS[i % len(INSTRUMENTOS)]
    factores = ["0"] * 30
    total = rnd.randint(50_000_000, 100_000_000)                  # suma 8-19 entre 0,5 y 1 (unidades de 1e-8)
    posiciones = rnd.sample(range(12), rnd.randint(2, 4))
    cortes = sorted(rnd.sample(range(1, total), len(posiciones) - 1))
    partes = [b - a for a, b in zip([0] + cortes, cortes + [total])]
    for k, p in zip(posiciones, partes):
        factores[k] = f"{p / 1e8:.8f}"
    fecha = f"{rnd.randint(1, 28):02d}-{rnd.randint(1, 12):02d}-2025"
    return ["2025", merc, inst, fecha, str(seq), str(rnd.randint(1, 4)), rnd.choice("AC"), f"{rnd.randint(1000, 4000)}.{rnd.randint(0, 99):02d}"] + factores


def escribir(nombre, tipo, filas):
    with open(os.path.join(RAIZ, nombre), "w", encoding="utf-8", newline="") as f:
        f.write(";".join(cabecera(tipo)) + "\r\n")
        for fl in filas:
            f.write(";".join(fl) + "\r\n")


def aplicar(filas, tipo, errores):
    """errores: lista de (nro_fila_datos (1..n), columna, valor_malo, descripción). Devuelve filas con errores."""
    cab = cabecera(tipo)
    malas = [list(f) for f in filas]
    for nro, col, valor, _ in errores:
        if col == "*duplicada*":
            malas[nro - 1] = list(malas[valor - 1])          # copia exacta de otra fila: misma llave de negocio
        else:
            malas[nro - 1][cab.index(col)] = valor
    return malas


def juego(prefijo, tipo, n, seq0, semilla, errores, nombre_err, nombre_ok):
    rnd = random.Random(semilla)
    gen = fila_factor if tipo == "FACTOR" else fila_monto
    filas = [gen(rnd, i, seq0 + i) for i in range(n)]
    escribir(nombre_ok, tipo, filas)
    if errores:
        escribir(nombre_err, tipo, aplicar(filas, tipo, errores))
    return filas


# ------------------------------------------------------------------ definiciones de errores (una celda = un mensaje)
ERR_MONTO_12 = [
    (2,  "ejercicio",       "20X5",                 "ejercicio con letras"),
    (4,  "ejercicio",       "2023",                 "ejercicio cerrado"),
    (6,  "mercado",         "XYZ",                  "mercado que no existe"),
    (8,  "instrumento",     "=HYPERLINK(\"http://x\")", "fórmula (CSV injection)"),
    (10, "fecha",           "2025-09-11",           "fecha en formato ISO"),
    (12, "fecha",           "31-02-2025",           "fecha imposible (31 de febrero)"),
    (14, "secuencia",       "9500",                 "secuencia no superior a 10.000 (HDU)"),
    (16, "tipo_sociedad",   "X",                    "tipo de sociedad inválido"),
    (18, "valor_historico", "3078,75",              "decimal con coma"),
    (20, "monto_10",        "-500000",              "monto negativo"),
    (22, "monto_12",        "1500.125",             "monto con 3 decimales"),
    (24, "*duplicada*",     3,                      "fila duplicada (misma llave que la fila 3)"),
]
ERR_FACTOR_15 = [
    (1,  "ejercicio",        "2031",                "ejercicio que no existe"),
    (3,  "mercado",          "ACCI",                "mercado de 4 letras"),
    (5,  "instrumento",      "ACME<script>",        "caracteres no permitidos"),
    (7,  "instrumento",      "",                    "instrumento vacío"),
    (9,  "fecha",            "15/08/2025",          "fecha con barras"),
    (11, "secuencia",        "12A45",               "secuencia con letras"),
    (13, "secuencia",        "10000",               "secuencia igual a 10.000 (HDU)"),
    (15, "numero_dividendo", "uno",                 "dividendo con texto"),
    (17, "tipo_sociedad",    "@A",                  "fórmula en tipo de sociedad"),
    (19, "valor_historico",  "12345678901.50",      "valor histórico con 11 enteros"),
    (21, "factor_08",        "0.123456789",         "factor con 9 decimales"),
    (23, "factor_09",        "-0.25",               "factor negativo"),
    (25, "factor_10",        "0.95",                "suma de factores 8-19 mayor que 1 (HDU)"),
    (27, "factor_20",        "1,5",                 "factor con coma"),
    (29, "*duplicada*",      2,                     "fila duplicada (misma llave que la fila 2)"),
]


def escribir_resumen(juegos):
    lineas = ["# Errores esperados en los archivos de prueba", "",
              "Generado por `scripts/generar_archivos_equipo.py`. La «fila» es la fila de datos (la cabecera no se cuenta: la fila 1 es la",
              "primera debajo de los títulos), igual que en la ventana de paso y en el informe de errores. Cada error produce exactamente un mensaje.", ""]
    for nombre, tipo, n, errores in juegos:
        lineas += [f"## `{nombre}` ({tipo}, {n} filas de datos, {len(errores)} errores, {n - len(errores)} válidas)", "",
                   "| Fila | Columna | Valor en el archivo | Qué se prueba |", "|---|---|---|---|"]
        for nro, col, valor, desc in errores:
            v = f"copia de la fila {valor}" if col == "*duplicada*" else (f"`{valor}`" if valor != "" else "(vacío)")
            lineas.append(f"| {nro} | {'(toda la fila)' if col == '*duplicada*' else col} | {v.replace('|', '¦')} | {desc} |")
        lineas.append("")
    with open(os.path.join(RAIZ, "ERRORES_ESPERADOS.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lineas))


if __name__ == "__main__":
    os.makedirs(RAIZ, exist_ok=True)
    juego("3", "MONTO", 25, 300001, 3, ERR_MONTO_12, "3_carga_ERRORES_monto_12_celdas.csv", "3_carga_CORREGIDA_monto.csv")
    juego("4", "FACTOR", 30, 400001, 4, ERR_FACTOR_15, "4_carga_ERRORES_factor_15_celdas.csv", "4_carga_CORREGIDA_factor.csv")
    juego("5", "FACTOR", 15, 500001, 5, [], None, "5_carga_CORRECTA_factor.csv")
    escribir_resumen([("3_carga_ERRORES_monto_12_celdas.csv", "Por monto", 25, ERR_MONTO_12),
                      ("4_carga_ERRORES_factor_15_celdas.csv", "Por factor", 30, ERR_FACTOR_15)])
    print("Archivos generados en", os.path.normpath(RAIZ))
