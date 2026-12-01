import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { normalizarHistorial } from './cargas-util';
import {
  CalculoResponse, Calificacion, CalificacionRequest, Catalogos, CargaResultado, ColumnaFormato,
  ConfirmacionCarga, CargaHistorial, EntradaBitacora, LoginResponse, FiltroCalificaciones, FormatoCarga, Pagina, TipoCarga, UsuarioAdmin, Rol,
} from './models';

function params(obj: Record<string, string | number | null | undefined>): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined && String(v) !== '') p = p.set(k, String(v));
  }
  return p;
}

/** Acepta tanto una página {total,items,…} como un arreglo simple. */
export function comoPagina<T>(r: unknown, pagina = 1, tamano = 50): Pagina<T> {
  if (Array.isArray(r)) return { total: r.length, pagina, tamano, items: r as T[] };
  const o = (r ?? {}) as Partial<Pagina<T>> & { total?: number };
  const items = Array.isArray(o.items) ? o.items : [];
  return { total: typeof o.total === 'number' ? o.total : items.length, pagina: o.pagina ?? pagina, tamano: o.tamano ?? tamano, items };
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  // --- catálogos y calificaciones (HDU-01, 02, 03, 05)
  catalogos(): Observable<Catalogos> { return this.http.get<Catalogos>('/api/catalogos'); }

  calificaciones(f: FiltroCalificaciones): Observable<Pagina<Calificacion>> {
    return this.http
      .get<unknown>('/api/calificaciones', { params: params({ mercado: f.mercado, origen: f.origen, ejercicio: f.ejercicio, documento: f.documento, pagina: f.pagina, tamano: f.tamano }) })
      .pipe(map((r) => comoPagina<Calificacion>(r, f.pagina, f.tamano)));
  }
  calificacion(id: number): Observable<Calificacion> { return this.http.get<Calificacion>(`/api/calificaciones/${id}`); }
  calcular(montos: string[]): Observable<CalculoResponse> { return this.http.post<CalculoResponse>('/api/calificaciones/calcular', { montos }); }
  crear(req: CalificacionRequest): Observable<Calificacion> { return this.http.post<Calificacion>('/api/calificaciones', req); }
  actualizar(id: number, req: CalificacionRequest): Observable<Calificacion> { return this.http.put<Calificacion>(`/api/calificaciones/${id}`, req); }
  eliminar(id: number): Observable<void> { return this.http.delete<void>(`/api/calificaciones/${id}`); }

  // --- cargas masivas (HDU-04)
  plantilla(tipo: TipoCarga): Observable<Blob> { return this.http.get('/api/cargas/plantilla', { params: params({ tipo }), responseType: 'blob' }); }
  /** El API entrega {delimitador, decimal_, codificacion, maximoFilas, maximoBytes, columnas[]}; se acepta también un arreglo simple. */
  formato(tipo: TipoCarga): Observable<FormatoCarga> {
    return this.http.get<FormatoCarga | ColumnaFormato[]>('/api/cargas/formato', { params: params({ tipo }) })
      .pipe(map((r) => (Array.isArray(r) ? { columnas: r } : { ...r, columnas: r.columnas ?? [] })));
  }
  subirCarga(archivo: File, tipo: TipoCarga): Observable<CargaResultado> {
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    fd.append('tipo', tipo);
    return this.http.post<CargaResultado>('/api/cargas', fd);
  }
  previsualizacion(id: number | string, pagina: number, tamano: number): Observable<Pagina<Record<string, unknown>>> {
    return this.http.get<unknown>(`/api/cargas/${id}/previsualizacion`, { params: params({ pagina, tamano }) })
      .pipe(map((r) => comoPagina<Record<string, unknown>>(r, pagina, tamano)));
  }
  /** Historial de cargas con filtro por estado (PREVISUALIZADO, CONFIRMADO, CANCELADO, RECHAZADO, FALLIDO). */
  cargas(estado = '', pagina = 1, tamano = 20): Observable<Pagina<CargaHistorial>> {
    return this.http.get<unknown>('/api/cargas', { params: params({ estado, pagina, tamano }) })
      .pipe(map((r) => {
        const p = comoPagina<Record<string, unknown>>(r, pagina, tamano);
        return { ...p, items: p.items.map(normalizarHistorial) };
      }));
  }
  /** Informe de errores (CSV con ID de documento, fila y mensaje). */
  informeErrores(id: number | string): Observable<Blob> { return this.http.get(`/api/cargas/${id}/errores.csv`, { responseType: 'blob' }); }
  confirmarCarga(id: number | string): Observable<ConfirmacionCarga> { return this.http.post<ConfirmacionCarga>(`/api/cargas/${id}/confirmar`, {}); }
  cancelarCarga(id: number | string): Observable<void> { return this.http.delete<void>(`/api/cargas/${id}`); }

  // --- bitácora (HDU-06) y usuarios
  bitacora(f: Record<string, string | number>): Observable<Pagina<EntradaBitacora>> {
    return this.http.get<unknown>('/api/bitacora', { params: params(f) })
      .pipe(map((r) => comoPagina<EntradaBitacora>(r, Number(f['pagina'] ?? 1), Number(f['tamano'] ?? 50))));
  }
  usuarios(): Observable<UsuarioAdmin[]> {
    return this.http.get<unknown>('/api/usuarios').pipe(map((r) => comoPagina<UsuarioAdmin>(r).items));
  }
  actualizarUsuario(id: number | string, cambios: { activo?: boolean; rol?: Rol }): Observable<UsuarioAdmin> {
    return this.http.patch<UsuarioAdmin>(`/api/usuarios/${id}`, cambios);
  }

  // --- MFA
  mfaHabilitar(): Observable<{ secretoBase32: string; otpauthUri: string }> { return this.http.post<{ secretoBase32: string; otpauthUri: string }>('/api/auth/mfa/habilitar', {}); }
  mfaConfirmar(codigo: string): Observable<LoginResponse> { return this.http.post<LoginResponse>('/api/auth/mfa/confirmar', { codigo }); }
}
