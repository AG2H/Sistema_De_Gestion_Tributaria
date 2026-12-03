"""Utilidades compartidas por smoke_test.py y bench_carga.py (solo biblioteca estándar)."""
import json, urllib.request, urllib.error, uuid, subprocess, time, statistics

BASE = "http://127.0.0.1:8089"

def http(method, path, body=None, token=None, headers=None, raw=None, ctype=None, timeout=60):
    """Devuelve (estado, cuerpo_json_o_texto, cabeceras). Nunca lanza por 4xx/5xx."""
    h = {"Accept": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    if headers: h.update(headers)
    data = None
    if raw is not None:
        data = raw; h["Content-Type"] = ctype or "application/octet-stream"
    elif body is not None:
        data = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            status, payload, hdrs = r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        status, payload, hdrs = e.code, e.read(), dict(e.headers)
    try: cuerpo = json.loads(payload) if payload else None
    except Exception: cuerpo = payload.decode("utf-8", "replace")
    return status, cuerpo, hdrs

def multipart(campos, archivo):
    """campos: dict texto; archivo: (campo, nombre, contenido_bytes, content_type)."""
    b = "----nuam" + uuid.uuid4().hex
    partes = []
    for k, v in campos.items():
        partes.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    campo, nombre, contenido, ct = archivo
    partes.append((f'--{b}\r\nContent-Disposition: form-data; name="{campo}"; filename="{nombre}"\r\nContent-Type: {ct}\r\n\r\n').encode() + contenido + b"\r\n")
    partes.append(f"--{b}--\r\n".encode())
    return b"".join(partes), f"multipart/form-data; boundary={b}"

def subir(token, tipo, nombre, contenido, ct="text/csv"):
    cuerpo, ctype = multipart({"tipo": tipo}, ("archivo", nombre, contenido, ct))
    return http("POST", "/api/cargas", token=token, raw=cuerpo, ctype=ctype, timeout=120)

def login(user, password="Demo#2026", codigo=None, reintentar=True):
    """Si el límite de frecuencia por IP (30 logins/min) responde 429, espera la ventana y reintenta (salvo reintentar=False)."""
    b = {"username": user, "password": password}
    if codigo: b["codigoMfa"] = codigo
    while True:
        st, r, h = http("POST", "/api/auth/login", b)
        if st == 429 and reintentar and isinstance(r, dict) and r.get("title") == "Demasiadas solicitudes":
            print("  (429 por el límite de logins por minuto y por IP: espero 62 s y reintento)", flush=True)
            time.sleep(62); continue
        return st, r, h

def token_de(user, password="Demo#2026"):
    st, r, _ = login(user, password)
    assert st == 200 and r.get("token"), f"login {user}: {st} {r}"
    return r["token"]

def psql(sql, usuario="nuam_app", corredora=None):
    """Ejecuta SQL dentro del contenedor nuam-db con el rol indicado. Devuelve (código, salida).
    Con nuam_app la seguridad por filas aplica: sin `corredora` la sesión usa el contexto 'sistema' (para verificar datos);
    con `corredora` = N la sesión se comporta como la API para un usuario de esa corredora ('' = sin corredora)."""
    opciones = "-c app.contexto=sistema" if corredora is None else f"-c app.corredora_id={corredora}"
    p = subprocess.run(["docker", "exec", "-e", f"PGOPTIONS={opciones}", "-i", "nuam-db", "psql", "-U", usuario, "-d", "calificaciones", "-v", "ON_ERROR_STOP=0", "-At", "-c", sql],
                       capture_output=True, text=True, timeout=120)
    return p.returncode, (p.stdout + p.stderr).strip()

def fila_factor(ej, mercado, inst, fecha, seq, nums, div="1", tipo="A", vh="1000"):
    n = [str(x) for x in nums] + ["0"] * (30 - len(nums))
    return ";".join([str(ej), mercado, inst, fecha, str(seq), div, tipo, vh] + n)

def cabecera(tipo):
    pref = "factor_" if tipo == "FACTOR" else "monto_"
    return ";".join(["ejercicio", "mercado", "instrumento", "fecha", "secuencia", "numero_dividendo", "tipo_sociedad", "valor_historico"] + [pref + f"{n:02d}" for n in range(8, 38)])

def csv_de(tipo, filas):
    return (cabecera(tipo) + "\r\n" + "\r\n".join(filas) + "\r\n").encode("utf-8")

def percentil(valores, p):
    v = sorted(valores)
    k = max(0, min(len(v) - 1, int(round(p / 100 * len(v) + 0.5)) - 1))
    return v[k]
