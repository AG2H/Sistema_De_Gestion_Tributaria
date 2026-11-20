using System.Globalization;

namespace Nuam.Api.Domain;

/// <summary>
/// Conversión de montos a factores (HDU-03). Toda la aritmética es <see cref="decimal"/> (nunca float).
///
/// REGLA POR CONFIRMAR CON EL CLIENTE (decisiones D01/D03 de los informes):
///  * factor_i = monto_i / (suma de los montos de los casilleros 8 al 19)   [hoja «3.2 Homologacion columnas» del HDU: B9 = B8 / suma(B8:M8)]
///    y la misma suma 8–19 divide a los casilleros 20 al 37.
///  * Cada factor se expresa con 8 decimales. Para los casilleros 8 a 19 se usa el método del MAYOR RESTO:
///    se trunca cada factor a 8 decimales y las unidades de 1e-8 que faltan para completar 1,00000000 se reparten
///    entre los factores con mayor resto. Así la suma 8–19 queda exactamente en 1,00000000 (nunca 1,00000001 por
///    redondeo) y cada factor difiere del valor exacto en menos de 1e-8. Los casilleros 20 a 37 se redondean al
///    8.º decimal (away from zero) y cada uno debe quedar entre 0 y 1.
///  * Denominador cero => error explícito (nunca NaN ni división por cero).
///  * La regla «suma 8–19 ≤ 1» (el HDU también menciona 8–16) es la decisión D01, pendiente con el cliente.
/// </summary>
public static class FactorCalculator
{
    public const int Cantidad = 30;          // casilleros / factores 8..37
    public const int CodigoInicial = 8;
    public const int CantidadSuma = 12;      // 8..19
    public const int Escala = 8;

    public const string MensajeSuma = "Error: La suma de factores 8 al 19 no puede superar 1.00000000";
    public const string MensajeSecuencia = "Error: Secuencia de evento debe ser superior a 10.000";

    public sealed record Resultado(decimal[] Factores, decimal Suma8a19, bool Valido, IReadOnlyList<string> Mensajes);

    public static decimal Suma8a19(decimal[] factores)
    {
        decimal s = 0;
        for (int i = 0; i < CantidadSuma && i < factores.Length; i++) s += factores[i];
        return s;
    }

    public static Resultado Calcular(decimal[] montos)
    {
        var mensajes = new List<string>();
        var factores = new decimal[Cantidad];

        if (montos.Length != Cantidad)
        {
            mensajes.Add($"Se requieren {Cantidad} montos (casilleros 8 al 37).");
            return new Resultado(factores, 0m, false, mensajes);
        }
        for (int i = 0; i < Cantidad; i++)
            if (montos[i] < 0m) mensajes.Add($"El monto del casillero {CodigoInicial + i} no puede ser negativo.");
        if (mensajes.Count > 0) return new Resultado(factores, 0m, false, mensajes);

        decimal total = 0m;
        for (int i = 0; i < CantidadSuma; i++) total += montos[i];
        if (total == 0m)
        {
            mensajes.Add("El total de los montos 8 al 19 es cero: no se pueden calcular los factores.");
            return new Resultado(factores, 0m, false, mensajes);
        }

        const decimal unidad = 100_000_000m; // 1e8
        var piso = new long[CantidadSuma];
        var resto = new decimal[CantidadSuma];
        decimal sumaExactos = 0m;
        long sumaPisos = 0;
        for (int i = 0; i < CantidadSuma; i++)
        {
            decimal exacto = montos[i] / total;
            sumaExactos += exacto;
            decimal escalado = exacto * unidad;
            decimal p = Math.Floor(escalado);
            piso[i] = (long)p;
            resto[i] = escalado - p;
            sumaPisos += piso[i];
        }
        long objetivo = (long)Math.Round(sumaExactos * unidad, 0, MidpointRounding.AwayFromZero);
        long faltan = objetivo - sumaPisos;
        var orden = Enumerable.Range(0, CantidadSuma).OrderByDescending(i => resto[i]).ThenBy(i => i).ToArray();
        for (long k = 0; k < faltan; k++) piso[orden[k % CantidadSuma]]++;
        for (int i = 0; i < CantidadSuma; i++) factores[i] = piso[i] / unidad;

        for (int i = CantidadSuma; i < Cantidad; i++)
        {
            factores[i] = Math.Round(montos[i] / total, Escala, MidpointRounding.AwayFromZero);
            if (factores[i] > 1m)
                mensajes.Add($"El factor {CodigoInicial + i} supera 1: el monto es mayor que el total de los montos 8 al 19.");
        }

        decimal suma = Suma8a19(factores);
        if (suma > 1m) mensajes.Add(MensajeSuma);
        return new Resultado(factores, suma, mensajes.Count == 0, mensajes);
    }

    /// <summary>Valida factores ingresados directamente (modo FACTORES o carga por factor).</summary>
    public static IReadOnlyList<string> ValidarFactores(decimal[] factores)
    {
        var mensajes = new List<string>();
        if (factores.Length != Cantidad)
        {
            mensajes.Add($"Se requieren {Cantidad} factores (8 al 37).");
            return mensajes;
        }
        for (int i = 0; i < Cantidad; i++)
        {
            if (factores[i] < 0m || factores[i] > 1m)
                mensajes.Add($"El factor {CodigoInicial + i} debe estar entre 0 y 1.");
            else if (Math.Round(factores[i], Escala) != factores[i])
                mensajes.Add($"El factor {CodigoInicial + i} admite como máximo 8 decimales.");
        }
        if (Suma8a19(factores) > 1m) mensajes.Add(MensajeSuma);
        return mensajes;
    }

    public static string Formato(decimal valor, int escala) => valor.ToString("F" + escala, CultureInfo.InvariantCulture);
}

/// <summary>Lectura estricta de números: solo dígitos y punto decimal (sin signo, sin separador de miles).</summary>
public static class Numeros
{
    public static bool TryParse(string? s, int maxEnteros, int maxDecimales, out decimal valor)
    {
        valor = 0m;
        if (string.IsNullOrWhiteSpace(s)) return false;
        s = s.Trim();
        int punto = s.IndexOf('.');
        string ent = punto < 0 ? s : s[..punto];
        string dec = punto < 0 ? "" : s[(punto + 1)..];
        if (ent.Length == 0 || ent.Length > maxEnteros || dec.Length > maxDecimales) return false;
        if (punto >= 0 && dec.Length == 0) return false;
        foreach (char c in ent) if (c < '0' || c > '9') return false;
        foreach (char c in dec) if (c < '0' || c > '9') return false;
        return decimal.TryParse(s, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out valor);
    }
}
