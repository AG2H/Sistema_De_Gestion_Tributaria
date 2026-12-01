// Funciones puras de apoyo a la carga masiva y al ID de documento (Informe 2, sec. 5.8).
// Sin dependencias de Angular para poder probarlas con scripts/test-logic.mjs.
import { fmtEntero } from './format';
import { CargaHistorial, ContenidoRepetido } from './models';

/** Formato del ID de documento: DOC-AAAA-NNNNNN (15 caracteres). */
export const REGEX_CODIGO_DOCUMENTO = /^DOC-\d{4}-\d{6}$/;
export function esCodigoDocumento(v: unknown): v is string { return typeof v === 'string' && REGEX_CODIGO_DOCUMENTO.test(v); }

/** Huella SHA-256 abreviada («9f2c61…a71e»); la completa se muestra al pulsarla. */
export function abreviarHuella(h: string | null | undefined, ini = 6, fin = 4): string {
  const t = (h ?? '').trim();
  if (t.length <= ini + fin + 1) return t;
  return `${t.slice(0, ini)}…${t.slice(-fin)}`;
}

export interface EtiquetaEstado { texto: string; icono: string; clase: string; }

/** El estado siempre se muestra con texto e ícono, nunca solo con color. */
export function etiquetaEstado(estado: string | null | undefined): EtiquetaEstado {
  const e = (estado ?? '').toUpperCase();
  switch (e) {
    case 'CONFIRMADO': return { texto: e, icono: '✔', clase: 'estado-ok' };
    case 'PREVISUALIZADO': return { texto: e, icono: '◔', clase: 'estado-info' };
    case 'CANCELADO': return { texto: e, icono: '⊘', clase: 'estado-neutro' };
    case 'RECHAZADO': return { texto: e, icono: '✖', clase: 'estado-error' };
    case 'FALLIDO': return { texto: e, icono: '⚠', clase: 'estado-error' };
    default: return { texto: e || '—', icono: '•', clase: 'estado-neutro' };
  }
}

function texto(v: unknown): string { return v === null || v === undefined ? '' : String(v); }
function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function primero(o: Record<string, unknown>, claves: string[]): unknown {
  for (const k of claves) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

/** Acepta variantes de nombre de campo del API y entrega siempre la misma forma. */
export function normalizarHistorial(o: Record<string, unknown>): CargaHistorial {
  return {
    id: texto(primero(o, ['id', 'cargaId', 'loteId'])),
    codigoDocumento: texto(primero(o, ['codigoDocumento', 'codigo', 'idDocumento'])),
    archivo: texto(primero(o, ['nombreOriginal', 'nombreArchivo', 'archivo'])),
    tipo: texto(primero(o, ['tipo'])),
    usuario: texto(primero(o, ['usuario', 'usuarioNombre', 'username', 'email'])),
    fecha: texto(primero(o, ['creadoEn', 'fechaUtc', 'fecha'])),
    estado: texto(primero(o, ['estado'])).toUpperCase(),
    insertadas: numero(primero(o, ['filasInsertadas', 'insertadas'])),
    actualizadas: numero(primero(o, ['filasActualizadas', 'actualizadas'])),
    sha256: texto(primero(o, ['sha256', 'huella'])),
  };
}

/** Mensajes que explican por qué no se puede grabar (se usan en el aviso y en la ayuda del botón). */
export function avisoErrores(filasConError: number): string {
  const n = fmtEntero(filasConError);
  return `El archivo tiene ${n} ${filasConError === 1 ? 'fila con errores' : 'filas con errores'}. Corrija el archivo y vuelva a cargarlo: no se puede grabar con errores.`;
}

/** Texto del aviso «mismo contenido que DOC-…», o cadena vacía si no hay carga anterior con la misma huella. */
export function avisoContenidoRepetido(v: ContenidoRepetido | string | null | undefined): string {
  if (!v) return '';
  const o: ContenidoRepetido = typeof v === 'string' ? { codigoDocumento: v } : v;
  if (!o.codigoDocumento) return '';
  const estado = o.estado ? ` (${o.estado})` : '';
  return `Este archivo tiene el mismo contenido (misma huella SHA-256) que el documento ${o.codigoDocumento}${estado}. Esta carga recibió su propio ID de documento; revise que no sea una carga duplicada.`;
}
