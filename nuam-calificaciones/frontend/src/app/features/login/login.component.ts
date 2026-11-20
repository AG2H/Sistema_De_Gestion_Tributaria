import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { rutaInicial } from '../../core/permisos';
import { HttpErrorResponse } from '@angular/common/http';
import { LoginResponse } from '../../core/models';
import { MensajesComponent } from '../../shared/mensajes.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, MensajesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="login-fondo">
      <section class="login-caja" aria-labelledby="titulo-login">
        <p class="marca-chica">NUAM · Sistema de Gestión Tributaria</p>
        <h1 id="titulo-login">Iniciar sesión</h1>
        <p class="ayuda">Calificaciones tributarias para corredora de bolsa. Proyecto académico con datos sintéticos.</p>

        <app-mensajes [mensajes]="aviso()" tipo="info" />
        <app-mensajes [mensajes]="errorGeneral()" />

        <form (ngSubmit)="entrar()" novalidate autocomplete="on">
          <div class="campo" [class.campo-error]="errUsuario()">
            <label for="usuario">Usuario <span class="obligatorio">(obligatorio)</span></label>
            <input id="usuario" name="usuario" type="text" autocomplete="username" [(ngModel)]="username"
                   [attr.aria-invalid]="errUsuario() ? 'true' : null" [attr.aria-describedby]="errUsuario() ? 'e-usuario' : null" maxlength="64" />
            @if (errUsuario()) { <p class="error-campo" id="e-usuario"><span aria-hidden="true">⚠ </span>{{ errUsuario() }}</p> }
          </div>
          <div class="campo" [class.campo-error]="errClave()">
            <label for="clave">Contraseña <span class="obligatorio">(obligatorio)</span></label>
            <input id="clave" name="clave" type="password" autocomplete="current-password" [(ngModel)]="password"
                   [attr.aria-invalid]="errClave() ? 'true' : null" [attr.aria-describedby]="errClave() ? 'e-clave' : null" maxlength="128" />
            @if (errClave()) { <p class="error-campo" id="e-clave"><span aria-hidden="true">⚠ </span>{{ errClave() }}</p> }
          </div>
          @if (pideMfa()) {
            <div class="campo" [class.campo-error]="errMfa()">
              <label for="mfa">Código de verificación (segundo factor) <span class="obligatorio">(obligatorio)</span></label>
              <input id="mfa" name="mfa" type="text" inputmode="numeric" autocomplete="one-time-code" [(ngModel)]="codigoMfa" maxlength="8"
                     [attr.aria-invalid]="errMfa() ? 'true' : null" [attr.aria-describedby]="'ayuda-mfa' + (errMfa() ? ' e-mfa' : '')" />
              <p class="ayuda-campo" id="ayuda-mfa">Ingresa el código de 6 dígitos de tu aplicación autenticadora.</p>
              @if (errMfa()) { <p class="error-campo" id="e-mfa"><span aria-hidden="true">⚠ </span>{{ errMfa() }}</p> }
            </div>
          }
          <button type="submit" class="btn btn-primario btn-ancho" [disabled]="cargando()">{{ cargando() ? 'INGRESANDO…' : 'INGRESAR' }}</button>
        </form>
      </section>
    </main>
  `,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  username = '';
  password = '';
  codigoMfa = '';
  readonly cargando = signal(false);
  readonly pideMfa = signal(false);
  readonly errUsuario = signal('');
  readonly errClave = signal('');
  readonly errMfa = signal('');
  readonly errorGeneral = signal<string[]>([]);
  readonly aviso = signal<string[]>(this.auth.avisoLogin() ? [this.auth.avisoLogin()] : []);

  entrar(): void {
    this.errUsuario.set(''); this.errClave.set(''); this.errMfa.set(''); this.errorGeneral.set([]); this.aviso.set([]);
    let ok = true;
    if (!this.username.trim()) { this.errUsuario.set('Escribe tu nombre de usuario.'); ok = false; }
    if (!this.password) { this.errClave.set('Escribe tu contraseña.'); ok = false; }
    if (this.pideMfa() && !/^\d{6}$/.test(this.codigoMfa.trim())) { this.errMfa.set('El código tiene 6 dígitos.'); ok = false; }
    if (!ok) { setTimeout(() => (document.querySelector('.campo-error input') as HTMLElement | null)?.focus()); return; }

    this.cargando.set(true);
    this.auth.login({ username: this.username.trim(), password: this.password, ...(this.pideMfa() ? { codigoMfa: this.codigoMfa.trim() } : {}) }).subscribe({
      next: (r: LoginResponse) => {
        this.cargando.set(false);
        if (r.mfaRequerido && !r.token) {
          this.pideMfa.set(true);
          this.aviso.set(['Tu cuenta usa verificación en dos pasos. Ingresa el código de tu aplicación autenticadora.']);
          setTimeout(() => document.getElementById('mfa')?.focus());
          return;
        }
        this.auth.avisoLogin.set('');
        void this.router.navigateByUrl(r.mfaConfiguracionRequerida ? '/seguridad' : rutaInicial(this.auth.rol()));
      },
      error: (e: unknown) => {
        this.cargando.set(false);
        const st = e instanceof HttpErrorResponse ? e.status : 0;
        const cuerpo = e instanceof HttpErrorResponse ? (e.error as { mfaRequerido?: boolean } | null) : null;
        if (cuerpo && cuerpo.mfaRequerido) {
          this.pideMfa.set(true);
          this.aviso.set(['Ingresa el código de verificación de tu aplicación autenticadora.']);
          setTimeout(() => document.getElementById('mfa')?.focus());
        } else if (st === 429) {
          this.errorGeneral.set(['Demasiados intentos de inicio de sesión. Espera unos minutos antes de reintentar.']);
        } else if (st === 401 || st === 400 || st === 403) {
          // Mensaje único: no revela si el usuario existe.
          this.errorGeneral.set([this.pideMfa() ? 'Usuario, contraseña o código de verificación incorrectos.' : 'Usuario o contraseña incorrectos.']);
        } else if (st === 0) {
          this.errorGeneral.set(['No hay conexión con el servidor. Inténtalo de nuevo en un momento.']);
        } else {
          this.errorGeneral.set(['No se pudo iniciar sesión por un problema del servidor. Inténtalo nuevamente.']);
        }
      },
    });
  }
}
