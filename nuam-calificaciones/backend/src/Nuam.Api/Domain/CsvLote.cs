using System.Globalization;
using System.Text;

namespace Nuam.Api.Domain;

public enum TipoCarga { Factor, Monto }

/// <summary>Falla que invalida todo el archivo (no se crea ningún lote).</summary>
public sealed class ArchivoInvalidoException : Exception
{
    public int Estado { get; }
    public ArchivoInvalidoException(string mensaje, int estado = 422) : base(mensaje) { Estado = estado; }
}

public sealed class Catalogo
{
    public HashSet<string> Mercados { get; init; } = new(StringComparer.Ordinal);
    /// <summary>año del ejercicio -> cerrado</summary>
    public Dictionary<int, bool> Ejercicios { get; init; } = new();
}

public sealed class DatosFila
{
    public int Ejercicio { get; set; }
    public string Mercado { get; set; } = "";
    public string Instrumento { get; set; } = "";
    public DateOnly FechaPago { get; set; }
    public long Secuencia { get; set; }
    public long? NumeroDividendo { get; set; }
    public string? TipoSociedad { get; set; }
    public decimal? ValorHistorico { get; set; }
    public decimal[]? Montos { get; set; }
    public decimal[] Factores { get; set; } = Array.Empty<decimal>();
}

public sealed class FilaAnalizada
{
    public int Nro { get; set; }
    public List<string> Errores { get; } = new();
    public DatosFila? Datos { get; set; }
    /// <summary>Celdas tal como venían en el archivo (solo filas con error), para mostrarlas en la ventana de paso.</summary>
    public string[]? Original { get; set; }
    public bool Ok => Errores.Count == 0;
}

public sealed class ResultadoAnalisis
{
    public List<FilaAnalizada> Filas { get; } = new();
    public int Total => Filas.Count;
    public int Validas => Filas.Count(f => f.Ok);
    public int ConError => Filas.Count(f => !f.Ok);
}

/// <summary>
/// Fase 1 de la carga masiva (HDU-04): lectura y validación del CSV. No toca la base de datos.
/// Especificación (hoja «3.1 Archivo de carga» del HDU): delimitador «;», decimal «.», fecha DD-MM-AAAA, UTF-8,
/// máximo 10 MB y 5.000 filas de datos, primera línea = cabecera exacta.
/// </summary>
public static class CsvLoteValidator
{
    public const int MaxFilas = 5000;
    public const long MaxBytes = 10L * 1024 * 1024;
    public const char Delimitador = ';';

    public static string[] Cabecera(TipoCarga tipo)
    {
        var baseCols = new[] { "ejercicio", "mercado", "instrumento", "fecha", "secuencia", "numero_dividendo", "tipo_sociedad", "valor_historico" };
        string pref = tipo == TipoCarga.Factor ? "factor_" : "monto_";
        return baseCols.Concat(Enumerable.Range(FactorCalculator.CodigoInicial, FactorCalculator.Cantidad).Select(n => pref + n.ToString("00"))).ToArray();
    }

    /// <summary>Una celda de texto que empieza con = + - @ (o tab / retorno) puede ejecutarse como fórmula al abrir el archivo en una planilla.</summary>
    public static bool EmpiezaConFormula(string s) => s.Length > 0 && "=+-@\t\r".IndexOf(s[0]) >= 0;

    public static ResultadoAnalisis Analizar(byte[] contenido, TipoCarga tipo, Catalogo catalogo)
    {
        if (contenido.Length == 0) throw new ArchivoInvalidoException("El archivo está vacío.");
        if (contenido.Length > MaxBytes) throw new ArchivoInvalidoException("El archivo supera el tamaño máximo de 10 MB.", 413);

        string texto;
        try { texto = new UTF8Encoding(false, true).GetString(contenido); }
        catch (DecoderFallbackException) { throw new ArchivoInvalidoException("El contenido no es texto UTF-8 válido: no se acepta el archivo."); }
        if (texto.Length > 0 && texto[0] == '﻿') texto = texto[1..];
        foreach (char ch in texto)
            if (ch == '\0' || (ch < ' ' && ch != '\n' && ch != '\r' && ch != '\t'))
                throw new ArchivoInvalidoException("El contenido no es texto delimitado: contiene caracteres de control.");

        var esperada = Cabecera(tipo);
        var resultado = new ResultadoAnalisis();
        var llaves = new Dictionary<(int, string, string, DateOnly, long), int>();
        using var lector = new StringReader(texto);

        string? linea;
        bool cabeceraLeida = false;
        int nro = 0;
        while ((linea = lector.ReadLine()) != null)
        {
            if (string.IsNullOrWhiteSpace(linea)) continue;
            if (!cabeceraLeida)
            {
                var cab = SepararLinea(linea);
                if (cab == null || cab.Count != esperada.Length ||
                    !cab.Select(c => c.Trim().ToLowerInvariant()).SequenceEqual(esperada))
                    throw new ArchivoInvalidoException("La cabecera no coincide con el formato esperado. Descargue la plantilla («Ver formato»).");
                cabeceraLeida = true;
                continue;
            }
            nro++;
            if (nro > MaxFilas) throw new ArchivoInvalidoException("El archivo supera el máximo de 5.000 filas por lote.");
            var fa = AnalizarFila(nro, linea, tipo, esperada.Length, catalogo, llaves);
            if (!fa.Ok) fa.Original = (SepararLinea(linea) ?? new List<string> { linea }).Select(x => x.Trim().Length > 60 ? x.Trim()[..60] + "…" : x.Trim()).ToArray();
            resultado.Filas.Add(fa);
        }
        if (!cabeceraLeida) throw new ArchivoInvalidoException("El archivo no tiene cabecera.");
        if (resultado.Total == 0) throw new ArchivoInvalidoException("El archivo no contiene filas de datos.");
        return resultado;
    }

    internal static List<string>? SepararLinea(string linea)
    {
        var campos = new List<string>();
        var sb = new StringBuilder();
        bool entreComillas = false;
        for (int i = 0; i < linea.Length; i++)
        {
            char c = linea[i];
            if (entreComillas)
            {
                if (c == '"')
                {
                    if (i + 1 < linea.Length && linea[i + 1] == '"') { sb.Append('"'); i++; }
                    else entreComillas = false;
                }
                else sb.Append(c);
            }
            else if (c == '"' && sb.Length == 0) entreComillas = true;
            else if (c == Delimitador) { campos.Add(sb.ToString()); sb.Clear(); }
            else sb.Append(c);
        }
        if (entreComillas) return null;
        campos.Add(sb.ToString());
        return campos;
    }

    private static FilaAnalizada AnalizarFila(int nro, string linea, TipoCarga tipo, int columnas, Catalogo cat,
        Dictionary<(int, string, string, DateOnly, long), int> llaves)
    {
        var fila = new FilaAnalizada { Nro = nro };
        var c = SepararLinea(linea);
        if (c == null) { fila.Errores.Add("Comillas sin cerrar."); return fila; }
        if (c.Count != columnas) { fila.Errores.Add($"Se esperaban {columnas} columnas y hay {c.Count}."); return fila; }

        var d = new DatosFila();

        // ejercicio
        string sEj = c[0].Trim();
        if (sEj.Length != 4 || !sEj.All(char.IsAsciiDigit)) fila.Errores.Add("ejercicio: debe tener 4 dígitos.");
        else
        {
            d.Ejercicio = int.Parse(sEj, CultureInfo.InvariantCulture);
            if (!cat.Ejercicios.TryGetValue(d.Ejercicio, out bool cerrado)) fila.Errores.Add($"ejercicio: {d.Ejercicio} no existe.");
            else if (cerrado) fila.Errores.Add($"ejercicio: {d.Ejercicio} está cerrado; no admite cambios.");
        }

        // texto: mercado, instrumento, tipo sociedad (anti CSV Injection)
        string mercadoRaw = c[1], instRaw = c[2], tipoSocRaw = c[6];
        foreach (var (nombre, raw) in new[] { ("mercado", mercadoRaw), ("instrumento", instRaw), ("tipo_sociedad", tipoSocRaw) })
            if (EmpiezaConFormula(raw)) fila.Errores.Add($"{nombre}: no puede comenzar con =, +, - o @ (posible inyección de fórmulas).");

        string mercado = mercadoRaw.Trim();
        if (mercado.Length == 0 || mercado.Length > 3) fila.Errores.Add("mercado: debe tener entre 1 y 3 caracteres.");
        else if (!EmpiezaConFormula(mercadoRaw) && !cat.Mercados.Contains(mercado)) fila.Errores.Add($"mercado: «{Recortar(mercado, 10)}» no existe en el catálogo.");
        d.Mercado = mercado;

        string instrumento = instRaw.Trim();
        if (instrumento.Length == 0 || instrumento.Length > 50) fila.Errores.Add("instrumento: obligatorio, máximo 50 caracteres.");
        else if (!EmpiezaConFormula(instRaw) && !instrumento.All(ch => char.IsLetterOrDigit(ch) || ch is ' ' or '-' or '_' or '.' or '&'))
            fila.Errores.Add("instrumento: contiene caracteres no permitidos.");
        d.Instrumento = instrumento;

        // fecha DD-MM-AAAA
        string sFecha = c[3].Trim();
        if (sFecha.Length != 10 || sFecha[2] != '-' || sFecha[5] != '-' ||
            !DateOnly.TryParseExact(sFecha, "dd-MM-yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out var fecha))
            fila.Errores.Add("fecha: debe tener el formato DD-MM-AAAA.");
        else d.FechaPago = fecha;

        // secuencia
        string sSeq = c[4].Trim();
        if (!sSeq.All(char.IsAsciiDigit) || sSeq.Length == 0 || sSeq.Length > 10) fila.Errores.Add("secuencia: numérica, máximo 10 dígitos.");
        else
        {
            d.Secuencia = long.Parse(sSeq, CultureInfo.InvariantCulture);
            if (d.Secuencia <= 10000) fila.Errores.Add(FactorCalculator.MensajeSecuencia);
        }

        // número de dividendo (opcional)
        string sDiv = c[5].Trim();
        if (sDiv.Length > 0)
        {
            if (!sDiv.All(char.IsAsciiDigit) || sDiv.Length > 10) fila.Errores.Add("numero_dividendo: numérico, máximo 10 dígitos.");
            else d.NumeroDividendo = long.Parse(sDiv, CultureInfo.InvariantCulture);
        }

        // tipo de sociedad (opcional)
        string tipoSoc = tipoSocRaw.Trim();
        if (tipoSoc.Length > 0)
        {
            if (!EmpiezaConFormula(tipoSocRaw) && tipoSoc != "A" && tipoSoc != "C") fila.Errores.Add("tipo_sociedad: debe ser A (abierta) o C (cerrada).");
            else if (!EmpiezaConFormula(tipoSocRaw)) d.TipoSociedad = tipoSoc;
        }

        // valor histórico (opcional)
        string sVal = c[7].Trim();
        if (sVal.Length > 0)
        {
            if (!Numeros.TryParse(sVal, 10, 2, out var vh)) fila.Errores.Add("valor_historico: numérico, hasta 10 enteros y 2 decimales, con punto decimal.");
            else d.ValorHistorico = vh;
        }

        // 30 columnas numéricas (factores o montos)
        var nums = new decimal[FactorCalculator.Cantidad];
        string pref = tipo == TipoCarga.Factor ? "factor_" : "monto_";
        for (int i = 0; i < FactorCalculator.Cantidad; i++)
        {
            string raw = c[8 + i].Trim();
            string col = pref + (FactorCalculator.CodigoInicial + i).ToString("00");
            if (raw.Length == 0) { nums[i] = 0m; continue; }
            bool ok = tipo == TipoCarga.Factor
                ? Numeros.TryParse(raw, 1, 8, out nums[i])           // 1 entero, 8 decimales (HDU)
                : Numeros.TryParse(raw, 16, 2, out nums[i]);         // montos en pesos, 2 decimales
            if (!ok) fila.Errores.Add(tipo == TipoCarga.Factor
                ? $"{col}: debe ser un número con 1 entero y hasta 8 decimales (punto decimal), sin signo."
                : $"{col}: debe ser un monto sin signo con hasta 2 decimales (punto decimal).");
        }

        bool numerosOk = fila.Errores.Count == 0 || !fila.Errores.Any(e => e.StartsWith(pref, StringComparison.Ordinal));
        if (numerosOk)
        {
            if (tipo == TipoCarga.Factor)
            {
                d.Factores = nums;
                foreach (var m in FactorCalculator.ValidarFactores(nums)) fila.Errores.Add(m);
            }
            else
            {
                d.Montos = nums;
                var r = FactorCalculator.Calcular(nums);
                d.Factores = r.Factores;
                foreach (var m in r.Mensajes) fila.Errores.Add(m);
            }
        }

        // duplicados dentro del archivo
        if (fila.Errores.Count == 0 || (d.Ejercicio > 0 && d.Mercado.Length > 0 && d.Instrumento.Length > 0 && d.FechaPago != default && d.Secuencia > 0))
        {
            var llave = (d.Ejercicio, d.Mercado, d.Instrumento, d.FechaPago, d.Secuencia);
            if (llaves.TryGetValue(llave, out int previa)) fila.Errores.Add($"Fila duplicada: misma llave de negocio que la fila {previa}.");
            else llaves[llave] = nro;
        }

        fila.Datos = d;
        return fila;
    }

    private static string Recortar(string s, int max) => s.Length <= max ? s : s[..max];
}
