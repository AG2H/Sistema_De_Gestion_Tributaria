using System.Text;
using Nuam.Api.Domain;
using Xunit;

namespace Nuam.Api.Tests;

public class CsvLoteValidatorTests
{
    private static Catalogo Cat() => new()
    {
        Mercados = new HashSet<string> { "AC", "CFI", "FM" },
        Ejercicios = new Dictionary<int, bool> { [2024] = true, [2025] = false },
    };

    private static string Cab(TipoCarga t) => string.Join(';', CsvLoteValidator.Cabecera(t));

    private static string Fila(string ej = "2025", string mercado = "AC", string inst = "ACME", string fecha = "31-12-2025", string seq = "100001",
        string div = "1", string tipo = "A", string vh = "1000", string[]? nums = null)
    {
        nums ??= new[] { "0.5", "0.3", "0.2" };
        var n = Enumerable.Range(0, 30).Select(i => i < nums.Length ? nums[i] : "0");
        return string.Join(';', new[] { ej, mercado, inst, fecha, seq, div, tipo, vh }.Concat(n));
    }

    private static byte[] Csv(TipoCarga t, params string[] filas) => Encoding.UTF8.GetBytes(Cab(t) + "\r\n" + string.Join("\r\n", filas) + "\r\n");
    private static ResultadoAnalisis Analizar(TipoCarga t, params string[] filas) => CsvLoteValidator.Analizar(Csv(t, filas), t, Cat());

    [Fact]
    public void Archivo_valido_por_factor()
    {
        var r = Analizar(TipoCarga.Factor, Fila());
        Assert.Equal(1, r.Total);
        Assert.True(r.Filas[0].Ok, string.Join(" | ", r.Filas[0].Errores));
        Assert.Equal(0.5m, r.Filas[0].Datos!.Factores[0]);
    }

    [Fact]
    public void Carga_por_monto_calcula_los_factores()
    {
        var r = Analizar(TipoCarga.Monto, Fila(nums: new[] { "500000", "300000", "200000" }));
        Assert.True(r.Filas[0].Ok);
        Assert.Equal(0.5m, r.Filas[0].Datos!.Factores[0]);
        Assert.Equal(0.3m, r.Filas[0].Datos!.Factores[1]);
        Assert.Equal(200000m, r.Filas[0].Datos!.Montos![2]);
    }

    [Theory]
    [InlineData("=HYPERLINK(\"http://x\")")]
    [InlineData("+cmd|' /C calc'!A0")]
    [InlineData("-2+3")]
    [InlineData("@SUM(1+1)")]
    public void PS01_6_celdas_que_empiezan_con_formula_se_rechazan(string inst)
    {
        var r = Analizar(TipoCarga.Factor, Fila(inst: "\"" + inst.Replace("\"", "\"\"") + "\""));
        Assert.False(r.Filas[0].Ok);
        Assert.Contains(r.Filas[0].Errores, e => e.Contains("inyección de fórmulas"));
    }

    [Fact]
    public void PS01_7_texto_de_inyeccion_SQL_se_trata_como_dato_y_se_rechaza_por_validacion()
    {
        var r = Analizar(TipoCarga.Factor, Fila(inst: "\"X' OR 1=1 --\""));
        Assert.False(r.Filas[0].Ok);
        Assert.Contains(r.Filas[0].Errores, e => e.Contains("instrumento"));
    }

    [Fact]
    public void PS01_9_fecha_ISO_en_vez_de_DD_MM_AAAA_es_error_por_fila()
    {
        var r = Analizar(TipoCarga.Factor, Fila(fecha: "2025-12-31"));
        Assert.Contains(r.Filas[0].Errores, e => e.Contains("DD-MM-AAAA"));
    }

    [Fact]
    public void Fecha_inexistente_es_error()
    {
        var r = Analizar(TipoCarga.Factor, Fila(fecha: "31-02-2025"));
        Assert.Contains(r.Filas[0].Errores, e => e.Contains("DD-MM-AAAA"));
    }

    [Theory]
    [InlineData("10000", false)]
    [InlineData("10001", true)]
    public void PF01_6_secuencia_debe_ser_superior_a_10000(string seq, bool ok)
    {
        var r = Analizar(TipoCarga.Factor, Fila(seq: seq));
        Assert.Equal(ok, r.Filas[0].Ok);
        if (!ok) Assert.Contains("Error: Secuencia de evento debe ser superior a 10.000", r.Filas[0].Errores);
    }

    [Fact]
    public void Suma_de_factores_mayor_que_uno_da_el_mensaje_del_HDU()
    {
        var r = Analizar(TipoCarga.Factor, Fila(nums: new[] { "0.5", "0.3", "0.20000001" }));
        Assert.Contains("Error: La suma de factores 8 al 19 no puede superar 1.00000000", r.Filas[0].Errores);
    }

    [Fact]
    public void Coma_decimal_signo_y_mas_de_8_decimales_son_errores()
    {
        Assert.False(Analizar(TipoCarga.Factor, Fila(nums: new[] { "0,5" })).Filas[0].Ok);
        Assert.False(Analizar(TipoCarga.Factor, Fila(nums: new[] { "-0.5" })).Filas[0].Ok);
        Assert.False(Analizar(TipoCarga.Factor, Fila(nums: new[] { "0.123456789" })).Filas[0].Ok);
    }

    [Fact]
    public void Ejercicio_cerrado_o_inexistente_y_mercado_desconocido()
    {
        Assert.Contains(Analizar(TipoCarga.Factor, Fila(ej: "2024")).Filas[0].Errores, e => e.Contains("cerrado"));
        Assert.Contains(Analizar(TipoCarga.Factor, Fila(ej: "1999")).Filas[0].Errores, e => e.Contains("no existe"));
        Assert.Contains(Analizar(TipoCarga.Factor, Fila(mercado: "XX")).Filas[0].Errores, e => e.Contains("catálogo"));
    }

    [Fact]
    public void Tipo_de_sociedad_solo_A_o_C()
    {
        Assert.False(Analizar(TipoCarga.Factor, Fila(tipo: "Z")).Filas[0].Ok);
        Assert.True(Analizar(TipoCarga.Factor, Fila(tipo: "C")).Filas[0].Ok);
    }

    [Fact]
    public void Fila_duplicada_en_el_mismo_archivo()
    {
        var r = Analizar(TipoCarga.Factor, Fila(), Fila());
        Assert.True(r.Filas[0].Ok);
        Assert.Contains(r.Filas[1].Errores, e => e.Contains("duplicada"));
    }

    [Fact]
    public void Columnas_de_menos_es_error_de_fila()
    {
        var r = Analizar(TipoCarga.Factor, "2025;AC;ACME");
        Assert.Contains(r.Filas[0].Errores, e => e.Contains("columnas"));
    }

    [Fact]
    public void Cabecera_incorrecta_rechaza_todo_el_archivo()
    {
        var ex = Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(Encoding.UTF8.GetBytes("a;b;c\r\n1;2;3\r\n"), TipoCarga.Factor, Cat()));
        Assert.Contains("cabecera", ex.Message);
    }

    [Fact]
    public void Una_cabecera_de_montos_no_sirve_para_cargar_factores()
    {
        Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(Csv(TipoCarga.Monto, Fila()), TipoCarga.Factor, Cat()));
    }

    [Fact]
    public void PS01_5_binario_renombrado_a_csv_se_rechaza()
    {
        var bin = new byte[] { 0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0xFF, 0xFE };   // cabecera de un ejecutable
        Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(bin, TipoCarga.Factor, Cat()));
    }

    [Fact]
    public void UTF8_invalido_se_rechaza()
    {
        var malo = Encoding.UTF8.GetBytes(Cab(TipoCarga.Factor) + "\r\n").Concat(new byte[] { 0xC3, 0x28 }).ToArray();
        Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(malo, TipoCarga.Factor, Cat()));
    }

    [Fact]
    public void PS01_8_limite_de_filas_5000_si_5001_no()
    {
        string Unica(int n) => Fila(seq: (100000 + n).ToString());
        var ok = Analizar(TipoCarga.Factor, Enumerable.Range(1, CsvLoteValidator.MaxFilas).Select(Unica).ToArray());
        Assert.Equal(5000, ok.Total);
        Assert.Throws<ArchivoInvalidoException>(() => Analizar(TipoCarga.Factor, Enumerable.Range(1, CsvLoteValidator.MaxFilas + 1).Select(Unica).ToArray()));
    }

    [Fact]
    public void Archivo_vacio_o_mayor_de_10MB_se_rechaza()
    {
        Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(Array.Empty<byte>(), TipoCarga.Factor, Cat()));
        var ex = Assert.Throws<ArchivoInvalidoException>(() => CsvLoteValidator.Analizar(new byte[10 * 1024 * 1024 + 1], TipoCarga.Factor, Cat()));
        Assert.Equal(413, ex.Estado);
    }

    [Fact]
    public void Acepta_BOM_UTF8_y_valores_entre_comillas()
    {
        var bytes = new UTF8Encoding(true).GetPreamble().Concat(Csv(TipoCarga.Factor, Fila(inst: "\"ACME S.A.\""))).ToArray();
        var r = CsvLoteValidator.Analizar(bytes, TipoCarga.Factor, Cat());
        Assert.True(r.Filas[0].Ok, string.Join(" | ", r.Filas[0].Errores));
        Assert.Equal("ACME S.A.", r.Filas[0].Datos!.Instrumento);
    }
}
