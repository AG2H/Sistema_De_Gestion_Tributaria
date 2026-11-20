import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { AlertService } from './alert.service';
import { ProblemaApi } from './models';
import { normalizarClaveError } from './format';

/** Agrega el JWT a las llamadas al API, cierra la sesión si el servidor responde 401 y avisa los 403/5xx. */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const alertas = inject(AlertService);
  const esApi = req.url.startsWith('/api/');
  const esLogin = req.url.startsWith('/api/auth/login');
  const token = auth.token;
  const conToken = esApi && token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(conToken).pipe(
    catchError((e: unknown) => {
      if (e instanceof HttpErrorResponse && esApi && !esLogin) {
        if (e.status === 401) {
          auth.cerrarSesion('Tu sesión expiró o no es válida. Inicia sesión nuevamente.');
        } else if (e.status === 403) {
          alertas.error('No tienes permiso para realizar esta acción (error 403). El servidor la rechazó según tu rol.');
        } else if (e.status === 0) {
          alertas.error('No hay conexión con el servidor. Revisa tu red e inténtalo de nuevo.');
        } else if (e.status >= 500) {
          alertas.error('El servidor tuvo un problema al procesar la solicitud. Inténtalo nuevamente; si persiste, avisa al administrador.');
        }
      }
      return throwError(() => e);
    }),
  );
};

export interface ErroresApi {
  /** Mensajes generales (no asociados a un campo). */
  generales: string[];
  /** Mensajes por campo (claves en camelCase). */
  campos: Record<string, string[]>;
  status: number;
}

/** Convierte un error HTTP (RFC 7807 u otro) en mensajes legibles y asociables a campos. */
export function leerErrores(e: unknown): ErroresApi {
  const r: ErroresApi = { generales: [], campos: {}, status: 0 };
  if (!(e instanceof HttpErrorResponse)) { r.generales.push('Ocurrió un error inesperado.'); return r; }
  r.status = e.status;
  const cuerpo = e.error as ProblemaApi | string | null;
  if (cuerpo && typeof cuerpo === 'object') {
    if (cuerpo.errors && typeof cuerpo.errors === 'object') {
      for (const [k, v] of Object.entries(cuerpo.errors)) {
        const msgs = Array.isArray(v) ? v.map(String) : [String(v)];
        const clave = normalizarClaveError(k);
        if (!clave) r.generales.push(...msgs); else (r.campos[clave] ??= []).push(...msgs);
      }
    }
    if (Array.isArray(cuerpo.mensajes)) r.generales.push(...cuerpo.mensajes.map(String));
    if (!r.generales.length && !Object.keys(r.campos).length) {
      const t = cuerpo.detail || cuerpo.title;
      if (t) r.generales.push(t);
    }
  } else if (typeof cuerpo === 'string' && cuerpo.trim()) {
    r.generales.push(cuerpo.slice(0, 300));
  }
  if (!r.generales.length && !Object.keys(r.campos).length) {
    r.generales.push(mensajePorEstado(e.status));
  }
  return r;
}

export function mensajePorEstado(status: number): string {
  switch (status) {
    case 0: return 'No hay conexión con el servidor.';
    case 400: return 'La solicitud tiene datos inválidos. Revisa los campos.';
    case 401: return 'Tu sesión no es válida.';
    case 403: return 'No tienes permiso para realizar esta acción.';
    case 404: return 'No se encontró el recurso solicitado.';
    case 409: return 'La operación entra en conflicto con el estado actual (por ejemplo, ya fue realizada).';
    case 413: return 'El archivo supera el tamaño máximo permitido.';
    case 422: return 'Hay datos que no cumplen las reglas. Revisa el detalle.';
    case 429: return 'Demasiadas solicitudes. Espera un momento antes de reintentar.';
    default: return status >= 500 ? 'El servidor tuvo un problema. Inténtalo nuevamente.' : 'No se pudo completar la operación.';
  }
}
