using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Nuam.Api.Domain;
using OtpNet;

namespace Nuam.Api.Infrastructure;

public sealed record UsuarioAuth(int Id, int CorredoraId, string Username, string Nombre, string[] Roles);

/// <summary>Emisión de JWT firmados (HS256) de corta duración. «mfa»: ok = sesión completa; setup = solo para enrolar el segundo factor.</summary>
public sealed class TokenService
{
    private readonly SymmetricSecurityKey _key;
    private readonly string _issuer, _audience;
    private readonly int _minutos;

    public TokenService(IConfiguration cfg)
    {
        var secreto = cfg["Jwt:Key"] ?? throw new InvalidOperationException("Falta Jwt__Key.");
        if (Encoding.UTF8.GetByteCount(secreto) < 32) throw new InvalidOperationException("Jwt__Key debe tener al menos 32 bytes.");
        _key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secreto));
        _issuer = cfg["Jwt:Issuer"] ?? "nuam-calificaciones";
        _audience = cfg["Jwt:Audience"] ?? "nuam-calificaciones-web";
        _minutos = int.TryParse(cfg["Jwt:ExpireMinutes"], out var m) ? Math.Clamp(m, 5, 480) : 60;
    }

    public SymmetricSecurityKey Key => _key;
    public string Issuer => _issuer;
    public string Audience => _audience;

    public (string Token, DateTime ExpiraUtc) Crear(UsuarioAuth u, string mfa, bool conSegundoFactor)
    {
        var vida = mfa == "ok" ? TimeSpan.FromMinutes(_minutos) : TimeSpan.FromMinutes(15);
        var expira = DateTime.UtcNow.Add(vida);
        var claims = new List<Claim>
        {
            new("sub", u.Id.ToString()), new("unique_name", u.Username), new("name", u.Nombre),
            new("cid", u.CorredoraId.ToString()), new("mfa", mfa), new("jti", Guid.NewGuid().ToString("N")),
            new("amr", conSegundoFactor ? "pwd,otp" : "pwd"),
        };
        foreach (var r in u.Roles) claims.Add(new Claim("role", r));
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(claims), Issuer = _issuer, Audience = _audience, Expires = expira,
            NotBefore = DateTime.UtcNow.AddSeconds(-5), IssuedAt = DateTime.UtcNow,
            SigningCredentials = new SigningCredentials(_key, SecurityAlgorithms.HmacSha256),
        };
        return (new JsonWebTokenHandler().CreateToken(descriptor), expira);
    }
}

/// <summary>Cifra el secreto TOTP en reposo (AES-256-GCM; la clave se deriva de Jwt__Key).</summary>
public sealed class SecretProtector
{
    private readonly byte[] _clave;
    public SecretProtector(IConfiguration cfg)
        => _clave = SHA256.HashData(Encoding.UTF8.GetBytes("nuam-mfa|" + (cfg["Jwt:Key"] ?? "")));

    public string Proteger(string texto)
    {
        var nonce = RandomNumberGenerator.GetBytes(12);
        var datos = Encoding.UTF8.GetBytes(texto);
        var cifrado = new byte[datos.Length];
        var tag = new byte[16];
        using var aes = new AesGcm(_clave, 16);
        aes.Encrypt(nonce, datos, cifrado, tag);
        return Convert.ToBase64String(nonce.Concat(cifrado).Concat(tag).ToArray());
    }

    public string Revelar(string protegido)
    {
        var b = Convert.FromBase64String(protegido);
        var nonce = b[..12]; var tag = b[^16..]; var cifrado = b[12..^16];
        var datos = new byte[cifrado.Length];
        using var aes = new AesGcm(_clave, 16);
        aes.Decrypt(nonce, cifrado, tag, datos);
        return Encoding.UTF8.GetString(datos);
    }
}

/// <summary>TOTP (RFC 6238) con ventana de ±1 paso y sin reutilizar un código ya usado.</summary>
public sealed class MfaService
{
    private readonly ConcurrentDictionary<int, long> _ultimoPaso = new();

    public static string NuevoSecreto() => Base32Encoding.ToString(KeyGeneration.GenerateRandomKey(20));
    public static string UriOtpAuth(string usuario, string secreto) =>
        $"otpauth://totp/NUAM%20Calificaciones:{Uri.EscapeDataString(usuario)}?secret={secreto}&issuer=NUAM%20Calificaciones&digits=6&period=30";

    public bool Verificar(int usuarioId, string secretoBase32, string? codigo)
    {
        if (string.IsNullOrWhiteSpace(codigo) || codigo.Length != 6 || !codigo.All(char.IsAsciiDigit)) return false;
        var totp = new Totp(Base32Encoding.ToBytes(secretoBase32));
        if (!totp.VerifyTotp(codigo, out long paso, VerificationWindow.RfcSpecifiedNetworkDelay)) return false;
        if (_ultimoPaso.TryGetValue(usuarioId, out var previo) && paso <= previo) return false; // anti-reutilización
        _ultimoPaso[usuarioId] = paso;
        return true;
    }

    public static string CodigoActual(string secretoBase32) => new Totp(Base32Encoding.ToBytes(secretoBase32)).ComputeTotp();
}

/// <summary>Límite de intentos fallidos por nombre de usuario (existente o no): bloquea 15 minutos tras N fallos.</summary>
public sealed class LoginGuard
{
    private readonly ConcurrentDictionary<string, (int Fallos, DateTime Desde)> _fallos = new();
    private readonly int _max;
    private static readonly TimeSpan Ventana = TimeSpan.FromMinutes(15);
    public LoginGuard(AppConfig cfg) => _max = cfg.IntentosMaximosLogin;

    public bool Bloqueado(string username)
    {
        var k = username.ToLowerInvariant();
        if (!_fallos.TryGetValue(k, out var f)) return false;
        if (DateTime.UtcNow - f.Desde > Ventana) { _fallos.TryRemove(k, out _); return false; }
        return f.Fallos >= _max;
    }
    public void Fallo(string username)
    {
        var k = username.ToLowerInvariant();
        _fallos.AddOrUpdate(k, _ => (1, DateTime.UtcNow), (_, f) => DateTime.UtcNow - f.Desde > Ventana ? (1, DateTime.UtcNow) : (f.Fallos + 1, f.Desde));
    }
    public void Exito(string username) => _fallos.TryRemove(username.ToLowerInvariant(), out _);
}

/// <summary>Responde 401/403 como ProblemDetails y deja el acceso denegado en la bitácora.</summary>
public sealed class ResultadoAutorizacion : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _defecto = new();
    public async Task HandleAsync(RequestDelegate next, HttpContext ctx, AuthorizationPolicy policy, PolicyAuthorizationResult result)
    {
        if (result.Challenged)
        {
            await Problemas.Escribir(ctx, 401, "No autenticado", "Debe iniciar sesión para usar este recurso.");
            return;
        }
        if (result.Forbidden)
        {
            try { await Bitacora.RegistrarAsync(ctx.RequestServices.GetRequiredService<Db>(), Actor.De(ctx), "ACCESO_DENEGADO", "api",
                $"{ctx.Request.Method} {ctx.Request.Path}"); } catch { /* la bitácora nunca debe tumbar la respuesta */ }
            await Problemas.Escribir(ctx, 403, "Acceso denegado", "Su rol no tiene permiso para esta acción.");
            return;
        }
        await _defecto.HandleAsync(next, ctx, policy, result);
    }
}

public static class Problemas
{
    public static Task Escribir(HttpContext ctx, int estado, string titulo, string detalle, IDictionary<string, string[]>? errores = null)
    {
        ctx.Response.StatusCode = estado;
        ctx.Response.ContentType = "application/problem+json";
        object cuerpo = errores == null
            ? new { type = $"https://httpstatuses.com/{estado}", title = titulo, status = estado, detail = detalle, traceId = ctx.TraceIdentifier }
            : new { type = $"https://httpstatuses.com/{estado}", title = titulo, status = estado, detail = detalle, errors = errores, traceId = ctx.TraceIdentifier };
        return ctx.Response.WriteAsJsonAsync(cuerpo);
    }

    public static IResult Validacion(IDictionary<string, string[]> errores, int estado = 422) =>
        Results.Problem(title: "Errores de validación", detail: "Revise los datos enviados.", statusCode: estado,
            extensions: new Dictionary<string, object?> { ["errors"] = errores });

    public static IResult Simple(int estado, string titulo, string detalle) => Results.Problem(title: titulo, detail: detalle, statusCode: estado);
}

public static class UsuarioActual
{
    public static int Id(this ClaimsPrincipal u) => int.Parse(u.FindFirst("sub")!.Value);
    public static int CorredoraId(this ClaimsPrincipal u) => int.Parse(u.FindFirst("cid")!.Value);
    public static string Username(this ClaimsPrincipal u) => u.FindFirst("unique_name")!.Value;
    public static bool Tiene(this ClaimsPrincipal u, string rol) => u.Claims.Any(c => c.Type == "role" && c.Value == rol);
}
