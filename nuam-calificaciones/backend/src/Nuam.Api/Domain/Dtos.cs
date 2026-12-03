using System.Text.Json;
using System.Text.Json.Serialization;

namespace Nuam.Api.Domain;

public sealed record LoginRequest(string? Username, string? Password, string? CodigoMfa);
public sealed record UsuarioSesion(string Username, string Nombre, string Rol);
public sealed record LoginResponse(string? Token, DateTime? ExpiraUtc, UsuarioSesion? Usuario, bool? MfaRequerido = null, bool? MfaConfiguracionRequerida = null);
public sealed record CodigoMfaRequest(string? Codigo);

public sealed record Mercado(string Codigo, string Nombre);
public sealed record Catalogos(IReadOnlyList<Mercado> Mercados, IReadOnlyList<int> Ejercicios, IReadOnlyList<string> Origenes, int EjercicioVigente, IReadOnlyList<int> EjerciciosCerrados);

public sealed record CalificacionDto(
    long Id, int Ejercicio, string Mercado, string Instrumento, string FechaPago, string? Descripcion, long SecuenciaEvento,
    string? ValorHistorico, string? FactorActualizacion, bool AcogidoIsfut, string Origen,
    string[] Factores, string[]? Montos, DateTime FechaActualizacion, string? UsuarioActualizacion,
    long? NumeroDividendo, string? TipoSociedad, string ViaIngreso, int? CorredoraId,
    Guid? LoteId = null, string? CodigoDocumento = null);

public sealed record PaginaDto<T>(int Total, int Pagina, int Tamano, IReadOnlyList<T> Items);

public sealed record CalcularRequest(string[]? Montos);
public sealed record CalcularResponse(string[] Factores, string SumaFactores8a19, bool Valido, IReadOnlyList<string> Mensajes);

public sealed record CalificacionRequest(
    string? Modo, int? Ejercicio, string? Mercado, string? Instrumento, string? FechaPago, string? Descripcion, long? SecuenciaEvento,
    string? ValorHistorico, string? FactorActualizacion, bool? AcogidoIsfut, string[]? Montos, string[]? Factores,
    string? Justificacion, long? NumeroDividendo, string? TipoSociedad);

public sealed record ColumnaFormato(int Posicion, string Nombre, string Tipo, int Largo, bool Obligatorio, string Formato);

public sealed record ErrorFila(int Fila, IReadOnlyList<string> Mensajes);
public sealed record FilaPrevia(int Fila, string Estado, string? Ejercicio, string? Mercado, string? Instrumento, string? Fecha, string? Secuencia,
    string? Dividendo, string? TipoSociedad, string? ValorHistorico,
    string[]? Factores, string[]? Montos, IReadOnlyList<string> Errores, string[]? Original = null, string[]? CamposError = null);
/// <summary>Referencia a otro documento con el mismo contenido (mismo SHA-256 y tipo): advertencia, no bloqueo.</summary>
public sealed record ContenidoRepetido(string CodigoDocumento, Guid Id, string Estado, DateTime FechaUtc, string Usuario);
public sealed record CargaResultado(Guid CargaId, string CodigoDocumento, string Estado, string Sha256, int FilasTotal, int FilasValidas, int FilasConError,
    IReadOnlyList<ErrorFila> Errores, IReadOnlyList<FilaPrevia> Previsualizacion, long TiempoMs, ContenidoRepetido? ContenidoRepetidoDe = null, string? Advertencia = null,
    int FilasAInsertar = 0, int FilasAActualizar = 0);
public sealed record CargaResumen(Guid Id, string CodigoDocumento, string Tipo, string NombreOriginal, long TamanoBytes, string Sha256, string Estado, int FilasTotal,
    int FilasValidas, int FilasConError, int FilasInsertadas, int FilasActualizadas, int FilasRechazadas, DateTime CreadoEn, DateTime? ConfirmadoEn, string Usuario,
    DateTime FechaUtc, ContenidoRepetido? ContenidoRepetidoDe = null, int FilasAInsertar = 0, int FilasAActualizar = 0);
public sealed record ConfirmacionResultado(int Insertadas, int Actualizadas, int Rechazadas);

public sealed record BitacoraItem(long Id, DateTime OcurridoEn, string? Usuario, string? Ip, string Accion, string Entidad, string? EntidadId,
    JsonElement? Antes, JsonElement? Despues, Guid? LoteId, string? Correlacion, string? CodigoDocumento = null);

public sealed record UsuarioAdmin(int Id, string Username, string Nombre, string Rol, bool Activo, bool MfaHabilitado, string Corredora);
public sealed record UsuarioPatch(bool? Activo, string? Rol);

/// <summary>Acepta números JSON donde se espera un texto (el contrato manda decimales como string, pero toleramos número).</summary>
public sealed class TextoFlexibleConverter : JsonConverter<string>
{
    public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType switch
    {
        JsonTokenType.String => reader.GetString(),
        JsonTokenType.Number => System.Text.Encoding.UTF8.GetString(reader.ValueSpan),
        JsonTokenType.True => "true",
        JsonTokenType.False => "false",
        JsonTokenType.Null => null,
        _ => throw new JsonException("Valor no válido: se esperaba un texto.")
    };
    public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WriteStringValue(value);
}
