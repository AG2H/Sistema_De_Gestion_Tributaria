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
}

export interface Pagina<T> { total: number; pagina: number; tamano: number; items: T[]; }

export interface FiltroCalificaciones { mercado: string; origen: string; ejercicio: string; pagina: number; tamano: number; }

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
export interface CargaResultado {
  cargaId: number | string;
  estado: string;
  sha256: string;
  filasTotal: number;
  filasValidas: number;
  filasConError: number;
  errores: ErrorFila[];
  previsualizacion: Record<string, unknown>[];
  tiempoMs: number;
}
export interface ConfirmacionCarga { insertadas: number; actualizadas: number; rechazadas: number; }

export interface EntradaBitacora {
  id?: number | string;
  fechaUtc?: string;
  usuario?: string;
  ip?: string;
  accion?: string;
  entidad?: string;
  entidadId?: string | number | null;
  antes?: unknown;
  despues?: unknown;
  [clave: string]: unknown;
}

export interface UsuarioAdmin { id: number | string; username: string; nombre?: string; rol: Rol; activo: boolean; }

export interface ProblemaApi { title?: string; detail?: string; status?: number; errors?: Record<string, string[]>; mensajes?: string[]; }
