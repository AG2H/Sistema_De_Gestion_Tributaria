using System.Globalization;
using System.Text;
using Dapper;
using Npgsql;
using Nuam.Api.Domain;
using Nuam.Api.Infrastructure;

namespace Nuam.Api.Endpoints;

/// <summary>Fila tal como sale de la base (Dapper mapea snake_case a PascalCase).</summary>
public sealed class CalifRow
{
    public long Id { get; set; }
    public int Ejercicio { get; set; }
    public string Mercado { get; set; } = "";
    public string Instrumento { get; set; } = "";
    public string FechaPago { get; set; } = "";
    public string? Descripcion { get; set; }
    public long SecuenciaEvento { get; set; }
    public long? NumeroDividendo { get; set; }
    public string? TipoSociedad { get; set; }
    public string? ValorHistorico { get; set; }
    public string? FactorActualizacion { get; set; }
    public bool AcogidoIsfut { get; set; }
    public string Origen { get; set; } = "";
    public int? CorredoraId { get; set; }
    public string ViaIngreso { get; set; } = "";
    public string[] Factores { get; set; } = Array.Empty<string>();
    public string[]? Montos { get; set; }
    public DateTime FechaActualizacion { get; set; }
    public string? UsuarioActualizacion { get; set; }
    public Guid? LoteId { get; set; }
    public string? CodigoDocumento { get; set; }

    public CalificacionDto ADto() => new(Id, Ejercicio, Mercado, Instrumento, FechaPago, Descripcion, SecuenciaEvento, ValorHistorico,
        FactorActualizacion, AcogidoIsfut, Origen, Factores, Montos, DateTime.SpecifyKind(FechaActualizacion, DateTimeKind.Utc), UsuarioActualizacion,
        NumeroDividendo, TipoSociedad, ViaIngreso, CorredoraId, LoteId, CodigoDocumento);
}

/// <summary>Valores ya validados de una calificación, listos para persistir.</summary>
public sealed record ValoresCalif(int Ejercicio, string Mercado, string Instrumento, DateOnly FechaPago, string? Descripcion, long Secuencia,
    long? NumeroDividendo, string? TipoSociedad, decimal? ValorHistorico, decimal? FactorActualizacion, bool AcogidoIsfut,
    decimal[] Factores, decimal[]? Montos, string Via);

public static class CalificacionesEndpoints
{
    public static readonly string[] Origenes = { "BOLSA", "CORREDOR" };

    public static void Map(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/calificaciones");
        g.MapGet("", Listar).RequireAuthorization(Politicas.Consulta);
        g.MapGet("{id:long}", ObtenerPorId).RequireAuthorization(Politicas.Consulta);
        g.MapPost("calcular", Calcular).RequireAuthorization(Politicas.Ingreso);
        g.MapPost("", Crear).RequireAuthorization(Politicas.Ingreso);
        g.MapPut("{id:long}", Actualizar).RequireAuthorization(Politicas.Edicion);
        g.MapDelete("{id:long}", Eliminar).RequireAuthorization(Politicas.Edicion);
    }

    // ---------------------------------------------------------------- reglas de visibilidad por rol
    /// <summary>Matriz 6.1: «Consultar ejercicios anteriores» no está permitido al Analista de Operaciones: solo ve el ejercicio vigente.</summary>
    private static bool SoloVigente(System.Security.Claims.ClaimsPrincipal u) =>
        !(u.Tiene(Roles.AnalistaTributario) || u.Tiene(Roles.Supervisor) || u.Tiene(Roles.Auditor));

    // ---------------------------------------------------------------- consulta
    private static async Task<IResult> Listar(HttpContext ctx, Db db, AppConfig cfg, string? mercado, string? origen, int? ejercicio, string? documento, int? pagina, int? tamano)
    {
        int pag = Math.Max(1, pagina ?? 1), tam = Math.Clamp(tamano ?? 50, 1, 200);
        origen = string.IsNullOrWhiteSpace(origen) ? null : origen.Trim().ToUpperInvariant();
        mercado = string.IsNullOrWhiteSpace(mercado) ? null : mercado.Trim().ToUpperInvariant();
        if (origen != null && !Origenes.Contains(origen)) return Problemas.Validacion(new Dictionary<string, string[]> { ["origen"] = new[] { "Origen no válido (BOLSA o CORREDOR)." } });
        if (mercado != null && mercado.Length > 3) return Problemas.Validacion(new Dictionary<string, string[]> { ["mercado"] = new[] { "Mercado no válido." } });
        documento = string.IsNullOrWhiteSpace(documento) ? null : documento.Trim().ToUpperInvariant();
        if (documento != null && !CodigoDocumento.EsValido(documento)) return Problemas.Validacion(new Dictionary<string, string[]> { ["documento"] = new[] { "Código de documento no válido (formato DOC-AAAA-NNNNNN)." } });

        if (SoloVigente(ctx.User))
        {
            if (ejercicio != null && ejercicio != cfg.EjercicioVigente)
                return Problemas.Simple(403, "Acceso denegado", $"Su rol solo puede consultar el ejercicio vigente ({cfg.EjercicioVigente}).");
            ejercicio = cfg.EjercicioVigente;
        }
        int cid = ctx.User.CorredoraId();

        var where = new StringBuilder("(c.origen = 'BOLSA' OR c.corredora_id = @cid)");
        var p = new DynamicParameters();
        p.Add("cid", cid);
        if (ejercicio != null) { where.Append(" AND c.ejercicio = @ejercicio"); p.Add("ejercicio", ejercicio.Value); }
        if (mercado != null) { where.Append(" AND c.mercado_codigo = @mercado"); p.Add("mercado", mercado); }
        if (origen != null) { where.Append(" AND c.origen = @origen"); p.Add("origen", origen); }
        // Con ?documento= se listan las calificaciones que ese documento de carga dejó escritas (no la vista efectiva).
        if (documento != null) { where.Append(" AND c.lote_id = (SELECT l.id FROM carga_lote l WHERE l.codigo_documento = @documento)"); p.Add("documento", documento); }
        p.Add("offset", (pag - 1) * tam); p.Add("limit", tam);

        string orden = " ORDER BY c.ejercicio DESC, c.mercado_codigo, i.nemotecnico, c.fecha_pago DESC, c.secuencia_evento OFFSET @offset LIMIT @limit";
        string sqlItems, sqlTotal;
        if (origen == null && documento == null)
        {
            // Vista efectiva: por cada llave (ejercicio, mercado, instrumento, fecha, secuencia) se muestra el ajuste del corredor si existe, y si no, el de Bolsa.
            string ef = $"SELECT DISTINCT ON (c.ejercicio, c.mercado_codigo, c.instrumento_id, c.fecha_pago, c.secuencia_evento) c.ejercicio, c.id " +
                        $"FROM calificacion c WHERE {where} " +
                        "ORDER BY c.ejercicio, c.mercado_codigo, c.instrumento_id, c.fecha_pago, c.secuencia_evento, (c.origen = 'CORREDOR') DESC";
            sqlTotal = $"WITH ef AS ({ef}) SELECT count(*) FROM ef";
            sqlItems = $"WITH ef AS ({ef}) SELECT {Sql.SelectCalificacion} FROM ef JOIN calificacion c ON c.ejercicio = ef.ejercicio AND c.id = ef.id " +
                       "JOIN instrumento i ON i.id = c.instrumento_id LEFT JOIN calificacion_monto m ON m.ejercicio = c.ejercicio AND m.calificacion_id = c.id " +
                       "LEFT JOIN carga_lote cl ON cl.id = c.lote_id" + orden;
        }
        else
        {
            sqlTotal = $"SELECT count(*) FROM calificacion c WHERE {where}";
            sqlItems = $"SELECT {Sql.SelectCalificacion} {Sql.FromCalificacion} WHERE {where}" + orden;
        }

        await using var conn = await db.Abrir(ctx.RequestAborted);
        int total = await conn.ExecuteScalarAsync<int>(sqlTotal, p);
        var filas = (await conn.QueryAsync<CalifRow>(sqlItems, p)).Select(f => f.ADto()).ToList();
        return Results.Ok(new PaginaDto<CalificacionDto>(total, pag, tam, filas));
    }

    internal static async Task<CalifRow?> BuscarVisible(NpgsqlConnection conn, NpgsqlTransaction? tx, long id, int cid) =>
        await conn.QueryFirstOrDefaultAsync<CalifRow>(
            $"SELECT {Sql.SelectCalificacion} {Sql.FromCalificacion} WHERE c.id = @id AND (c.origen = 'BOLSA' OR c.corredora_id = @cid)", new { id, cid }, tx);

    private static async Task<IResult> ObtenerPorId(HttpContext ctx, Db db, AppConfig cfg, long id)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var fila = await BuscarVisible(conn, null, id, ctx.User.CorredoraId());
        // Un registro de otra corredora o fuera del alcance del rol responde 404: no se revela que exista (PS-01.4).
        if (fila == null || (SoloVigente(ctx.User) && fila.Ejercicio != cfg.EjercicioVigente)) return Problemas.Simple(404, "No encontrado", "La calificación no existe.");
        return Results.Ok(fila.ADto());
    }

    // ---------------------------------------------------------------- cálculo
    private static IResult Calcular(CalcularRequest req)
    {
        var errores = new Dictionary<string, string[]>();
        if (req.Montos == null || req.Montos.Length != FactorCalculator.Cantidad)
            return Problemas.Validacion(new Dictionary<string, string[]> { ["montos"] = new[] { $"Se requieren {FactorCalculator.Cantidad} montos (casilleros 8 al 37)." } });
        var montos = LeerDecimales(req.Montos, 16, 2, "monto", errores, "montos");
        if (errores.Count > 0) return Problemas.Validacion(errores);
        var r = FactorCalculator.Calcular(montos);
        return Results.Ok(new CalcularResponse(r.Factores.Select(f => FactorCalculator.Formato(f, 8)).ToArray(),
            FactorCalculator.Formato(r.Suma8a19, 8), r.Valido, r.Mensajes));
    }

    internal static decimal[] LeerDecimales(string?[] textos, int maxEnteros, int maxDecimales, string nombre, Dictionary<string, string[]> errores, string campo)
    {
        var valores = new decimal[textos.Length];
        var msgs = new List<string>();
        for (int i = 0; i < textos.Length; i++)
        {
            var t = textos[i];
            if (string.IsNullOrWhiteSpace(t)) { valores[i] = 0m; continue; }
            if (!Numeros.TryParse(t, maxEnteros, maxDecimales, out valores[i]))
                msgs.Add($"El {nombre} del casillero {FactorCalculator.CodigoInicial + i} no es válido (solo dígitos y punto decimal, hasta {maxDecimales} decimales, sin signo).");
        }
        if (msgs.Count > 0) errores[campo] = msgs.ToArray();
        return valores;
    }

    // ---------------------------------------------------------------- validación común de altas y cambios
    internal sealed record Validado(ValoresCalif? Valores, Dictionary<string, string[]> Errores);

    internal static async Task<Validado> Validar(CalificacionRequest r, NpgsqlConnection conn, NpgsqlTransaction? tx, bool claveSoloLectura, CalifRow? existente)
    {
        var errores = new Dictionary<string, string[]>();
        void Err(string campo, string msg) => errores[campo] = errores.TryGetValue(campo, out var a) ? a.Append(msg).ToArray() : new[] { msg };

        string? modo = r.Modo?.Trim().ToUpperInvariant();
        if (modo != "MONTOS" && modo != "FACTORES") Err("modo", "El modo debe ser MONTOS o FACTORES.");

        int ejercicio; string mercado, instrumento; DateOnly fecha; long secuencia; long? numDiv; string? tipoSoc;
        if (claveSoloLectura && existente != null)
        {
            ejercicio = existente.Ejercicio; mercado = existente.Mercado; instrumento = existente.Instrumento;
            fecha = DateOnly.ParseExact(existente.FechaPago, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            secuencia = existente.SecuenciaEvento; numDiv = r.NumeroDividendo ?? existente.NumeroDividendo; tipoSoc = existente.TipoSociedad;
        }
        else
        {
            ejercicio = r.Ejercicio ?? 0;
            if (ejercicio < 2018 || ejercicio > 2030) Err("ejercicio", "El ejercicio debe estar entre 2018 y 2030.");
            mercado = (r.Mercado ?? "").Trim().ToUpperInvariant();
            if (mercado.Length == 0) Err("mercado", "El mercado es obligatorio.");
            else if (await conn.ExecuteScalarAsync<int>("SELECT count(*) FROM mercado WHERE codigo = @mercado", new { mercado }, tx) == 0) Err("mercado", "El mercado no existe.");
            instrumento = (r.Instrumento ?? "").Trim();
            if (instrumento.Length == 0 || instrumento.Length > 50) Err("instrumento", "El instrumento es obligatorio (máximo 50 caracteres).");
            else if (CsvLoteValidator.EmpiezaConFormula(instrumento) || !instrumento.All(ch => char.IsLetterOrDigit(ch) || ch is ' ' or '-' or '_' or '.' or '&'))
                Err("instrumento", "El instrumento contiene caracteres no permitidos.");
            if (!DateOnly.TryParseExact((r.FechaPago ?? "").Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out fecha))
                Err("fechaPago", "La fecha de pago es obligatoria (formato AAAA-MM-DD).");
            secuencia = r.SecuenciaEvento ?? 0;
            if (secuencia <= 10000) Err("secuenciaEvento", FactorCalculator.MensajeSecuencia);
            numDiv = r.NumeroDividendo;
            if (numDiv is < 0 or > 9_999_999_999L) Err("numeroDividendo", "El número de dividendo admite hasta 10 dígitos.");
            tipoSoc = string.IsNullOrWhiteSpace(r.TipoSociedad) ? null : r.TipoSociedad.Trim().ToUpperInvariant();
            if (tipoSoc != null && tipoSoc != "A" && tipoSoc != "C") Err("tipoSociedad", "El tipo de sociedad debe ser A o C.");
        }

        string? descripcion = string.IsNullOrWhiteSpace(r.Descripcion) ? null : r.Descripcion.Trim();
        if (descripcion != null && (descripcion.Length > 200 || descripcion.Any(char.IsControl))) Err("descripcion", "La descripción admite hasta 200 caracteres sin caracteres de control.");

        decimal? valorHist = null, factorAct = null;
        if (!string.IsNullOrWhiteSpace(r.ValorHistorico))
        {
            if (!Numeros.TryParse(r.ValorHistorico, 16, 2, out var vh)) Err("valorHistorico", "El valor histórico debe ser numérico con hasta 2 decimales.");
            else valorHist = vh;
        }
        if (!string.IsNullOrWhiteSpace(r.FactorActualizacion))
        {
            if (!Numeros.TryParse(r.FactorActualizacion, 6, 8, out var fa)) Err("factorActualizacion", "El factor de actualización debe ser numérico con hasta 8 decimales.");
            else factorAct = fa;
        }

        decimal[] factores = new decimal[FactorCalculator.Cantidad]; decimal[]? montos = null;
        if (modo == "MONTOS")
        {
            if (r.Montos == null || r.Montos.Length != FactorCalculator.Cantidad) Err("montos", $"Se requieren {FactorCalculator.Cantidad} montos (casilleros 8 al 37).");
            else
            {
                montos = LeerDecimales(r.Montos, 16, 2, "monto", errores, "montos");
                if (!errores.ContainsKey("montos"))
                {
                    var calc = FactorCalculator.Calcular(montos);
                    factores = calc.Factores;
                    foreach (var m in calc.Mensajes) Err("factores", m);
                }
            }
        }
        else if (modo == "FACTORES")
        {
            if (r.Factores == null || r.Factores.Length != FactorCalculator.Cantidad) Err("factores", $"Se requieren {FactorCalculator.Cantidad} factores (8 al 37).");
            else
            {
                factores = LeerDecimales(r.Factores, 1, 8, "factor", errores, "factores");
                if (!errores.ContainsKey("factores"))
                    foreach (var m in FactorCalculator.ValidarFactores(factores)) Err("factores", m);
            }
        }

        if (errores.Count > 0) return new Validado(null, errores);
        string via = modo == "MONTOS" ? "MANUAL_MONTOS" : "MANUAL_FACTORES";
        return new Validado(new ValoresCalif(ejercicio, mercado, instrumento, fecha, descripcion, secuencia, numDiv, tipoSoc, valorHist, factorAct, r.AcogidoIsfut ?? false, factores, montos, via), errores);
    }

    // ---------------------------------------------------------------- persistencia
    private static DynamicParameters ParametrosFactoresMontos(DynamicParameters p, ValoresCalif v)
    {
        for (int i = 0; i < 30; i++) p.Add("f" + (i + 1), v.Factores[i]);
        if (v.Montos != null) for (int i = 0; i < 30; i++) p.Add("m" + (i + 1), v.Montos[i]);
        return p;
    }

    internal static async Task<long> Insertar(NpgsqlConnection conn, NpgsqlTransaction tx, ValoresCalif v, int cid, string username)
    {
        // Instrumento: si no existe se crea como NO inscrito (se registra a mano, HDU-02).
        long instrumentoId = await conn.ExecuteScalarAsync<long>(
            "INSERT INTO instrumento (mercado_codigo, nemotecnico, inscrito, tipo_sociedad) VALUES (@mercado, @inst, false, @tipo) " +
            "ON CONFLICT (mercado_codigo, nemotecnico) DO UPDATE SET tipo_sociedad = COALESCE(instrumento.tipo_sociedad, EXCLUDED.tipo_sociedad) RETURNING id",
            new { mercado = v.Mercado, inst = v.Instrumento, tipo = v.TipoSociedad }, tx);

        var p = new DynamicParameters(new { v.Ejercicio, v.Mercado, instrumentoId, fecha = v.FechaPago.ToString("yyyy-MM-dd"), v.Descripcion, v.Secuencia,
            v.NumeroDividendo, v.ValorHistorico, v.FactorActualizacion, v.AcogidoIsfut, cid, via = v.Via, username });
        ParametrosFactoresMontos(p, v);
        long id = await conn.ExecuteScalarAsync<long>(
            "INSERT INTO calificacion (ejercicio, mercado_codigo, instrumento_id, fecha_pago, descripcion, secuencia_evento, numero_dividendo, valor_historico, " +
            "factor_actualizacion, acogido_isfut, origen, corredora_id, via_ingreso, usuario_actualizacion, " + Sql.ColumnasInsertFactores + ") " +
            $"VALUES (@Ejercicio, @Mercado, @instrumentoId, @fecha::date, @Descripcion, @Secuencia, @NumeroDividendo, @ValorHistorico, @FactorActualizacion, @AcogidoIsfut, " +
            $"'CORREDOR', @cid, @via, @username, {Sql.ParametrosFactores}) RETURNING id", p, tx);
        if (v.Montos != null)
            await conn.ExecuteAsync($"INSERT INTO calificacion_monto (ejercicio, calificacion_id, {Sql.ColumnasInsertMontos}) VALUES (@Ejercicio, @id, {Sql.ParametrosMontos})",
                ParametrosFactoresMontos(new DynamicParameters(new { v.Ejercicio, id }), v), tx);
        return id;
    }

    internal static async Task Modificar(NpgsqlConnection conn, NpgsqlTransaction tx, int ejercicio, long id, ValoresCalif v, string username)
    {
        var p = new DynamicParameters(new { ejercicio, id, v.Descripcion, v.NumeroDividendo, v.ValorHistorico, v.FactorActualizacion, v.AcogidoIsfut, via = v.Via, username });
        ParametrosFactoresMontos(p, v);
        await conn.ExecuteAsync(
            "UPDATE calificacion SET descripcion = @Descripcion, numero_dividendo = @NumeroDividendo, valor_historico = @ValorHistorico, " +
            "factor_actualizacion = @FactorActualizacion, acogido_isfut = @AcogidoIsfut, via_ingreso = @via, usuario_actualizacion = @username, actualizado_en = now(), " +
            "lote_id = NULL, " +   // una edición manual desvincula la fila del documento de carga (queda en la bitácora: «antes» trae el lote_id)
            
            $"{Sql.AsignacionFactores} WHERE ejercicio = @ejercicio AND id = @id", p, tx);
        if (v.Montos != null)
            await conn.ExecuteAsync($"INSERT INTO calificacion_monto (ejercicio, calificacion_id, {Sql.ColumnasInsertMontos}) VALUES (@ejercicio, @id, {Sql.ParametrosMontos}) " +
                $"ON CONFLICT (ejercicio, calificacion_id) DO UPDATE SET {Sql.AsignacionMontosExcluded}",
                ParametrosFactoresMontos(new DynamicParameters(new { ejercicio, id }), v), tx);
        else
            await conn.ExecuteAsync("DELETE FROM calificacion_monto WHERE ejercicio = @ejercicio AND calificacion_id = @id", new { ejercicio, id }, tx);
    }

    internal static Task<string?> Snapshot(NpgsqlConnection conn, NpgsqlTransaction tx, int ejercicio, long id) =>
        conn.ExecuteScalarAsync<string?>(
            "SELECT (to_jsonb(c) || jsonb_build_object('montos', (SELECT to_jsonb(m) - 'ejercicio' - 'calificacion_id' FROM calificacion_monto m " +
            "WHERE m.ejercicio = c.ejercicio AND m.calificacion_id = c.id)))::text FROM calificacion c WHERE c.ejercicio = @ejercicio AND c.id = @id",
            new { ejercicio, id }, tx);

    private static async Task<bool> EjercicioCerrado(NpgsqlConnection conn, NpgsqlTransaction tx, int ejercicio) =>
        await conn.ExecuteScalarAsync<bool>("SELECT COALESCE((SELECT cerrado FROM ejercicio WHERE anio = @ejercicio), true)", new { ejercicio }, tx);

    private static IResult Cerrado(int ejercicio) => Problemas.Simple(409, "Ejercicio cerrado", $"El ejercicio {ejercicio} está cerrado: no admite altas, cambios ni bajas.");

    // ---------------------------------------------------------------- alta (HDU-02 / HDU-03)
    private static async Task<IResult> Crear(HttpContext ctx, Db db, CalificacionRequest req)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        var val = await Validar(req, conn, tx, false, null);
        if (val.Valores == null) return Problemas.Validacion(val.Errores);
        var v = val.Valores;
        int cid = ctx.User.CorredoraId();

        if (await EjercicioCerrado(conn, tx, v.Ejercicio)) return Cerrado(v.Ejercicio);

        // Si ya existe un dato de Bolsa con la misma llave, sobreescribirlo exige autorización del Supervisor: se hace desde «modificar».
        bool existeBolsa = await conn.ExecuteScalarAsync<bool>(
            "SELECT EXISTS (SELECT 1 FROM calificacion c JOIN instrumento i ON i.id = c.instrumento_id WHERE c.ejercicio = @Ejercicio AND c.mercado_codigo = @Mercado " +
            "AND i.nemotecnico = @Instrumento AND c.fecha_pago = @fecha::date AND c.secuencia_evento = @Secuencia AND c.origen = 'BOLSA')",
            new { v.Ejercicio, v.Mercado, v.Instrumento, fecha = v.FechaPago.ToString("yyyy-MM-dd"), v.Secuencia }, tx);
        if (existeBolsa)
            return Problemas.Simple(409, "Dato de Bolsa existente", "Ya existe una calificación de Bolsa con la misma llave. Sobreescribirla requiere la autorización del Supervisor (use «modificar»).");

        long id;
        try { id = await Insertar(conn, tx, v, cid, ctx.User.Username()); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        { return Problemas.Simple(409, "Duplicado", "Ya existe una calificación con la misma llave de negocio (ejercicio, mercado, instrumento, fecha y secuencia)."); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.CheckViolation)
        { return Problemas.Validacion(new Dictionary<string, string[]> { ["factores"] = new[] { FactorCalculator.MensajeSuma } }); }

        var despues = await Snapshot(conn, tx, v.Ejercicio, id);
        await Bitacora.RegistrarAsync(conn, tx, Actor.De(ctx), "CREAR", "calificacion", id.ToString(), null, despues);
        await tx.CommitAsync(ctx.RequestAborted);

        var fila = await BuscarVisible(conn, null, id, cid);
        return Results.Created($"/api/calificaciones/{id}", fila!.ADto());
    }

    // ---------------------------------------------------------------- modificación (HDU-05: prevalencia local y doble control)
    private static async Task<IResult> Actualizar(HttpContext ctx, Db db, long id, CalificacionRequest req)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        int cid = ctx.User.CorredoraId();
        var actual = await BuscarVisible(conn, tx, id, cid);
        if (actual == null) return Problemas.Simple(404, "No encontrado", "La calificación no existe.");
        if (await EjercicioCerrado(conn, tx, actual.Ejercicio)) return Cerrado(actual.Ejercicio);

        var val = await Validar(req, conn, tx, true, actual);
        if (val.Valores == null) return Problemas.Validacion(val.Errores);
        var v = val.Valores;
        var actor = Actor.De(ctx);
        string username = ctx.User.Username();

        if (actual.Origen == "BOLSA")
        {
            // La base de Bolsa nunca se modifica: se crea (o actualiza) el ajuste local del corredor. Exige Supervisor y justificación.
            if (!ctx.User.Tiene(Roles.Supervisor))
                return Problemas.Simple(403, "Autorización requerida", "Sobreescribir un dato de Bolsa requiere la autorización del Supervisor.");
            string just = (req.Justificacion ?? "").Trim();
            if (just.Length < 10)
                return Problemas.Validacion(new Dictionary<string, string[]> { ["justificacion"] = new[] { "La justificación es obligatoria (mínimo 10 caracteres)." } });
            if (actual.SecuenciaEvento <= 10000)
                return Problemas.Simple(409, "No se puede crear el ajuste local", "La secuencia del evento de Bolsa es ≤ 10.000 y los ajustes locales exigen una secuencia mayor (regla pendiente D09 con el cliente).");

            long? propio = await conn.ExecuteScalarAsync<long?>(
                "SELECT id FROM calificacion WHERE ejercicio = @e AND mercado_codigo = @m AND instrumento_id = (SELECT id FROM instrumento WHERE mercado_codigo = @m AND nemotecnico = @i) " +
                "AND fecha_pago = @f::date AND secuencia_evento = @s AND origen = 'CORREDOR' AND corredora_id = @cid",
                new { e = actual.Ejercicio, m = actual.Mercado, i = actual.Instrumento, f = actual.FechaPago, s = actual.SecuenciaEvento, cid }, tx);
            var bolsaJson = await Snapshot(conn, tx, actual.Ejercicio, actual.Id);
            long destino; string? antes = null;
            if (propio != null)
            {
                destino = propio.Value;
                antes = await Snapshot(conn, tx, actual.Ejercicio, destino);
                await Modificar(conn, tx, actual.Ejercicio, destino, v, username);
            }
            else destino = await Insertar(conn, tx, v, cid, username);
            var despuesJson = await Snapshot(conn, tx, actual.Ejercicio, destino);
            var detalle = System.Text.Json.JsonSerializer.Serialize(new { justificacion = just, bolsaId = actual.Id, ajusteLocalId = destino });
            await Bitacora.RegistrarAsync(conn, tx, actor, "SOBREESCRITURA_BOLSA", "calificacion", destino.ToString(), antes ?? bolsaJson,
                despuesJson == null ? detalle : $"{{\"autorizacion\":{detalle},\"registro\":{despuesJson}}}");
            await tx.CommitAsync(ctx.RequestAborted);
            return Results.Ok((await BuscarVisible(conn, null, destino, cid))!.ADto());
        }

        var antesJson = await Snapshot(conn, tx, actual.Ejercicio, actual.Id);
        try { await Modificar(conn, tx, actual.Ejercicio, actual.Id, v, username); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.CheckViolation)
        { return Problemas.Validacion(new Dictionary<string, string[]> { ["factores"] = new[] { FactorCalculator.MensajeSuma } }); }
        var despues = await Snapshot(conn, tx, actual.Ejercicio, actual.Id);
        await Bitacora.RegistrarAsync(conn, tx, actor, "MODIFICAR", "calificacion", actual.Id.ToString(), antesJson, despues);
        await tx.CommitAsync(ctx.RequestAborted);
        return Results.Ok((await BuscarVisible(conn, null, actual.Id, cid))!.ADto());
    }

    // ---------------------------------------------------------------- baja
    private static async Task<IResult> Eliminar(HttpContext ctx, Db db, long id)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        var actual = await BuscarVisible(conn, tx, id, ctx.User.CorredoraId());
        if (actual == null) return Problemas.Simple(404, "No encontrado", "La calificación no existe.");
        if (actual.Origen == "BOLSA") return Problemas.Simple(403, "Acceso denegado", "Los registros de Bolsa no se pueden eliminar: la base de Bolsa no se modifica.");
        if (await EjercicioCerrado(conn, tx, actual.Ejercicio)) return Cerrado(actual.Ejercicio);

        var antes = await Snapshot(conn, tx, actual.Ejercicio, actual.Id);
        await conn.ExecuteAsync("DELETE FROM calificacion WHERE ejercicio = @e AND id = @id", new { e = actual.Ejercicio, id = actual.Id }, tx);
        await Bitacora.RegistrarAsync(conn, tx, Actor.De(ctx), "ELIMINAR", "calificacion", actual.Id.ToString(), antes, null);
        await tx.CommitAsync(ctx.RequestAborted);
        return Results.NoContent();
    }
}
