#!/usr/bin/env python3
"""Genera los archivos CSV de demostración en datos_demo/ (100 % sintéticos, reproducibles: semilla fija, solo biblioteca estándar).
Uso:  python3 scripts/generar_datos_demo.py            (sobrescribe los archivos de datos_demo/)
Cada archivo ilustra un caso de la carga masiva con identificación individual de documentos (ver datos_demo/README.md)."""
import os, random

DESTINO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "datos_demo")
os.makedirs(DESTINO, exist_ok=True)
rnd = random.Random(2026)

def cabecera(tipo):
    pref = "factor_" if tipo == "FACTOR" else "monto_"
    return ";".join(["ejercicio", "mercado", "instrumento", "fecha", "secuencia", "numero_dividendo", "tipo_sociedad", "valor_historico"]
                    + [pref + f"{n:02d}" for n in range(8, 38)])

def fila(ej, mercado, inst, fecha, seq, vals, div="1", soc="A", vh="1000"):
    v = [str(x) for x in vals] + ["0"] * (30 - len(vals))
    return ";".join([str(ej), mercado, inst, fecha, str(seq), div, soc, vh] + v)

def escribir(nombre, tipo, filas, cab=None):
    ruta = os.path.join(DESTINO, nombre)
    with open(ruta, "w", encoding="utf-8", newline="") as f:
        f.write((cab or cabecera(tipo)) + "\r\n" + "\r\n".join(filas) + "\r\n")
    print(f"{nombre:<42} {len(filas):>5} filas")

def factores_validos():
    """Factores 8..19 que suman exactamente 1 (con 8 decimales) y, opcionalmente, factores 20..37 pequeños."""
    k = rnd.randint(2, 5)
    cortes = sorted(rnd.sample(range(1, 100_000_000), k - 1))
    partes = [b - a for a, b in zip([0] + cortes, cortes + [100_000_000])]
    return [f"{p / 1e8:.8f}" for p in partes]

def montos_validos():
    return [rnd.randint(1, 150) * 1_000_000 for _ in range(rnd.randint(2, 5))]

MERC = ["AC", "CFI", "FM"]
def lote_factores(prefijo, n, seq0):
    return [fila(2025, MERC[i % 3], f"{prefijo}-{i + 1:03d}", f"{rnd.randint(1, 28):02d}-{rnd.randint(3, 12):02d}-2025", seq0 + i, factores_validos()) for i in range(n)]

def lote_montos(prefijo, n, seq0):
    return [fila(2025, MERC[i % 3], f"{prefijo}-{i + 1:03d}", f"{rnd.randint(1, 28):02d}-{rnd.randint(3, 12):02d}-2025", seq0 + i, montos_validos()) for i in range(n)]

# 01: carga válida de factores -> queda PREVISUALIZADO; al confirmar, CONFIRMADO con 30 insertadas.
f01 = lote_factores("DEMO-F", 30, 310001)
escribir("01_factores_validos.csv", "FACTOR", f01)
# 02: carga válida por montos (el sistema calcula los factores).
escribir("02_montos_validos.csv", "MONTO", lote_montos("DEMO-M", 20, 320001))
# 03: factores con 5 errores de distinto tipo -> RECHAZADO (todo o nada) y se descarga errores.csv.
f03 = lote_factores("DEMO-E", 20, 330001)
f03[2] = fila(2025, "AC", "DEMO-E-003", "10-06-2025", 9000, [0.5, 0.5])                    # secuencia <= 10.000 (mensaje exacto del HDU)
f03[5] = fila(2025, "AC", "DEMO-E-006", "11-06-2025", 330006, [0.6, 0.5])                  # suma 8..19 = 1,1 (mensaje exacto del HDU)
f03[8] = fila(2025, "CFI", "DEMO-E-009", "2025-06-12", 330009, [0.5, 0.5])                 # fecha en formato AAAA-MM-DD en vez de DD-MM-AAAA
f03[11] = fila(2025, "XX", "DEMO-E-012", "13-06-2025", 330012, [0.5, 0.5])                 # mercado que no existe en el catálogo
f03[14] = fila(2025, "FM", '"=HYPERLINK(""http://ejemplo.invalid"",""x"")"', "14-06-2025", 330015, [0.5, 0.5])   # inyección de fórmulas
escribir("03_factores_con_errores.csv", "FACTOR", f03)
# 04: mismas llaves que el 01, otros factores -> al confirmar el 01 y luego este, se actualizan las 30 (no se duplican) y las filas pasan a este documento.
f04 = []
for ln in f01:
    c = ln.split(";"); c[8:] = [f"{x:.8f}" for x in ([0.6, 0.4] + [0] * 28)]
    f04.append(";".join(c))
escribir("04_factores_actualizacion.csv", "FACTOR", f04)
# 05: contenido idéntico al 01 -> se registra como documento NUEVO (otro código) y el sistema avisa «mismo contenido que DOC-…».
escribir("05_factores_mismo_contenido_que_01.csv", "FACTOR", f01)
# 06: montos con errores (monto negativo, total 0, nemotécnico vacío).
m06 = lote_montos("DEMO-ME", 12, 340001)
m06[1] = fila(2025, "AC", "DEMO-ME-002", "15-06-2025", 340002, [-500000, 300000])
m06[4] = fila(2025, "FM", "DEMO-ME-005", "16-06-2025", 340005, [0, 0])
m06[7] = fila(2025, "CFI", "", "17-06-2025", 340008, [500000, 500000])
escribir("06_montos_con_errores.csv", "MONTO", m06)
# 07: 5.000 filas (límite del sistema) para demostrar el análisis en menos de 2,5 s.
escribir("07_factores_5000_filas.csv", "FACTOR", [fila(2025, MERC[i % 3], f"DEMO-G-{i + 1:04d}", "15-11-2025", 400001 + i, ["0.50000000", "0.30000000", "0.20000000"]) for i in range(5000)])
# 08: cabecera incorrecta -> rechazo inmediato SIN código (no llega a ser un documento): queda solo en la bitácora.
escribir("08_cabecera_incorrecta.csv", "FACTOR", f01[:3], cab="ejercicio;mercado;nemo;fecha")
print("Listo. Los archivos están en", os.path.abspath(DESTINO))
