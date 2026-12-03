using System.Text.Json;
using System.Threading.RateLimiting;
using Dapper;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Nuam.Api.Domain;
using Nuam.Api.Endpoints;
using Nuam.Api.Infrastructure;

// Comprobación de salud para el HEALTHCHECK del contenedor (la imagen no trae curl).
if (args.Contains("--healthcheck"))
{
    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
        var r = await http.GetAsync("http://127.0.0.1:8080/health");
        return r.IsSuccessStatusCode ? 0 : 1;
    }
    catch { return 1; }
}

DefaultTypeMap.MatchNamesWithUnderscores = true;
var builder = WebApplication.CreateBuilder(args);
var appCfg = AppConfig.Desde(builder.Configuration);
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);   // sin detalle de cada solicitud en los registros

builder.WebHost.ConfigureKestrel(o =>
{
    o.AddServerHeader = false;
    o.Limits.MaxRequestBodySize = 12 * 1024 * 1024;      // 10 MB del archivo + sobre multipart; el resto de las rutas se limita más abajo
    o.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(15);
});

string cs = builder.Configuration.GetConnectionString("Default") ?? throw new InvalidOperationException("Falta ConnectionStrings__Default.");
builder.Services.AddSingleton(NpgsqlDataSource.Create(cs + ";Maximum Pool Size=50;Timeout=15"));
builder.Services.AddSingleton(appCfg);
builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<SecretProtector>();
builder.Services.AddSingleton<MfaService>();
builder.Services.AddSingleton<LoginGuard>();

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    o.SerializerOptions.PropertyNameCaseInsensitive = true;
    o.SerializerOptions.Converters.Add(new TextoFlexibleConverter());
});
builder.Services.Configure<FormOptions>(o => { o.MultipartBodyLengthLimit = 11 * 1024 * 1024; o.ValueCountLimit = 20; o.MultipartHeadersLengthLimit = 8192; });
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    // El API solo es alcanzable por la red interna de Docker (nginx) o por localhost: se confía en el proxy.
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownNetworks.Clear(); o.KnownProxies.Clear();
});

var tokens = new TokenService(builder.Configuration);
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.MapInboundClaims = false;
    o.RequireHttpsMetadata = false; // TLS se termina fuera del contenedor (proxy inverso); ver docs/DECISIONES_DISENO.md
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true, ValidIssuer = tokens.Issuer, ValidateAudience = true, ValidAudience = tokens.Audience,
        ValidateLifetime = true, RequireExpirationTime = true, RequireSignedTokens = true, ClockSkew = TimeSpan.FromSeconds(30),
        ValidateIssuerSigningKey = true, IssuerSigningKey = tokens.Key, ValidAlgorithms = new[] { SecurityAlgorithms.HmacSha256 },
        NameClaimType = "unique_name", RoleClaimType = "role",
    };
    o.Events = new JwtBearerEvents
    {
        OnAuthenticationFailed = async ctx =>
        {
            // Token vencido o alterado: queda en la bitácora (PS-01.2). Nunca se registra el token.
            try
            {
                string motivo = ctx.Exception is SecurityTokenExpiredException ? "token vencido" : "token inválido o alterado";
                await Bitacora.RegistrarAsync(ctx.HttpContext.RequestServices.GetRequiredService<Db>(), Actor.Anonimo(ctx.HttpContext), "TOKEN_INVALIDO", "api",
                    $"{ctx.Request.Method} {ctx.Request.Path}", System.Text.Json.JsonSerializer.Serialize(new { motivo }));
            }
            catch { /* la bitácora nunca debe tumbar la respuesta */ }
        }
    };
});

builder.Services.AddAuthorization(o =>
{
    AuthorizationPolicy Completa(params string[] roles)
    {
        var b = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().RequireClaim("mfa", "ok");
        return roles.Length == 0 ? b.Build() : b.RequireRole(roles).Build();
    }
    o.FallbackPolicy = Completa();                                   // denegado por defecto
    o.AddPolicy(Politicas.Autenticado, Completa());
    o.AddPolicy(Politicas.ConfigMfa, new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
    o.AddPolicy(Politicas.Consulta, Completa(Roles.AnalistaTributario, Roles.AnalistaOperaciones, Roles.Supervisor, Roles.Auditor));
    o.AddPolicy(Politicas.Ingreso, Completa(Roles.AnalistaTributario));
    o.AddPolicy(Politicas.Edicion, Completa(Roles.AnalistaTributario, Roles.Supervisor));
    o.AddPolicy(Politicas.Carga, Completa(Roles.AnalistaOperaciones, Roles.Supervisor));
    o.AddPolicy(Politicas.Bitacora, Completa(Roles.Auditor));
    o.AddPolicy(Politicas.Administracion, Completa(Roles.Admin));
});
builder.Services.AddSingleton<IAuthorizationMiddlewareResultHandler, ResultadoAutorizacion>();

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (ctx, _) =>
    {
        ctx.HttpContext.Response.Headers.RetryAfter = "60";
        await Problemas.Escribir(ctx.HttpContext, 429, "Demasiadas solicitudes", "Superó el límite de frecuencia. Intente de nuevo en un minuto.");
    };
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "desconocida",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = appCfg.LoginsPorMinutoIp, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("cargas", ctx => RateLimitPartition.GetFixedWindowLimiter("u:" + (ctx.User.FindFirst("sub")?.Value ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "x"),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = appCfg.CargasPorMinuto, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});

var app = builder.Build();

app.UseForwardedHeaders();
app.UseExceptionHandler(a => a.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    var log = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Errores");
    if (ex is BadHttpRequestException bre)
    {
        int estado = bre.StatusCode == 413 ? 413 : 400;
        await Problemas.Escribir(ctx, estado, estado == 413 ? "Solicitud demasiado grande" : "Solicitud no válida",
            estado == 413 ? "El cuerpo de la solicitud supera el tamaño permitido." : "La solicitud no se pudo interpretar (revise el formato JSON y los tipos de los campos).");
        return;
    }
    // Se registra el tipo de error y el identificador de correlación; nunca el detalle interno ni datos del usuario.
    log.LogError("Error no controlado ({Tipo}) en {Metodo} {Ruta} [{Id}]", ex?.GetType().Name, ctx.Request.Method, ctx.Request.Path, ctx.TraceIdentifier);
    await Problemas.Escribir(ctx, 500, "Error interno", "Ocurrió un error inesperado. Informe el código de seguimiento: " + ctx.TraceIdentifier);
}));

app.Use(async (ctx, next) =>
{
    // Identificador de correlación + cabeceras de seguridad + tope de tamaño de las solicitudes que no son cargas de archivos.
    string? entrante = ctx.Request.Headers["X-Correlation-Id"].FirstOrDefault();
    if (!string.IsNullOrEmpty(entrante) && entrante.Length <= 40 && entrante.All(ch => char.IsAsciiLetterOrDigit(ch) || ch == '-')) ctx.TraceIdentifier = entrante;
    var h = ctx.Response.Headers;
    h["X-Correlation-Id"] = ctx.TraceIdentifier;
    h["X-Content-Type-Options"] = "nosniff";
    h["X-Frame-Options"] = "DENY";
    h["Referrer-Policy"] = "no-referrer";
    h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
    h["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()";
    h["Cache-Control"] = "no-store";
    if (ctx.Request.IsHttps) h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    if (!ctx.Request.Path.StartsWithSegments("/api/cargas") && ctx.Request.ContentLength > 1_000_000)
    {
        await Problemas.Escribir(ctx, 413, "Solicitud demasiado grande", "El cuerpo de la solicitud supera 1 MB.");
        return;
    }
    using (ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Solicitud").BeginScope(new Dictionary<string, object> { ["correlacion"] = ctx.TraceIdentifier }))
        await next();
});

app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

app.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous();
SistemaEndpoints.Map(app);
CalificacionesEndpoints.Map(app);
CargasEndpoints.Map(app);

await Seeder.EjecutarAsync(app.Services, app.Logger);
await app.RunAsync();
return 0;
