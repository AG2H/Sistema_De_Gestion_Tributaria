// Modelos del contrato del API (JSON camelCase).
// Los decimales (factores y montos) viajan como string y NO se operan en el navegador.

export type Rol = 'ANALISTA_TRIBUTARIO' | 'ANALISTA_OPERACIONES' | 'SUPERVISOR' | 'AUDITOR' | 'ADMIN';
export type Origen = 'BOLSA' | 'CORREDOR';
export type TipoCarga = 'FACTOR' | 'MONTO';

export interface UsuarioSesion { username: string; nombre: string; rol: Rol; }

export interface LoginRequest { username: string; password: string; codigoMfa?: string; }
export interface LoginResponse { token?: string; expiraUtc?: string; usuario?: UsuarioSesion; mfaRequerido?: boolean | null; mfaConfiguracionRequerida?: boolean | null; }

export interface Mercado { codigo: string; nombre: string; }
export interface Catalogos { mercados: Mercado[]; ejercicios: number[]; origenes: Origen[]; ejercicioVigente?: number; ejerciciosCerrados?: number[]; }

export interface Calificacion {
  id: number;
  ejercicio: number;
  mercado: string;
  instrumento: string;
  fechaPago: string;
  descripcion: string;
  secuenciaEvento: number;
  valorHistorico: string;
  factorActualizacion: string;
  acogidoIsfut: boolean;
  origen: Origen;
  factores: string[];
  montos: string[] | null;
  fechaActualizacion?: string | null;
  usuarioActualizacion?: string | null;
  viaIngreso?: string | null;
  /** ID de la última carga que creó o actualizó la calificación (DOC-AAAA-NNNNNN); nulo si se ingresó a mano. */
  codigoDocumento?: string | null;
  loteId?: string | null;
}

export interface Pagina<T> { total: number; pagina: number; tamano: number; items: T[]; }

export interface FiltroCalificaciones { mercado: string; origen: string; ejercicio: string; documento: string; pagina: number; tamano: number; }

export interface CabeceraCalificacion {
  ejercicio: number;
  mercado: string;
  instrumento: string;
  fechaPago: string;
  descripcion: string;
  secuenciaEvento: number | null;
  valorHistorico: string;
  factorActualizacion: string;
  acogidoIsfut: boolean;
}

export interface CalificacionRequest extends CabeceraCalificacion {
  modo: 'MONTOS' | 'FACTORES';
  montos?: string[];
  factores?: string[];
  justificacion?: string;
}

export interface CalculoResponse { factores: string[]; sumaFactores8a19: string; valido: boolean; mensajes: string[]; }

export interface ColumnaFormato { posicion: number; nombre: string; tipo: string; largo: number | null; obligatorio: boolean; formato: string | null; }
export interface FormatoCarga { delimitador?: string; decimal_?: string; codificacion?: string; maximoFilas?: number; maximoBytes?: number; columnas: ColumnaFormato[]; }
export interface ErrorFila { fila: number; mensajes: string[]; }
/** Estados de un documento (carga), Informe 2 tabla 27. */
export type EstadoCarga = 'PREVISUALIZADO' | 'CONFIRMADO' | 'CANCELADO' | 'RECHAZADO' | 'FALLIDO';
export const ESTADOS_CARGA: EstadoCarga[] = ['PREVISUALIZADO', 'CONFIRMADO', 'CANCELADO', 'RECHAZADO', 'FALLIDO'];

export interface ContenidoRepetido { codigoDocumento: string; id?: string; estado?: string; fechaUtc?: string; usuario?: string; }

export interface CargaResultado {
  cargaId: number | string;
  /** ID de documento DOC-AAAA-NNNNNN asignado por el servidor al aceptar el archivo. */
  codigoDocumento?: string;
  estado: string;
  sha256: string;
  nombreOriginal?: string;
  /** Carga anterior con el mismo contenido (misma huella y tipo), si existe. El API entrega un objeto; se acepta también solo el ID. */
  contenidoRepetidoDe?: ContenidoRepetido | string | null;
  advertencia?: string | null;
  /** Cuántas filas válidas se insertarían / actualizarían al confirmar (si el servidor las informa). */
  filasAInsertar?: number | null;
  filasAActualizar?: number | null;
  filasTotal: number;
  filasValidas: number;
  filasConError: number;
  errores: ErrorFila[];
  previsualizacion: Record<string, unknown>[];
  tiempoMs: number;
}
export interface ConfirmacionCarga { insertadas: number; actualizadas: number; rechazadas: number; codigoDocumento?: string; estado?: string; }

/** Fila del historial de cargas, ya normalizada (ver core/cargas-util.ts). */
export interface CargaHistorial {
  id: string;
  codigoDocumento: string;
  archivo: string;
  tipo: string;
  usuario: string;
  fecha: string;
  estado: string;
  insertadas: number | null;
  actualizadas: number | null;
  sha256: string;
}

export interface EntradaBitacora {
  id?: number | string;
  fechaUtc?: string;
  usuario?: string;
  ip?: string;
  accion?: string;
  entidad?: string;
  entidadId?: string | number | null;
  codigoDocumento?: string | null;
  antes?: unknown;
  despues?: unknown;
  [clave: string]: unknown;
}

export interface UsuarioAdmin { id: number | string; username: string; nombre?: string; rol: Rol; activo: boolean; }

export interface ProblemaApi { title?: string; detail?: string; status?: number; errors?: Record<string, string[]>; mensajes?: string[]; }
