using System.Text.RegularExpressions;

namespace Nuam.Api.Domain;

/// <summary>
/// Código individual de un documento de carga: DOC-AAAA-NNNNNN (año UTC + secuencia global de 6 dígitos).
/// Lo genera la base de datos (secuencia seq_documento_carga): es único, inmutable y no se reutiliza.
/// </summary>
public static class CodigoDocumento
{
    public const string Patron = "^DOC-[0-9]{4}-[0-9]{6}$";
    private static readonly Regex Re = new(Patron, RegexOptions.Compiled | RegexOptions.CultureInvariant);
    public static bool EsValido(string? codigo) => codigo != null && codigo.Length == 15 && Re.IsMatch(codigo);   // Length: en .NET «$» también acepta un salto de línea final

    private static readonly Regex ReCampo = new(@"^([a-z_]+[0-9]{0,2}):\s", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex ReNumero = new(@"^El (factor|monto)(?: del casillero)? (\d{1,2})\b", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    /// <summary>Nombre del campo al que se refiere un mensaje de validación (para el informe errores.csv).</summary>
    public static string CampoDe(string mensaje)
    {
        var m = ReCampo.Match(mensaje);
        if (m.Success) return m.Groups[1].Value;
        var n = ReNumero.Match(mensaje);
        if (n.Success) return (n.Groups[1].Value == "factor" ? "factor_" : "monto_") + int.Parse(n.Groups[2].Value).ToString("00");
        if (mensaje.Contains("Secuencia de evento", StringComparison.Ordinal)) return "secuencia";
        if (mensaje.Contains("suma de factores", StringComparison.Ordinal)) return "factor_08..factor_19";
        if (mensaje.StartsWith("Fila duplicada", StringComparison.Ordinal)) return "llave de negocio";
        if (mensaje.StartsWith("Sobreescribe", StringComparison.Ordinal)) return "llave de negocio";
        if (mensaje.StartsWith("Se esperaban", StringComparison.Ordinal) || mensaje.StartsWith("Comillas", StringComparison.Ordinal)) return "fila";
        if (mensaje.Contains("monto", StringComparison.OrdinalIgnoreCase) || mensaje.Contains("total", StringComparison.OrdinalIgnoreCase)) return "monto_08..monto_37";
        return "fila";
    }
}
