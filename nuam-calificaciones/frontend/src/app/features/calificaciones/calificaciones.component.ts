import { ChangeDetectionStrategy, Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AlertService } from '../../core/alert.service';
import { AuthService } from '../../core/auth.service';
import { leerErrores } from '../../core/http';
import { Calificacion, Catalogos, TipoCarga } from '../../core/models';
import { NOMBRES_FACTOR, fmtDec, fmtFecha, fmtEntero, rellenar30 } from '../../core/format';
import { puede } from '../../core/permisos';
import { PaginadorComponent } from '../../shared/paginador.component';
import { MensajesComponent } from '../../shared/mensajes.component';
import { ModalComponent } from '../../shared/modal.component';
import { CalificacionFormComponent } from './calificacion-form.component';
import { FiltrosService } from './filtros.service';

/** MANTENEDOR de calificaciones tributarias (HDU-01, HDU-05). */
@Component({
  selector: 'app-calificaciones',
  standalone: true,
  imports: [FormsModule, PaginadorComponent, MensajesComponent, ModalComponent, CalificacionFormComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Calificaciones Tributarias</h1>

    <form class="filtros" (ngSubmit)="buscar()" aria-label="Filtros de búsqueda">
      <div class="campo">
        <label for="fl-mercado">Mercado</label>
        <select id="fl-mercado" name="mercado" [(ngModel)]="filtro.mercado">
          <option value="">TODOS</option>
          @for (m of catalogos()?.mercados ?? []; track m.codigo) { <option [value]="m.codigo">{{ m.nombre }}</option> }
        </select>
      </div>
      <div class="campo">
        <label for="fl-origen">Origen</label>
        <select id="fl-origen" name="origen" [(ngModel)]="filtro.origen">
          <option value="">TODOS (VISTA EFECTIVA)</option>
          @for (o of catalogos()?.origenes ?? []; track o) { <option [value]="o">{{ o }}</option> }
        </select>
      </div>
      <div class="campo">
        <label for="fl-ejercicio">Periodo comercial</label>
        <select id="fl-ejercicio" name="ejercicio" [(ngModel)]="filtro.ejercicio">
          <option value="">TODOS</option>
          @for (e of catalogos()?.ejercicios ?? []; track e) { <option [value]="e">{{ e }}</option> }
        </select>
      </div>
      <div class="campo">
        <label for="fl-documento">ID de documento</label>
        <input id="fl-documento" name="documento" type="text" [(ngModel)]="filtro.documento" maxlength="15" autocomplete="off" placeholder="DOC-2026-000042" />
      </div>
      <div class="filtros-botones">
        <button type="submit" class="btn btn-primario"><span aria-hidden="true">🔍 </span>BUSCAR</button>
        <button type="button" class="btn btn-borde" (click)="limpiar()">LIMPIAR</button>
      </div>
    </form>

    @if (filtro.documento) {
      <p class="ayuda-campo" id="filtro-documento-activo" role="status">Mostrando solo las calificaciones del documento <strong class="mono">{{ filtro.documento }}</strong>.</p>
    }
    <app-mensajes [mensajes]="errores()" titulo="No se pudo cargar la grilla" />
    @if (errores().length) { <button type="button" class="btn btn-borde btn-chico" (click)="cargar()">REINTENTAR</button> }

    <p id="estado-grilla" class="sr-only" aria-live="polite">{{ cargando() ? 'Cargando calificaciones…' : textoEstado() }}</p>

    <div class="grilla" role="region" aria-labelledby="cap-grilla" tabindex="0">
      <table class="tabla tabla-factores">
        <caption id="cap-grilla" class="sr-only">Calificaciones tributarias. Use las flechas o el desplazamiento horizontal para ver los factores 08 a 37. Seleccione una fila para modificarla o eliminarla.</caption>
        <thead>
          <tr>
            <th scope="col" class="s0"><span class="sr-only">Seleccionar</span></th>
            <th scope="col" class="s1 num">Ejercicio</th>
            <th scope="col" class="s2">Instrumento</th>
            <th scope="col">Fecha Pago</th>
            <th scope="col" class="c-desc">Descripción</th>
            <th scope="col" class="num">Secuencia Evento</th>
            <th scope="col" class="num">Factor de Actualización</th>
            @for (n of nombres; track n) { <th scope="col" class="num">{{ n }}</th> }
            <th scope="col">Acogido ISFUT</th>
            <th scope="col">Documento</th>
            <th scope="col" class="sd">Origen</th>
          </tr>
        </thead>
        <tbody>
          @if (cargando()) {
            <tr><td [attr.colspan]="colspan" class="estado-tabla">Cargando…</td></tr>
          } @else if (!items().length && !errores().length) {
            <tr><td [attr.colspan]="colspan" class="estado-tabla">No hay calificaciones para los filtros seleccionados.</td></tr>
          }
          @for (c of items(); track c.id) {
            <tr [class.fila-sel]="seleccion()?.id === c.id" (click)="seleccionar(c)">
              <td class="s0">
                <input type="radio" name="seleccion" [checked]="seleccion()?.id === c.id" (change)="seleccionar(c)"
                       [attr.aria-label]="'Seleccionar ' + c.instrumento + ', pago ' + fecha(c.fechaPago) + ', origen ' + c.origen" />
              </td>
              <td class="s1 num">{{ c.ejercicio }}</td>
              <td class="s2">{{ c.instrumento }}</td>
              <td>{{ fecha(c.fechaPago) }}</td>
              <td class="c-desc">{{ c.descripcion }}</td>
              <td class="num">{{ c.secuenciaEvento }}</td>
              <td class="num">{{ dec(c.factorActualizacion, 0) }}</td>
              @for (f of factores(c); track $index) { <td class="num">{{ dec(f, 8) }}</td> }
              <td>{{ c.acogidoIsfut ? 'SÍ' : 'NO' }}</td>
              <td class="mono celda-doc">{{ c.codigoDocumento || '—' }}</td>
              <td class="sd"><span class="etiqueta" [class.etiqueta-corredor]="c.origen === 'CORREDOR'">{{ c.origen }}</span></td>
            </tr>
          }
        </tbody>
      </table>
    </div>

    <app-paginador etiqueta="Paginación de calificaciones" [total]="total()" [pagina]="filtro.pagina" [tamano]="filtro.tamano"
                   (paginaChange)="irPagina($event)" (tamanoChange)="cambiarTamano($event)" />

    <div class="barra-acciones">
      <div class="fila-botones">
        @if (p.ingresar(rol())) { <button type="button" class="btn btn-primario" (click)="abrirIngreso()" [disabled]="!catalogos()">INGRESAR</button> }
        @if (p.editar(rol())) {
          <button type="button" class="btn btn-borde" (click)="abrirModificar()" [disabled]="!puedeModificar()" [attr.aria-describedby]="seleccion() && !puedeModificar() ? 'ayuda-mod' : null">MODIFICAR</button>
        }
        @if (p.editar(rol())) {
          <button type="button" class="btn btn-borde" (click)="abrirEliminar()" [disabled]="!puedeEliminar()" [attr.aria-describedby]="seleccion() && !puedeEliminar() ? 'ayuda-eli' : null">ELIMINAR</button>
        }
        @if (p.cargar(rol())) {
          <button type="button" class="btn btn-borde" (click)="irCarga('FACTOR')">CARGA X FACTOR</button>
          <button type="button" class="btn btn-borde" (click)="irCarga('MONTO')">CARGA X MONTO</button>
        }
      </div>
      @if (seleccion(); as s) {
        <p class="ayuda-campo" aria-live="polite">Fila seleccionada: <strong>{{ s.instrumento }}</strong>, pago {{ fecha(s.fechaPago) }}, origen {{ s.origen }}.</p>
        @if (p.editar(rol()) && !puedeModificar()) { <p class="ayuda-campo" id="ayuda-mod">{{ motivoNoModifica() }}</p> }
        @if (p.editar(rol()) && !puedeEliminar()) { <p class="ayuda-campo" id="ayuda-eli">{{ motivoNoElimina() }}</p> }
      }
      @if (rol() === 'AUDITOR') { <p class="ayuda-campo">Tu perfil es de solo lectura: puedes consultar y filtrar, pero no modificar.</p> }
    </div>

    @if (dialogo() === 'ingresar' && catalogos()) {
      <app-calificacion-form [catalogos]="catalogos()!" (cerrar)="cerrarDialogo()" (guardado)="alGuardar()" />
    }
    @if (dialogo() === 'modificar' && catalogos() && seleccion()) {
      <app-calificacion-form [catalogos]="catalogos()!" [calificacion]="seleccion()" (cerrar)="cerrarDialogo()" (guardado)="alGuardar()" />
    }
    @if (dialogo() === 'eliminar' && seleccion(); as s) {
      <app-modal titulo="Eliminar calificación" (cerrar)="cerrarDialogo()">
        <div alertas><app-mensajes [mensajes]="errorEliminar()" titulo="No se pudo eliminar" /></div>
        <p>Vas a eliminar esta calificación local. La acción queda registrada en la bitácora y no se puede deshacer.</p>
        <dl class="detalle">
          <dt>Instrumento</dt><dd>{{ s.instrumento }}</dd>
          <dt>Mercado</dt><dd>{{ s.mercado }}</dd>
          <dt>Ejercicio</dt><dd>{{ s.ejercicio }}</dd>
          <dt>Fecha de pago</dt><dd>{{ fecha(s.fechaPago) }}</dd>
          <dt>Descripción</dt><dd>{{ s.descripcion }}</dd>
          <dt>Secuencia del evento</dt><dd>{{ s.secuenciaEvento }}</dd>
          <dt>Origen</dt><dd>{{ s.origen }}</dd>
        </dl>
        <div pie class="fila-botones fila-botones-fin">
          <button type="button" class="btn btn-borde" (click)="cerrarDialogo()">CANCELAR</button>
          <button type="button" class="btn btn-peligro" (click)="eliminar()" [disabled]="eliminando()">{{ eliminando() ? 'ELIMINANDO…' : 'ELIMINAR' }}</button>
        </div>
      </app-modal>
    }
  `,
})
export class CalificacionesComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly alertas = inject(AlertService);
  private readonly router = inject(Router);
  private readonly filtros = inject(FiltrosService);

  /** Se enlaza al parámetro ?documento= de la URL (p. ej. desde «Ver calificaciones de esta carga»). */
  @Input('documento') set documentoEntrada(v: string | undefined) {
    const d = (v ?? '').trim().toUpperCase();
    if (d === this.filtro.documento) return;
    this.filtro = { ...this.filtro, documento: d, pagina: 1 };
    this.seleccion.set(null);
    if (this.iniciado) this.cargar();
  }
  private iniciado = false;

  readonly p = puede;
  readonly nombres = NOMBRES_FACTOR;
  readonly colspan = 7 + 30 + 3;
  readonly rol = this.auth.rol;
  readonly catalogos = signal<Catalogos | null>(null);
  readonly items = signal<Calificacion[]>([]);
  readonly total = signal(0);
  readonly cargando = signal(false);
  readonly errores = signal<string[]>([]);
  readonly seleccion = signal<Calificacion | null>(null);
  readonly dialogo = signal<'' | 'ingresar' | 'modificar' | 'eliminar'>('');
  readonly eliminando = signal(false);
  readonly errorEliminar = signal<string[]>([]);
  filtro = { ...this.filtros.filtro() };

  private readonly cerrados = computed(() => this.catalogos()?.ejerciciosCerrados ?? []);
  readonly puedeModificar = computed(() => { const s = this.seleccion(); return !!s && puede.modificar(this.rol(), s.origen) && !this.cerrados().includes(s.ejercicio); });
  readonly puedeEliminar = computed(() => { const s = this.seleccion(); return !!s && puede.eliminar(this.rol(), s.origen) && !this.cerrados().includes(s.ejercicio); });
  readonly motivoNoModifica = computed(() => {
    const s = this.seleccion();
    if (!s) return '';
    if (this.cerrados().includes(s.ejercicio)) return `El ejercicio ${s.ejercicio} está cerrado: no admite cambios.`;
    return 'Solo el supervisor puede modificar una fila de Bolsa (crea un ajuste local con justificación).';
  });
  readonly motivoNoElimina = computed(() => {
    const s = this.seleccion();
    if (!s) return '';
    if (this.cerrados().includes(s.ejercicio)) return `El ejercicio ${s.ejercicio} está cerrado: no admite bajas.`;
    return 'Solo se pueden eliminar filas locales (origen CORREDOR); la base de Bolsa nunca se modifica.';
  });
  readonly textoEstado = computed(() => `${fmtEntero(this.total())} calificaciones encontradas; mostrando ${this.items().length}.`);

  ngOnInit(): void {
    this.api.catalogos().subscribe({
      next: (c) => { this.catalogos.set(c); },
      error: (e: unknown) => this.errores.set(leerErrores(e).generales),
    });
    this.iniciado = true;
    this.cargar();
  }

  fecha = fmtFecha;
  dec = fmtDec;
  factores(c: Calificacion): string[] { return rellenar30(c.factores, '0'); }

  buscar(): void { this.filtro.documento = (this.filtro.documento ?? '').trim().toUpperCase(); this.filtro.pagina = 1; this.cargar(); }
  limpiar(): void { this.filtro = { mercado: '', origen: '', ejercicio: '', documento: '', pagina: 1, tamano: this.filtro.tamano }; this.seleccion.set(null); this.cargar(); }
  irPagina(n: number): void { this.filtro.pagina = n; this.cargar(); }
  cambiarTamano(n: number): void { this.filtro.tamano = n; this.filtro.pagina = 1; this.cargar(); }

  cargar(): void {
    this.filtros.filtro.set({ ...this.filtro });
    this.cargando.set(true);
    this.errores.set([]);
    this.api.calificaciones(this.filtro).subscribe({
      next: (r) => {
        this.items.set(r.items);
        this.total.set(r.total);
        this.cargando.set(false);
        const s = this.seleccion();
        if (s && !r.items.some((x) => x.id === s.id)) this.seleccion.set(null);
      },
      error: (e: unknown) => { this.cargando.set(false); this.items.set([]); this.total.set(0); const r = leerErrores(e); this.errores.set([...r.generales, ...Object.values(r.campos).flat()]); },
    });
  }

  seleccionar(c: Calificacion): void { this.seleccion.set(c); }
  abrirIngreso(): void { this.dialogo.set('ingresar'); }
  abrirModificar(): void { if (this.puedeModificar()) this.dialogo.set('modificar'); }
  abrirEliminar(): void { if (this.puedeEliminar()) { this.errorEliminar.set([]); this.dialogo.set('eliminar'); } }
  cerrarDialogo(): void { this.dialogo.set(''); }
  alGuardar(): void { this.dialogo.set(''); this.seleccion.set(null); this.cargar(); }
  irCarga(tipo: TipoCarga): void { void this.router.navigate(['/cargas'], { queryParams: { tipo } }); }

  eliminar(): void {
    const s = this.seleccion();
    if (!s) return;
    this.eliminando.set(true);
    this.api.eliminar(s.id).subscribe({
      next: () => { this.eliminando.set(false); this.dialogo.set(''); this.seleccion.set(null); this.alertas.ok(`Se eliminó la calificación de ${s.instrumento}.`); this.cargar(); },
      error: (e: unknown) => { this.eliminando.set(false); this.errorEliminar.set(leerErrores(e).generales); },
    });
  }
}
