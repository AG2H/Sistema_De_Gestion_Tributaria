#!/usr/bin/env python3
"""Mide el rendimiento del API contra las metas del RNF-04 (solo biblioteca estándar).
  * Fase 1 (análisis) de un CSV de 5.000 filas, por factor y por monto:  meta ≤ 2,5 s
  * Búsqueda paginada GET /api/calificaciones:                          meta ≤ 1,5 s (p95)
Uso: python3 scripts/bench_carga.py [--reps 30] [--extra-filas 10000] [--confirmar]
  --extra-filas N : inserta N filas sintéticas de Bolsa (marca BENCH-RNF04) para medir la búsqueda con ≥ 10.000 registros y las borra al terminar.
  --confirmar     : mide además UNA confirmación (fase 2) de 5.000 filas y limpia lo creado (informativo: no hay meta).
Las mediciones salen de este equipo y de este entorno Docker local: declare siempre el entorno al informar los números."""
import os, statistics, sys, time
sys.path.insert(0, os.path.dirname(__file__))
from lib_api import *

def arg(nombre, defecto):
    return type(defecto)(sys.argv[sys.argv.index(nombre) + 1]) if nombre in sys.argv else defecto

def subir_ok(token, tipo, nombre, contenido):
    """Sube el archivo; si el límite de frecuencia por minuto (RNF-11) responde 429, espera la ventana y reintenta (no se cuenta en la medición)."""
    while True:
        t0 = time.perf_counter()
        st, r, h = subir(token, tipo, nombre, contenido)
        ms = (time.perf_counter() - t0) * 1000
        if st != 429: return st, r, ms
        print("  (429 por el límite de cargas por minuto: espero 62 s y reintento; esa solicitud no entra en las mediciones)", flush=True)
        time.sleep(62)

def resumen(nombre, ms, meta_ms):
    p95 = percentil(ms, 95)
    ok = p95 <= meta_ms
    print(f"{nombre:<58} n={len(ms):<3} mediana={statistics.median(ms):8.1f} ms  p95={p95:8.1f} ms  máx={max(ms):8.1f} ms  meta≤{meta_ms:.0f} ms → {'CUMPLE' if ok else 'NO CUMPLE'}")
    return ok

def main():
    reps = arg("--reps", 30); extra = arg("--extra-filas", 0)
    AO = token_de("analista.operaciones"); SUP = token_de("supervisor")
    sufijo = str(int(time.time()))[-6:]
    ok_all = True

    filas_f = [fila_factor(2025, ("AC", "CFI", "FM")[i % 3], f"BENCH-{sufijo}-{i}", f"{1 + i % 28:02d}-{1 + i % 12:02d}-2025", 900000 + i, [0.5, 0.3, 0.2], div=str(i), vh=str(1000 + i)) for i in range(5000)]
    filas_m = [fila_factor(2025, ("AC", "CFI", "FM")[i % 3], f"BENCH-{sufijo}-M{i}", f"{1 + i % 28:02d}-{1 + i % 12:02d}-2025", 950000 + i, [500000 + i, 300000, 200000], div=str(i)) for i in range(5000)]
    csv_f, csv_m = csv_de("FACTOR", filas_f), csv_de("MONTO", filas_m)
    print(f"Archivo por factor: {len(csv_f) / 1024:.0f} KB, 5.000 filas · por monto: {len(csv_m) / 1024:.0f} KB, 5.000 filas\n")

    for tipo, contenido in (("FACTOR", csv_f), ("MONTO", csv_m)):
        servidor, total = [], []
        ultimo = None
        for _ in range(reps):
            st, r, ms_http = subir_ok(AO, tipo, "bench.csv", contenido)
            total.append(ms_http)
            if st != 201 or r["filasConError"] != 0: print("ERROR en la carga:", st, str(r)[:200]); return 1
            servidor.append(r["tiempoMs"])
            ultimo = r["cargaId"]
            http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)   # limpia la tabla de paso entre repeticiones
            if len(total) % 50 == 0: time.sleep(1)
        ok_all &= resumen(f"Fase 1 · 5.000 filas por {tipo.lower()} · tiempo del servidor (tiempoMs)", servidor, 2500)
        ok_all &= resumen(f"Fase 1 · 5.000 filas por {tipo.lower()} · tiempo total HTTP (subida + análisis)", total, 2500)

    if extra:
        cod, out = psql(
            "INSERT INTO calificacion (ejercicio, mercado_codigo, instrumento_id, fecha_pago, descripcion, secuencia_evento, origen, via_ingreso, factor_08, factor_09, factor_10) "
            f"SELECT 2025, i.mercado_codigo, i.id, date '2025-01-01' + (g % 300)::int, 'BENCH-RNF04', 500000 + g, 'BOLSA', 'BOLSA', 0.5, 0.3, 0.2 "
            f"FROM instrumento i CROSS JOIN generate_series(1, {extra} / (SELECT count(*) FROM instrumento WHERE inscrito)) g WHERE i.inscrito", usuario="nuam_owner")
        print("\nFilas sintéticas insertadas:", out)
    st, r, _ = http("GET", "/api/calificaciones?tamano=1", token=SUP)
    print(f"\nCalificaciones visibles para el Supervisor (vista efectiva): {r['total']}")
    consultas = [("pagina 1, 50 filas, sin filtros", "?pagina=1&tamano=50"), ("pagina 3, 50 filas, ejercicio 2025 + mercado AC", "?pagina=3&tamano=50&ejercicio=2025&mercado=AC"),
                 ("origen=BOLSA, ejercicio 2025, 200 filas", "?origen=BOLSA&ejercicio=2025&tamano=200")]
    for nombre, q in consultas:
        ms = []
        for _ in range(reps):
            t0 = time.perf_counter(); st, _, _ = http("GET", "/api/calificaciones" + q, token=SUP); ms.append((time.perf_counter() - t0) * 1000)
            assert st == 200
        ok_all &= resumen(f"Búsqueda · {nombre}", ms, 1500)
    if extra: print("Limpieza:", psql("DELETE FROM calificacion WHERE descripcion = 'BENCH-RNF04'", usuario="nuam_owner")[1])

    if "--confirmar" in sys.argv:
        st, r, _ = subir_ok(AO, "FACTOR", "bench_confirmar.csv", csv_f)
        t0 = time.perf_counter(); st2, r2, _ = http("POST", f"/api/cargas/{r['cargaId']}/confirmar", token=AO, timeout=300)
        print(f"\nFase 2 · confirmar 5.000 filas nuevas (informativo, sin meta): {(time.perf_counter() - t0) * 1000:.0f} ms → {st2} {r2}")
        st, r, _ = subir_ok(AO, "FACTOR", "bench_confirmar2.csv", csv_f)
        t0 = time.perf_counter(); st3, r3, _ = http("POST", f"/api/cargas/{r['cargaId']}/confirmar", token=AO, timeout=300)
        print(f"Fase 2 · reconfirmar las mismas 5.000 llaves (upsert: solo actualiza): {(time.perf_counter() - t0) * 1000:.0f} ms → {st3} {r3}")
        print("Limpieza:", psql(f"DELETE FROM calificacion WHERE instrumento_id IN (SELECT id FROM instrumento WHERE nemotecnico LIKE 'BENCH-{sufijo}-%'); "
                                f"DELETE FROM instrumento WHERE nemotecnico LIKE 'BENCH-{sufijo}-%'", usuario="nuam_owner")[1])
    print("\nRESULTADO GLOBAL:", "CUMPLE las metas medidas" if ok_all else "NO CUMPLE alguna meta (ver arriba)")
    return 0 if ok_all else 2

if __name__ == "__main__":
    sys.exit(main())
