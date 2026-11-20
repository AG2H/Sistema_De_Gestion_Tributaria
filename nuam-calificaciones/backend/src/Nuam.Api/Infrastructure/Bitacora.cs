using Dapper;
using Npgsql;

namespace Nuam.Api.Infrastructure;

/// <summary>Quién hace la acción: se arma desde el token y la solicitud. Nunca se guardan contraseñas ni secretos.</summary>
public sealed record Actor(int? UsuarioId, string? Username, int? CorredoraId, string? Ip, string? Correlacion)
{
    public static Actor De(HttpContext ctx)
    {
        var u = ctx.User;
        int? id = int.TryParse(u.FindFirst("sub")?.Value, out var i) ? i : null;
        int? cid = int.TryParse(u.FindFirst("cid")?.Value, out var c) ? c : null;
        return new Actor(id, u.FindFirst("unique_name")?.Value, cid, ctx.Connection.RemoteIpAddress?.ToString(), ctx.TraceIdentifier);
    }
    public static Actor Anonimo(HttpContext ctx, string? username = null) =>
        new(null, username, null, ctx.Connection.RemoteIpAddress?.ToString(), ctx.TraceIdentifier);
}

public static class Bitacora
{
    private const string Insert =
        "INSERT INTO bitacora (usuario_id, usuario_nombre, corredora_id, ip, accion, entidad, entidad_id, antes, despues, lote_id, correlacion) " +
        "VALUES (@usuarioId, @usuarioNombre, @corredoraId, @ip::inet, @accion, @entidad, @entidadId, @antes::jsonb, @despues::jsonb, @loteId, @correlacion)";

    public static Task RegistrarAsync(NpgsqlConnection conn, NpgsqlTransaction? tx, Actor a, string accion, string entidad,
        string? entidadId = null, string? antesJson = null, string? despuesJson = null, Guid? loteId = null) =>
        conn.ExecuteAsync(Insert, new
        {
            usuarioId = a.UsuarioId, usuarioNombre = a.Username, corredoraId = a.CorredoraId, ip = a.Ip,
            accion, entidad, entidadId, antes = antesJson, despues = despuesJson, loteId, correlacion = a.Correlacion
        }, tx);

    /// <summary>Registro independiente (sin transacción de negocio), para eventos de seguridad.</summary>
    public static async Task RegistrarAsync(Db db, Actor a, string accion, string entidad, string? entidadId = null, string? despuesJson = null)
    {
        await using var conn = await db.Abrir();
        await RegistrarAsync(conn, null, a, accion, entidad, entidadId, null, despuesJson);
    }

    public static async Task RegistrarAsync(Db db, Actor a, string accion, string entidad, string? entidadId, string? antesJson, string? despuesJson)
    {
        await using var conn = await db.Abrir();
        await RegistrarAsync(conn, null, a, accion, entidad, entidadId, antesJson, despuesJson);
    }
}
