import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AlertService } from '../../core/alert.service';
import { leerErrores } from '../../core/http';
import { Rol, UsuarioAdmin } from '../../core/models';
import { ROLES } from '../../core/permisos';
import { MensajesComponent } from '../../shared/mensajes.component';

interface Fila extends UsuarioAdmin { rolNuevo: Rol; activoNuevo: boolean; guardando: boolean; }

/** ADMINISTRACIÓN de usuarios: alta/baja lógica (activar/desactivar) y asignación de roles. Solo ADMIN. */
@Component({
  selector: 'app-usuarios',
  standalone: true,
  imports: [FormsModule, MensajesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Administración de usuarios</h1>
    <p class="ayuda">Las cuentas son personales: no se permiten cuentas compartidas. Los cambios de rol o estado quedan registrados en la bitácora.</p>
    <app-mensajes [mensajes]="errores()" titulo="No se pudo completar la operación" />
    <div class="grilla" role="region" aria-labelledby="cap-usr" tabindex="0">
      <table class="tabla">
        <caption id="cap-usr" class="sr-only">Usuarios del sistema</caption>
        <thead><tr><th scope="col">Usuario</th><th scope="col">Nombre</th><th scope="col">Rol</th><th scope="col">Activo</th><th scope="col"><span class="sr-only">Acciones</span></th></tr></thead>
        <tbody>
          @if (cargando()) { <tr><td colspan="5" class="estado-tabla">Cargando…</td></tr> }
          @for (u of filas(); track u.id) {
            <tr>
              <th scope="row">{{ u.username }}</th>
              <td>{{ u.nombre }}</td>
              <td>
                <label class="sr-only" [for]="'rol-' + u.id">Rol de {{ u.username }}</label>
                <select [id]="'rol-' + u.id" [ngModel]="u.rolNuevo" (ngModelChange)="cambiarRol(u, $event)">
                  @for (r of roles; track r.k) { <option [value]="r.k">{{ r.v }}</option> }
                </select>
              </td>
              <td>
                <input type="checkbox" [id]="'act-' + u.id" [ngModel]="u.activoNuevo" (ngModelChange)="cambiarActivo(u, $event)" />
                <label [for]="'act-' + u.id">{{ u.activoNuevo ? 'Activo' : 'Inactivo' }}<span class="sr-only"> ({{ u.username }})</span></label>
              </td>
              <td><button type="button" class="btn btn-borde btn-chico" (click)="guardar(u)" [disabled]="u.guardando || !hayCambios(u)" [attr.aria-label]="'Guardar cambios de ' + u.username">{{ u.guardando ? 'GUARDANDO…' : 'GUARDAR' }}</button></td>
            </tr>
          }
          @if (!cargando() && !filas().length) { <tr><td colspan="5" class="estado-tabla">No hay usuarios.</td></tr> }
        </tbody>
      </table>
    </div>
  `,
})
export class UsuariosComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly alertas = inject(AlertService);
  readonly roles = (Object.entries(ROLES) as [Rol, string][]).map(([k, v]) => ({ k, v }));
  readonly filas = signal<Fila[]>([]);
  readonly cargando = signal(false);
  readonly errores = signal<string[]>([]);

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true); this.errores.set([]);
    this.api.usuarios().subscribe({
      next: (us) => { this.filas.set(us.map((u) => ({ ...u, rolNuevo: u.rol, activoNuevo: u.activo, guardando: false }))); this.cargando.set(false); },
      error: (e: unknown) => { this.cargando.set(false); this.errores.set(leerErrores(e).generales); },
    });
  }
  private actualizar(u: Fila, cambios: Partial<Fila>): void { this.filas.update((a) => a.map((x) => (x.id === u.id ? { ...x, ...cambios } : x))); }
  cambiarRol(u: Fila, r: Rol): void { this.actualizar(u, { rolNuevo: r }); }
  cambiarActivo(u: Fila, v: boolean): void { this.actualizar(u, { activoNuevo: v }); }
  hayCambios(u: Fila): boolean { return u.rolNuevo !== u.rol || u.activoNuevo !== u.activo; }
  guardar(u: Fila): void {
    const cambios: { activo?: boolean; rol?: Rol } = {};
    if (u.activoNuevo !== u.activo) cambios.activo = u.activoNuevo;
    if (u.rolNuevo !== u.rol) cambios.rol = u.rolNuevo;
    this.errores.set([]); this.actualizar(u, { guardando: true });
    this.api.actualizarUsuario(u.id, cambios).subscribe({
      next: () => { this.alertas.ok(`Se actualizó el usuario ${u.username}.`); this.actualizar(u, { guardando: false, rol: u.rolNuevo, activo: u.activoNuevo }); },
      error: (e: unknown) => { this.actualizar(u, { guardando: false, rolNuevo: u.rol, activoNuevo: u.activo }); const r = leerErrores(e); this.errores.set([...r.generales, ...Object.values(r.campos).flat()]); },
    });
  }
}
