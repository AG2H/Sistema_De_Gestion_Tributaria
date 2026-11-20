import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AlertService } from '../../core/alert.service';
import { nombreRol, puede } from '../../core/permisos';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="saltar" href="#contenido" (click)="saltar($event)">Saltar al contenido principal</a>
    <header class="barra">
      <div class="barra-marca">
        <span class="logo" aria-hidden="true">N</span>
        <span class="barra-titulo">Calificaciones Tributarias <small>Sistema de Gestión Tributaria · NUAM</small></span>
      </div>
      <div class="barra-usuario">
        <span class="usuario-datos"><strong>{{ auth.usuario()?.nombre }}</strong><br><span class="usuario-rol">{{ rol() }}</span></span>
        <a routerLink="/seguridad" class="btn btn-borde btn-chico">SEGURIDAD</a>
        <button type="button" class="btn btn-borde btn-chico" (click)="auth.cerrarSesion()">CERRAR SESIÓN</button>
      </div>
    </header>
    <nav class="menu" aria-label="Menú principal">
      <ul>
        @if (auth.mfaPendiente()) { <li><a routerLink="/seguridad" routerLinkActive="activo" ariaCurrentWhenActive="page">Habilitar segundo factor</a></li> } @else {
        @if (p.verCalificaciones(auth.rol())) { <li><a routerLink="/calificaciones" routerLinkActive="activo" ariaCurrentWhenActive="page">Calificaciones</a></li> }
        @if (p.cargar(auth.rol())) { <li><a routerLink="/cargas" routerLinkActive="activo" ariaCurrentWhenActive="page">Carga masiva</a></li> }
        @if (p.verBitacora(auth.rol())) { <li><a routerLink="/bitacora" routerLinkActive="activo" ariaCurrentWhenActive="page">Bitácora</a></li> }
        @if (p.administrarUsuarios(auth.rol())) { <li><a routerLink="/usuarios" routerLinkActive="activo" ariaCurrentWhenActive="page">Usuarios</a></li> }
        }
      </ul>
    </nav>
    <div class="avisos" aria-live="polite" aria-atomic="false">
      @for (a of alertas.avisos(); track a.id) {
        <div class="aviso" [class.aviso-error]="a.tipo === 'error'" [class.aviso-ok]="a.tipo === 'ok'" [attr.role]="a.tipo === 'error' ? 'alert' : 'status'">
          <span class="icono-msg" aria-hidden="true">{{ a.tipo === 'error' ? '⚠' : a.tipo === 'ok' ? '✔' : 'ℹ' }}</span>
          <span>{{ a.texto }}</span>
          <button type="button" class="aviso-cerrar" (click)="alertas.cerrar(a.id)" aria-label="Cerrar aviso">×</button>
        </div>
      }
    </div>
    <main id="contenido" class="contenido"><router-outlet /></main>
    <footer class="pie-pagina">Proyecto Integrado TIHV43 · INACAP. Datos sintéticos de demostración; no contiene información real de accionistas.</footer>
  `,
})
export class ShellComponent {
  readonly auth = inject(AuthService);
  readonly alertas = inject(AlertService);
  readonly p = puede;
  rol(): string { return nombreRol(this.auth.rol() ?? ''); }
  saltar(ev: Event): void {
    ev.preventDefault();
    const h = document.querySelector<HTMLElement>('main h1');
    (h ?? document.getElementById('contenido'))?.focus();
  }
}
