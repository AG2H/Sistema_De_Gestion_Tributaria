import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { LoginRequest, LoginResponse, Rol, UsuarioSesion } from './models';

const CLAVE = 'nuam.sesion';

interface Sesion { token: string; expiraUtc: string; usuario: UsuarioSesion; mfaPendiente?: boolean; }

/**
 * Sesión en el navegador. El token (JWT) se guarda solo en sessionStorage (se borra al cerrar la pestaña)
 * y se envía en la cabecera Authorization; nunca viaja en la URL.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly _sesion = signal<Sesion | null>(this.leer());
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  readonly usuario = computed(() => this._sesion()?.usuario ?? null);
  readonly rol = computed<Rol | null>(() => this._sesion()?.usuario.rol ?? null);
  readonly autenticado = computed(() => this._sesion() !== null);
  /** Contraseña correcta pero sin segundo factor enrolado: el token solo sirve para configurarlo (RNF-01). */
  readonly mfaPendiente = computed(() => this._sesion()?.mfaPendiente === true);
  /** Mensaje para mostrar en /login tras un cierre forzado (sesión expirada, etc.). */
  readonly avisoLogin = signal<string>('');

  constructor() {
    const s = this._sesion();
    if (s) this.programarExpiracion(s.expiraUtc);
  }

  get token(): string | null { return this._sesion()?.token ?? null; }

  login(req: LoginRequest): Observable<LoginResponse> {
    return this.http.post<LoginResponse>('/api/auth/login', req).pipe(
      tap((r) => {
        if (r.token && r.usuario && r.expiraUtc) {
          this.guardar({ token: r.token, expiraUtc: r.expiraUtc, usuario: r.usuario, mfaPendiente: r.mfaConfiguracionRequerida === true });
        }
      }),
    );
  }

  /** Reemplaza el token limitado por el definitivo, una vez habilitado el segundo factor. */
  actualizarSesion(r: LoginResponse): void {
    if (r.token && r.usuario && r.expiraUtc) this.guardar({ token: r.token, expiraUtc: r.expiraUtc, usuario: r.usuario, mfaPendiente: false });
  }

  cerrarSesion(aviso = ''): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    try { sessionStorage.removeItem(CLAVE); } catch { /* sin almacenamiento disponible */ }
    this._sesion.set(null);
    this.avisoLogin.set(aviso);
    void this.router.navigate(['/login']);
  }

  private guardar(s: Sesion): void {
    try { sessionStorage.setItem(CLAVE, JSON.stringify(s)); } catch { /* sin almacenamiento disponible */ }
    this._sesion.set(s);
    this.programarExpiracion(s.expiraUtc);
  }

  private leer(): Sesion | null {
    try {
      const raw = sessionStorage.getItem(CLAVE);
      if (!raw) return null;
      const s = JSON.parse(raw) as Sesion;
      if (!s.token || !s.usuario || Date.parse(s.expiraUtc) <= Date.now()) {
        sessionStorage.removeItem(CLAVE);
        return null;
      }
      return s;
    } catch { return null; }
  }

  private programarExpiracion(expiraUtc: string): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    const ms = Date.parse(expiraUtc) - Date.now();
    if (!Number.isFinite(ms)) return;
    // setTimeout admite hasta ~24,8 días; la sesión dura minutos.
    this.temporizador = setTimeout(() => this.cerrarSesion('Tu sesión expiró. Inicia sesión nuevamente.'), Math.max(0, Math.min(ms, 2_000_000_000)));
  }
}
