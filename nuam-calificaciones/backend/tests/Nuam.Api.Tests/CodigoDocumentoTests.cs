using System.Text;
using Nuam.Api.Domain;
using Xunit;

namespace Nuam.Api.Tests;

/// <summary>
/// Identificación individual de documentos (Informe 2, sección 5.8 y casos PC-01…PC-08). Aquí van las partes que no necesitan base de datos:
/// el formato del código (PC-01), el campo de cada error del informe errores.csv y la separación entre contenido (SHA-256) e identidad (código).
/// La unicidad bajo concurrencia, la no reutilización, la inmutabilidad, la trazabilidad y la matriz de permisos se prueban contra la base real
/// en scripts/smoke_test.py (casos PC-02…PC-08), porque dependen de la secuencia y de los triggers de PostgreSQL.
/// </summary>
public class CodigoDocumentoTests
{
    [Theory]
    [InlineData("DOC-2026-000001")]
    [InlineData("DOC-1999-999999")]
    [InlineData("DOC-2030-000120")]
    public void PC01_Formato_valido(string codigo) => Assert.True(CodigoDocumento.EsValido(codigo));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("DOC-1")]
    [InlineData("DOC-2026-00001")]        // 5 dígitos
    [InlineData("DOC-2026-0000001")]      // 7 dígitos
    [InlineData("DOC-26-000001")]         // año de 2 dígitos
    [InlineData("doc-2026-000001")]       // minúsculas
    [InlineData("DOC-2026-00000A")]
    [InlineData(" DOC-2026-000001")]
    [InlineData("DOC-2026-000001 ")]
    [InlineData("DOC-2026-000001\n")]    // «$» de .NET aceptaría el salto de línea final: EsValido lo evita
    [InlineData("DOC-2026-000001\nX")]    // el patrón no admite saltos de línea al final
    [InlineData("XDOC-2026-000001")]
    [InlineData("DOC_2026_000001")]
    public void PC01_Formato_invalido(string? codigo) => Assert.False(CodigoDocumento.EsValido(codigo));

    [Fact]
    public void PC01_El_patron_coincide_con_el_CHECK_de_la_base() =>
        Assert.Equal("^DOC-[0-9]{4}-[0-9]{6}$", CodigoDocumento.Patron);

    [Fact]
    public void PC01_El_codigo_cabe_en_varchar15() => Assert.Equal(15, "DOC-2026-000001".Length);

    [Theory]
    [InlineData("ejercicio: 2024 está cerrado; no admite cambios.", "ejercicio")]
    [InlineData("fecha: debe tener el formato DD-MM-AAAA.", "fecha")]
    [InlineData("mercado: «XX» no existe en el catálogo.", "mercado")]
    [InlineData("instrumento: obligatorio, máximo 50 caracteres.", "instrumento")]
    [InlineData("tipo_sociedad: debe ser A (abierta) o C (cerrada).", "tipo_sociedad")]
    [InlineData("numero_dividendo: numérico, máximo 10 dígitos.", "numero_dividendo")]
    [InlineData("factor_09: debe ser un número con 1 entero y hasta 8 decimales (punto decimal), sin signo.", "factor_09")]
    [InlineData("monto_20: debe ser un monto sin signo con hasta 2 decimales (punto decimal).", "monto_20")]
    [InlineData(FactorCalculator.MensajeSecuencia, "secuencia")]
    [InlineData(FactorCalculator.MensajeSuma, "factor_08..factor_19")]
    [InlineData("El factor 12 supera 1: el monto es mayor que el total de los montos 8 al 19.", "factor_12")]
    [InlineData("El monto del casillero 9 no puede ser negativo.", "monto_09")]
    [InlineData("Fila duplicada: misma llave de negocio que la fila 3.", "llave de negocio")]
    [InlineData("Sobreescribe un dato de Bolsa: requiere la autorización del Supervisor.", "llave de negocio")]
    [InlineData("Se esperaban 38 columnas y hay 5.", "fila")]
    [InlineData("Comillas sin cerrar.", "fila")]
    public void Informe_de_errores_deduce_el_campo_de_cada_mensaje(string mensaje, string campo) => Assert.Equal(campo, CodigoDocumento.CampoDe(mensaje));

    [Fact]
    public void Todo_mensaje_real_del_validador_tiene_un_campo_conocido()
    {
        var cat = new Catalogo { Mercados = new HashSet<string> { "AC" }, Ejercicios = new Dictionary<int, bool> { [2025] = false } };
        string cab = string.Join(';', CsvLoteValidator.Cabecera(TipoCarga.Factor));
        string malas = string.Join("\r\n",
            "2025;AC;X;2025-12-31;100001;1;A;1000;" + string.Join(';', Enumerable.Repeat("0", 30)),     // fecha
            "2025;ZZ;X;31-12-2025;100002;1;A;1000;" + string.Join(';', Enumerable.Repeat("0", 30)),     // mercado
            "2025;AC;X;31-12-2025;9000;1;A;1000;" + string.Join(';', Enumerable.Repeat("0", 30)),      // secuencia
            "2025;AC;X;31-12-2025;100004;1;A;1000;0.7;0.4;" + string.Join(';', Enumerable.Repeat("0", 28)));   // suma
        var res = CsvLoteValidator.Analizar(Encoding.UTF8.GetBytes(cab + "\r\n" + malas + "\r\n"), TipoCarga.Factor, cat);
        Assert.Equal(4, res.ConError);
        var campos = res.Filas.SelectMany(f => f.Errores).Select(CodigoDocumento.CampoDe).ToList();
        Assert.Equal(new[] { "fecha", "mercado", "secuencia", "factor_08..factor_19" }, campos);
        Assert.DoesNotContain("fila", campos);
    }

    [Fact]
    public void PC06_El_mismo_contenido_da_el_mismo_SHA256_aunque_cambie_el_nombre()
    {
        byte[] a = Encoding.UTF8.GetBytes("ejercicio;mercado\r\n2025;AC\r\n");
        string h1 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(a)).ToLowerInvariant();
        string h2 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData((byte[])a.Clone())).ToLowerInvariant();
        Assert.Equal(h1, h2);
        Assert.Equal(64, h1.Length);
        // El SHA-256 identifica el CONTENIDO; el código DOC-… identifica la CARGA (la asigna la base, así que dos cargas iguales reciben códigos distintos).
    }
}
