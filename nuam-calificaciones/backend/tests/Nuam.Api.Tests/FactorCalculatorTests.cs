using Nuam.Api.Domain;
using Xunit;

namespace Nuam.Api.Tests;

public class FactorCalculatorTests
{
    private static decimal[] Montos(params (int codigo, decimal monto)[] datos)
    {
        var m = new decimal[30];
        foreach (var (c, v) in datos) m[c - 8] = v;
        return m;
    }

    [Fact]
    public void PF01_4_precision_500000_300000_200000()
    {
        var r = FactorCalculator.Calcular(Montos((8, 500000m), (9, 300000m), (10, 200000m)));
        Assert.True(r.Valido);
        Assert.Equal(0.5m, r.Factores[0]);
        Assert.Equal(0.3m, r.Factores[1]);
        Assert.Equal(0.2m, r.Factores[2]);
        Assert.Equal(1.00000000m, r.Suma8a19);
    }

    [Fact]
    public void Ejemplo_del_HDU_hoja_3_2_homologacion()
    {
        // Montos B8:E8, S8 y X8 de la hoja «3.2 Homologacion columnas» (casilleros 8, 9, 10, 11, 25 y 30).
        var r = FactorCalculator.Calcular(Montos((8, 192770580m), (9, 64161878m), (10, 0m), (11, 111812860m), (25, 71298705m), (30, 15837333m)));
        Assert.True(r.Valido);
        Assert.Equal(0.52277431m, r.Factores[0]);
        Assert.Equal(0.17400052m, r.Factores[1]);
        Assert.Equal(0m, r.Factores[2]);
        Assert.Equal(0.30322517m, r.Factores[3]);       // el mayor resto recibe la unidad que falta para completar 1
        Assert.Equal(0.19335488m, r.Factores[25 - 8]);   // casillero 25
        Assert.Equal(0.04294924m, r.Factores[30 - 8]);   // casillero 30
        Assert.Equal(1.00000000m, r.Suma8a19);
    }

    [Fact]
    public void Seis_montos_iguales_la_suma_es_exactamente_uno_sin_error_de_redondeo()
    {
        // 1/6 = 0.16666667 redondeado: seis veces daría 1.00000002 (> 1). El método del mayor resto lo evita.
        var r = FactorCalculator.Calcular(Montos((8, 1m), (9, 1m), (10, 1m), (11, 1m), (12, 1m), (13, 1m)));
        Assert.True(r.Valido);
        Assert.Equal(1.00000000m, r.Suma8a19);
        Assert.Equal(4, r.Factores.Take(6).Count(f => f == 0.16666667m));
        Assert.Equal(2, r.Factores.Take(6).Count(f => f == 0.16666666m));
    }

    [Fact]
    public void Mil_casos_aleatorios_suman_exactamente_uno_y_cada_factor_dentro_de_un_decimo_de_millonesimo()
    {
        var rnd = new Random(12345);
        for (int n = 0; n < 1000; n++)
        {
            var m = new decimal[30];
            for (int k = 0; k < rnd.Next(1, 13); k++) m[rnd.Next(12)] = rnd.Next(1, 1_000_000_000);
            decimal total = m.Take(12).Sum();
            if (total == 0) continue;
            var r = FactorCalculator.Calcular(m);
            Assert.True(r.Valido);
            Assert.Equal(1.00000000m, r.Suma8a19);
            for (int i = 0; i < 12; i++) Assert.True(Math.Abs(r.Factores[i] - m[i] / total) < 0.00000001m);
        }
    }

    [Fact]
    public void Total_cero_es_error_explicito_nunca_NaN_ni_excepcion()
    {
        var r = FactorCalculator.Calcular(new decimal[30]);
        Assert.False(r.Valido);
        Assert.Contains(r.Mensajes, x => x.Contains("cero"));
    }

    [Fact]
    public void Monto_negativo_y_largo_incorrecto_son_errores()
    {
        Assert.False(FactorCalculator.Calcular(Montos((8, -1m), (9, 5m))).Valido);
        Assert.False(FactorCalculator.Calcular(new decimal[10]).Valido);
    }

    [Fact]
    public void Factor_de_los_casilleros_20_a_37_mayor_que_uno_es_error()
    {
        var r = FactorCalculator.Calcular(Montos((8, 100m), (20, 500m)));
        Assert.False(r.Valido);
        Assert.Contains(r.Mensajes, x => x.Contains("factor 20"));
    }

    [Fact]
    public void ValidarFactores_PF01_1_suma_uno_es_valida()
    {
        var f = new decimal[30]; f[0] = 0.5m; f[1] = 0.3m; f[2] = 0.2m;
        Assert.Empty(FactorCalculator.ValidarFactores(f));
    }

    [Fact]
    public void ValidarFactores_PF01_2_suma_menor_que_uno_es_valida()
    {
        var f = new decimal[30]; f[0] = 0.4m; f[1] = 0.3m;
        Assert.Empty(FactorCalculator.ValidarFactores(f));
    }

    [Fact]
    public void ValidarFactores_PF01_3_suma_mayor_que_uno_da_el_mensaje_exacto_del_HDU()
    {
        var f = new decimal[30]; f[0] = 0.5m; f[1] = 0.3m; f[2] = 0.20000001m;
        var m = FactorCalculator.ValidarFactores(f);
        Assert.Contains("Error: La suma de factores 8 al 19 no puede superar 1.00000000", m);
    }

    [Fact]
    public void ValidarFactores_rango_y_escala()
    {
        var f = new decimal[30]; f[3] = 1.5m;
        Assert.NotEmpty(FactorCalculator.ValidarFactores(f));
        f = new decimal[30]; f[3] = 0.123456789m;
        Assert.Contains(FactorCalculator.ValidarFactores(f), x => x.Contains("8 decimales"));
        f = new decimal[30]; f[20] = 1m; // fuera del grupo 8..19: puede valer 1
        Assert.Empty(FactorCalculator.ValidarFactores(f));
    }

    [Theory]
    [InlineData("0.92345321", 1, 8, true)]
    [InlineData("1", 1, 8, true)]
    [InlineData("0,5", 1, 8, false)]        // coma decimal no admitida
    [InlineData("-0.5", 1, 8, false)]
    [InlineData("0.123456789", 1, 8, false)]
    [InlineData("12.5", 1, 8, false)]
    [InlineData("1e3", 16, 2, false)]
    [InlineData("1.", 16, 2, false)]
    [InlineData("", 16, 2, false)]
    [InlineData("١٢٣", 16, 2, false)]       // dígitos no ASCII
    public void Numeros_TryParse_estricto(string s, int ent, int dec, bool esperado) =>
        Assert.Equal(esperado, Numeros.TryParse(s, ent, dec, out _));
}
