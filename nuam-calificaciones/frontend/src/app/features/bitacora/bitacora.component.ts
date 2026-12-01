import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { leerErrores } from '../../core/http';
import { EntradaBitacora } from '../../core/models';
import { fmtFechaHora } from '../../core/format';
import { MensajesComponent } from '../../shared/mensajes.component';
import { PaginadorComponent } from '../../shared/paginador.component';

function textosDe(e: unknown): string[] { const r = leerErrores(e); return [...r.generales, ...Object.values(r.campos).flat()]; }

/** BITÁCORA de auditoría (HDU-06): consulta de solo lectura con el antes y el después de cada cambio. */
@Component({
  selector: 'app-bitacora',
  standalone: true,
  imports: [FormsModule, MensajesComponent, PaginadorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Bitácora de auditoría</h1>
    <p class="ayuda">Registro de solo lectura: nadie puede editar ni borrar estas entradas. Cada acción guarda el usuario, la dirección IP, la fecha y hora en UTC y el estado antes y después del cambio.</p>

    <form class="filtros filtros-bitacora" (ngSubmit)="buscar()" aria-label="Filtros de la bitácora">
      <div class="campo"><label for="b-desde">Desde</label><input id="b-desde" name="desde" type="date" [(ngModel)]="f.desde" /></div>
      <div class="campo"><label for="b-hasta">Hasta</label><input id="b-hasta" name="hasta" type="date" [(ngModel)]="f.hasta" /></div>
      <div class="campo"><label for="b-usuario">Usuario</label><input id="b-usuario" name="usuario" type="text" [(ngModel)]="f.usuario" maxlength="64" autocomplete="off" /></div>
      <div class="campo">
        <label for="b-accion">Acción (código exacto)</label>
        <input id="b-accion" name="accion" type="text" list="lista-acciones" [(ngModel)]="f.accion" maxlength="40" autocomplete="off" placeholder="p. ej. SOBREESCRITURA_BOLSA" />
        <datalist id="lista-acciones">@for (a of acciones; track a) { <option [value]="a"></option> }</datalist>
      </div>
      <div class="campo"><label for="b-documento">ID de documento</label><input id="b-documento" name="documento" type="text" [(ngModel)]="f.documento" maxlength="15" autocomplete="off" placeholder="DOC-2026-000042" /></div>
      <div class="campo"><label for="b-entidad">Entidad (código exacto)</label><input id="b-entidad" name="entidad" type="text" [(ngModel)]="f.entidad" maxlength="40" autocomplete="off" placeholder="p. ej. calificacion" /></div>
      <div class="filtros-botones">
        <button type="submit" class="btn btn-primario">BUSCAR</button>
        <button type="button" class="btn btn-borde" (click)="limpiar()">LIMPIAR</button>
      </div>
    </form>

    <app-mensajes [mensajes]="errores()" titulo="No se pudo consultar la bitácora" />
    <p class="sr-only" aria-live="polite">{{ cargando() ? 'Cargando bitácora…' : total() + ' entradas encontradas.' }}</p>

    <div class="grilla" role="region" aria-labelledby="cap-bit" tabindex="0">
      <table class="tabla">
        <caption id="cap-bit" class="sr-only">Entradas de la bitácora de auditoría, de la más reciente a la más antigua</caption>
        <thead><tr><th scope="col">Fecha y hora</th><th scope="col">Usuario</th><th scope="col">IP</th><th scope="col">Acción</th><th scope="col">Entidad</th><th scope="col">Id entidad</th><th scope="col">Documento</th><th scope="col">Detalle</th></tr></thead>
        <tbody>
          @if (cargando()) { <tr><td colspan="8" class="estado-tabla">Cargando…</td></tr> }
          @else if (!items().length) { <tr><td colspan="8" class="estado-tabla">No hay entradas para los filtros seleccionados.</td></tr> }
          @for (e of items(); track $index) {
            <tr>
              <td>{{ fechaDe(e) }}</td><td>{{ e.usuario }}</td><td>{{ e.ip }}</td><td><span class="etiqueta">{{ e.accion }}</span></td><td>{{ e.entidad }}</td><td>{{ e.entidadId }}</td><td class="mono celda-doc">{{ e.codigoDocumento || '—' }}</td>
              <td>
                @if (e.antes || e.despues) {
                  <details>
                    <summary>Ver antes y después</summary>
                    <div class="antes-despues">
                      <div><h3>Antes</h3><pre tabindex="0" [attr.aria-label]="'Estado antes, entrada ' + ($index + 1)">{{ json(e.antes) }}</pre></div>
                      <div><h3>Después</h3><pre tabindex="0" [attr.aria-label]="'Estado después, entrada ' + ($index + 1)">{{ json(e.despues) }}</pre></div>
                    </div>
                  </details>
                } @else { <span class="tenue">Sin detalle</span> }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <app-paginador etiqueta="Paginación de la bitácora" [total]="total()" [pagina]="pagina()" [tamano]="tamano()" (paginaChange)="ir($event)" (tamanoChange)="cambiarTamano($event)" />
  `,
})
export class BitacoraComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly acciones = ['LOGIN_OK', 'LOGIN_FALLIDO', 'LOGIN_BLOQUEADO', 'LOGIN_MFA_PENDIENTE', 'MFA_HABILITADO', 'MFA_CODIGO_INVALIDO', 'CREAR', 'MODIFICAR', 'ELIMINAR', 'SOBREESCRITURA_BOLSA', 'CARGA_ANALIZADA', 'CARGA_CONFIRMADA', 'CARGA_CANCELADA', 'CARGA_FALLIDA', 'CARGA_RECHAZADA'];
  f = { desde: '', hasta: '', usuario: '', accion: '', entidad: '', documento: '' };
  readonly items = signal<EntradaBitacora[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(1);
  readonly tamano = signal(50);
  readonly cargando = signal(false);
  readonly errores = signal<string[]>([]);

  ngOnInit(): void { this.cargar(); }
  fechaDe(e: EntradaBitacora): string { return fmtFechaHora(String(e['ocurridoEn'] ?? e.fechaUtc ?? '')); }
  json(v: unknown): string { try { return v === null || v === undefined ? '' : JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2); } catch { return String(v); } }
  buscar(): void { this.f.documento = (this.f.documento ?? '').trim().toUpperCase(); this.pagina.set(1); this.cargar(); }
  limpiar(): void { this.f = { desde: '', hasta: '', usuario: '', accion: '', entidad: '', documento: '' }; this.buscar(); }
  ir(n: number): void { this.pagina.set(n); this.cargar(); }
  cambiarTamano(n: number): void { this.tamano.set(n); this.pagina.set(1); this.cargar(); }
  cargar(): void {
    this.cargando.set(true); this.errores.set([]);
    this.api.bitacora({ ...this.f, pagina: this.pagina(), tamano: this.tamano() }).subscribe({
      next: (r) => { this.items.set(r.items); this.total.set(r.total); this.cargando.set(false); },
      error: (e: unknown) => { this.cargando.set(false); this.items.set([]); this.total.set(0); this.errores.set(textosDe(e)); },
    });
  }
}
