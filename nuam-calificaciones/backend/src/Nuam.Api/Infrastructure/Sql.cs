using Npgsql;

namespace Nuam.Api.Infrastructure;

public sealed class Db
{
    private readonly NpgsqlDataSource _ds;
    private readonly IHttpContextAccessor _http;
    public Db(NpgsqlDataSource ds, IHttpContextAccessor http) { _ds = ds; _http = http; }

    /// <summary>Abre una conexión y fija la corredora del usuario autenticado para la seguridad por filas (app.corredora_id).
    /// Sin usuario (por ejemplo, el login) queda vacía: la política solo deja ver registros de Bolsa.</summary>
    public async ValueTask<NpgsqlConnection> Abrir(CancellationToken ct = default)
    {
        var cid = _http.HttpContext?.User?.FindFirst("cid")?.Value;
        return await AbrirCon(int.TryParse(cid, out var n) ? n.ToString() : "", "", ct);
    }

    /// <summary>Conexión de sistema (solo la siembra inicial al arrancar): la política de filas no la restringe.</summary>
    public ValueTask<NpgsqlConnection> AbrirSistema(CancellationToken ct = default) => AbrirCon("", "sistema", ct);

    private async ValueTask<NpgsqlConnection> AbrirCon(string corredora, string contexto, CancellationToken ct)
    {
        var conn = await _ds.OpenConnectionAsync(ct);
        try
        {
            await using var cmd = new NpgsqlCommand("SELECT set_config('app.corredora_id', @c, false), set_config('app.contexto', @x, false)", conn);
            cmd.Parameters.AddWithValue("c", corredora);
            cmd.Parameters.AddWithValue("x", contexto);
            await cmd.ExecuteNonQueryAsync(ct);
            return conn;
        }
        catch { await conn.DisposeAsync(); throw; }
    }
}

/// <summary>Fragmentos SQL compartidos. Nunca se concatenan datos del usuario: solo nombres de columna fijos.</summary>
public static class Sql
{
    public static readonly string[] FactorCols = Enumerable.Range(8, 30).Select(n => $"factor_{n:00}").ToArray();
    public static readonly string[] MontoCols = Enumerable.Range(8, 30).Select(n => $"monto_{n:00}").ToArray();

    private static string ArregloTexto(string alias, string[] cols) => "ARRAY[" + string.Join(",", cols.Select(c => $"{alias}.{c}::text")) + "]";

    /// <summary>Columnas de una calificación (alias c = calificacion, i = instrumento, m = calificacion_monto) con factores y montos como texto.</summary>
    public static readonly string SelectCalificacion =
        "c.id, c.ejercicio, c.mercado_codigo AS mercado, i.nemotecnico AS instrumento, to_char(c.fecha_pago,'YYYY-MM-DD') AS fecha_pago, " +
        "c.descripcion, c.secuencia_evento, c.numero_dividendo, i.tipo_sociedad::text AS tipo_sociedad, " +
        "c.valor_historico::text AS valor_historico, c.factor_actualizacion::text AS factor_actualizacion, c.acogido_isfut, c.origen, " +
        "c.corredora_id, c.via_ingreso, " + ArregloTexto("c", FactorCols) + " AS factores, " +
        "CASE WHEN m.calificacion_id IS NULL THEN NULL ELSE " + ArregloTexto("m", MontoCols) + " END AS montos, " +
        "c.actualizado_en AS fecha_actualizacion, c.usuario_actualizacion, c.lote_id, cl.codigo_documento";

    public static readonly string FromCalificacion =
        " FROM calificacion c JOIN instrumento i ON i.id = c.instrumento_id " +
        "LEFT JOIN calificacion_monto m ON m.ejercicio = c.ejercicio AND m.calificacion_id = c.id " +
        "LEFT JOIN carga_lote cl ON cl.id = c.lote_id ";

    public static string ColumnasInsertFactores => string.Join(", ", FactorCols);
    public static string ParametrosFactores => string.Join(", ", Enumerable.Range(1, 30).Select(i => "@f" + i));
    public static string AsignacionFactores => string.Join(", ", FactorCols.Select((c, i) => $"{c} = @f{i + 1}"));
    public static string ColumnasInsertMontos => string.Join(", ", MontoCols);
    public static string ParametrosMontos => string.Join(", ", Enumerable.Range(1, 30).Select(i => "@m" + i));
    public static string AsignacionMontos => string.Join(", ", MontoCols.Select((c, i) => $"{c} = @m{i + 1}"));
    /// <summary>Expresiones factor_08 = f.factores[1], ... para el upsert por conjuntos desde la tabla de paso.</summary>
    public static string FactoresDesdeArreglo(string alias) => string.Join(", ", Enumerable.Range(1, 30).Select(i => $"{alias}.factores[{i}]"));
    public static string MontosDesdeArreglo(string alias) => string.Join(", ", Enumerable.Range(1, 30).Select(i => $"COALESCE({alias}.montos[{i}], 0)"));
    public static string AsignacionFactoresExcluded => string.Join(", ", FactorCols.Select(c => $"{c} = EXCLUDED.{c}"));
    public static string AsignacionMontosExcluded => string.Join(", ", MontoCols.Select(c => $"{c} = EXCLUDED.{c}"));
}
