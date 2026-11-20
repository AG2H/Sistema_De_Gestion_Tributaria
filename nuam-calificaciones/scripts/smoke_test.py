#!/usr/bin/env python3
"""Prueba de humo y de seguridad del API (solo biblioteca estándar). Requiere `docker compose up -d db api`.
Uso:  python3 scripts/smoke_test.py [--sin-limite-login]
Cubre los casos PF-01.x y PS-01.x del plan de pruebas del Informe 2 y comprobaciones adicionales de la matriz de permisos."""
import base64, hashlib, hmac, json, os, sys, time, struct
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
    ok_f1 = st == 201 and r["estado"] == "PREVISUALIZADA" and r["filasTotal"] == N and r["filasConError"] == 0 and len(r["sha256"]) == 64 and "tiempoMs" in r
    chk("CARGA-1", f"fase 1: {N} filas válidas → 201 PREVISUALIZADA, 0 errores, SHA-256 y tiempo", ok_f1, str(r)[:200])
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
    st3, _, _ = http("DELETE", f"/api/cargas/{r['cargaId']}", token=AO)
    chk("CARGA-8", "cancelar una carga previsualizada → 204", st3 == 204)
    st3, _, _ = http("GET", f"/api/cargas/{r['cargaId']}/previsualizacion", token=AO)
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

    pasadas = sum(1 for r_ in RES if r_[2]); total = len(RES)
    print(f"\nRESUMEN: {pasadas}/{total} comprobaciones aprobadas, {total - pasadas} fallidas")
    for r_ in RES:
        if not r_[2]: print("  FALLÓ:", r_[0], r_[1], r_[3])
    return 0 if pasadas == total else 1

if __name__ == "__main__":
    sys.exit(main())
