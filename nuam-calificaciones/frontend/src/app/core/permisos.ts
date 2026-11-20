import { Origen, Rol } from './models';

/**
 * Permisos de PRESENTACIÓN (qué se muestra u oculta). El servidor es quien decide y siempre revalida:
 * si un permiso aquí fuera más amplio que el del API, el usuario vería el 403 del servidor.
 *
 * Reflejan la matriz de permisos del Informe 2 (tabla 21) tal como la implementa el API:
 *   Consulta: analista tributario, analista de operaciones, supervisor, auditor.
 *   Ingreso y cálculo: analista tributario.   Modificar/eliminar local: analista tributario y supervisor.
 *   Sobreescribir Bolsa (ajuste local con justificación): supervisor.   Carga masiva: analista de operaciones y supervisor.
 *   Bitácora: auditor.   Usuarios: administrador TI.
 */
export const ROLES: Record<Rol, string> = {
  ANALISTA_TRIBUTARIO: 'Analista Tributario',
  ANALISTA_OPERACIONES: 'Analista de Operaciones',
  SUPERVISOR: 'Jefe de Operaciones (Supervisor)',
  AUDITOR: 'Oficial de Cumplimiento (Auditor)',
  ADMIN: 'Administrador TI',
};

export function nombreRol(rol: string): string {
  return (ROLES as Record<string, string>)[rol] ?? rol;
}

const VER_CALIFICACIONES: Rol[] = ['ANALISTA_TRIBUTARIO', 'ANALISTA_OPERACIONES', 'SUPERVISOR', 'AUDITOR'];
const INGRESAR: Rol[] = ['ANALISTA_TRIBUTARIO'];
const EDITAR_LOCAL: Rol[] = ['ANALISTA_TRIBUTARIO', 'SUPERVISOR'];
const CARGAR: Rol[] = ['ANALISTA_OPERACIONES', 'SUPERVISOR'];
const BITACORA: Rol[] = ['AUDITOR'];
const USUARIOS: Rol[] = ['ADMIN'];

export const puede = {
  verCalificaciones: (r?: Rol | null) => !!r && VER_CALIFICACIONES.includes(r),
  ingresar: (r?: Rol | null) => !!r && INGRESAR.includes(r),
  /** ¿Ve los botones MODIFICAR / ELIMINAR? (la habilitación por fila la decide `modificar` / `eliminar`). */
  editar: (r?: Rol | null) => !!r && EDITAR_LOCAL.includes(r),
  /** Modificar una fila local (CORREDOR) o, solo supervisor y con justificación, una fila de Bolsa (crea el ajuste local). */
  modificar: (r?: Rol | null, origen?: Origen) => !!r && (origen === 'BOLSA' ? r === 'SUPERVISOR' : EDITAR_LOCAL.includes(r)),
  /** Solo se eliminan filas locales; la base de Bolsa nunca se modifica. */
  eliminar: (r?: Rol | null, origen?: Origen) => !!r && EDITAR_LOCAL.includes(r) && origen !== 'BOLSA',
  cargar: (r?: Rol | null) => !!r && CARGAR.includes(r),
  verBitacora: (r?: Rol | null) => !!r && BITACORA.includes(r),
  administrarUsuarios: (r?: Rol | null) => !!r && USUARIOS.includes(r),
};

export function rutaInicial(rol?: Rol | null): string {
  if (!rol) return '/login';
  return rol === 'ADMIN' ? '/usuarios' : '/calificaciones';
}
