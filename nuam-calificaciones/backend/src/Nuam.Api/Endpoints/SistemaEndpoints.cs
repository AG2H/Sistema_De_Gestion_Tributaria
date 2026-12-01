using System.Text.Json;
using Dapper;
using Nuam.Api.Domain;
using Nuam.Api.Infrastructure;

namespace Nuam.Api.Endpoints;

public sealed class UsuarioRow
{
    public int Id { get; set; }
    public int CorredoraId { get; set; }
    public string Username { get; set; } = "";
    public string Nombre { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public bool Activo { get; set; }
    public bool MfaHabilitado { get; set; }
    public string? MfaSecreto { get; set; }
}

/// <summary>Autenticación (RNF-01), catálogos, bitácora de auditoría (HDU-06) y administración de usuarios.</summary>
public static class SistemaEndpoints
{
    // hash válido de una contraseña cualquiera: se usa para igualar el tiempo de respuesta cuando el usuario no existe
    private static readonly string HashFicticio = BCrypt.Net.BCrypt.HashPassword("no-existe-" + Guid.NewGuid(), 11);
    private static readonly string[] Prioridad = { Roles.Admin, Roles.Supervisor, Roles.Auditor, Roles.AnalistaOperaciones, Roles.AnalistaTributario };

    public static void Map(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth");
        auth.MapPost("login", Login).AllowAnonymous().RequireRateLimiting("login");
        auth.MapPost("mfa/habilitar", MfaHabilitar).RequireAuthorization(Politicas.ConfigMfa);
        auth.MapPost("mfa/confirmar", MfaConfirmar).RequireAuthorization(Politicas.ConfigMfa);

        app.MapGet("/api/catalogos", ObtenerCatalogos).RequireAuthorization(Politicas.Autenticado);
        app.MapGet("/api/bitacora", ListarBitacora).RequireAuthorization(Politicas.Bitacora);

        var usr = app.MapGroup("/api/usuarios").RequireAuthorization(Politicas.Administracion);
        usr.MapGet("", ListarUsuarios);
        usr.MapPatch("{id:int}", ActualizarUsuario);
    }

    private static string RolPrincipal(IEnumerable<string> roles) => Prioridad.FirstOrDefault(r => roles.Contains(r)) ?? roles.FirstOrDefault() ?? "";

    // ---------------------------------------------------------------- login
    private static async Task<IResult> Login(HttpContext ctx, Db db, AppConfig cfg, TokenService tokens, LoginGuard guard, MfaService mfa, SecretProtector prot, LoginRequest req)
    {
        string username = (req.Username ?? "").Trim();
        string password = req.Password ?? "";
        if (username.Length == 0 || username.Length > 60 || password.Length == 0 || password.Length > 100)
            return Problemas.Validacion(new Dictionary<string, string[]> { ["username"] = new[] { "Ingrese usuario y contraseña." } }, 400);
        if (guard.Bloqueado(username))
        {
            await Bitacora.RegistrarAsync(db, Actor.Anonimo(ctx, username), "LOGIN_BLOQUEADO", "usuario", username);
            return Problemas.Simple(429, "Demasiados intentos", "Se superó el límite de intentos fallidos. Intente de nuevo en 15 minutos.");
        }

        await using var conn = await db.Abrir(ctx.RequestAborted);
        var u = await conn.QueryFirstOrDefaultAsync<UsuarioRow>(
            "SELECT id, corredora_id, username, nombre, password_hash, activo, mfa_habilitado, mfa_secreto FROM usuario WHERE lower(username) = lower(@username)", new { username });
        bool claveOk = BCrypt.Net.BCrypt.Verify(password, u?.PasswordHash ?? HashFicticio) && u != null && u.Activo;

        async Task<IResult> Falla(string motivo)
        {
            guard.Fallo(username);
            await Bitacora.RegistrarAsync(db, new Actor(u?.Id, username, u?.CorredoraId, ctx.Connection.RemoteIpAddress?.ToString(), ctx.TraceIdentifier),
                "LOGIN_FALLIDO", "usuario", username, JsonSerializer.Serialize(new { motivo }));
            return Problemas.Simple(401, "Credenciales inválidas", "Usuario o contraseña incorrectos.");
        }
        if (!claveOk) return await Falla("credenciales");

        var roles = (await conn.QueryAsync<string>("SELECT r.codigo FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id WHERE ur.usuario_id = @id", new { u!.Id })).ToArray();
        var auth = new UsuarioAuth(u.Id, u.CorredoraId, u.Username, u.Nombre, roles);
        var sesion = new UsuarioSesion(u.Username, u.Nombre, RolPrincipal(roles));
        var actor = new Actor(u.Id, u.Username, u.CorredoraId, ctx.Connection.RemoteIpAddress?.ToString(), ctx.TraceIdentifier);

        if (u.MfaHabilitado)
        {
            if (string.IsNullOrWhiteSpace(req.CodigoMfa)) return Results.Ok(new LoginResponse(null, null, null, MfaRequerido: true));
            if (u.MfaSecreto == null || !mfa.Verificar(u.Id, prot.Revelar(u.MfaSecreto), req.CodigoMfa)) return await Falla("mfa");
            guard.Exito(username);
            var (tk, exp) = tokens.Crear(auth, "ok", true);
            await Bitacora.RegistrarAsync(db, actor, "LOGIN_OK", "usuario", u.Username, null, JsonSerializer.Serialize(new { mfa = true }));
            return Results.Ok(new LoginResponse(tk, exp, sesion));
        }
        if (cfg.MfaObligatorio)
        {
            // Contraseña correcta pero sin segundo factor enrolado: token limitado solo para configurarlo.
            guard.Exito(username);
            var (tk, exp) = tokens.Crear(auth, "setup", false);
            await Bitacora.RegistrarAsync(db, actor, "LOGIN_MFA_PENDIENTE", "usuario", u.Username);
            return Results.Ok(new LoginResponse(tk, exp, sesion, MfaConfiguracionRequerida: true));
        }
        guard.Exito(username);
        var (token, expira) = tokens.Crear(auth, "ok", false);
        await Bitacora.RegistrarAsync(db, actor, "LOGIN_OK", "usuario", u.Username, null, JsonSerializer.Serialize(new { mfa = false }));
        return Results.Ok(new LoginResponse(token, expira, sesion));
    }

    private static async Task<IResult> MfaHabilitar(HttpContext ctx, Db db, SecretProtector prot)
    {
        int id = ctx.User.Id();
        await using var conn = await db.Abrir(ctx.RequestAborted);
        if (await conn.ExecuteScalarAsync<bool>("SELECT mfa_habilitado FROM usuario WHERE id = @id", new { id }))
            return Problemas.Simple(409, "Ya habilitado", "El segundo factor ya está habilitado para este usuario.");
        string secreto = MfaService.NuevoSecreto();
        await conn.ExecuteAsync("UPDATE usuario SET mfa_secreto = @s WHERE id = @id", new { s = prot.Proteger(secreto), id });
        return Results.Ok(new { secretoBase32 = secreto, otpauthUri = MfaService.UriOtpAuth(ctx.User.Username(), secreto) });
    }

    private static async Task<IResult> MfaConfirmar(HttpContext ctx, Db db, SecretProtector prot, MfaService mfa, TokenService tokens, CodigoMfaRequest req)
    {
        int id = ctx.User.Id();
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var u = await conn.QueryFirstOrDefaultAsync<UsuarioRow>("SELECT id, corredora_id, username, nombre, password_hash, activo, mfa_habilitado, mfa_secreto FROM usuario WHERE id = @id", new { id });
        if (u == null || u.MfaSecreto == null) return Problemas.Simple(409, "Sin configuración", "Primero solicite el secreto con /api/auth/mfa/habilitar.");
        if (!mfa.Verificar(id, prot.Revelar(u.MfaSecreto), req.Codigo))
        {
            await Bitacora.RegistrarAsync(db, Actor.De(ctx), "MFA_CODIGO_INVALIDO", "usuario", u.Username);
            return Problemas.Simple(401, "Código inválido", "El código de verificación no es correcto.");
        }
        await conn.ExecuteAsync("UPDATE usuario SET mfa_habilitado = true WHERE id = @id", new { id });
        await Bitacora.RegistrarAsync(db, Actor.De(ctx), "MFA_HABILITADO", "usuario", u.Username);
        var roles = (await conn.QueryAsync<string>("SELECT r.codigo FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id WHERE ur.usuario_id = @id", new { id })).ToArray();
        var (tk, exp) = tokens.Crear(new UsuarioAuth(u.Id, u.CorredoraId, u.Username, u.Nombre, roles), "ok", true);
        return Results.Ok(new LoginResponse(tk, exp, new UsuarioSesion(u.Username, u.Nombre, RolPrincipal(roles))));
    }

    // ---------------------------------------------------------------- catálogos
    private static async Task<IResult> ObtenerCatalogos(HttpContext ctx, Db db, AppConfig cfg)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var mercados = (await conn.QueryAsync<Mercado>("SELECT codigo, nombre FROM mercado ORDER BY codigo")).ToList();
        bool soloVigente = !(ctx.User.Tiene(Roles.AnalistaTributario) || ctx.User.Tiene(Roles.Supervisor) || ctx.User.Tiene(Roles.Auditor));
        List<int> ejercicios = soloVigente
            ? new List<int> { cfg.EjercicioVigente }
            : (await conn.QueryAsync<int>("SELECT anio::int FROM ejercicio WHERE anio IN (SELECT DISTINCT ejercicio FROM calificacion) OR anio = @v ORDER BY anio DESC", new { v = cfg.EjercicioVigente })).ToList();
        var cerrados = (await conn.QueryAsync<int>("SELECT anio::int FROM ejercicio WHERE cerrado ORDER BY anio DESC")).ToList();
        return Results.Ok(new Catalogos(mercados, ejercicios, CalificacionesEndpoints.Origenes, cfg.EjercicioVigente, cerrados));
    }

    // ---------------------------------------------------------------- bitácora (solo lectura; solo Auditor según la matriz del Informe 2)
    private sealed class BitacoraRow
    {
        public long Id { get; set; }
        public DateTime OcurridoEn { get; set; }
        public string? UsuarioNombre { get; set; }
        public string? Ip { get; set; }
        public string Accion { get; set; } = "";
        public string Entidad { get; set; } = "";
        public string? EntidadId { get; set; }
        public string? Antes { get; set; }
        public string? Despues { get; set; }
        public Guid? LoteId { get; set; }
        public string? Correlacion { get; set; }
        public string? CodigoDocumento { get; set; }
    }

    private static JsonElement? ComoJson(string? texto)
    {
        if (string.IsNullOrEmpty(texto)) return null;
        using var doc = JsonDocument.Parse(texto);
        return doc.RootElement.Clone();
    }

    private static async Task<IResult> ListarBitacora(HttpContext ctx, Db db, string? desde, string? hasta, string? usuario, string? accion, string? entidad, string? documento, int? pagina, int? tamano)
    {
        int pag = Math.Max(1, pagina ?? 1), tam = Math.Clamp(tamano ?? 50, 1, 200);
        var errores = new Dictionary<string, string[]>();
        documento = string.IsNullOrWhiteSpace(documento) ? null : documento.Trim().ToUpperInvariant();
        if (documento != null && !CodigoDocumento.EsValido(documento)) errores["documento"] = new[] { "Código de documento no válido (formato DOC-AAAA-NNNNNN)." };
        DateOnly d1 = default, d2 = default;
        if (!string.IsNullOrWhiteSpace(desde) && !DateOnly.TryParseExact(desde, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out d1)) errores["desde"] = new[] { "Use el formato AAAA-MM-DD." };
        if (!string.IsNullOrWhiteSpace(hasta) && !DateOnly.TryParseExact(hasta, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out d2)) errores["hasta"] = new[] { "Use el formato AAAA-MM-DD." };
        if (errores.Count > 0) return Problemas.Validacion(errores);

        var where = new System.Text.StringBuilder("(b.corredora_id = @cid OR b.corredora_id IS NULL)");
        var p = new DynamicParameters(); p.Add("cid", ctx.User.CorredoraId());
        if (d1 != default) { where.Append(" AND b.ocurrido_en >= @d1::date"); p.Add("d1", d1.ToString("yyyy-MM-dd")); }
        if (d2 != default) { where.Append(" AND b.ocurrido_en < (@d2::date + 1)"); p.Add("d2", d2.ToString("yyyy-MM-dd")); }
        if (!string.IsNullOrWhiteSpace(usuario)) { where.Append(" AND lower(b.usuario_nombre) = lower(@usuario)"); p.Add("usuario", usuario.Trim()); }
        if (!string.IsNullOrWhiteSpace(accion)) { where.Append(" AND b.accion = @accion"); p.Add("accion", accion.Trim().ToUpperInvariant()); }
        if (!string.IsNullOrWhiteSpace(entidad)) { where.Append(" AND b.entidad = @entidad"); p.Add("entidad", entidad.Trim().ToLowerInvariant()); }
        if (documento != null) { where.Append(" AND b.lote_id = (SELECT l.id FROM carga_lote l WHERE l.codigo_documento = @documento)"); p.Add("documento", documento); }
        p.Add("off", (pag - 1) * tam); p.Add("lim", tam);

        await using var conn = await db.Abrir(ctx.RequestAborted);
        int total = await conn.ExecuteScalarAsync<int>($"SELECT count(*) FROM bitacora b WHERE {where}", p);
        var filas = await conn.QueryAsync<BitacoraRow>(
            "SELECT b.id, b.ocurrido_en, b.usuario_nombre, host(b.ip) AS ip, b.accion, b.entidad, b.entidad_id, b.antes::text AS antes, b.despues::text AS despues, b.lote_id, b.correlacion, cl.codigo_documento " +
            $"FROM bitacora b LEFT JOIN carga_lote cl ON cl.id = b.lote_id WHERE {where} ORDER BY b.id DESC OFFSET @off LIMIT @lim", p);
        var items = filas.Select(r => new BitacoraItem(r.Id, DateTime.SpecifyKind(r.OcurridoEn, DateTimeKind.Utc), r.UsuarioNombre, r.Ip, r.Accion, r.Entidad, r.EntidadId,
            ComoJson(r.Antes), ComoJson(r.Despues), r.LoteId, r.Correlacion, r.CodigoDocumento)).ToList();
        return Results.Ok(new PaginaDto<BitacoraItem>(total, pag, tam, items));
    }

    // ---------------------------------------------------------------- usuarios (ADMIN)
    private sealed class UsuarioListaRow
    {
        public int Id { get; set; }
        public string Username { get; set; } = "";
        public string Nombre { get; set; } = "";
        public string[] Roles { get; set; } = Array.Empty<string>();
        public bool Activo { get; set; }
        public bool MfaHabilitado { get; set; }
        public string Corredora { get; set; } = "";
    }

    private static async Task<IResult> ListarUsuarios(HttpContext ctx, Db db)
    {
        await using var conn = await db.Abrir(ctx.RequestAborted);
        var filas = await conn.QueryAsync<UsuarioListaRow>(
            "SELECT u.id, u.username, u.nombre, u.activo, u.mfa_habilitado, c.nombre AS corredora, " +
            "COALESCE((SELECT array_agg(r.codigo) FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id WHERE ur.usuario_id = u.id), ARRAY[]::varchar[]) AS roles " +
            "FROM usuario u JOIN corredora c ON c.id = u.corredora_id ORDER BY u.id");
        return Results.Ok(filas.Select(f => new UsuarioAdmin(f.Id, f.Username, f.Nombre, RolPrincipal(f.Roles), f.Activo, f.MfaHabilitado, f.Corredora)).ToList());
    }

    private static async Task<IResult> ActualizarUsuario(HttpContext ctx, Db db, int id, UsuarioPatch patch)
    {
        if (patch.Activo == null && patch.Rol == null) return Problemas.Validacion(new Dictionary<string, string[]> { ["rol"] = new[] { "Indique «activo» o «rol»." } }, 400);
        string? rol = patch.Rol?.Trim().ToUpperInvariant();
        if (rol != null && !Roles.Todos.Contains(rol)) return Problemas.Validacion(new Dictionary<string, string[]> { ["rol"] = new[] { "Rol no válido." } });
        if (id == ctx.User.Id() && (patch.Activo == false || (rol != null && rol != Roles.Admin)))
            return Problemas.Simple(409, "Operación no permitida", "No puede desactivarse ni quitarse el rol de administrador a sí mismo.");

        await using var conn = await db.Abrir(ctx.RequestAborted);
        await using var tx = await conn.BeginTransactionAsync(ctx.RequestAborted);
        var antes = await conn.ExecuteScalarAsync<string?>(
            "SELECT jsonb_build_object('activo', u.activo, 'roles', COALESCE((SELECT jsonb_agg(r.codigo) FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id WHERE ur.usuario_id = u.id), '[]'::jsonb))::text FROM usuario u WHERE u.id = @id",
            new { id }, tx);
        if (antes == null) return Problemas.Simple(404, "No encontrado", "El usuario no existe.");
        if (patch.Activo != null) await conn.ExecuteAsync("UPDATE usuario SET activo = @a WHERE id = @id", new { a = patch.Activo, id }, tx);
        if (rol != null)
        {
            await conn.ExecuteAsync("DELETE FROM usuario_rol WHERE usuario_id = @id", new { id }, tx);
            await conn.ExecuteAsync("INSERT INTO usuario_rol (usuario_id, rol_id) SELECT @id, id FROM rol WHERE codigo = @rol", new { id, rol }, tx);
        }
        var despues = await conn.ExecuteScalarAsync<string?>(
            "SELECT jsonb_build_object('activo', u.activo, 'roles', COALESCE((SELECT jsonb_agg(r.codigo) FROM usuario_rol ur JOIN rol r ON r.id = ur.rol_id WHERE ur.usuario_id = u.id), '[]'::jsonb))::text FROM usuario u WHERE u.id = @id",
            new { id }, tx);
        await Bitacora.RegistrarAsync(conn, tx, Actor.De(ctx), "MODIFICAR", "usuario", id.ToString(), antes, despues);
        await tx.CommitAsync(ctx.RequestAborted);
        return Results.NoContent();
    }
}
