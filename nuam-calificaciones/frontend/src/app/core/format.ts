// Utilidades de presentación. Operan sobre TEXTO: no hay aritmética con decimales en el navegador.

/** Muestra un decimal en texto con exactamente `dec` decimales (rellena con ceros o corta; sin redondear). */
export function fmtDec(valor: string | number | null | undefined, dec: number): string {
  if (valor === null || valor === undefined || valor === '') return '';
  const s = String(valor).trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return String(valor);
  const [ent, frac = ''] = s.split('.');
  if (dec === 0) return ent;
  return `${ent}.${frac.padEnd(dec, '0').slice(0, dec)}`;
}

/** Normaliza lo que escribe el usuario: coma → punto, sin espacios. Devuelve texto (no número). */
export function normalizarDecimal(texto: string | null | undefined): string {
  return (texto ?? '').trim().replace(/\s+/g, '').replace(',', '.');
}

export function esDecimalValido(texto: string, maxDec: number): boolean {
  const t = normalizarDecimal(texto);
  const re = new RegExp(`^\\d{1,10}(\\.\\d{1,${maxDec}})?$`);
  return re.test(t);
}

/** ISO (AAAA-MM-DD o con hora) → DD-MM-AAAA. */
export function fmtFecha(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

export function fmtFechaHora(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}:${m[6]} UTC` : iso;
}

export function fmtEntero(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return '';
  const s = String(n);
  return /^\d+$/.test(s) ? s.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : s;
}

/** Etiquetas Factor-08 … Factor-37 */
export const NOMBRES_FACTOR: string[] = Array.from({ length: 30 }, (_, i) => `Factor-${String(i + 8).padStart(2, '0')}`);

export function rellenar30(a: (string | null | undefined)[] | null | undefined, vacio = ''): string[] {
  const r = Array.from({ length: 30 }, (_, i) => (a && a[i] != null ? String(a[i]) : vacio));
  return r;
}

export function minuscula1(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Normaliza claves de error del API: "Instrumento" → "instrumento"; "$.montos[3]" → "montos[3]". */
export function normalizarClaveError(k: string): string {
  return minuscula1(k.replace(/^\$\./, '').replace(/^request\./i, ''));
}
