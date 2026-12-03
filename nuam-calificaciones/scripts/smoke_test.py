#!/usr/bin/env python3
"""Prueba de humo y de seguridad del API (solo biblioteca estándar). Requiere `docker compose up -d db api`.
Uso:  python3 scripts/smoke_test.py [--sin-limite-login] [--solo-documentos]
Cubre los casos PF-01.x y PS-01.x del plan de pruebas del Informe 2, comprobaciones adicionales de la matriz de permisos y los casos PC-01…PC-08
(identificación individual de documentos: código DOC-AAAA-NNNNNN). --solo-documentos ejecuta únicamente los login y los PC-xx."""
import base64, hashlib, hmac, json, os, re, sys, time, struct, datetime
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(__file__))
from lib_api import *

RES = []
def chk(id_, desc, ok, detalle=""):
    RES.append((id_, desc, bool(ok), detalle))
    print(f"{'PASS' if ok else 'FAIL'}  {id_:<10} {desc}" + (f"   [{detalle}]" if (detalle and not ok) else ""))

def b64(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def jwt_forjado(clave, exp_delta=3600, alg="HS256", user="supervisor", rol="SUPERVISOR", sub="3"):
    ahora = int(time.time())
    h = {"alg": alg, "typ": "JWT"}
    p = {"sub": sub, "unique_name": user, "cid": "1", "mfa": "ok", "role": rol, "iss": "nuam-calificaciones", "aud": "nuam-calificaciones-web",
         "nbf": ahora - 7200, "iat": ahora - 7200, "exp": ahora + exp_delta}
    si = b64(json.dumps(h).encode()) + "." + b64(json.dumps(p).encode())
    firma = b"" if alg == "none" else hmac.new(clave, si.encode(), hashlib.sha256).digest()
    return si + "." + b64(firma)

def totp(secreto_b32, t=None):
    clave = base64.b32decode(secreto_b32 + "=" * (-len(secreto_b32) % 8))
    paso = int((t or time.time()) // 30)
    mac = hmac.new(clave, struct.pack(">Q", paso), hashlib.sha1).digest()
    o = mac[-1] & 0x0F
    return f"{(struct.unpack('>I', mac[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"

def lista(tok, q=""):
    st, r, _ = http("GET", "/api/calificaciones" + q, token=tok)
    return st, r

# ---------------------------------------------------------------- PC-01…PC-08: identificación individual de documentos
def num(codigo): return int(codigo[-6:])

def pc_documentos(T, sufijo):
    AT, AO, SUP, AUD, ADM, SB = (T[k] for k in ["analista.tributario", "analista.operaciones", "supervisor", "auditor", "admin", "supervisor.b"])
    anio = datetime.datetime.now(datetime.timezone.utc).year
    def filas_n(pref, n, seq0, vals=(0.5, 0.3, 0.2)):
        return [fila_factor(2025, "AC", f"{pref}-{sufijo}-{i}", "15-11-2025", seq0 + i, list(vals)) for i in range(n)]
    def up(tok, nombre, filas, tipo="FACTOR"): return subir(tok, tipo, nombre, csv_de(tipo, filas))
    def cod(r): return r.get("codigoDocumento", "") if isinstance(r, dict) else ""

    # PC-01 formato del código
    st, r, _ = up(AO, "pc01.csv", filas_n("PC01", 2, 910000))
    c1 = cod(r)
    chk("PC-01a", "el documento recibe un código con formato DOC-AAAA-NNNNNN (año UTC + 6 dígitos)", st == 201 and re.fullmatch(r"DOC-\d{4}-\d{6}", c1) and c1[4:8] == str(anio), str(r)[:150])
    st, r2, _ = http("GET", f"/api/cargas/por-codigo/{c1}", token=AO)
    chk("PC-01b", "GET /api/cargas/por-codigo/{codigo} devuelve el mismo documento (id y código)", st == 200 and r2["codigoDocumento"] == c1 and r2["id"] == r["cargaId"], str(r2)[:150])
    st, _, _ = http("GET", "/api/cargas/por-codigo/DOC-1", token=AO)
    chk("PC-01c", "un código mal formado se rechaza con 422 (no consulta la base)", st == 422)
    st, _, _ = http("GET", "/api/cargas/por-codigo/DOC-2099-999999", token=AO)
    chk("PC-01d", "un código inexistente → 404", st == 404)
    _, out = psql("INSERT INTO carga_lote (usuario_id, tipo, nombre_original, tamano_bytes, sha256, estado, codigo_documento) "
                  "VALUES ((SELECT min(id) FROM usuario), 'FACTORES', 'x', 1, repeat('a', 64), 'RECHAZADO', 'DOC-1')")
    chk("PC-01e", "la propia base rechaza un código con mal formato (CHECK ck_carga_codigo)", "ck_carga_codigo" in out, out[:140])
    _, out = psql(f"INSERT INTO carga_lote (usuario_id, tipo, nombre_original, tamano_bytes, sha256, estado, codigo_documento) "
                  f"VALUES ((SELECT min(id) FROM usuario), 'FACTORES', 'x', 1, repeat('a', 64), 'RECHAZADO', '{c1}')")
    chk("PC-01f", "la base rechaza un código repetido (UNIQUE uq_carga_codigo)", "uq_carga_codigo" in out, out[:140])
    http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)

    # PC-02 unicidad bajo 100 cargas simultáneas (50 por usuario: respeta el límite de 60 cargas por minuto y por usuario)
    def una(i):
        tok = SUP if i % 2 == 0 else SB
        return up(tok, f"pc02-{sufijo}-{i}.csv", filas_n(f"PC02N{i}", 1, 920000 + i))
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=100) as ex: resp = list(ex.map(una, range(100)))
    seg = time.time() - t0
    codigos = [cod(x[1]) for x in resp]
    chk("PC-02a", f"100 cargas simultáneas ({seg:.1f} s): todas aceptadas (201)", all(x[0] == 201 for x in resp), str(sorted({x[0] for x in resp})))
    chk("PC-02b", "100 códigos DOC-… distintos, sin duplicados", len(set(codigos)) == 100 and all(re.fullmatch(r"DOC-\d{4}-\d{6}", c) for c in codigos), f"{len(set(codigos))} distintos")
    _, n = psql(f"SELECT count(*) || '/' || count(DISTINCT codigo_documento) FROM carga_lote WHERE nombre_original LIKE 'pc02-{sufijo}-%'")
    chk("PC-02c", "en la base: 100 filas y 100 códigos distintos para esas cargas", n.strip() == "100/100", n)
    with ThreadPoolExecutor(max_workers=20) as ex:
        list(ex.map(lambda ix: http("DELETE", f"/api/cargas/{ix[1][1]['cargaId']}", token=SUP if ix[0] % 2 == 0 else SB) if ix[1][0] == 201 else None, enumerate(resp)))

    # PC-03 un código cancelado o rechazado no se reutiliza
    st, ra, _ = up(AO, "pc03a.csv", filas_n("PC03A", 2, 930000))
    http("DELETE", f"/api/cargas/{ra['cargaId']}", token=AO)
    st, rb, _ = up(AO, "pc03b.csv", filas_n("PC03B", 2, 930010))
    st, rc, _ = up(AO, "pc03c.csv", filas_n("PC03C", 1, 9000) + filas_n("PC03C2", 1, 930020))   # secuencia 9000 → RECHAZADO (consume código)
    st, rd, _ = up(AO, "pc03d.csv", filas_n("PC03D", 1, 930030))
    nums = [num(cod(x)) for x in (ra, rb, rc, rd)]
    chk("PC-03a", "tras cancelar DOC-…A, el siguiente documento recibe un número MAYOR (el código cancelado no se reutiliza)", nums[1] > nums[0] and cod(ra) != cod(rb), str(nums))
    st, g, _ = http("GET", f"/api/cargas/por-codigo/{cod(ra)}", token=AO)
    chk("PC-03b", "el documento cancelado sigue consultable por su código, con estado CANCELADO", st == 200 and g["estado"] == "CANCELADO")
    chk("PC-03c", "un documento RECHAZADO también consume su código y los números siguen creciendo", rc.get("estado") == "RECHAZADO" and nums[2] > nums[1] and nums[3] > nums[2], str(nums))
    for x in (rb, rd): http("DELETE", f"/api/cargas/{x['cargaId']}", token=AO)

    # PC-04 inmutabilidad
    _, o1 = psql(f"UPDATE carga_lote SET codigo_documento = 'DOC-2099-000001' WHERE codigo_documento = '{cod(rb)}'")
    chk("PC-04a", "rol de la aplicación: UPDATE del código de un documento → rechazado por el trigger (inmutable)", "inmutable" in o1, o1[:140])
    _, o2 = psql(f"UPDATE carga_lote SET codigo_documento = 'DOC-2099-000001' WHERE codigo_documento = '{cod(rb)}'", usuario="nuam_owner")
    chk("PC-04b", "ni el dueño de la base puede cambiar el código (trigger)", "inmutable" in o2, o2[:140])
    _, o3 = psql(f"DELETE FROM carga_lote WHERE codigo_documento = '{cod(rb)}'")
    chk("PC-04c", "rol de la aplicación: DELETE de un documento → permiso denegado", "permission denied" in o3, o3[:140])
    _, o4 = psql(f"DELETE FROM carga_lote WHERE codigo_documento = '{cod(rb)}'", usuario="nuam_owner")
    chk("PC-04d", "ni el dueño puede eliminar un documento (trigger «no se eliminan»)", "no se eliminan" in o4, o4[:140])
    _, o5 = psql("TRUNCATE carga_lote CASCADE", usuario="nuam_owner")
    chk("PC-04e", "ni el dueño puede vaciar la tabla de documentos (TRUNCATE bloqueado)", "no se eliminan" in o5, o5[:140])
    _, o6 = psql(f"UPDATE carga_lote SET estado = 'CANCELADO' WHERE codigo_documento = '{cod(rb)}'")
    _, o7 = psql(f"SELECT estado || '|' || codigo_documento FROM carga_lote WHERE codigo_documento = '{cod(rb)}'")
    chk("PC-04f", "en cambio el estado sí puede evolucionar (la aplicación actualiza el estado) y el código no cambia", o7.strip() == f"CANCELADO|{cod(rb)}", f"{o6} {o7}")
    st, _, _ = http("PATCH", f"/api/cargas/{rb['cargaId']}", {"codigoDocumento": "DOC-2099-000001"}, token=AO)
    chk("PC-04g", "la API no ofrece ninguna operación para modificar el código (PATCH → 404/405)", st in (404, 405), str(st))

    # PC-05 trazabilidad: 3 filas nuevas + 2 actualizadas → lote_id y bitácora
    k = [fila_factor(2025, "AC", f"PC05K-{sufijo}-{i}", "15-11-2025", 940000 + i, [0.5, 0.3, 0.2]) for i in range(2)]
    st, d1, _ = up(AO, "pc05_doc1.csv", k); st, c, _ = http("POST", f"/api/cargas/{d1['cargaId']}/confirmar", token=AO)
    nuevas = [fila_factor(2025, "AC", f"PC05N-{sufijo}-{i}", "15-11-2025", 940100 + i, [0.4, 0.4, 0.2]) for i in range(3)]
    k2 = [x.replace(";0.5;0.3;0.2;", ";0.7;0.2;0.1;", 1) for x in k]
    st, d2, _ = up(AO, "pc05_doc2.csv", k2 + nuevas); st, c2, _ = http("POST", f"/api/cargas/{d2['cargaId']}/confirmar", token=AO)
    chk("PC-05a", "documento 1: 2 insertadas; documento 2: 3 insertadas + 2 actualizadas", c == {"insertadas": 2, "actualizadas": 0, "rechazadas": 0} and c2 == {"insertadas": 3, "actualizadas": 2, "rechazadas": 0}, f"{c} {c2}")
    st, lst, _ = http("GET", f"/api/calificaciones?documento={cod(d2)}&tamano=50", token=SUP)
    items = lst["items"] if st == 200 else []
    chk("PC-05b", "calificaciones ?documento=DOC-2: 5 filas, todas con loteId y codigoDocumento del documento 2", len(items) == 5 and all(i["codigoDocumento"] == cod(d2) and i["loteId"] == d2["cargaId"] for i in items), str(lst)[:150])
    st, lst1, _ = http("GET", f"/api/calificaciones?documento={cod(d1)}&tamano=50", token=SUP)
    chk("PC-05c", "las 2 filas que el documento 2 actualizó ya no figuran bajo el documento 1 (último documento que las escribió)", st == 200 and lst1["total"] == 0, str(lst1)[:120])
    _, nl = psql(f"SELECT count(*) FROM calificacion WHERE lote_id = '{d2['cargaId']}'")
    chk("PC-05d", "en la base: 5 calificaciones con lote_id = documento 2", nl.strip() == "5", nl)
    st, bl, _ = http("GET", f"/api/bitacora?documento={cod(d2)}&tamano=20", token=AUD)
    ev = next((e for e in bl["items"] if e["accion"] == "CARGA_CONFIRMADA"), {}) if st == 200 else {}
    dsp = ev.get("despues") or {}
    chk("PC-05e", "bitácora ?documento=: el evento CARGA_CONFIRMADA trae codigoDocumento, 3 insertadas / 2 actualizadas y los ids de las 5 calificaciones",
        ev.get("codigoDocumento") == cod(d2) and dsp.get("insertadas") == 3 and dsp.get("actualizadas") == 2 and len(dsp.get("calificacionesInsertadas", [])) == 3
        and len(dsp.get("calificacionesActualizadas", [])) == 2 and sorted(dsp.get("calificacionesInsertadas", []) + dsp.get("calificacionesActualizadas", [])) == sorted(i["id"] for i in items), str(ev)[:200])
    chk("PC-05f", "el evento registra los documentos reemplazados («antes»): el documento 1", (ev.get("antes") or {}).get("documentosReemplazados") == [cod(d1)], str(ev.get("antes")))
    chk("PC-05g", "todos los eventos de ese documento llevan usuario, IP y hora UTC", st == 200 and bl["total"] >= 2 and all(e["usuario"] and e["ip"] and e["ocurridoEn"].endswith("Z") for e in bl["items"]))
    editable = next((i for i in items if i["instrumento"].startswith("PC05N-")), None)
    if editable:
        st, rr, _ = http("PUT", f"/api/calificaciones/{editable['id']}", {"modo": "FACTORES", "factores": ["0.5", "0.5"] + ["0"] * 28, "descripcion": "Ajuste manual"}, token=AT)
        chk("PC-05h", "una edición manual desvincula la fila del documento (loteId = null) y el cambio queda en la bitácora", st == 200 and rr.get("loteId") is None and rr.get("codigoDocumento") is None, str(rr)[:150])
        st, ba, _ = http("GET", "/api/bitacora?accion=MODIFICAR&entidad=calificacion&tamano=3", token=AUD)
        chk("PC-05i", "…y el «antes» de la bitácora conserva el lote_id con el que venía la fila", st == 200 and any(str(d2["cargaId"]) in json.dumps(e.get("antes")) for e in ba["items"]), str(ba)[:120])

    # CONF: conteos anunciados antes de confirmar (filasAInsertar / filasAActualizar) = conteos reales al confirmar
    ka = [fila_factor(2025, "AC", f"CONF-{sufijo}-{i}", "15-11-2025", 945000 + i, [0.5, 0.5]) for i in range(3)]
    st, da, _ = up(AO, "conf_a.csv", ka)
    chk("CONF-1", "archivo solo con filas nuevas: filasAInsertar = 3 y filasAActualizar = 0 (nada se escribe al analizar)", st == 201 and da["filasAInsertar"] == 3 and da["filasAActualizar"] == 0, str(da)[:140])
    _, nprev = psql(f"SELECT count(*) FROM calificacion c JOIN instrumento i ON i.id = c.instrumento_id WHERE i.nemotecnico LIKE 'CONF-{sufijo}-%'")
    chk("CONF-1b", "analizar no escribió ninguna calificación", nprev.strip() == "0", nprev)
    st, ca, _ = http("POST", f"/api/cargas/{da['cargaId']}/confirmar", token=AO)
    chk("CONF-2", "al confirmar: 3 insertadas, 0 actualizadas (coincide con lo anunciado)", ca == {"insertadas": 3, "actualizadas": 0, "rechazadas": 0}, str(ca))
    mix = [x.replace(";0.5;0.5;", ";0.9;0.1;", 1) for x in ka] + [fila_factor(2025, "AC", f"CONFN-{sufijo}-{i}", "15-11-2025", 945100 + i, [0.5, 0.5]) for i in range(4)]
    st, db_, _ = up(AO, "conf_mixto.csv", mix)
    chk("CONF-3", "archivo mixto (3 filas que coinciden con una carga ya confirmada + 4 nuevas): anuncia 4 a insertar y 3 a actualizar",
        st == 201 and db_["estado"] == "PREVISUALIZADO" and db_["filasValidas"] == 7 and db_["filasAInsertar"] == 4 and db_["filasAActualizar"] == 3, str(db_)[:160])
    st, g1, _ = http("GET", f"/api/cargas/{db_['cargaId']}", token=AO)
    st2, g2, _ = http("GET", f"/api/cargas/por-codigo/{cod(db_)}", token=AO)
    st3, gh, _ = http("GET", "/api/cargas?estado=PREVISUALIZADO&tamano=100", token=AO)
    ih = next((i for i in gh["items"] if i["id"] == db_["cargaId"]), {}) if st3 == 200 else {}
    chk("CONF-4", "GET /api/cargas/{id}, por-codigo y el historial devuelven los mismos 4 / 3",
        st == 200 and (g1["filasAInsertar"], g1["filasAActualizar"]) == (4, 3) and st2 == 200 and (g2["filasAInsertar"], g2["filasAActualizar"]) == (4, 3) and (ih.get("filasAInsertar"), ih.get("filasAActualizar")) == (4, 3), f"{g1} {ih}")
    st, cb, _ = http("POST", f"/api/cargas/{db_['cargaId']}/confirmar", token=AO)
    chk("CONF-5", "al confirmar el mixto los conteos reales (4 insertadas, 3 actualizadas) coinciden con los anunciados",
        cb == {"insertadas": db_["filasAInsertar"], "actualizadas": db_["filasAActualizar"], "rechazadas": 0} and cb["insertadas"] == 4, str(cb))
    st, g3, _ = http("GET", f"/api/cargas/{db_['cargaId']}", token=AO)
    chk("CONF-6", "ya CONFIRMADO, el detalle informa lo realmente aplicado (4 / 3)", g3["estado"] == "CONFIRMADO" and (g3["filasAInsertar"], g3["filasAActualizar"]) == (4, 3) and (g3["filasInsertadas"], g3["filasActualizadas"]) == (4, 3), str(g3)[:160])
    st, dr, _ = up(AO, "conf_otra_vez.csv", mix)
    chk("CONF-7", "el mismo archivo otra vez: ahora las 7 filas coinciden → 0 a insertar y 7 a actualizar", st == 201 and (dr["filasAInsertar"], dr["filasAActualizar"]) == (0, 7), str(dr)[:140])
    http("DELETE", f"/api/cargas/{dr['cargaId']}", token=AO)
    st, dx, _ = up(AO, "conf_rechazado.csv", mix[:2] + [fila_factor(2025, "AC", f"CONFX-{sufijo}", "15-11-2025", 9000, [0.5])])
    st2, gx, _ = http("GET", f"/api/cargas/{dx['cargaId']}", token=AO)
    chk("CONF-8", "documento RECHAZADO: 0 a insertar y 0 a actualizar (en el análisis y en el detalle)", dx["estado"] == "RECHAZADO" and (dx["filasAInsertar"], dx["filasAActualizar"]) == (0, 0) and (gx["filasAInsertar"], gx["filasAActualizar"]) == (0, 0), str(dx)[:160])
    st, dm, _ = up(AO, "conf_montos.csv", [fila_factor(2025, "FM", f"CONFM-{sufijo}-{i}", "15-11-2025", 945200 + i, [500000, 500000]) for i in range(2)], tipo="MONTO")
    chk("CONF-9", "la carga por MONTO también anuncia 2 a insertar y 0 a actualizar", st == 201 and (dm["filasAInsertar"], dm["filasAActualizar"]) == (2, 0), str(dm)[:140])
    http("DELETE", f"/api/cargas/{dm['cargaId']}", token=AO)

    # PC-06 mismo contenido dos veces → dos códigos + advertencia
    cont = csv_de("FACTOR", filas_n("PC06", 3, 950000))
    st, a, _ = subir(AO, "FACTOR", "pc06.csv", cont); st, b, _ = subir(AO, "FACTOR", "pc06_copia.csv", cont)
    chk("PC-06a", "el mismo contenido cargado dos veces: dos documentos con códigos distintos y mismo SHA-256", cod(a) != cod(b) and a["sha256"] == b["sha256"] and a["estado"] == b["estado"] == "PREVISUALIZADO", f"{cod(a)} {cod(b)}")
    chk("PC-06b", "la primera carga no trae advertencia; la segunda trae contenidoRepetidoDe = código de la primera y un mensaje «mismo contenido que DOC-…»",
        not a.get("contenidoRepetidoDe") and (b.get("contenidoRepetidoDe") or {}).get("codigoDocumento") == cod(a) and cod(a) in (b.get("advertencia") or "") and "mismo contenido" in (b.get("advertencia") or ""), str(b.get("contenidoRepetidoDe")))
    st, h, _ = http("GET", f"/api/cargas/por-codigo/{cod(b)}", token=AO)
    chk("PC-06c", "el detalle y el historial también informan contenidoRepetidoDe", st == 200 and h["contenidoRepetidoDe"]["codigoDocumento"] == cod(a))
    for x in (a, b): http("DELETE", f"/api/cargas/{x['cargaId']}", token=AO)

    # Estados: RECHAZADO inmediato, informe de errores, historial por estado
    malo = filas_n("PC07", 4, 960000)
    malo[1] = fila_factor(2025, "AC", f"PC07M-{sufijo}", "15-11-2025", 9000, [0.5])
    malo[2] = fila_factor(2025, "AC", f"PC07S-{sufijo}", "15-11-2025", 960002, [0.7, 0.4])
    st, e, _ = up(AO, "pc07_errores.csv", malo)
    chk("EST-1", "una sola fila con error → el documento queda RECHAZADO de inmediato, con código y 2 errores", st == 201 and e["estado"] == "RECHAZADO" and e["filasConError"] == 2 and cod(e), str(e)[:150])
    st, v, _ = http("GET", f"/api/cargas/{e['cargaId']}/previsualizacion?tamano=10", token=AO)
    chk("EST-2", "la previsualización de un RECHAZADO sigue consultable (filas OK y ERROR)", st == 200 and v["total"] == 4 and sum(1 for f in v["items"] if f["estado"] == "ERROR") == 2, str(v)[:120])
    st, csvt, h = http("GET", f"/api/cargas/{e['cargaId']}/errores.csv", token=AO)
    lineas = csvt.strip().splitlines() if st == 200 and isinstance(csvt, str) else []
    chk("EST-3", "errores.csv: text/csv con cabecera «codigo_documento;fila;campo;mensaje» y una línea por error",
        st == 200 and "text/csv" in h.get("Content-Type", "") and lineas and lineas[0].lstrip("﻿") == "codigo_documento;fila;campo;mensaje" and len(lineas) == 3, str(lineas)[:200])
    chk("EST-4", "errores.csv trae el código del documento, la fila, el campo y los mensajes exactos del HDU",
        any(l.startswith(f"{cod(e)};2;secuencia;Error: Secuencia de evento debe ser superior a 10.000") for l in lineas) and any(f"{cod(e)};3;factor_08..factor_19;Error: La suma de factores 8 al 19 no puede superar 1.00000000" in l for l in lineas), str(lineas)[:300])
    st, c3, _ = http("GET", f"/api/cargas/por-codigo/{cod(e)}/errores.csv", token=AO)
    chk("EST-5", "el informe también se obtiene por código", st == 200 and isinstance(c3, str) and cod(e) in c3)
    st, cf, _ = http("POST", f"/api/cargas/{e['cargaId']}/confirmar", token=AO)
    chk("EST-6", "confirmar un RECHAZADO → 422 y el mensaje cita el código", st == 422 and cod(e) in json.dumps(cf), str(cf)[:150])
    st, hr, _ = http("GET", "/api/cargas?estado=RECHAZADO&tamano=100", token=AO)
    chk("EST-7", "historial ?estado=RECHAZADO: solo rechazados, e incluye este documento y el sembrado", st == 200 and hr["total"] >= 2 and all(i["estado"] == "RECHAZADO" for i in hr["items"]) and any(i["codigoDocumento"] == cod(e) for i in hr["items"]), str(hr)[:150])
    st, hc, _ = http("GET", "/api/cargas?estado=CONFIRMADO&tamano=100", token=AO)
    st2, hf, _ = http("GET", "/api/cargas?estado=FALLIDO&tamano=100", token=AO)
    chk("EST-8", "historial ?estado=CONFIRMADO / FALLIDO: existen documentos sembrados; ítem con codigoDocumento, fechaUtc, usuario y filas",
        st == 200 and hc["total"] >= 2 and st2 == 200 and hf["total"] >= 1 and all(k in hc["items"][0] for k in ["codigoDocumento", "fechaUtc", "usuario", "filasTotal", "estado", "sha256"]), str(hc)[:150])
    cod_f = hf["items"][0]["codigoDocumento"]
    st, cfa, _ = http("GET", f"/api/cargas/por-codigo/{cod_f}/errores.csv", token=AO)
    lin_f = (cfa or "").lstrip("\ufeff").strip().splitlines() if isinstance(cfa, str) else []
    chk("EST-8b", "informe de errores de un FALLIDO: no solo la cabecera; explica el fallo de la confirmación (fila 0, campo confirmacion, código SQL) y que no se aplicó ninguna fila",
        st == 200 and len(lin_f) >= 3 and lin_f[0] == "codigo_documento;fila;campo;mensaje" and all(l.startswith(f"{cod_f};0;confirmacion;") for l in lin_f[1:]) and "código SQL" in lin_f[1] and "Ninguna de las" in lin_f[2], str(lin_f)[:300])
    st, _, _ = http("GET", "/api/cargas?estado=INVENTADO", token=AO)
    chk("EST-9", "?estado= con un valor inválido → 422", st == 422)
    st, hall, _ = http("GET", "/api/cargas?tamano=100", token=AO)
    chk("EST-10", "los estados posibles son solo PREVISUALIZADO, CONFIRMADO, CANCELADO, RECHAZADO y FALLIDO", st == 200 and {i["estado"] for i in hall["items"]} <= {"PREVISUALIZADO", "CONFIRMADO", "CANCELADO", "RECHAZADO", "FALLIDO"})
    st, sb_h, _ = http("GET", "/api/cargas?tamano=100", token=SB)
    chk("EST-11", "aislamiento: la Corredora B no ve los documentos de la A (ni por código: 404)",
        st == 200 and all(i["codigoDocumento"] != cod(e) for i in sb_h["items"]) and http("GET", f"/api/cargas/por-codigo/{cod(e)}", token=SB)[0] == 404)
    _, n_ini = psql("SELECT last_value FROM seq_documento_carga")
    subir(AO, "FACTOR", f"pc12-{sufijo}.txt", csv_de("FACTOR", filas_n("PC12", 1, 970000)), "text/plain")
    _, n_fin = psql("SELECT last_value FROM seq_documento_carga")
    chk("EST-12a", "un archivo rechazado antes de registrarse (extensión .txt) NO consume código de la secuencia", n_ini == n_fin, f"{n_ini} {n_fin}")
    st, bl2, _ = http("GET", "/api/bitacora?accion=CARGA_RECHAZADA&tamano=100", token=AUD)
    sin = [x for x in bl2["items"] if (x.get("despues") or {}).get("sinCodigo")] if st == 200 else []
    con = [x for x in bl2["items"] if x.get("codigoDocumento") == cod(e)] if st == 200 else []
    chk("EST-12", "bitácora: el rechazo previo al registro (p. ej. .txt) queda SIN código; el rechazo por filas queda CON el código del documento", len(sin) >= 1 and len(con) == 1, f"{len(sin)} {len(con)}")

    # PC-08 prevalencia local: una carga que pisa un dato de Bolsa deja el dato de Bolsa intacto y la fila local ligada al documento
    st, vis, _ = http("GET", "/api/calificaciones?ejercicio=2025&origen=BOLSA&tamano=1", token=SUP)
    b0 = vis["items"][0]
    fb = fila_factor(b0["ejercicio"], b0["mercado"], b0["instrumento"], "-".join(reversed(b0["fechaPago"].split("-"))), b0["secuenciaEvento"], [0.5, 0.5])
    st, p, _ = subir(SUP, "FACTOR", "pc08.csv", csv_de("FACTOR", [fb])); st, cp, _ = http("POST", f"/api/cargas/{p['cargaId']}/confirmar", token=SUP)
    st, loc, _ = http("GET", f"/api/calificaciones?documento={cod(p)}", token=SUP)
    st, bol, _ = http("GET", f"/api/calificaciones/{b0['id']}", token=SUP)
    chk("PC-08a", "el Supervisor pisa un dato de Bolsa por CSV: queda 1 fila local (CORREDOR) ligada al documento; la de Bolsa queda intacta y sin lote",
        cp == {"insertadas": 1, "actualizadas": 0, "rechazadas": 0} and loc["total"] == 1 and loc["items"][0]["origen"] == "CORREDOR" and loc["items"][0]["codigoDocumento"] == cod(p)
        and bol["origen"] == "BOLSA" and bol["loteId"] is None and bol["factores"] == b0["factores"], f"{cp} {loc} ")
    st, vis2, _ = http("GET", f"/api/calificaciones?ejercicio=2025&mercado={b0['mercado']}&tamano=200", token=SUP)
    efect = [i for i in vis2["items"] if (i["instrumento"], i["fechaPago"], i["secuenciaEvento"]) == (b0["instrumento"], b0["fechaPago"], b0["secuenciaEvento"])]
    chk("PC-08b", "la vista efectiva muestra la fila local (prevalece sobre Bolsa) con su código de documento", len(efect) == 1 and efect[0]["origen"] == "CORREDOR" and efect[0]["codigoDocumento"] == cod(p), str(efect)[:150])
    if loc["total"] == 1: http("DELETE", f"/api/calificaciones/{loc['items'][0]['id']}", token=SUP)   # restablece el dato demo

    # PC-07 matriz de permisos de los endpoints nuevos
    toks = {"AT": AT, "AO": AO, "SUP": SUP, "AUD": AUD, "ADM": ADM}
    mat = [
        ("PC-07.1", "GET /api/cargas/por-codigo/{c}", "GET", f"/api/cargas/por-codigo/{cod(e)}", {"AT": 403, "AO": 200, "SUP": 200, "AUD": 403, "ADM": 403}),
        ("PC-07.2", "GET /api/cargas/{id}/errores.csv", "GET", f"/api/cargas/{e['cargaId']}/errores.csv", {"AT": 403, "AO": 200, "SUP": 200, "AUD": 403, "ADM": 403}),
        ("PC-07.3", "GET /api/cargas?estado=RECHAZADO", "GET", "/api/cargas?estado=RECHAZADO", {"AT": 403, "AO": 200, "SUP": 200, "AUD": 403, "ADM": 403}),
        ("PC-07.4", "GET /api/bitacora?documento=", "GET", f"/api/bitacora?documento={cod(e)}", {"AT": 403, "AO": 403, "SUP": 403, "AUD": 200, "ADM": 403}),
        ("PC-07.5", "GET /api/calificaciones?documento=", "GET", f"/api/calificaciones?documento={cod(e)}", {"AT": 200, "AO": 200, "SUP": 200, "AUD": 200, "ADM": 403}),
        ("PC-07.6", "POST /api/cargas/{id}/confirmar (RECHAZADO)", "POST", f"/api/cargas/{e['cargaId']}/confirmar", {"AT": 403, "AUD": 403, "ADM": 403}),
    ]
    for id_, desc, m, ruta, esperados in mat:
        malos = [f"{r_}={http(m, ruta, None, token=toks[r_])[0]}≠{x}" for r_, x in esperados.items() if http(m, ruta, None, token=toks[r_])[0] != x]
        chk(id_, f"{desc}: {', '.join(f'{r_}→{x}' for r_, x in esperados.items())}", not malos, " ".join(malos))
    st, _, _ = http("GET", "/api/calificaciones?documento=xx", token=SUP)
    chk("PC-07.7", "?documento= con formato inválido → 422", st == 422)
    st, _, _ = http("GET", "/api/bitacora?documento=xx", token=AUD)
    chk("PC-07.8", "bitácora ?documento= con formato inválido → 422", st == 422)


def main():
    sin_limite = "--sin-limite-login" in sys.argv
    sufijo = str(int(time.time()))[-7:]
    env = {}
    ruta_env = os.path.join(os.path.dirname(__file__), "..", ".env")
    for ln in open(ruta_env, encoding="utf-8"):
        if "=" in ln and not ln.startswith("#"): k, v = ln.rstrip("\n").split("=", 1); env[k] = v
    clave_jwt = env["JWT_KEY"].encode()

    # ------------------------------------------------------------ salud y autenticación
    st, r, h = http("GET", "/health")
    chk("SALUD", "GET /health → 200 {status: ok}", st == 200 and r == {"status": "ok"})
    chk("CABECERAS", "Cabeceras de seguridad presentes (nosniff, X-Frame-Options, CSP, Referrer-Policy, correlación)",
        all(k in {x.lower(): 1 for x in h} for k in ["x-content-type-options", "x-frame-options", "content-security-policy", "referrer-policy", "x-correlation-id"]))
    T = {}
    for u in ["analista.tributario", "analista.operaciones", "supervisor", "auditor", "admin", "analista.b", "supervisor.b"]:
        st, r, _ = login(u)
        ok = st == 200 and r and r.get("token") and r["usuario"]["username"] == u
        chk("LOGIN", f"login {u} (rol {r['usuario']['rol'] if ok else '?'})", ok, f"{st}")
        if ok: T[u] = r["token"]
    AT, AO, SUP, AUD, ADM, TB, SB = (T[k] for k in ["analista.tributario", "analista.operaciones", "supervisor", "auditor", "admin", "analista.b", "supervisor.b"])
    st, r, _ = login("supervisor", "incorrecta")
    chk("LOGIN-401", "contraseña incorrecta → 401 con mensaje genérico", st == 401 and "incorrectos" in json.dumps(r))
    if "--solo-documentos" in sys.argv:
        pc_documentos(T, sufijo)
        return resumen()
    resp = [login("no.existe." + sufijo, "x", reintentar=False) for _ in range(7)]   # usuario distinto en cada corrida: el bloqueo dura 15 min
    estados = [x[0] for x in resp]
    chk("LOGIN-429", "límite de intentos por usuario: 5 fallos (401) y luego 429 «Demasiados intentos»",
        estados[:5] == [401] * 5 and all(x[0] == 429 and x[1].get("title") == "Demasiados intentos" for x in resp[5:]), str(estados))

    # ------------------------------------------------------------ PS-01.1 / 01.2: sesión
    st, r, _ = http("GET", "/api/calificaciones")
    chk("PS-01.1", "sin sesión: lista de calificaciones → 401, sin datos", st == 401 and "items" not in json.dumps(r))
    partes = SUP.split("."); alterado = partes[0] + "." + b64(json.dumps({"sub": "3", "role": "ADMIN", "mfa": "ok"}).encode()) + "." + partes[2]
    st, _, _ = http("GET", "/api/calificaciones", token=alterado)
    chk("PS-01.2a", "token con payload alterado (firma original) → 401", st == 401)
    st, _, _ = http("GET", "/api/calificaciones", token=jwt_forjado(clave_jwt, exp_delta=-60))
    chk("PS-01.2b", "token firmado correctamente pero vencido → 401", st == 401)
    st, _, _ = http("GET", "/api/calificaciones", token=jwt_forjado(b"otra-clave-que-no-es-la-del-servidor-0123456789"))
    chk("PS-01.2c", "token firmado con otra clave → 401", st == 401)
    st, _, _ = http("GET", "/api/calificaciones", token=jwt_forjado(clave_jwt, alg="none"))
    chk("PS-01.2d", "token con alg=none → 401", st == 401)
    st, _, _ = http("GET", "/api/calificaciones", token=jwt_forjado(clave_jwt))
    chk("CONTROL", "(control) token forjado con la clave real y vigente sí es aceptado: la clave nunca debe filtrarse", st == 200)
    st, r, _ = http("GET", "/api/bitacora?accion=TOKEN_INVALIDO&tamano=5", token=AUD)
    chk("PS-01.2e", "los tokens inválidos/vencidos quedan en la bitácora (TOKEN_INVALIDO)", st == 200 and r["total"] >= 3, str(r)[:120])

    # ------------------------------------------------------------ PS-01.3: matriz de permisos por rol
    cuerpo_calc = {"montos": ["1"] + ["0"] * 29}
    matriz = [  # (id, descripción, método, ruta, cuerpo, {rol: estado esperado})
        ("M-01", "GET /api/calificaciones", "GET", "/api/calificaciones?tamano=1", None, {"AT": 200, "AO": 200, "SUP": 200, "AUD": 200, "ADM": 403}),
        ("M-02", "GET ejercicio anterior (2024)", "GET", "/api/calificaciones?ejercicio=2024&tamano=1", None, {"AT": 200, "AO": 403, "SUP": 200, "AUD": 200, "ADM": 403}),
        ("M-03", "POST calcular (ingresar y calcular)", "POST", "/api/calificaciones/calcular", cuerpo_calc, {"AT": 200, "AO": 403, "SUP": 403, "AUD": 403, "ADM": 403}),
        ("M-04", "GET /api/cargas (historial)", "GET", "/api/cargas", None, {"AT": 403, "AO": 200, "SUP": 200, "AUD": 403, "ADM": 403}),
        ("M-05", "GET plantilla CSV", "GET", "/api/cargas/plantilla?tipo=FACTOR", None, {"AT": 403, "AO": 200, "SUP": 200, "AUD": 403, "ADM": 403}),
        ("M-06", "GET /api/bitacora", "GET", "/api/bitacora?tamano=1", None, {"AT": 403, "AO": 403, "SUP": 403, "AUD": 200, "ADM": 403}),
        ("M-07", "GET /api/usuarios", "GET", "/api/usuarios", None, {"AT": 403, "AO": 403, "SUP": 403, "AUD": 403, "ADM": 200}),
        ("M-08", "GET /api/catalogos", "GET", "/api/catalogos", None, {"AT": 200, "AO": 200, "SUP": 200, "AUD": 200, "ADM": 200}),
        ("M-09", "PUT calificación (Auditor intenta modificar)", "PUT", "/api/calificaciones/1", {"modo": "FACTORES", "factores": ["0"] * 30}, {"AUD": 403, "AO": 403, "ADM": 403}),
        ("M-10", "DELETE calificación", "DELETE", "/api/calificaciones/1", None, {"AUD": 403, "AO": 403, "ADM": 403}),
        ("M-11", "POST crear calificación", "POST", "/api/calificaciones", {"modo": "MONTOS"}, {"AO": 403, "SUP": 403, "AUD": 403, "ADM": 403}),
        ("M-12", "POST subir CSV (Analista Tributario intenta cargar)", "POST", "/api/cargas", None, {"AT": 403, "AUD": 403, "ADM": 403}),
    ]
    toks = {"AT": AT, "AO": AO, "SUP": SUP, "AUD": AUD, "ADM": ADM}
    for id_, desc, m, ruta, cuerpo, esperados in matriz:
        malos = []
        for rol, esp in esperados.items():
            st, _, _ = http(m, ruta, cuerpo, token=toks[rol])
            if st != esp: malos.append(f"{rol}={st}≠{esp}")
        chk("PS-01.3", f"{id_} {desc}: {', '.join(f'{r}→{e}' for r, e in esperados.items())}", not malos, " ".join(malos))

    # ------------------------------------------------------------ cálculo y validaciones (PF-01.x)
    st, r, _ = http("POST", "/api/calificaciones/calcular", {"montos": ["500000", "300000", "200000"] + ["0"] * 27}, token=AT)
    chk("PF-01.4", "calcular 500.000/300.000/200.000 → 0,50000000 / 0,30000000 / 0,20000000, suma 1,00000000",
        st == 200 and r["factores"][:3] == ["0.50000000", "0.30000000", "0.20000000"] and r["sumaFactores8a19"] == "1.00000000" and r["valido"], str(r)[:200])
    m_hdu = ["192770580", "64161878", "0", "111812860"] + ["0"] * 26
    m_hdu[25 - 8] = "71298705"; m_hdu[30 - 8] = "15837333"
    st, r, _ = http("POST", "/api/calificaciones/calcular", {"montos": m_hdu}, token=AT)
    chk("PF-HDU", "ejemplo de la hoja «3.2 Homologacion columnas» del HDU: 0,52277431 / 0,17400052 / 0 / 0,30322517",
        st == 200 and r["factores"][:4] == ["0.52277431", "0.17400052", "0.00000000", "0.30322517"] and r["factores"][17] == "0.19335488", str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones/calcular", {"montos": [""] * 30}, token=AT)
    chk("PF-01.5a", "calcular con montos en blanco (total 0) → valido=false y mensaje explícito, sin NaN", st == 200 and r["valido"] is False and "cero" in " ".join(r["mensajes"]), str(r)[:200])
    st, r, _ = http("POST", "/api/calificaciones/calcular", {"montos": ["abc"] + ["0"] * 29}, token=AT)
    chk("PF-01.5b", "calcular con un monto no numérico → 422 con error por campo", st == 422 and "montos" in (r.get("errors") or {}), str(r)[:200])

    base = {"modo": "FACTORES", "ejercicio": 2025, "mercado": "AC", "instrumento": "SMOKE-" + sufijo, "fechaPago": "2025-12-15", "descripcion": "Prueba de humo",
            "secuenciaEvento": 200000 + int(sufijo) % 1000, "valorHistorico": "1000", "factorActualizacion": "1.0123", "acogidoIsfut": False}
    def con(**kv): d = dict(base); d.update(kv); return d
    def fac(*v): return [str(x) for x in v] + ["0"] * (30 - len(v))
    st, r, _ = http("POST", "/api/calificaciones", con(secuenciaEvento=10000, factores=fac(0.5, 0.3, 0.2)), token=AT)
    chk("PF-01.6", "secuencia = 10.000 → 422 con el mensaje exacto del HDU",
        st == 422 and "Error: Secuencia de evento debe ser superior a 10.000" in r["errors"].get("secuenciaEvento", []), str(r)[:200])
    st, r, _ = http("POST", "/api/calificaciones", con(factores=fac("0.50000000", "0.30000000", "0.20000001")), token=AT)
    chk("PF-01.3", "suma 8–19 = 1,00000001 → 422 con el mensaje exacto del HDU",
        st == 422 and "Error: La suma de factores 8 al 19 no puede superar 1.00000000" in r["errors"].get("factores", []), str(r)[:200])
    st, r, _ = http("POST", "/api/calificaciones", con(modo="MONTOS", montos=[""] * 30), token=AT)
    chk("PF-01.5c", "crear por montos con total 0 → 422, no se activa ninguna calificación parcial", st == 422, str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones", con(factores=fac(0.5, 0.3, 0.2)), token=AT)
    chk("PF-01.1", "factores 0,5 + 0,3 + 0,2 (suma 1) → 201, origen CORREDOR", st == 201 and r["origen"] == "CORREDOR" and r["factores"][:3] == ["0.50000000", "0.30000000", "0.20000000"], str(r)[:200])
    id1 = r.get("id") if isinstance(r, dict) else None
    st, r, _ = http("POST", "/api/calificaciones", con(instrumento="SMOKE2-" + sufijo, factores=fac(0.4, 0.3)), token=AT)
    chk("PF-01.2", "factores 0,4 + 0,3 (suma 0,7) → 201", st == 201, str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones", con(instrumento="SMOKE3-" + sufijo, modo="MONTOS", montos=fac(500000, 300000, 200000)), token=AT)
    chk("PF-01.4b", "crear por montos: el servidor calcula 0,5 / 0,3 / 0,2 y guarda el detalle de montos",
        st == 201 and r["factores"][:3] == ["0.50000000", "0.30000000", "0.20000000"] and r["montos"] and r["montos"][0] == "500000.00", str(r)[:200])
    st, r, _ = http("POST", "/api/calificaciones", con(factores=fac(0.5, 0.3, 0.2)), token=AT)
    chk("DUP", "misma llave de negocio → 409", st == 409, str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones", con(ejercicio=2024, instrumento="SMOKE4-" + sufijo, factores=fac(0.5)), token=AT)
    chk("CERRADO", "ejercicio cerrado (2024) → 409", st == 409 and "cerrado" in json.dumps(r).lower(), str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones", con(instrumento="=cmd|' /C calc'!A0", factores=fac(0.5)), token=AT)
    chk("PS-01.6b", "nemotécnico que empieza con = → 422 (inyección de fórmulas)", st == 422 and "instrumento" in r.get("errors", {}), str(r)[:160])
    st, r, _ = http("POST", "/api/calificaciones", raw=b"{no es json", ctype="application/json", token=AT)
    chk("ERR-400", "JSON mal formado → 400 ProblemDetails sin trazas internas", st == 400 and "Exception" not in json.dumps(r) and "   at " not in json.dumps(r), str(r)[:160])

    st, r, _ = http("GET", "/api/bitacora?accion=CREAR&entidad=calificacion&tamano=5", token=AUD)
    ev = r["items"][0] if st == 200 and r["items"] else {}
    chk("PF-01.8", "bitácora: evento CREAR con usuario, IP, hora UTC, acción y valores después (JSON)",
        bool(ev) and ev.get("usuario") and ev.get("ip") and ev.get("ocurridoEn", "").endswith("Z") and ev.get("despues") and ev.get("accion") == "CREAR", str(ev)[:200])

    # PF-01.7: saltarse la pantalla y la API → la propia base rechaza
    cod, out = psql("INSERT INTO calificacion (ejercicio, mercado_codigo, instrumento_id, fecha_pago, secuencia_evento, origen, corredora_id, via_ingreso, factor_08, factor_09) "
                    "SELECT 2025,'AC',id,'2025-01-01',99999,'CORREDOR',1,'MANUAL_FACTORES',0.5,0.50000001 FROM instrumento LIMIT 1")
    _, n = psql("SELECT count(*) FROM calificacion WHERE secuencia_evento = 99999")
    chk("PF-01.7", "INSERT directo en SQL con suma 1,00000001 → la base lo rechaza (ck_suma_factores_8_19) y no queda nada", "ck_suma_factores_8_19" in out and n.strip() == "0", out[:160])

    # ------------------------------------------------------------ HDU-05: prevalencia, doble control y aislamiento
    st, r = lista(SUP, "?ejercicio=2025&mercado=AC&tamano=200")
    bolsa = next((i for i in r["items"] if i["origen"] == "BOLSA" and i["secuenciaEvento"] > 10000), None) if st == 200 else None
    chk("HDU-05.0", "vista efectiva: hay filas de Bolsa y ajustes locales en el ejercicio 2025", bool(bolsa) and any(i["origen"] == "CORREDOR" for i in r["items"]))
    if bolsa:
        orig = bolsa["factores"]
        cambio = {"modo": "FACTORES", "factores": fac(0.6, 0.4), "descripcion": "Ajuste de prueba"}
        st, r, _ = http("PUT", f"/api/calificaciones/{bolsa['id']}", cambio, token=AT)
        chk("HDU-05.1", "Analista Tributario intenta sobreescribir un dato de Bolsa → 403", st == 403)
        st, r, _ = http("PUT", f"/api/calificaciones/{bolsa['id']}", cambio, token=SUP)
        chk("HDU-05.2", "Supervisor sin justificación → 422", st == 422 and "justificacion" in r.get("errors", {}), str(r)[:160])
        st, r, _ = http("PUT", f"/api/calificaciones/{bolsa['id']}", dict(cambio, justificacion="Corrección autorizada: ajuste por circular interna"), token=SUP)
        chk("HDU-05.3", "Supervisor con justificación → 200 y se crea un ajuste local (origen CORREDOR)", st == 200 and r["origen"] == "CORREDOR" and r["factores"][:2] == ["0.60000000", "0.40000000"], str(r)[:200])
        local = r.get("id") if isinstance(r, dict) else None
        st, r, _ = http("GET", f"/api/calificaciones/{bolsa['id']}", token=SUP)
        chk("HDU-05.4", "el registro de Bolsa queda intacto (mismos factores)", st == 200 and r["origen"] == "BOLSA" and r["factores"] == orig)
        st, r = lista(SUP, "?ejercicio=2025&mercado=AC&tamano=200")
        clave = lambda i: (i["ejercicio"], i["mercado"], i["instrumento"], i["fechaPago"], i["secuenciaEvento"])
        efect = [i for i in r["items"] if clave(i) == clave(bolsa)]
        chk("HDU-05.5", "vista efectiva muestra el ajuste local y oculta el de Bolsa para esa llave", len(efect) == 1 and efect[0]["origen"] == "CORREDOR", str(len(efect)))
        st, r, _ = http("GET", "/api/bitacora?accion=SOBREESCRITURA_BOLSA&tamano=3", token=AUD)
        chk("HDU-05.6", "la sobreescritura queda en bitácora con justificación", st == 200 and r["total"] >= 1 and "justificacion" in json.dumps(r["items"][0].get("despues")), str(r)[:160])
        # aislamiento entre corredoras (PS-01.4)
        st, _, _ = http("GET", f"/api/calificaciones/{local}", token=TB)
        chk("PS-01.4a", "Corredora B pide por ID un ajuste local de la corredora A → 404 (no revela que existe)", st == 404)
        st, _, _ = http("PUT", f"/api/calificaciones/{local}", dict(cambio, justificacion="intento ajeno de modificar"), token=SB)
        chk("PS-01.4b", "Corredora B intenta modificar el ajuste de A → 404", st == 404)
        st, _, _ = http("DELETE", f"/api/calificaciones/{local}", token=SB)
        chk("PS-01.4c", "Corredora B intenta eliminar el ajuste de A → 404", st == 404)
        st, r = lista(TB, "?origen=CORREDOR&ejercicio=2025&tamano=200")
        propios = {i["corredoraId"] for i in r["items"]} if st == 200 else {None}
        chk("PS-01.4d", "el listado de la corredora B solo contiene ajustes de la corredora B", st == 200 and len(propios) == 1 and all(i["id"] != local for i in r["items"]), str(propios))
        st, r, _ = http("DELETE", f"/api/calificaciones/{bolsa['id']}", token=SUP)
        chk("HDU-05.7", "eliminar un registro de Bolsa → 403 (la base de Bolsa no se modifica)", st == 403)
        st, _, _ = http("DELETE", f"/api/calificaciones/{local}", token=SUP)
        chk("HDU-05.8", "Supervisor elimina el ajuste local → 204", st == 204)
        st, r = lista(SUP, "?ejercicio=2025&mercado=AC&tamano=200")
        efect = [i for i in r["items"] if clave(i) == clave(bolsa)]
        chk("HDU-05.9", "tras la baja del ajuste reaparece el dato de Bolsa (decisión D10 provisoria)", len(efect) == 1 and efect[0]["origen"] == "BOLSA")
    if id1:
        st, _, _ = http("DELETE", f"/api/calificaciones/{id1}", token=AT)
        chk("HDU-04b", "Analista Tributario elimina su registro local → 204", st == 204)

    # ------------------------------------------------------------ HDU-04: carga masiva en dos fases
    st, r, h = http("GET", "/api/cargas/plantilla?tipo=MONTO", token=AO)
    chk("CARGA-P", "plantilla CSV descargable (cabecera + fila de ejemplo)", st == 200 and "monto_08" in str(r) and "text/csv" in h.get("Content-Type", ""))
    st, r, _ = http("GET", "/api/cargas/formato?tipo=FACTOR", token=AO)
    chk("CARGA-F", "especificación de formato (38 columnas)", st == 200 and isinstance(r, list) and len(r) == 38 and r[3]["formato"] == "DD-MM-AAAA" and r[0]["posicion"] == 1)
    N = 25
    filas = [fila_factor(2025, "AC", f"LOTE-{sufijo}-{i}", "15-11-2025", 300000 + i, [0.5, 0.3, 0.2]) for i in range(N)]
    st, r, _ = subir(AO, "FACTOR", "lote_valido.csv", csv_de("FACTOR", filas))
    ok_f1 = st == 201 and r["estado"] == "PREVISUALIZADO" and re.fullmatch(r"DOC-\d{4}-\d{6}", r.get("codigoDocumento", "")) and r["filasTotal"] == N and r["filasConError"] == 0 and len(r["sha256"]) == 64 and "tiempoMs" in r
    chk("CARGA-1", f"fase 1: {N} filas válidas → 201 PREVISUALIZADO con código DOC-AAAA-NNNNNN, 0 errores, SHA-256 y tiempo", ok_f1, str(r)[:200])
    lote = r.get("cargaId")
    st, cnt = lista(SUP, f"?mercado=AC&ejercicio=2025&tamano=1")
    st, r2, _ = http("GET", f"/api/cargas/{lote}/previsualizacion?tamano=10", token=AO)
    chk("CARGA-2", "previsualización paginada (la fase 1 no toca las calificaciones)", st == 200 and len(r2["items"]) == 10 and r2["total"] == N)
    _, n_prev = psql(f"SELECT count(*) FROM calificacion c JOIN instrumento i ON i.id=c.instrumento_id WHERE i.nemotecnico LIKE 'LOTE-{sufijo}-%'")
    chk("CARGA-3", "antes de confirmar no existe ninguna fila del lote en calificacion", n_prev.strip() == "0", n_prev)
    st, r, _ = http("POST", f"/api/cargas/{lote}/confirmar", token=AT)
    chk("CARGA-4a", "Analista Tributario no puede confirmar lotes (403)", st == 403)
    st, r, _ = http("POST", f"/api/cargas/{lote}/confirmar", token=AO)
    chk("CARGA-4", f"fase 2: confirmar → 200 con {N} insertadas, 0 actualizadas, 0 rechazadas", st == 200 and r == {"insertadas": N, "actualizadas": 0, "rechazadas": 0}, str(r))
    st, r, _ = http("POST", f"/api/cargas/{lote}/confirmar", token=AO)
    chk("CARGA-5", "confirmar por segunda vez la misma carga → 409 (idempotente, no duplica)", st == 409)
    st, r, _ = http("GET", "/api/bitacora?accion=CARGA_CONFIRMADA&tamano=1", token=AUD)
    d = (r["items"][0].get("despues") or {}) if st == 200 and r["items"] else {}
    it = r["items"][0] if st == 200 and r["items"] else {}
    chk("PS-01.12", "bitácora de la confirmación: usuario, IP, hora UTC, nombre, tamaño, SHA-256 y filas insertadas/actualizadas/rechazadas",
        all(k in d for k in ["nombre", "tamanoBytes", "sha256", "insertadas", "actualizadas", "rechazadas"]) and it.get("usuario") and it.get("ip") and it["ocurridoEn"].endswith("Z"), str(it)[:200])
    filas2 = [fila_factor(2025, "AC", f"LOTE-{sufijo}-{i}", "15-11-2025", 300000 + i, [0.6, 0.4]) for i in range(N)]
    st, r, _ = subir(AO, "FACTOR", "lote_upsert.csv", csv_de("FACTOR", filas2))
    st2, r2, _ = http("POST", f"/api/cargas/{r.get('cargaId')}/confirmar", token=AO)
    chk("CARGA-6", "upsert: la misma llave actualiza (0 insertadas, 25 actualizadas) y no duplica", st2 == 200 and r2 == {"insertadas": 0, "actualizadas": N, "rechazadas": 0}, str(r2))
    st, r = lista(SUP, f"?mercado=AC&ejercicio=2025&origen=CORREDOR&tamano=200")
    mios = [i for i in r["items"] if i["instrumento"].startswith(f"LOTE-{sufijo}-")]
    chk("CARGA-7", "tras el upsert quedan 25 registros con los factores nuevos", len(mios) == N and all(i["factores"][0] == "0.60000000" for i in mios))
    # todo o nada
    malo = filas[:3] + [fila_factor(2025, "AC", f"TODO-{sufijo}-X", "15-11-2025", 400001, [0.7, 0.4])] + [fila_factor(2025, "AC", f"TODO-{sufijo}-{i}", "15-11-2025", 400010 + i, [0.5]) for i in range(3)]
    malo = [f.replace(f"LOTE-{sufijo}", f"TODO-{sufijo}") for f in malo]
    st, r, _ = subir(AO, "FACTOR", "lote_con_error.csv", csv_de("FACTOR", malo))
    chk("PS-01.10a", "archivo con una fila inválida entre válidas: análisis 201 con 1 fila con error y su mensaje", st == 201 and r["filasConError"] == 1 and "no puede superar" in json.dumps(r["errores"]), str(r)[:200])
    st2, r2, _ = http("POST", f"/api/cargas/{r['cargaId']}/confirmar", token=AO)
    _, n_todo = psql(f"SELECT count(*) FROM instrumento WHERE nemotecnico LIKE 'TODO-{sufijo}-%'")
    chk("PS-01.10", "todo o nada: confirmar → 422 y no se inserta NINGUNA fila (ni instrumentos)", st2 == 422 and n_todo.strip() == "0", f"{st2} {n_todo}")
    chk("PS-01.10b", "el documento con errores quedó RECHAZADO de inmediato (no queda previsualizado esperando)", r.get("estado") == "RECHAZADO" and r.get("codigoDocumento"), str(r)[:120])
    st3, _, _ = http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    chk("CARGA-8a", "un documento RECHAZADO no se puede cancelar (409): ya está cerrado", st3 == 409)
    st, rv, _ = subir(AO, "FACTOR", "para_cancelar.csv", csv_de("FACTOR", filas[:3]))
    st3, _, _ = http("DELETE", f"/api/cargas/{rv['cargaId']}", token=AO)
    chk("CARGA-8", "cancelar una carga previsualizada → 204", st3 == 204)
    st3, _, _ = http("GET", f"/api/cargas/{rv['cargaId']}/previsualizacion", token=AO)
    chk("CARGA-9", "carga cancelada: la tabla de paso queda vacía (409)", st3 == 409)
    # carga por monto
    fm = [fila_factor(2025, "FM", f"MONTO-{sufijo}-{i}", "20-11-2025", 500000 + i, [500000, 300000, 200000]) for i in range(5)]
    st, r, _ = subir(AO, "MONTO", "lote_montos.csv", csv_de("MONTO", fm))
    prim = r["previsualizacion"][0] if st == 201 else {}
    chk("CARGA-M1", "carga por monto: la previsualización ya trae los factores calculados", st == 201 and prim.get("factores", [None])[0] == "0.50000000" and prim["montos"][0] == "500000.00", str(r)[:200])
    st, r, _ = http("POST", f"/api/cargas/{r['cargaId']}/confirmar", token=AO)
    st, c = lista(SUP, f"?mercado=FM&ejercicio=2025&origen=CORREDOR&tamano=200")
    mm = [i for i in c["items"] if i["instrumento"].startswith(f"MONTO-{sufijo}-")]
    chk("CARGA-M2", "confirmada: 5 registros con montos y factores", len(mm) == 5 and mm[0]["montos"] and mm[0]["factores"][1] == "0.30000000", str(r))
    # doble control en CSV
    st, vis = lista(SUP, "?ejercicio=2025&origen=BOLSA&tamano=1")
    b0 = vis["items"][0]
    fila_b = fila_factor(b0["ejercicio"], b0["mercado"], b0["instrumento"], "-".join(reversed(b0["fechaPago"].split("-"))), b0["secuenciaEvento"], [0.5, 0.5])
    st, r, _ = subir(AO, "FACTOR", "pisa_bolsa.csv", csv_de("FACTOR", [fila_b]))
    chk("CARGA-DC1", "el Analista de Operaciones no puede pisar un dato de Bolsa por CSV (fila con error)", st == 201 and r["filasConError"] == 1 and "Supervisor" in json.dumps(r["errores"]), str(r)[:200])
    if st == 201: http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    st, r, _ = subir(SUP, "FACTOR", "pisa_bolsa_sup.csv", csv_de("FACTOR", [fila_b]))
    chk("CARGA-DC2", "el Supervisor sí puede (la fila queda válida en la vista previa)", st == 201 and r["filasConError"] == 0, str(r)[:200])
    if st == 201: http("DELETE", f"/api/cargas/{r['cargaId']}", token=SUP)
    # archivos hostiles
    st, r, _ = subir(AO, "FACTOR", "falso.csv", b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff\x00\x00" + os.urandom(200), "text/csv")
    chk("PS-01.5", "binario renombrado .csv → 422 (no es texto UTF-8 delimitado)", st == 422, str(r)[:160])
    st, r, _ = subir(AO, "FACTOR", "datos.txt", csv_de("FACTOR", filas[:1]), "text/plain")
    chk("PS-01.5b", "extensión .txt → 422", st == 422)
    st, r, _ = subir(AO, "FACTOR", "datos.csv", csv_de("FACTOR", filas[:1]), "application/octet-stream")
    chk("PS-01.5c", "tipo MIME fuera de la lista blanca → 415", st == 415)
    inj = [fila_factor(2025, "AC", "\"=HYPERLINK(\"\"http://malo.invalid\"\",\"\"x\"\")\"", "15-11-2025", 600001, [0.5]),
           fila_factor(2025, "AC", "\"+cmd|' /C calc'!A0\"", "15-11-2025", 600002, [0.5]),
           fila_factor(2025, "AC", "\"@SUM(1+1)\"", "15-11-2025", 600003, [0.5]),
           fila_factor(2025, "AC", "\"-2+3\"", "15-11-2025", 600004, [0.5]),
           fila_factor(2025, "AC", "NORMAL-" + sufijo, "15-11-2025", 600005, [0.5])]
    st, r, _ = subir(AO, "FACTOR", "inyeccion.csv", csv_de("FACTOR", inj))
    chk("PS-01.6", "CSV Injection (=, +, @, -): 4 filas rechazadas en la vista previa y 1 válida", st == 201 and r["filasConError"] == 4 and r["filasValidas"] == 1 and "inyección" in json.dumps(r["errores"], ensure_ascii=False), str(r)[:200])
    _, nin = psql("SELECT count(*) FROM carga_fila WHERE instrumento LIKE '=%' OR instrumento LIKE '+%' OR instrumento LIKE '@%'")
    chk("PS-01.6c", "las celdas con fórmula no se guardan ni en la tabla de paso", nin.strip() == "0", nin)
    if st == 201:
        st2, _, _ = http("POST", f"/api/cargas/{r['cargaId']}/confirmar", token=AO)
        chk("PS-01.6d", "no se puede confirmar un lote con celdas rechazadas (422)", st2 == 422)
        http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    sqli = [fila_factor(2025, "AC", "\"X' OR 1=1; DROP TABLE calificacion; --\"", "15-11-2025", 700001, [0.5])]
    st, r, _ = subir(AO, "FACTOR", "sqli.csv", csv_de("FACTOR", sqli))
    chk("PS-01.7", "texto con inyección SQL en el archivo: se trata como dato y se rechaza por validación", st == 201 and r["filasConError"] == 1, str(r)[:160])
    if st == 201: http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    _, n_tabla = psql("SELECT count(*) FROM calificacion")
    chk("PS-01.7b", "la tabla calificacion sigue existiendo e íntegra", n_tabla.strip().isdigit() and int(n_tabla) > 400, n_tabla)
    st, r, _ = subir(AO, "FACTOR", "fecha_iso.csv", csv_de("FACTOR", [fila_factor(2025, "AC", "FECHA-" + sufijo, "2025-12-31", 800001, [0.5])]))
    chk("PS-01.9", "fecha 2025-12-31 en vez de DD-MM-AAAA → error por fila, no se graba", st == 201 and r["filasConError"] == 1 and "DD-MM-AAAA" in json.dumps(r["errores"]), str(r)[:160])
    if st == 201: http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    grande = csv_de("FACTOR", filas[:1]) + (b"x" * 1024 + b"\r\n") * (10 * 1024 + 20)
    t0 = time.time(); st, r, _ = subir(AO, "FACTOR", "grande.csv", grande)
    chk("PS-01.8a", f"archivo de {len(grande) / 1048576:.1f} MB (> 10 MB) → 413", st == 413, f"{st} {str(r)[:100]}")
    unicas = [fila_factor(2025, "AC", f"L-{i}", "15-11-2025", 100000 + i, [0.5]) for i in range(5001)]
    st, r, _ = subir(AO, "FACTOR", "5001.csv", csv_de("FACTOR", unicas))
    chk("PS-01.8b", "5.001 filas (> 5.000) → 422 y no se crea ningún lote", st == 422 and "5.000" in json.dumps(r), str(r)[:160])
    _, nl = psql("SELECT count(*) FROM carga_lote WHERE nombre_original IN ('5001.csv','grande.csv','falso.csv','datos.txt')")
    chk("PS-01.8c", "ningún lote creado por los archivos rechazados", nl.strip() == "0", nl)
    st, r, _ = http("GET", "/api/bitacora?accion=CARGA_RECHAZADA&tamano=3", token=AUD)
    chk("PS-01.8d", "los archivos rechazados quedan en la bitácora (CARGA_RECHAZADA)", st == 200 and r["total"] >= 5)
    st, r, _ = http("GET", "/api/cargas", token=AO)
    chk("CARGA-H", "historial de cargas de la corredora", st == 200 and r["total"] >= 4)

    pc_documentos(T, sufijo)

    # ------------------------------------------------------------ inyección SQL en filtros
    _, total0 = psql("SELECT count(*) FROM calificacion")
    st, r = lista(SUP, "?mercado=" + "%27%20OR%201%3D1%20--")
    chk("SQLI-1", "filtro mercado con ' OR 1=1 -- → 422 (validación), no devuelve datos", st == 422)
    st, r, _ = http("GET", "/api/bitacora?usuario=" + "%27%20OR%201%3D1%20--&tamano=5", token=AUD)
    chk("SQLI-2", "filtro de bitácora con ' OR 1=1 -- se trata como dato literal → 0 resultados", st == 200 and r["total"] == 0, str(r)[:100])
    st, r = lista(SUP, "?origen=BOLSA%27%3BDROP%20TABLE%20calificacion%3B--")
    chk("SQLI-3", "filtro origen con DROP TABLE → 422", st == 422)
    _, total1 = psql("SELECT count(*) FROM calificacion")
    chk("SQLI-4", "el número de filas no cambió", total0 == total1, f"{total0} vs {total1}")

    # ------------------------------------------------------------ bitácora inmutable (PS-01.11) y mínimo privilegio
    for sql in ["UPDATE bitacora SET accion = 'X'", "DELETE FROM bitacora", "TRUNCATE bitacora"]:
        cod, out = psql(sql)
        chk("PS-01.11", f"rol de la aplicación: «{sql}» → denegado", "permission denied" in out, out[:100])
    cod, out = psql("UPDATE bitacora SET accion = 'X'", usuario="nuam_owner")
    chk("PS-01.11b", "ni siquiera el dueño puede editar la bitácora: el trigger lo impide", "solo inserción" in out, out[:120])
    cod, out = psql("CREATE TABLE intruso(a int)")
    chk("MIN-PRIV", "el rol de la aplicación no puede crear ni alterar tablas (sin DDL)", "permission denied" in out, out[:100])

    # ------------------------------------------------------------ Seguridad por filas (Informe 2, A01: RLS de PostgreSQL)
    _, pol = psql("SELECT c.relrowsecurity::text || ';' || (SELECT count(*) FROM pg_policies WHERE tablename = 'calificacion' AND policyname = 'aislamiento') FROM pg_class c WHERE c.relname = 'calificacion'", usuario="nuam_owner")
    chk("RLS-1", "calificacion tiene RLS activada y la política «aislamiento» del Informe 2", pol.strip() == "true;1", pol)
    _, a_desde_b = psql("SELECT count(*) FROM calificacion WHERE corredora_id = 1", corredora=2)
    _, a_desde_a = psql("SELECT count(*) FROM calificacion WHERE corredora_id = 1", corredora=1)
    chk("RLS-2", "sesión de la Corredora B en la base: 0 filas de la Corredora A (la A ve las suyas)", a_desde_b.strip() == "0" and int(a_desde_a.strip() or 0) > 0, f"B ve {a_desde_b} de A; A ve {a_desde_a}")
    _, bolsa_b = psql("SELECT count(*) FROM calificacion WHERE origen = 'BOLSA'", corredora=2)
    chk("RLS-3", "la Corredora B sí ve los registros de Bolsa", int(bolsa_b.strip() or 0) > 0, bolsa_b)
    _, sin_ctx = psql("SELECT count(*) FROM calificacion WHERE origen <> 'BOLSA'", corredora="")
    chk("RLS-4", "sesión sin corredora: solo Bolsa (0 filas de corredoras)", sin_ctx.strip() == "0", sin_ctx)
    _, upd = psql("UPDATE calificacion SET descripcion = descripcion WHERE corredora_id = 1", corredora=2)
    chk("RLS-5", "la Corredora B no puede modificar filas de la A ni con SQL directo (UPDATE 0)", upd.strip() == "UPDATE 0", upd)

    # ------------------------------------------------------------ MFA (RNF-01): TOTP real
    st, r, _ = http("POST", "/api/auth/mfa/habilitar", token=SB)
    chk("MFA-1", "habilitar MFA devuelve secreto base32 y URI otpauth", st == 200 and r["secretoBase32"] and r["otpauthUri"].startswith("otpauth://totp/"), str(r)[:100])
    sec = r.get("secretoBase32", "")
    st, _, _ = http("POST", "/api/auth/mfa/confirmar", {"codigo": "000000"}, token=SB)
    chk("MFA-2", "confirmar con código incorrecto → 401", st == 401)
    st, r, _ = http("POST", "/api/auth/mfa/confirmar", {"codigo": totp(sec)}, token=SB)
    chk("MFA-3", "confirmar con el código TOTP correcto → MFA habilitado", st == 200 and r.get("token"), str(r)[:100])
    st, r, _ = login("supervisor.b")
    chk("MFA-4", "login sin código con MFA habilitado → 200 {mfaRequerido: true} y sin token", st == 200 and r.get("mfaRequerido") is True and not r.get("token"), str(r)[:100])
    st, r, _ = login("supervisor.b", codigo="123456")
    chk("MFA-5", "login con código incorrecto → 401", st == 401)
    time.sleep(1)
    st, r, _ = login("supervisor.b", codigo=totp(sec, time.time() + 30))
    chk("MFA-6", "login con el código TOTP del paso siguiente (ventana ±1) → 200 con token", st == 200 and r.get("token"), str(r)[:100])
    st, r, _ = login("supervisor.b", codigo=totp(sec, time.time() + 30))
    chk("MFA-7", "reutilizar el mismo código TOTP → 401 (anti-reutilización)", st == 401)
    psql("UPDATE usuario SET mfa_habilitado = false, mfa_secreto = NULL WHERE username = 'supervisor.b'", usuario="nuam_owner")   # restablece el usuario demo

    # ------------------------------------------------------------ administración de usuarios
    st, r, _ = http("GET", "/api/usuarios", token=ADM)
    uid = next((u["id"] for u in r if u["username"] == "analista.b"), None) if st == 200 else None
    st, _, _ = http("PATCH", f"/api/usuarios/{uid}", {"activo": False}, token=ADM)
    s2, _, _ = login("analista.b")
    http("PATCH", f"/api/usuarios/{uid}", {"activo": True}, token=ADM)
    s3, _, _ = login("analista.b")
    chk("ADMIN-1", "ADMIN desactiva un usuario: no puede iniciar sesión (401); al reactivarlo, sí (200)", st == 204 and s2 == 401 and s3 == 200, f"{st} {s2} {s3}")
    me = next((u["id"] for u in http("GET", "/api/usuarios", token=ADM)[1] if u["username"] == "admin"), 0)
    st, _, _ = http("PATCH", f"/api/usuarios/{me}", {"activo": False}, token=ADM)
    chk("ADMIN-2", "ADMIN no puede desactivarse a sí mismo (409)", st == 409)

    # ------------------------------------------------------------ límite de frecuencia del login (al final: consume la cuota del minuto)
    if not sin_limite:
        codigos = [login(f"fuerza.bruta.{i}.{sufijo}", "x", reintentar=False)[0] for i in range(40)]
        chk("RATE-1", "límite de frecuencia por IP en /api/auth/login: pasado el umbral responde 429", 429 in codigos, str(sorted(set(codigos))))
        time.sleep(61)

    return resumen()

def resumen():
    pasadas = sum(1 for r_ in RES if r_[2]); total = len(RES)
    print(f"\nRESUMEN: {pasadas}/{total} comprobaciones aprobadas, {total - pasadas} fallidas")
    for r_ in RES:
        if not r_[2]: print("  FALLÓ:", r_[0], r_[1], r_[3])
    return 0 if pasadas == total else 1

if __name__ == "__main__":
    sys.exit(main())
