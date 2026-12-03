import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AlertService } from '../../core/alert.service';
import { leerErrores } from '../../core/http';
import { MensajesComponent } from '../../shared/mensajes.component';

/** SEGURIDAD de la cuenta: habilitación del segundo factor (TOTP) con una aplicación autenticadora. */
@Component({
  selector: 'app-seguridad',
  standalone: true,
  imports: [FormsModule, MensajesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Seguridad de la cuenta</h1>
    <p class="ayuda">Activa la verificación en dos pasos con una aplicación autenticadora (por ejemplo, Google Authenticator o Microsoft Authenticator). Es obligatoria en producción (RNF-01).</p>
    @if (pendiente()) { <app-mensajes tipo="info" [mensajes]="['Para continuar debes habilitar el segundo factor de autenticación. Mientras tanto no puedes usar el resto del sistema.']" /> }
    <app-mensajes [mensajes]="errores()" />
    <app-mensajes tipo="ok" [mensajes]="exito()" />

    @if (exito().length) {
      <!-- ya habilitado: no se vuelve a ofrecer el botón -->
    } @else if (!datos()) {
      <button type="button" class="btn btn-primario" (click)="habilitar()" [disabled]="cargando()">{{ cargando() ? 'GENERANDO…' : 'HABILITAR SEGUNDO FACTOR' }}</button>
    } @else {
      <section aria-labelledby="t-mfa" class="resumen">
        <h2 id="t-mfa">Paso 1: agrega la cuenta a tu aplicación</h2>
        <p>En la aplicación autenticadora elige «Ingresar clave manualmente» y escribe esta clave:</p>
        <p class="mono clave-mfa" aria-label="Clave secreta del segundo factor">{{ datos()!.secretoBase32 }}</p>
        <details><summary>Ver el enlace otpauth (para aplicaciones que lo aceptan)</summary><p class="mono">{{ datos()!.otpauthUri }}</p></details>
        <h2>Paso 2: confirma con un código</h2>
        <div class="campo campo-corto" [class.campo-error]="errCodigo()">
          <label for="codigo">Código de 6 dígitos <span class="obligatorio">(obligatorio)</span></label>
          <input id="codigo" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" [(ngModel)]="codigo" (keydown.enter)="confirmar()"
                 [attr.aria-invalid]="errCodigo() ? 'true' : null" [attr.aria-describedby]="errCodigo() ? 'e-codigo' : null" />
          @if (errCodigo()) { <p class="error-campo" id="e-codigo"><span aria-hidden="true">⚠ </span>{{ errCodigo() }}</p> }
        </div>
        <button type="button" class="btn btn-primario" (click)="confirmar()" [disabled]="cargando()">CONFIRMAR</button>
      </section>
    }
  `,
})
export class SeguridadComponent {
  private readonly api = inject(ApiService);
  private readonly alertas = inject(AlertService);
  private readonly auth = inject(AuthService);
  readonly pendiente = this.auth.mfaPendiente;
  readonly datos = signal<{ secretoBase32: string; otpauthUri: string } | null>(null);
  readonly cargando = signal(false);
  readonly errores = signal<string[]>([]);
  readonly exito = signal<string[]>([]);
  readonly errCodigo = signal('');
  codigo = '';

  habilitar(): void {
    this.errores.set([]); this.exito.set([]); this.cargando.set(true);
    this.api.mfaHabilitar().subscribe({
      next: (d) => { this.cargando.set(false); this.datos.set(d); setTimeout(() => document.getElementById('codigo')?.focus()); },
      error: (e: unknown) => { this.cargando.set(false); this.errores.set(leerErrores(e).generales); },
    });
  }
  confirmar(): void {
    this.errCodigo.set(''); this.errores.set([]);
    if (!/^\d{6}$/.test(this.codigo.trim())) { this.errCodigo.set('El código tiene 6 dígitos.'); document.getElementById('codigo')?.focus(); return; }
    this.cargando.set(true);
    this.api.mfaConfirmar(this.codigo.trim()).subscribe({
      next: (r) => { this.auth.actualizarSesion(r); this.cargando.set(false); this.datos.set(null); this.codigo = ''; this.exito.set(['Segundo factor habilitado. Desde ahora se te pedirá el código al iniciar sesión.']); this.alertas.ok('Segundo factor habilitado.'); },
      error: (e: unknown) => { this.cargando.set(false); const r = leerErrores(e); this.errCodigo.set(r.status === 400 || r.status === 401 || r.status === 422 ? 'El código no es válido o expiró. Inténtalo con el código actual.' : (r.generales[0] ?? 'No se pudo confirmar el código.')); },
    });
  }
}
