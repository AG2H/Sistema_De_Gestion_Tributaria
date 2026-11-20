using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;
using Npgsql;
using NpgsqlTypes;
using Nuam.Api.Domain;
using Nuam.Api.Infrastructure;

namespace Nuam.Api.Endpoints;

public sealed class LoteRow
{
    public Guid Id { get; set; }
    public int UsuarioId { get; set; }
    public string Tipo { get; set; } = "";
    public string NombreOriginal { get; set; } = "";
    public long TamanoBytes { get; set; }
    public string Sha256 { get; set; } = "";
    public string Estado { get; set; } = "";
    public int FilasTotal { get; set; }
    public int FilasValidas { get; set; }
    public int FilasConError { get; set; }
    public int FilasInsertadas { get; set; }
    public int FilasActualizadas { get; set; }
    public int FilasRechazadas { get; set; }
    public DateTime CreadoEn { get; set; }
    public DateTime? ConfirmadoEn { get; set; }
    public int Cid { get; set; }
    public string Usuario { get; set; } = "";
}

public sealed class FilaPreviaRow
{
    public int NroFila { get; set; }
    public string Estado { get; set; } = "";
    public string? Ejercicio { get; set; }
    public string? MercadoCodigo { get; set; }
    public string? Instrumento { get; set; }
    public string? Fecha { get; set; }
    public string? SecuenciaEvento { get; set; }
    public string[]? Factores { get; set; }
    public string[]? Montos { get; set; }
    public string? Errores { get; set; }
}

public static class CargasEndpoints
{
    private static readonly string[] MimePermitidos = { "text/csv", "application/csv", "application/vnd.ms-excel", "text/plain" };

    public static void Map(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/cargas").RequireAuthorization(Politicas.Carga);
        g.MapGet("plantilla", Plantilla);
        g.MapGet("formato", Formato);
        g.MapPost("", Analizar).RequireRateLimiting("cargas");
        g.MapGet("", Historial);
        g.MapGet("{id:guid}", Detalle);
        g.MapGet("{id:guid}/previsualizacion", Previsualizacion);
        g.MapPost("{id:guid}/confirmar", Confirmar).RequireRateLimiting("cargas");
        g.MapDelete("{id:guid}", Cancelar);
    }

    private static bool TryTipo(string? t, out TipoCarga tipo)
    {
        tipo = default;
        switch ((t ?? "").Trim().ToUpperInvariant())
        {
            case "FACTOR": case "FACTORES": tipo = TipoCarga.Factor; return true;
            case "MONTO": case "MONTOS": tipo = TipoCarga.Monto; return true;
            default: return false;
        }
    }
    private static string TipoDb(TipoCarga t) => t == TipoCarga.Factor ? "FACTORES" : "MONTOS";

    // ---------------------------------------------------------------- plantilla y formato
    private static IResult Plantilla(string? tipo)
    {
        if (!TryTipo(tipo, out var t)) return Problemas.Validacion(new Dictionary<string, string[]> { ["tipo"] = new[] { "El tipo debe ser FACTOR o MONTO." } });
        var cab = CsvLoteValidator.Cabecera(t);
        var ejemplo = new List<string> { "2025", "AC", "EJEMPLO-SINTETICO", "31-12-2025", "100001", "1", "A", "1000" };
        if (t == TipoCarga.Factor)
        {
            // Mismos datos que la homologación del HDU: 0.52277431 + 0.17400052 + 0 + 0.30322517 = 1.00000000
            var f = new[] { "0.52277431", "0.17400052", "0", "0.30322517" };
            for (int i = 0; i < 30; i++) ejemplo.Add(i < f.Length ? f[i] : "0");
        }
        else
        {
            var m = new[] { "192770580", "64161878", "0", "111812860" };
            for (int i = 0; i < 30; i++) ejemplo.Add(i < m.Length ? m[i] : "0");
        }
        string csv = string.Join(';', cab) + "\r\n" + string.Join(';', ejemplo) + "\r\n";
        return Results.File(Encoding.UTF8.GetBytes(csv), "text/csv; charset=utf-8", $"plantilla_carga_{(t == TipoCarga.Factor ? "factor" : "monto")}.csv");
    }

    private static IResult Formato(string? tipo)
    {
        if (!TryTipo(tipo, out var t)) return Problemas.Validacion(new Dictionary<string, string[]> { ["tipo"] = new[] { "El tipo debe ser FACTOR o MONTO." } });
        var cab = CsvLoteValidator.Cabecera(t);
        var cols = new List<ColumnaFormato>
        {
            new(1, cab[0], "Numero", 4, true, "AAAA (ejercicio comercial abierto)"),
            new(2, cab[1], "Texto", 3, true, "Código de mercado del catálogo (AC, CFI, FM)"),
            new(3, cab[2], "Texto", 50, true, "Nemotécnico; no puede comenzar con =, +, - o @"),
            new(4, cab[3], "Fecha", 10, true, "DD-MM-AAAA"),
            new(5, cab[4], "Numero", 10, true, "Entero mayor a 10.000"),
            new(6, cab[5], "Numero", 10, false, "Entero"),
            new(7, cab[6], "Texto", 1, false, "A (abierta) o C (cerrada)"),
            new(8, cab[7], "Numero", 10, false, "Hasta 2 decimales, punto decimal"),
        };
        for (int i = 0; i < 30; i++)
            cols.Add(t == TipoCarga.Factor
                ? new(9 + i, cab[8 + i], "Numero", 9, false, "1 entero y hasta 8 decimales (punto decimal), entre 0 y 1; vacío = 0")
                : new(9 + i, cab[8 + i], "Numero", 18, false, "Monto en pesos, hasta 2 decimales (punto decimal), sin signo; vacío = 0"));
        return Results.Ok(cols);   // delimitador «;», decimal «.», UTF-8, máximo 5.000 filas y 10 MB: ver docs/API.md
    }

    // ---------------------------------------------------------------- FASE 1: análisis
    private static async Task<IResult> Analizar(HttpContext ctx, Db db)
    {
        var sw = Stopwatch.StartNew();
        var actor = Actor.De(ctx);
        if (!ctx.Request.HasFormContentType) return Problemas.Simple(415, "Tipo de contenido no admitido", "Se espera multipart/form-data con los campos «archivo» y «tipo».");
        IFormCollection form;
        try { form = await ctx.Request.ReadFormAsync(ctx.RequestAborted); }
        catch (InvalidDataException) { return Problemas.Simple(413, "Archivo demasiado grande", "El archivo supera el tamaño máximo de 10 MB."); }

        if (!TryTipo(form["tipo"], out var tipo)) return Problemas.Validacion(new Dictionary<string, string[]> { ["tipo"] = new[] { "El tipo debe ser FACTOR o MONTO." } });
        var file = form.Files.GetFile("archivo");
        if (file == null) return Problemas.Validacion(new Dictionary<string, string[]> { ["archivo"] = new[] { "Debe adjuntar un archivo CSV." } });

        // El nombre del archivo solo se usa como dato descriptivo: nunca como ruta (no se guarda en disco).
        string nombre = Path.GetFileName(file.FileName ?? "");
        nombre = new string(nombre.Where(c => !char.IsControl(c)).ToArray());
        if (nombre.Length > 255) nombre = nombre[^255..];

        async Task<IResult> Rechazar(IResult respuesta, string motivo)
        {
            await Bitacora.RegistrarAsync(db, actor, "CARGA_RECHAZADA", "carga_lote", null,
                JsonSerializer.Serialize(new { nombre, tamanoBytes = file.Length, motivo }));
            return respuesta;
        }

        if (!nombre.EndsWith(".csv", StringComparison.OrdinalIgnoreCase))
            return await Rechazar(Problemas.Validacion(new Dictionary<string, string[]> { ["archivo"] = new[] { "Solo se aceptan archivos con extensión .csv." } }), "extensión no permitida");
        string mime = (file.ContentType ?? "").Split(';')[0].Trim().ToLowerInvariant();
        if (!MimePermitidos.Contains(mime))
            return await Rechazar(Problemas.Simple(415, "Tipo de archivo no admitido", "El tipo de contenido declarado no corresponde a un CSV."), "tipo MIME no permitido");
        if (file.Length > CsvLoteValidator.MaxBytes)
            return await Rechazar(Problemas.Simple(413, "Archivo demasiado grande", "El archivo supera el tamaño máximo de 10 MB."), "supera 10 MB");

        byte[] contenido;
        await using (var ms = new MemoryStream((int)Math.Max(file.Length, 16)))
        {
            await using var s = file.OpenReadStream();
            await s.CopyToAsync(ms, ctx.RequestAborted);
            contenido = ms.ToArray();
        }
        string sha = Convert.ToHexString(SHA256.HashData(contenido)).ToLowerInvariant();

        await using var conn = await db.Abrir(ctx.RequestAborted);
        var cat = new Catalogo();
        foreach (var m in await conn.QueryAsync<string>("SELECT codigo FROM mercado")) cat.Mercados.Add(m);
        foreach (var e in await conn.QueryAsync<(short Anio, bool Cerrado)>("SELECT anio, cerrado FROM ejercicio")) cat.Ejercicios[e.Anio] = e.Cerrado;

        ResultadoAnalisis res;
        try { res = CsvLoteValidator.Analizar(contenido, tipo, cat); }
        catch (ArchivoInvalidoException ex)
        {
            var r = ex.Estado == 413 ? Problemas.Simple(413, "Archivo demasiado grande", ex.Message)
                                     : Problemas.Validacion(new Dictionary<string, string[]> { ["archivo"] = new[] { ex.Message } }, ex.Estado);
            return await Rechazar(r, ex.Message);
        }

        var lote = Guid.NewGuid();
        bool esSupervisor = ctx.User.Tiene(Roles.Supervisor);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        await conn.ExecuteAsync(
            "INSERT INTO carga_lote (id, usuario_id, tipo, nombre_original, tamano_bytes, sha256, ip, estado, filas_total) " +
            "VALUES (@lote, @uid, @tipo, @nombre, @tam, @sha, @ip::inet, 'PREVISUALIZADA', @total)",
            new { lote, uid = ctx.User.Id(), tipo = TipoDb(tipo), nombre, tam = (long)contenido.Length, sha, ip = actor.Ip, total = res.Total }, tx);

        // Tabla de paso: COPY binario (una sola ida a la base para todas las filas).
        await using (var w = await conn.BeginBinaryImportAsync(
            "COPY carga_fila (lote_id, nro_fila, estado, errores, ejercicio, mercado_codigo, instrumento, fecha_pago, secuencia_evento, numero_dividendo, tipo_sociedad, valor_historico, montos, factores) FROM STDIN (FORMAT BINARY)",
            ctx.RequestAborted))
        {
            foreach (var f in res.Filas)
            {
                var d = f.Datos!;
                await w.StartRowAsync(ctx.RequestAborted);
                await w.WriteAsync(lote, NpgsqlDbType.Uuid, ctx.RequestAborted);
                await w.WriteAsync(f.Nro, NpgsqlDbType.Integer, ctx.RequestAborted);
                await w.WriteAsync(f.Ok ? "OK" : "ERROR", NpgsqlDbType.Varchar, ctx.RequestAborted);
                if (f.Ok) await w.WriteNullAsync(ctx.RequestAborted);
                else await w.WriteAsync(JsonSerializer.Serialize(f.Errores), NpgsqlDbType.Jsonb, ctx.RequestAborted);
                if (d.Ejercicio > 0) await w.WriteAsync((short)d.Ejercicio, NpgsqlDbType.Smallint, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                bool mercadoSeguro = d.Mercado.Length is >= 1 and <= 3 && !CsvLoteValidator.EmpiezaConFormula(d.Mercado);
                if (mercadoSeguro) await w.WriteAsync(d.Mercado, NpgsqlDbType.Varchar, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                bool instSeguro = d.Instrumento.Length is >= 1 and <= 50 && !CsvLoteValidator.EmpiezaConFormula(d.Instrumento);
                if (instSeguro) await w.WriteAsync(d.Instrumento, NpgsqlDbType.Varchar, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (d.FechaPago != default) await w.WriteAsync(d.FechaPago, NpgsqlDbType.Date, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (d.Secuencia > 0) await w.WriteAsync(d.Secuencia, NpgsqlDbType.Bigint, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (d.NumeroDividendo != null) await w.WriteAsync(d.NumeroDividendo.Value, NpgsqlDbType.Bigint, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (d.TipoSociedad != null) await w.WriteAsync(d.TipoSociedad, NpgsqlDbType.Char, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (d.ValorHistorico != null) await w.WriteAsync(d.ValorHistorico.Value, NpgsqlDbType.Numeric, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (f.Ok && d.Montos != null) await w.WriteAsync(d.Montos, NpgsqlDbType.Array | NpgsqlDbType.Numeric, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
                if (f.Ok && d.Factores.Length == 30) await w.WriteAsync(d.Factores, NpgsqlDbType.Array | NpgsqlDbType.Numeric, ctx.RequestAborted); else await w.WriteNullAsync(ctx.RequestAborted);
            }
            await w.CompleteAsync(ctx.RequestAborted);
        }

        // Validación por conjuntos en la base: una fila que sobreescribe un dato de Bolsa exige al Supervisor (doble control).
        if (!esSupervisor)
            await conn.ExecuteAsync(
                "UPDATE carga_fila f SET estado = 'ERROR', errores = COALESCE(f.errores, '[]'::jsonb) || to_jsonb('Sobreescribe un dato de Bolsa: requiere la autorización del Supervisor.'::text) " +
                "FROM instrumento i WHERE f.lote_id = @lote AND f.estado = 'OK' AND i.mercado_codigo = f.mercado_codigo AND i.nemotecnico = f.instrumento " +
                "AND EXISTS (SELECT 1 FROM calificacion c WHERE c.instrumento_id = i.id AND c.ejercicio = f.ejercicio AND c.fecha_pago = f.fecha_pago " +
                "AND c.secuencia_evento = f.secuencia_evento AND c.origen = 'BOLSA')", new { lote }, tx);

        var (total, validas) = await conn.QuerySingleAsync<(int, int)>(
            "SELECT count(*)::int, (count(*) FILTER (WHERE estado = 'OK'))::int FROM carga_fila WHERE lote_id = @lote", new { lote }, tx);
        var errores = (await conn.QueryAsync<(int Nro, string Errores)>(
            "SELECT nro_fila, errores::text FROM carga_fila WHERE lote_id = @lote AND estado = 'ERROR' ORDER BY nro_fila LIMIT 200", new { lote }, tx))
            .Select(e => new ErrorFila(e.Nro, JsonSerializer.Deserialize<string[]>(e.Errores) ?? Array.Empty<string>())).ToList();
        var previa = await LeerPrevia(conn, tx, lote, 0, 100);

        await conn.ExecuteAsync("UPDATE carga_lote SET filas_validas = @validas, filas_con_error = @err, tiempo_ms = @ms WHERE id = @lote",
            new { lote, validas, err = total - validas, ms = (int)sw.ElapsedMilliseconds }, tx);
        await Bitacora.RegistrarAsync(conn, tx, actor, "CARGA_ANALIZADA", "carga_lote", lote.ToString(), null,
            JsonSerializer.Serialize(new { nombre, tamanoBytes = contenido.Length, sha256 = sha, tipo = TipoDb(tipo), filasTotal = total, filasValidas = validas, filasConError = total - validas }), lote);
        await tx.CommitAsync(ctx.RequestAborted);

        sw.Stop();
        return Results.Created($"/api/cargas/{lote}", new CargaResultado(lote, "PREVISUALIZADA", sha, total, validas, total - validas, errores, previa, sw.ElapsedMilliseconds));
    }

    private static async Task<List<FilaPrevia>> LeerPrevia(NpgsqlConnection conn, NpgsqlTransaction? tx, Guid lote, int offset, int limit)
    {
        var filas = await conn.QueryAsync<FilaPreviaRow>(
            "SELECT nro_fila, estado, ejercicio::text AS ejercicio, mercado_codigo, instrumento, to_char(fecha_pago, 'DD-MM-YYYY') AS fecha, " +
            "secuencia_evento::text AS secuencia_evento, factores::text[] AS factores, montos::text[] AS montos, errores::text AS errores " +
            "FROM carga_fila WHERE lote_id = @lote ORDER BY nro_fila OFFSET @offset LIMIT @limit", new { lote, offset, limit }, tx);
        return filas.Select(r => new FilaPrevia(r.NroFila, r.Estado, r.Ejercicio, r.MercadoCodigo, r.Instrumento, r.Fecha, r.SecuenciaEvento, r.Factores, r.Montos,
            r.Errores == null ? Array.Empty<string>() : JsonSerializer.Deserialize<string[]>(r.Errores) ?? Array.Empty<string>())).ToList();
    }

    // ---------------------------------------------------------------- consultas de lotes
    private const string SelectLote =
        "SELECT l.id, l.usuario_id, l.tipo, l.nombre_original, l.tamano_bytes, l.sha256, l.estado, l.filas_total, l.filas_validas, l.filas_con_error, " +
        "l.filas_insertadas, l.filas_actualizadas, l.filas_rechazadas, l.creado_en, l.confirmado_en, u.corredora_id AS cid, u.username AS usuario " +
        "FROM carga_lote l JOIN usuario u ON u.id = l.usuario_id ";

    private static CargaResumen Resumen(LoteRow l) => new(l.Id, l.Tipo, l.NombreOriginal, l.TamanoBytes, l.Sha256, l.Estado, l.FilasTotal, l.FilasValidas,
        l.FilasConError, l.FilasInsertadas, l.FilasActualizadas, l.FilasRechazadas, DateTime.SpecifyKind(l.CreadoEn, DateTimeKind.Utc),
        l.ConfirmadoEn == null ? null : DateTime.SpecifyKind(l.ConfirmadoEn.Value, DateTimeKind.Utc), l.Usuario);

    private static async Task<IResult> Historial(HttpContext ctx, Db db, int? pagina, int? tamano)
    {
        int pag = Math.Max(1, pagina ?? 1), tam = Math.Clamp(tamano ?? 20, 1, 100);
        await using var conn = await db.Abrir(ctx.RequestAborted);
        int cid = ctx.User.CorredoraId();
        int total = await conn.ExecuteScalarAsync<int>("SELECT count(*) FROM carga_lote l JOIN usuario u ON u.id = l.usuario_id WHERE u.corredora_id = @cid", new { cid });
        var items = (await conn.QueryAsync<LoteRow>(SelectLote + "WHERE u.corredora_id = @cid ORDER BY l.creado_en DESC OFFSET @off LIMIT @lim", new { cid, off = (pag - 1) * tam, lim = tam }))
            .Select(Resumen).ToList();
        return Results.Ok(new PaginaDto<CargaResumen>(total, pag, tam, items));
    }

    private static async Task<LoteRow?> BuscarLote(NpgsqlConnection conn, NpgsqlTransaction? tx, Guid id, int cid, bool bloquear = false) =>
        await conn.QueryFirstOrDefaultAsync<LoteRow>(SelectLote + "WHERE l.id = @id AND u.corredora_id = @cid" + (bloquear ? " FOR UPDATE OF l" : ""), new { id, cid }, tx);

    private static async Task<IResult> Detalle(HttpContext ctx, Db db, Guid id)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var l = await BuscarLote(conn, null, id, ctx.User.CorredoraId());
        return l == null ? Problemas.Simple(404, "No encontrado", "La carga no existe.") : Results.Ok(Resumen(l));
    }

    private static async Task<IResult> Previsualizacion(HttpContext ctx, Db db, Guid id, int? pagina, int? tamano)
    {
        int pag = Math.Max(1, pagina ?? 1), tam = Math.Clamp(tamano ?? 100, 1, 500);
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var l = await BuscarLote(conn, null, id, ctx.User.CorredoraId());
        if (l == null) return Problemas.Simple(404, "No encontrado", "La carga no existe.");
        if (l.Estado != "PREVISUALIZADA") return Problemas.Simple(409, "Sin previsualización", $"La carga está {l.Estado.ToLowerInvariant()}: ya no hay filas en la tabla de paso.");
        var filas = await LeerPrevia(conn, null, id, (pag - 1) * tam, tam);
        return Results.Ok(new PaginaDto<FilaPrevia>(l.FilasTotal, pag, tam, filas));
    }

    // ---------------------------------------------------------------- FASE 2: confirmación (una sola transacción)
    private static async Task<IResult> Confirmar(HttpContext ctx, Db db, Guid id)
    {
        var actor = Actor.De(ctx);
        int cid = ctx.User.CorredoraId();
        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);

        var l = await BuscarLote(conn, tx, id, cid, bloquear: true);
        if (l == null) return Problemas.Simple(404, "No encontrado", "La carga no existe.");
        if (l.Estado != "PREVISUALIZADA")
            return Problemas.Simple(409, "Carga ya procesada", $"La carga ya está {l.Estado.ToLowerInvariant()}; no se puede confirmar de nuevo.");
        int errores = await conn.ExecuteScalarAsync<int>("SELECT count(*) FROM carga_fila WHERE lote_id = @id AND estado = 'ERROR'", new { id }, tx);
        if (errores > 0)
            return Problemas.Simple(422, "No se puede confirmar", $"No se puede confirmar: corrija el archivo. Hay {errores} fila(s) con error y la carga es todo o nada.");
        bool cerrado = await conn.ExecuteScalarAsync<bool>(
            "SELECT EXISTS (SELECT 1 FROM carga_fila f JOIN ejercicio e ON e.anio = f.ejercicio WHERE f.lote_id = @id AND e.cerrado)", new { id }, tx);
        if (cerrado) return Problemas.Simple(409, "Ejercicio cerrado", "Alguno de los ejercicios del archivo fue cerrado después del análisis.");

        string via = l.Tipo == "MONTOS" ? "CSV_MONTOS" : "CSV_FACTORES";
        string username = ctx.User.Username();
        try
        {
            await conn.ExecuteAsync(
                "INSERT INTO instrumento (mercado_codigo, nemotecnico, inscrito, tipo_sociedad) " +
                "SELECT DISTINCT ON (f.mercado_codigo, f.instrumento) f.mercado_codigo, f.instrumento, false, f.tipo_sociedad FROM carga_fila f WHERE f.lote_id = @id " +
                "ON CONFLICT (mercado_codigo, nemotecnico) DO NOTHING", new { id }, tx);

            const string joinLlave =
                "JOIN instrumento i ON i.mercado_codigo = f.mercado_codigo AND i.nemotecnico = f.instrumento " +
                "JOIN calificacion c ON c.ejercicio = f.ejercicio AND c.mercado_codigo = f.mercado_codigo AND c.instrumento_id = i.id AND c.fecha_pago = f.fecha_pago " +
                "AND c.secuencia_evento = f.secuencia_evento AND c.origen = 'CORREDOR' AND c.corredora_id = @cid ";
            int actualizadas = await conn.ExecuteScalarAsync<int>($"SELECT count(*)::int FROM carga_fila f {joinLlave} WHERE f.lote_id = @id", new { id, cid }, tx);

            await conn.ExecuteAsync(
                "INSERT INTO calificacion (ejercicio, mercado_codigo, instrumento_id, fecha_pago, secuencia_evento, numero_dividendo, valor_historico, acogido_isfut, origen, " +
                $"corredora_id, via_ingreso, usuario_actualizacion, {Sql.ColumnasInsertFactores}) " +
                $"SELECT f.ejercicio, f.mercado_codigo, i.id, f.fecha_pago, f.secuencia_evento, f.numero_dividendo, f.valor_historico, false, 'CORREDOR', @cid, @via, @username, {Sql.FactoresDesdeArreglo("f")} " +
                "FROM carga_fila f JOIN instrumento i ON i.mercado_codigo = f.mercado_codigo AND i.nemotecnico = f.instrumento WHERE f.lote_id = @id " +
                "ON CONFLICT (ejercicio, mercado_codigo, instrumento_id, fecha_pago, secuencia_evento, origen, corredora_id) DO UPDATE SET " +
                "numero_dividendo = COALESCE(EXCLUDED.numero_dividendo, calificacion.numero_dividendo), valor_historico = COALESCE(EXCLUDED.valor_historico, calificacion.valor_historico), " +
                $"via_ingreso = EXCLUDED.via_ingreso, usuario_actualizacion = EXCLUDED.usuario_actualizacion, actualizado_en = now(), {Sql.AsignacionFactoresExcluded}",
                new { id, cid, via, username }, tx);

            if (l.Tipo == "MONTOS")
                await conn.ExecuteAsync(
                    $"INSERT INTO calificacion_monto (ejercicio, calificacion_id, {Sql.ColumnasInsertMontos}) SELECT c.ejercicio, c.id, {Sql.MontosDesdeArreglo("f")} FROM carga_fila f {joinLlave} " +
                    $"WHERE f.lote_id = @id ON CONFLICT (ejercicio, calificacion_id) DO UPDATE SET {Sql.AsignacionMontosExcluded}", new { id, cid }, tx);
            else
                await conn.ExecuteAsync(
                    "DELETE FROM calificacion_monto m USING carga_fila f JOIN instrumento i ON i.mercado_codigo = f.mercado_codigo AND i.nemotecnico = f.instrumento " +
                    "JOIN calificacion c ON c.ejercicio = f.ejercicio AND c.mercado_codigo = f.mercado_codigo AND c.instrumento_id = i.id AND c.fecha_pago = f.fecha_pago " +
                    "AND c.secuencia_evento = f.secuencia_evento AND c.origen = 'CORREDOR' AND c.corredora_id = @cid " +
                    "WHERE f.lote_id = @id AND m.ejercicio = c.ejercicio AND m.calificacion_id = c.id", new { id, cid }, tx);

            int insertadas = l.FilasValidas - actualizadas;
            await conn.ExecuteAsync(
                "UPDATE carga_lote SET estado = 'CONFIRMADA', confirmado_en = now(), filas_insertadas = @ins, filas_actualizadas = @act, filas_rechazadas = 0 WHERE id = @id",
                new { id, ins = insertadas, act = actualizadas }, tx);
            await conn.ExecuteAsync("DELETE FROM carga_fila WHERE lote_id = @id", new { id }, tx);
            await Bitacora.RegistrarAsync(conn, tx, actor, "CARGA_CONFIRMADA", "carga_lote", id.ToString(), null,
                JsonSerializer.Serialize(new { nombre = l.NombreOriginal, tamanoBytes = l.TamanoBytes, sha256 = l.Sha256, tipo = l.Tipo, insertadas, actualizadas, rechazadas = 0 }), id);
            await tx.CommitAsync(ctx.RequestAborted);
            return Results.Ok(new ConfirmacionResultado(insertadas, actualizadas, 0));
        }
        catch (Exception ex) when (ex is PostgresException or NpgsqlException)
        {
            // Todo o nada: se revierte la transacción completa y el lote queda FALLIDO (con su informe de análisis).
            try { await tx.RollbackAsync(); } catch { /* ya revertida */ }
            await using var c2 = await db.Abrir();
            await c2.ExecuteAsync("UPDATE carga_lote SET estado = 'FALLIDA' WHERE id = @id AND estado = 'PREVISUALIZADA'", new { id });
            await Bitacora.RegistrarAsync(c2, null, actor, "CARGA_FALLIDA", "carga_lote", id.ToString(), null,
                JsonSerializer.Serialize(new { nombre = l.NombreOriginal, sqlState = (ex as PostgresException)?.SqlState }), id);
            if (ex is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected })
                return Problemas.Simple(409, "Conflicto", "La carga entró en conflicto con otro cambio simultáneo y se revirtió por completo. Vuelva a analizar el archivo.");
            return Problemas.Simple(500, "Carga fallida", "La carga se revirtió por completo y no se aplicó ningún cambio.");
        }
    }

    private static async Task<IResult> Cancelar(HttpContext ctx, Db db, Guid id)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        var l = await BuscarLote(conn, tx, id, ctx.User.CorredoraId(), bloquear: true);
        if (l == null) return Problemas.Simple(404, "No encontrado", "La carga no existe.");
        if (l.Estado != "PREVISUALIZADA") return Problemas.Simple(409, "Carga ya procesada", $"La carga ya está {l.Estado.ToLowerInvariant()}.");
        await conn.ExecuteAsync("DELETE FROM carga_fila WHERE lote_id = @id", new { id }, tx);
        await conn.ExecuteAsync("UPDATE carga_lote SET estado = 'CANCELADA' WHERE id = @id", new { id }, tx);
        await Bitacora.RegistrarAsync(conn, tx, Actor.De(ctx), "CARGA_CANCELADA", "carga_lote", id.ToString(), null, null, id);
        await tx.CommitAsync(ctx.RequestAborted);
        return Results.NoContent();
    }
}
