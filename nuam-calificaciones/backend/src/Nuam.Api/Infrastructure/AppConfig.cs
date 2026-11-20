namespace Nuam.Api.Infrastructure;

public sealed class AppConfig
{
    public bool MfaObligatorio { get; init; }
    public string DemoPassword { get; init; } = "Demo#2026";
    public int EjercicioVigente { get; init; } = 2025;
    public int CargasPorMinuto { get; init; } = 60;
    public int LoginsPorMinutoIp { get; init; } = 30;
    public int IntentosMaximosLogin { get; init; } = 5;

    public static AppConfig Desde(IConfiguration c) => new()
    {
        MfaObligatorio = bool.TryParse(c["MFA_OBLIGATORIO"], out var m) && m,
        DemoPassword = string.IsNullOrWhiteSpace(c["DEMO_PASSWORD"]) ? "Demo#2026" : c["DEMO_PASSWORD"]!,
        EjercicioVigente = int.TryParse(c["EJERCICIO_VIGENTE"], out var e) ? e : 2025,
        CargasPorMinuto = int.TryParse(c["RateLimit:CargasPorMinuto"], out var cp) ? cp : 60,
        LoginsPorMinutoIp = int.TryParse(c["RateLimit:LoginsPorMinutoIp"], out var lp) ? lp : 30,
        IntentosMaximosLogin = int.TryParse(c["RateLimit:IntentosMaximosLogin"], out var im) ? im : 5,
    };
}
