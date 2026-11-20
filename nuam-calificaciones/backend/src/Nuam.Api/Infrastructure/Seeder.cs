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
            try { conn = await db.Abrir(); break; }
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
        // Ajustes locales de la Corredora A (sobrescriben llaves de Bolsa del ejercicio 2025) y de la B.
        for (int i = 0; i < 12; i++)
        {
            var b = bolsa2025[i * 11 + 3];
            await InsertarAjuste(c, tx, b, corredoras[0], "analista.tributario", rnd);
            nLocalA++;
        }
        for (int i = 0; i < 4; i++)
        {
            var b = bolsa2025[i * 17 + 5];
            await InsertarAjuste(c, tx, b, corredoras[1], "analista.b", rnd);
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
        await Bitacora.RegistrarAsync(c, tx, new Actor(null, "sistema", null, null, "seed"), "SEED_DATOS", "sistema", null, null,
            System.Text.Json.JsonSerializer.Serialize(new { bolsa = nBolsa, ajustesCorredoraA = nLocalA, ajustesCorredoraB = nLocalB, sintetico = true }));
        await tx.CommitAsync();
        log.LogInformation("Datos sintéticos: {B} calificaciones de Bolsa, {A} ajustes locales A, {Bb} ajustes locales B", nBolsa, nLocalA, nLocalB);
    }

    private static async Task InsertarAjuste(NpgsqlConnection c, NpgsqlTransaction tx, (string Mercado, string Nemo, int Ejercicio, DateOnly Fecha, long Seq, string Desc) b, int corredora, string user, Random rnd)
    {
        var montos = new decimal[30];
        for (int k = 0; k < rnd.Next(2, 5); k++) montos[rnd.Next(12)] = rnd.Next(1, 150) * 1_000_000m;
        if (montos.Take(12).Sum() == 0) montos[1] = 30_000_000m;
        var calc = FactorCalculator.Calcular(montos);
        var v = new ValoresCalif(b.Ejercicio, b.Mercado, b.Nemo, b.Fecha, b.Desc + " (ajuste local)", b.Seq, null, null, 1500m, null, false, calc.Factores, montos, "MANUAL_MONTOS");
        await CalificacionesEndpoints.Insertar(c, tx, v, corredora, user);
    }
}
