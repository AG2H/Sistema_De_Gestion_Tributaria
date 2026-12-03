using Dapper;
using Npgsql;
using Nuam.Api.Domain;
using Nuam.Api.Endpoints;

namespace Nuam.Api.Infrastructure;

/// <summary>
/// Datos de demostración 100 % SINTÉTICOS y reproducibles (semilla fija). Se cargan una sola vez, al primer arranque:
///  * usuarios demo (contraseña = DEMO_PASSWORD) para los 5 roles, más 2 usuarios de una segunda corredora para probar el aislamiento;
///  * 405 calificaciones de Bolsa (45 instrumentos ficticios x ejercicios 2023-2025 x 3 eventos);
///  * ajustes locales del corredor que sobrescriben llaves de Bolsa, y algunos instrumentos no inscritos.
/// </summary>
public static class Seeder
{
    public static async Task EjecutarAsync(IServiceProvider sp, ILogger log)
    {
        var db = sp.GetRequiredService<Db>();
        var cfg = sp.GetRequiredService<AppConfig>();

        NpgsqlConnection? conn = null;
        for (int intento = 1; intento <= 30; intento++)
        {
            try { conn = await db.AbrirSistema(); break; }
            catch (Exception ex) when (intento < 30) { log.LogWarning("Base de datos no disponible (intento {N}): {Msg}", intento, ex.GetType().Name); await Task.Delay(2000); }
        }
        await using var c = conn!;
        await SembrarUsuarios(c, cfg, log);
        if (await c.ExecuteScalarAsync<long>("SELECT count(*) FROM calificacion") == 0) await SembrarCalificaciones(c, log);
    }

    private static async Task SembrarUsuarios(NpgsqlConnection c, AppConfig cfg, ILogger log)
    {
        var corredoras = (await c.QueryAsync<int>("SELECT id FROM corredora ORDER BY id")).ToArray();
        var demo = new (string User, string Nombre, string Rol, int Corr)[]
        {
            ("analista.tributario", "Ana Tributaria (demo)", Roles.AnalistaTributario, 0),
            ("analista.operaciones", "Omar Operaciones (demo)", Roles.AnalistaOperaciones, 0),
            ("supervisor", "Sofía Supervisora (demo)", Roles.Supervisor, 0),
            ("auditor", "Aldo Auditor (demo)", Roles.Auditor, 0),
            ("admin", "Adriana Administradora (demo)", Roles.Admin, 0),
            ("analista.b", "Beto Analista, Corredora B (demo)", Roles.AnalistaTributario, 1),
            ("supervisor.b", "Bea Supervisora, Corredora B (demo)", Roles.Supervisor, 1),
        };
        int creados = 0;
        foreach (var d in demo)
        {
            if (await c.ExecuteScalarAsync<bool>("SELECT EXISTS (SELECT 1 FROM usuario WHERE username = @u)", new { u = d.User })) continue;
            string hash = BCrypt.Net.BCrypt.HashPassword(cfg.DemoPassword, 11);
            int id = await c.ExecuteScalarAsync<int>(
                "INSERT INTO usuario (corredora_id, username, email, nombre, password_hash) VALUES (@corr, @u, @email, @n, @h) RETURNING id",
                new { corr = corredoras[d.Corr], u = d.User, email = d.User + "@demo.invalid", n = d.Nombre, h = hash });
            await c.ExecuteAsync("INSERT INTO usuario_rol (usuario_id, rol_id) SELECT @id, id FROM rol WHERE codigo = @r", new { id, r = d.Rol });
            creados++;
        }
        if (creados > 0) log.LogInformation("Usuarios demo creados: {N}", creados);
    }

    private static readonly string[] Acciones =
    {
        "AGROANDINA", "BANCOSUR", "CEMENTOS-PAC", "ENERGIA-NORTE", "FORESTAL-AUSTRAL", "LACTEOS-SUR", "MINERA-ALTIPLANO", "PORTUARIA-CENTRAL", "RETAIL-PLAZA",
        "TELECOM-UNO", "VINAS-DEMO", "TEXTIL-ANDES", "SEGUROS-ANDES", "CONSTRUCTORA-X", "TRANSPORTES-Y", "SALMON-DEMO", "PAPELES-DEMO", "SIDERURGICA-D",
        "INMOBILIARIA-Z", "AGUAS-DEMO",
    };

    private static async Task SembrarCalificaciones(NpgsqlConnection c, ILogger log)
    {
        var rnd = new Random(2026);
        var instrumentos = new List<(string Mercado, string Nemo, string Tipo)>();
        foreach (var a in Acciones) instrumentos.Add(("AC", a, rnd.Next(2) == 0 ? "A" : "C"));
        for (int i = 1; i <= 14; i++) instrumentos.Add(("CFI", $"CFI-RENTA-{i:00}", "A"));
        for (int i = 1; i <= 11; i++) instrumentos.Add(("FM", $"FM-LIQUIDEZ-{i:00}", "A"));

        await using var tx = await c.BeginTransactionAsync();
        var ids = new Dictionary<(string, string), long>();
        foreach (var (m, n, t) in instrumentos)
            ids[(m, n)] = await c.ExecuteScalarAsync<long>("INSERT INTO instrumento (mercado_codigo, nemotecnico, inscrito, tipo_sociedad) VALUES (@m, @n, true, @t) RETURNING id", new { m, n, t }, tx);

        string cols = Sql.ColumnasInsertFactores, pars = Sql.ParametrosFactores;
        long seq = 100000;
        var bolsa2025 = new List<(string Mercado, string Nemo, int Ejercicio, DateOnly Fecha, long Seq, string Desc)>();
        int nBolsa = 0;
        foreach (int ej in new[] { 2023, 2024, 2025 })
        {
            foreach (var (m, n, _) in instrumentos)
            {
                for (int e = 0; e < 3; e++)
                {
                    seq++;
                    long secuencia = (nBolsa < 6 && ej < 2025) ? 100 + nBolsa * 137 : seq; // 6 eventos antiguos con secuencia <= 10.000 (caso de la decisión D09)
                    var fecha = new DateOnly(ej, rnd.Next(3, 13), rnd.Next(1, 29));
                    string desc = e == 2 ? $"Disminución de capital {ej}" : $"Dividendo {(e == 0 ? "provisorio" : "definitivo")} {ej}";
                    var montos = new decimal[30];
                    int cuantos = rnd.Next(2, 6);
                    for (int k = 0; k < cuantos; k++) montos[rnd.Next(12)] = rnd.Next(1, 200) * 1_000_000m;
                    if (montos.Take(12).Sum() == 0) montos[0] = 50_000_000m;
                    if (rnd.Next(3) == 0) montos[12 + rnd.Next(18)] = Math.Round(montos.Take(12).Sum() * 0.2m);
                    var calc = FactorCalculator.Calcular(montos);
                    var p = new DynamicParameters(new
                    {
                        ej, m, iid = ids[(m, n)], f = fecha.ToString("yyyy-MM-dd"), desc, secuencia, div = (long?)(1000 + nBolsa), vh = (decimal?)rnd.Next(100, 5000),
                        fa = (decimal?)Math.Round(1m + rnd.Next(0, 800) / 10000m, 4), isfut = rnd.Next(10) == 0
                    });
                    for (int i = 0; i < 30; i++) p.Add("f" + (i + 1), calc.Factores[i]);
                    await c.ExecuteAsync(
                        "INSERT INTO calificacion (ejercicio, mercado_codigo, instrumento_id, fecha_pago, descripcion, secuencia_evento, numero_dividendo, valor_historico, factor_actualizacion, " +
                        $"acogido_isfut, origen, corredora_id, via_ingreso, usuario_actualizacion, {cols}) VALUES (@ej, @m, @iid, @f::date, @desc, @secuencia, @div, @vh, @fa, @isfut, 'BOLSA', NULL, 'BOLSA', 'carga-bolsa', {pars})",
                        p, tx);
                    nBolsa++;
                    if (ej == 2025) bolsa2025.Add((m, n, ej, fecha, secuencia, desc));
                }
            }
        }

        var corredoras = (await c.QueryAsync<int>("SELECT id FROM corredora ORDER BY id", transaction: tx)).ToArray();
        int nLocalA = 0, nLocalB = 0;
        var idsA = new List<long>(); var idsB = new List<long>();
        // Ajustes locales de la Corredora A (sobrescriben llaves de Bolsa del ejercicio 2025) y de la B.
        for (int i = 0; i < 12; i++)
        {
            var b = bolsa2025[i * 11 + 3];
            idsA.Add(await InsertarAjuste(c, tx, b, corredoras[0], "analista.tributario", rnd));
            nLocalA++;
        }
        for (int i = 0; i < 4; i++)
        {
            var b = bolsa2025[i * 17 + 5];
            idsB.Add(await InsertarAjuste(c, tx, b, corredoras[1], "analista.b", rnd));
            nLocalB++;
        }
        await InsertarAjuste(c, tx, bolsa2025[3], corredoras[1], "analista.b", rnd); // misma llave que un ajuste de A: cada corredora ve el suyo
        nLocalB++;
        // Instrumentos NO inscritos, ingresados a mano por la Corredora A (secuencia > 10.000).
        for (int i = 1; i <= 3; i++)
        {
            var montos = new decimal[30]; montos[0] = 70_000_000m; montos[1] = 20_000_000m; montos[3] = 10_000_000m;
            var calc = FactorCalculator.Calcular(montos);
            var v = new ValoresCalif(2025, "AC", $"NOINSCRITO-DEMO-{i}", new DateOnly(2025, 6, 10 + i), "Instrumento no inscrito (demo)", 20000 + i, null, null, 1000m, null, false, calc.Factores, montos, "MANUAL_MONTOS");
            await CalificacionesEndpoints.Insertar(c, tx, v, corredoras[0], "analista.tributario");
            nLocalA++;
        }
        int nDocs = await SembrarDocumentos(c, tx, idsA, idsB);
        await Bitacora.RegistrarAsync(c, tx, new Actor(null, "sistema", null, null, "seed"), "SEED_DATOS", "sistema", null, null,
            System.Text.Json.JsonSerializer.Serialize(new { bolsa = nBolsa, ajustesCorredoraA = nLocalA, ajustesCorredoraB = nLocalB, documentosDeCarga = nDocs, sintetico = true }));
        await tx.CommitAsync();
        log.LogInformation("Datos sintéticos: {B} calificaciones de Bolsa, {A} ajustes locales A, {Bb} ajustes locales B", nBolsa, nLocalA, nLocalB);
    }

    /// <summary>
    /// Historial sintético de documentos de carga (códigos DOC-AAAA-NNNNNN tomados de la secuencia real): 3 confirmados (con calificaciones ligadas por lote_id),
    /// 1 cancelado, 1 rechazado (con su informe de errores) y 1 fallido. Permite demostrar la trazabilidad sin cargar nada.
    /// </summary>
    private static async Task<int> SembrarDocumentos(NpgsqlConnection c, NpgsqlTransaction tx, List<long> idsA, List<long> idsB)
    {
        var usuarios = (await c.QueryAsync<(string Username, int Id, int Corredora)>("SELECT username, id, corredora_id FROM usuario", transaction: tx)).ToDictionary(u => u.Username);
        Actor ActorDe(string u) => new(usuarios[u].Id, u, usuarios[u].Corredora, "127.0.0.1", "seed");
        string Sha(string x) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes("demo-sintetico:" + x))).ToLowerInvariant();
        string J(object o) => System.Text.Json.JsonSerializer.Serialize(o);
        int n = 0;

        async Task<(Guid Id, string Codigo)> Lote(string usuario, string tipo, string nombre, string estado, int total, int validas, int error, int ins, int act, DateTime creado, bool confirmado)
        {
            var id = Guid.NewGuid();
            string codigo = (await c.ExecuteScalarAsync<string>(
                "INSERT INTO carga_lote (id, usuario_id, tipo, nombre_original, tamano_bytes, sha256, ip, estado, filas_total, filas_validas, filas_con_error, filas_insertadas, filas_actualizadas, " +
                "filas_rechazadas, tiempo_ms, creado_en, confirmado_en) VALUES (@id, @uid, @tipo, @nombre, @tam, @sha, '127.0.0.1'::inet, @estado, @total, @validas, @error, @ins, @act, 0, @ms, @creado, @conf) RETURNING codigo_documento",
                new { id, uid = usuarios[usuario].Id, tipo, nombre, tam = 1200L + total * 310L, sha = Sha(nombre), estado, total, validas, error, ins, act, ms = 40 + total * 3, creado, conf = confirmado ? creado.AddMinutes(4) : (DateTime?)null }, tx))!;
            n++;
            return (id, codigo);
        }
        async Task Staging(Guid id, int cuantos, bool conErrores)
        {
            await c.ExecuteAsync(
                "INSERT INTO carga_fila (lote_id, nro_fila, estado, ejercicio, mercado_codigo, instrumento, fecha_pago, secuencia_evento, numero_dividendo, tipo_sociedad, valor_historico, factores) " +
                "SELECT @id, g, 'OK', 2025, 'AC', 'DEMO-CARGA-' || g, DATE '2025-11-15', 310000 + g, 1, 'A', 1000, ARRAY[0.5, 0.3, 0.2]::numeric(18,8)[] || array_fill(0::numeric, ARRAY[27]) FROM generate_series(1, @cuantos) g",
                new { id, cuantos }, tx);
            if (!conErrores) return;
            await c.ExecuteAsync("UPDATE carga_fila SET estado = 'ERROR', factores = NULL, secuencia_evento = 9000, errores = @e::jsonb WHERE lote_id = @id AND nro_fila = 3",
                new { id, e = J(new[] { FactorCalculator.MensajeSecuencia }) }, tx);
            await c.ExecuteAsync("UPDATE carga_fila SET estado = 'ERROR', factores = NULL, errores = @e::jsonb WHERE lote_id = @id AND nro_fila = 5",
                new { id, e = J(new[] { FactorCalculator.MensajeSuma }) }, tx);
        }
        async Task Ligar(Guid id, IEnumerable<long> calif)
        {
            await c.ExecuteAsync("UPDATE calificacion SET lote_id = @id, via_ingreso = 'CSV_MONTOS' WHERE id = ANY(@ids)", new { id, ids = calif.ToArray() }, tx);
        }

        // 1) Confirmado: montos de la Corredora A (Analista de Operaciones), 8 calificaciones ligadas.
        var l1 = await Lote("analista.operaciones", "MONTOS", "montos_ajustes_corredoraA_noviembre.csv", "CONFIRMADO", 8, 8, 0, 8, 0, new DateTime(2026, 11, 9, 14, 20, 0, DateTimeKind.Utc), true);
        await Ligar(l1.Id, idsA.Take(8));
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_ANALIZADA", "carga_lote", l1.Id.ToString(), null, J(new { codigoDocumento = l1.Codigo, estado = "PREVISUALIZADO", filasTotal = 8, filasValidas = 8, filasConError = 0 }), l1.Id);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_CONFIRMADA", "carga_lote", l1.Id.ToString(), null,
            J(new { codigoDocumento = l1.Codigo, estado = "CONFIRMADO", insertadas = 8, actualizadas = 0, rechazadas = 0, calificacionesInsertadas = idsA.Take(8).ToArray(), calificacionesActualizadas = Array.Empty<long>() }), l1.Id);
        // 2) Confirmado: montos cargados por el Supervisor, 4 calificaciones.
        var l2 = await Lote("supervisor", "MONTOS", "montos_complemento_supervisor.csv", "CONFIRMADO", 4, 4, 0, 4, 0, new DateTime(2026, 11, 12, 10, 5, 0, DateTimeKind.Utc), true);
        await Ligar(l2.Id, idsA.Skip(8).Take(4));
        await Bitacora.RegistrarAsync(c, tx, ActorDe("supervisor"), "CARGA_ANALIZADA", "carga_lote", l2.Id.ToString(), null, J(new { codigoDocumento = l2.Codigo, estado = "PREVISUALIZADO", filasTotal = 4, filasValidas = 4, filasConError = 0 }), l2.Id);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("supervisor"), "CARGA_CONFIRMADA", "carga_lote", l2.Id.ToString(), null,
            J(new { codigoDocumento = l2.Codigo, estado = "CONFIRMADO", insertadas = 4, actualizadas = 0, rechazadas = 0, calificacionesInsertadas = idsA.Skip(8).Take(4).ToArray(), calificacionesActualizadas = Array.Empty<long>() }), l2.Id);
        // 3) Confirmado en la Corredora B (aislamiento: la A no lo ve).
        var l3 = await Lote("supervisor.b", "MONTOS", "montos_corredoraB_noviembre.csv", "CONFIRMADO", 4, 4, 0, 4, 0, new DateTime(2026, 11, 16, 16, 40, 0, DateTimeKind.Utc), true);
        await Ligar(l3.Id, idsB.Take(4));
        await Bitacora.RegistrarAsync(c, tx, ActorDe("supervisor.b"), "CARGA_ANALIZADA", "carga_lote", l3.Id.ToString(), null, J(new { codigoDocumento = l3.Codigo, estado = "PREVISUALIZADO", filasTotal = 4, filasValidas = 4, filasConError = 0 }), l3.Id);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("supervisor.b"), "CARGA_CONFIRMADA", "carga_lote", l3.Id.ToString(), null,
            J(new { codigoDocumento = l3.Codigo, estado = "CONFIRMADO", insertadas = 4, actualizadas = 0, rechazadas = 0, calificacionesInsertadas = idsB.Take(4).ToArray(), calificacionesActualizadas = Array.Empty<long>() }), l3.Id);
        // 4) Cancelado por el usuario en la previsualización (el código queda consumido).
        var l4 = await Lote("analista.operaciones", "FACTORES", "factores_prueba_cancelada.csv", "CANCELADO", 25, 25, 0, 0, 0, new DateTime(2026, 11, 18, 9, 30, 0, DateTimeKind.Utc), false);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_ANALIZADA", "carga_lote", l4.Id.ToString(), null, J(new { codigoDocumento = l4.Codigo, estado = "PREVISUALIZADO", filasTotal = 25, filasValidas = 25, filasConError = 0 }), l4.Id);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_CANCELADA", "carga_lote", l4.Id.ToString(), null, J(new { codigoDocumento = l4.Codigo, estado = "CANCELADO" }), l4.Id);
        // 5) Rechazado por 2 filas con error (todo o nada); conserva el informe de errores.
        var l5 = await Lote("analista.operaciones", "FACTORES", "factores_con_errores.csv", "RECHAZADO", 6, 4, 2, 0, 0, new DateTime(2026, 11, 23, 11, 15, 0, DateTimeKind.Utc), false);
        await Staging(l5.Id, 6, true);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_RECHAZADA", "carga_lote", l5.Id.ToString(), null, J(new { codigoDocumento = l5.Codigo, estado = "RECHAZADO", filasTotal = 6, filasValidas = 4, filasConError = 2 }), l5.Id);
        // 6) Fallido: la confirmación se revirtió por completo (todo o nada).
        var l6 = await Lote("analista.operaciones", "FACTORES", "factores_conflicto_simultaneo.csv", "FALLIDO", 3, 3, 0, 0, 0, new DateTime(2026, 11, 26, 15, 0, 0, DateTimeKind.Utc), false);
        await Staging(l6.Id, 3, false);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_ANALIZADA", "carga_lote", l6.Id.ToString(), null, J(new { codigoDocumento = l6.Codigo, estado = "PREVISUALIZADO", filasTotal = 3, filasValidas = 3, filasConError = 0 }), l6.Id);
        await Bitacora.RegistrarAsync(c, tx, ActorDe("analista.operaciones"), "CARGA_FALLIDA", "carga_lote", l6.Id.ToString(), null, J(new { codigoDocumento = l6.Codigo, estado = "FALLIDO", sqlState = "40001" }), l6.Id);
        return n;
    }

    private static async Task<long> InsertarAjuste(NpgsqlConnection c, NpgsqlTransaction tx, (string Mercado, string Nemo, int Ejercicio, DateOnly Fecha, long Seq, string Desc) b, int corredora, string user, Random rnd)
    {
        var montos = new decimal[30];
        for (int k = 0; k < rnd.Next(2, 5); k++) montos[rnd.Next(12)] = rnd.Next(1, 150) * 1_000_000m;
        if (montos.Take(12).Sum() == 0) montos[1] = 30_000_000m;
        var calc = FactorCalculator.Calcular(montos);
        var v = new ValoresCalif(b.Ejercicio, b.Mercado, b.Nemo, b.Fecha, b.Desc + " (ajuste local)", b.Seq, null, null, 1500m, null, false, calc.Factores, montos, "MANUAL_MONTOS");
        return await CalificacionesEndpoints.Insertar(c, tx, v, corredora, user);
    }
}
