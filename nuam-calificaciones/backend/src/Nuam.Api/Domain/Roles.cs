namespace Nuam.Api.Domain;

/// <summary>Roles del sistema (matriz de permisos del Informe 2, sección 6.1).</summary>
public static class Roles
{
    public const string AnalistaTributario = "ANALISTA_TRIBUTARIO";
    public const string AnalistaOperaciones = "ANALISTA_OPERACIONES";
    public const string Supervisor = "SUPERVISOR";
    public const string Auditor = "AUDITOR";
    public const string Admin = "ADMIN";

    public static readonly string[] Todos = { AnalistaTributario, AnalistaOperaciones, Supervisor, Auditor, Admin };
}

/// <summary>Nombres de las políticas de autorización. Todo lo no listado queda denegado por defecto.</summary>
public static class Politicas
{
    public const string Autenticado = "Autenticado";       // sesión completa (con MFA si corresponde)
    public const string ConfigMfa = "ConfigMfa";           // incluye el token limitado para enrolar el segundo factor
    public const string Consulta = "Consulta";             // AT, AO, SUP, AUD
    public const string Ingreso = "Ingreso";               // AT
    public const string Edicion = "Edicion";               // AT, SUP
    public const string Carga = "Carga";                   // AO, SUP
    public const string Bitacora = "Bitacora";             // AUD
    public const string Administracion = "Administracion"; // ADMIN
}
