import { ChangeDetectionStrategy, Component, ElementRef, Input, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AlertService } from '../../core/alert.service';
import { leerErrores } from '../../core/http';
import { CargaResultado, ColumnaFormato, ConfirmacionCarga, ErrorFila, FormatoCarga, TipoCarga } from '../../core/models';
import { NOMBRES_FACTOR, fmtDec, fmtEntero, fmtFechaHora } from '../../core/format';
import { MensajesComponent } from '../../shared/mensajes.component';
import { ModalComponent } from '../../shared/modal.component';
import { PaginadorComponent } from '../../shared/paginador.component';

const MAX_BYTES = 10 * 1024 * 1024;

interface Columna { clave: string; titulo: string; num?: boolean; }

/** CARGA MASIVA por archivo CSV (HDU-04): análisis y previsualización (fase 1) y confirmación (fase 2). */
@Component({
  selector: 'app-cargas',
  standalone: true,
  imports: [FormsModule, MensajesComponent, ModalComponent, PaginadorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>{{ tipo() === 'MONTO' ? 'Cargar Archivo Carga X Monto' : 'Cargar Archivo Carga X Factor' }}</h1>
    <p class="ayuda">La carga se hace en dos fases: primero se analiza el archivo y se muestra una previsualización con los errores por fila; solo después de revisarla se graba, en una sola operación (todo o nada).</p>

    <fieldset class="grupo">
      <legend>Tipo de carga</legend>
      <div class="fila-radios">
        <label class="radio"><input type="radio" name="tipoCarga" value="FACTOR" [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)" /> CARGA X FACTOR (el archivo trae los factores)</label>
        <label class="radio"><input type="radio" name="tipoCarga" value="MONTO" [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)" /> CARGA X MONTO (el archivo trae los montos; el sistema calcula los factores)</label>
      </div>
    </fieldset>

    <div class="barra-acciones">
      <div class="fila-botones">
        <input #fileInput id="archivo" type="file" accept=".csv,text/csv" class="sr-only" (change)="alElegir($event)" tabindex="-1" aria-hidden="true" />
        <button type="button" class="btn btn-borde" (click)="fileInput.click()" aria-describedby="nombre-archivo">SELECCIONAR ARCHIVO</button>
        <button type="button" class="btn btn-secundario" (click)="analizar()" [disabled]="!archivo() || !!resultado()" [attr.aria-disabled]="analizando() ? 'true' : null">{{ analizando() ? 'ANALIZANDO…' : 'ANALIZAR ARCHIVO' }}</button>
        <button type="button" class="btn btn-borde" (click)="verFormato()">VER FORMATO</button>
        <button type="button" class="btn btn-borde" (click)="descargarPlantilla()">DESCARGAR PLANTILLA</button>
      </div>
      <p class="ayuda-campo" id="nombre-archivo" aria-live="polite">
        @if (archivo(); as a) { Archivo elegido: <strong>{{ a.name }}</strong> ({{ tamanoLegible(a.size) }}). } @else { Ningún archivo seleccionado. Solo se aceptan archivos .csv de hasta 10 MB y 5.000 filas. }
      </p>
    </div>

    <app-mensajes [mensajes]="errores()" titulo="No se pudo completar la operación" />
    <app-mensajes tipo="ok" [mensajes]="exito()" />

    @if (resultado(); as r) {
      <section aria-labelledby="t-resumen" class="resumen">
        <h2 id="t-resumen" tabindex="-1">Resultado del análisis</h2>
        <dl class="resumen-datos">
          <div><dt>Filas totales</dt><dd class="num">{{ n(r.filasTotal) }}</dd></div>
          <div><dt>Filas válidas</dt><dd class="num">{{ n(r.filasValidas) }}</dd></div>
          <div><dt>Filas con error</dt><dd class="num" [class.texto-error]="r.filasConError > 0">{{ n(r.filasConError) }}</dd></div>
          <div><dt>Tiempo de análisis</dt><dd class="num">{{ r.tiempoMs }} ms</dd></div>
          <div class="resumen-ancho"><dt>Huella SHA-256 del archivo</dt><dd class="mono">{{ r.sha256 }}</dd></div>
        </dl>
        @if (r.filasConError > 0) {
          <app-mensajes [mensajes]="['El archivo tiene ' + n(r.filasConError) + ' fila(s) con error. Corrige el archivo y vuelve a cargarlo: la grabación está bloqueada mientras existan errores (política todo o nada).']" />
          <h3>Errores por fila</h3>
          <div class="grilla grilla-corta" role="region" aria-label="Errores por fila" tabindex="0">
            <table class="tabla">
              <caption class="sr-only">Errores por fila del archivo</caption>
              <thead><tr><th scope="col" class="num">Fila</th><th scope="col">Detalle del error</th></tr></thead>
              <tbody>
                @for (e of r.errores; track e.fila) {
                  <tr class="fila-error"><th scope="row" class="num"><span aria-hidden="true">⚠ </span>{{ e.fila }}</th><td><ul class="lista-sin-vineta">@for (m of e.mensajes; track $index) { <li>{{ m }}</li> }</ul></td></tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <app-mensajes tipo="ok" [mensajes]="['El archivo no tiene errores. Revisa la previsualización y presiona GRABAR para confirmar.']" />
        }

        <h3>Previsualización del archivo</h3>
        <div class="grilla" role="region" aria-labelledby="cap-prev" tabindex="0">
          <table class="tabla tabla-factores">
            <caption id="cap-prev" class="sr-only">Previsualización de las filas del archivo antes de grabar</caption>
            <thead><tr>
              <th scope="col" class="num">Fila</th>
              @for (c of columnas(); track c.clave) { <th scope="col" [class.num]="c.num">{{ c.titulo }}</th> }
              <th scope="col">Estado</th>
            </tr></thead>
            <tbody>
              @if (cargandoPrev()) { <tr><td [attr.colspan]="columnas().length + 2" class="estado-tabla">Cargando…</td></tr> }
              @for (f of filasPrev(); track $index) {
                <tr [class.fila-error]="filaConError(f, $index)">
                  <th scope="row" class="num">{{ nroFila(f, $index) }}</th>
                  @for (c of columnas(); track c.clave) { <td [class.num]="c.num">{{ celda(f, c.clave) }}</td> }
                  <td>@if (filaConError(f, $index)) { <span class="etiqueta etiqueta-error"><span aria-hidden="true">⚠ </span>CON ERROR</span> } @else { <span class="etiqueta">VÁLIDA</span> }</td>
                </tr>
              }
              @if (!cargandoPrev() && !filasPrev().length) { <tr><td [attr.colspan]="columnas().length + 2" class="estado-tabla">No hay registros para previsualizar.</td></tr> }
            </tbody>
          </table>
        </div>
        <app-paginador etiqueta="Paginación de la previsualización" [total]="r.filasTotal" [pagina]="pagPrev()" [tamano]="tamPrev()" [tamanos]="[25, 50, 100]"
                       (paginaChange)="cargarPrev($event, tamPrev())" (tamanoChange)="cargarPrev(1, $event)" />

        <div class="fila-botones fila-botones-fin">
          <button type="button" class="btn btn-borde" (click)="cancelar()" [attr.aria-disabled]="confirmando() ? 'true' : null">CANCELAR</button>
          <button type="button" class="btn btn-primario" (click)="confirmar()" [disabled]="r.filasConError > 0" [attr.aria-disabled]="confirmando() ? 'true' : null" [attr.aria-describedby]="r.filasConError > 0 ? 'ayuda-grabar-c' : null">{{ confirmando() ? 'GRABANDO…' : 'GRABAR' }}</button>
        </div>
        @if (r.filasConError > 0) { <p class="ayuda-campo texto-der" id="ayuda-grabar-c">GRABAR está deshabilitado porque el archivo tiene errores.</p> }
      </section>
    }

    <section aria-labelledby="t-hist" class="historial">
      <h2 id="t-hist">Historial de cargas</h2>
      <div class="grilla grilla-corta" role="region" aria-labelledby="cap-hist" tabindex="0">
        <table class="tabla">
          <caption id="cap-hist" class="sr-only">Historial de cargas realizadas</caption>
          <thead><tr>@for (c of colsHist(); track c.clave) { <th scope="col" [class.num]="c.num">{{ c.titulo }}</th> }</tr></thead>
          <tbody>
            @for (h of historial(); track $index) { <tr>@for (c of colsHist(); track c.clave) { <td [class.num]="c.num">{{ celdaHist(h, c.clave) }}</td> }</tr> }
            @if (!historial().length) { <tr><td [attr.colspan]="colsHist().length || 1" class="estado-tabla">Aún no hay cargas registradas.</td></tr> }
          </tbody>
        </table>
      </div>
    </section>

    @if (mostrarFormato()) {
      <app-modal titulo="Formato del archivo de carga" [ancho]="true" (cerrar)="mostrarFormato.set(false)">
        <div alertas><app-mensajes [mensajes]="errorFormato()" /></div>
        <p>{{ resumenFormato() }} {{ tipo() === 'MONTO' ? 'Carga X Monto: una columna de monto por cada factor (08 a 37); el sistema calcula los factores.' : 'Carga X Factor: una columna por cada factor (08 a 37).' }}</p>
        <div class="grilla grilla-corta" role="region" aria-labelledby="cap-fmt" tabindex="0">
          <table class="tabla">
            <caption id="cap-fmt" class="sr-only">Especificación de columnas del archivo</caption>
            <thead><tr><th scope="col" class="num">Posición</th><th scope="col">Nombre</th><th scope="col">Tipo</th><th scope="col" class="num">Largo</th><th scope="col">Obligatorio</th><th scope="col">Formato</th></tr></thead>
            <tbody>
              @for (c of formato(); track c.posicion) {
                <tr><td class="num">{{ c.posicion }}</td><th scope="row">{{ c.nombre }}</th><td>{{ c.tipo }}</td><td class="num">{{ c.largo ?? '' }}</td><td>{{ c.obligatorio ? 'Sí' : 'No' }}</td><td>{{ c.formato ?? '' }}</td></tr>
              }
              @if (!formato().length) { <tr><td colspan="6" class="estado-tabla">Cargando especificación…</td></tr> }
            </tbody>
          </table>
        </div>
        <div pie class="fila-botones fila-botones-fin"><button type="button" class="btn btn-borde" (click)="mostrarFormato.set(false)">CERRAR</button></div>
      </app-modal>
    }
  `,
})
export class CargasComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly alertas = inject(AlertService);
  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;

  /** Se enlaza al parámetro ?tipo= de la URL (withComponentInputBinding). */
  @Input('tipo') set tipoEntrada(v: string | undefined) { if (v === 'MONTO' || v === 'FACTOR') this.tipo.set(v); }

  readonly tipo = signal<TipoCarga>('FACTOR');
  readonly archivo = signal<File | null>(null);
  readonly analizando = signal(false);
  readonly confirmando = signal(false);
  readonly resultado = signal<CargaResultado | null>(null);
  readonly errores = signal<string[]>([]);
  readonly exito = signal<string[]>([]);
  readonly filasPrev = signal<Record<string, unknown>[]>([]);
  readonly cargandoPrev = signal(false);
  readonly pagPrev = signal(1);
  readonly tamPrev = signal(50);
  readonly historial = signal<Record<string, unknown>[]>([]);
  readonly mostrarFormato = signal(false);
  readonly formato = signal<ColumnaFormato[]>([]);
  readonly reglas = signal<FormatoCarga | null>(null);
  readonly resumenFormato = computed(() => {
    const r = this.reglas();
    if (!r) return 'Archivo CSV de texto.';
    const mb = r.maximoBytes ? `${Math.round(r.maximoBytes / 1048576)} MB` : '10 MB';
    return `Archivo CSV de texto (${r.codificacion ?? 'UTF-8'}), separado por «${r.delimitador ?? ';'}», decimales con «${r.decimal_ ?? '.'}». Máximo ${mb} y ${fmtEntero(r.maximoFilas ?? 5000)} filas.`;
  });
  readonly errorFormato = signal<string[]>([]);

  private readonly mapaErrores = computed(() => {
    const m = new Map<number, ErrorFila>();
    for (const e of this.resultado()?.errores ?? []) m.set(e.fila, e);
    return m;
  });

  readonly columnas = computed<Columna[]>(() => {
    const cols: Columna[] = [];
    const vistos = new Set<string>();
    for (const f of this.filasPrev().slice(0, 50)) {
      for (const [k, v] of Object.entries(f)) {
        if (vistos.has(k) || FILA_CLAVES.includes(k) || k === 'errores' || k === 'estado' || k === 'mensajes') continue;
        vistos.add(k);
        if (Array.isArray(v) && v.length === 30 && (k === 'factores' || k === 'montos')) {
          NOMBRES_FACTOR.forEach((nombre, i) => cols.push({ clave: `${k}#${i}`, titulo: k === 'montos' ? `Monto ${nombre}` : nombre, num: true }));
        } else {
          cols.push({ clave: k, titulo: tituloDe(k), num: typeof v === 'number' || (typeof v === 'string' && /^-?\d+([.,]\d+)?$/.test(v) && k !== 'instrumento') });
        }
      }
    }
    return cols;
  });

  readonly colsHist = computed<Columna[]>(() => {
    const out: Columna[] = [];
    const vistos = new Set<string>();
    for (const [k, t, num] of HIST) {
      if (this.historial().some((h) => k in h) && !vistos.has(t)) { vistos.add(t); out.push({ clave: k, titulo: t, num }); }
    }
    const primero = this.historial()[0];
    if (!out.length && primero) for (const k of Object.keys(primero).slice(0, 8)) out.push({ clave: k, titulo: tituloDe(k) });
    return out;
  });

  ngOnInit(): void { this.cargarHistorial(); }

  n(v: number): string { return fmtEntero(v); }
  tamanoLegible(b: number): string { return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} bytes`; }

  cambiarTipo(t: TipoCarga): void {
    this.tipo.set(t);
    if (!this.resultado()) { this.errores.set([]); this.exito.set([]); }
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    this.errores.set([]); this.exito.set([]);
    this.resultado.set(null); this.filasPrev.set([]);
    if (!f) { this.archivo.set(null); return; }
    // Comprobación de comodidad: la validación real (extensión, contenido, tamaño y filas) es del servidor.
    if (!/\.csv$/i.test(f.name)) { this.archivo.set(null); input.value = ''; this.errores.set(['El archivo debe tener extensión .csv.']); return; }
    if (f.size > MAX_BYTES) { this.archivo.set(null); input.value = ''; this.errores.set([`El archivo pesa ${this.tamanoLegible(f.size)} y supera el máximo de 10 MB.`]); return; }
    if (f.size === 0) { this.archivo.set(null); input.value = ''; this.errores.set(['El archivo está vacío.']); return; }
    this.archivo.set(f);
  }

  analizar(): void {
    const f = this.archivo();
    if (!f || this.analizando()) return;
    this.errores.set([]); this.exito.set([]);
    this.analizando.set(true);
    this.api.subirCarga(f, this.tipo()).subscribe({
      next: (r) => {
        this.analizando.set(false);
        this.resultado.set(r);
        this.filasPrev.set(r.previsualizacion ?? []);
        this.pagPrev.set(1);
        this.alertas.info(`Análisis terminado en ${r.tiempoMs} ms: ${r.filasValidas} fila(s) válida(s) y ${r.filasConError} con error.`);
        setTimeout(() => document.getElementById('t-resumen')?.focus());
        this.cargarHistorial();
      },
      error: (e: unknown) => { this.analizando.set(false); this.errores.set(this.textos(e)); },
    });
  }

  cargarPrev(pagina: number, tamano: number): void {
    const r = this.resultado();
    if (!r) return;
    this.pagPrev.set(pagina); this.tamPrev.set(tamano);
    this.cargandoPrev.set(true);
    this.api.previsualizacion(r.cargaId, pagina, tamano).subscribe({
      next: (p) => { this.filasPrev.set(p.items); this.cargandoPrev.set(false); },
      error: (e: unknown) => { this.cargandoPrev.set(false); this.errores.set(this.textos(e)); },
    });
  }

  confirmar(): void {
    const r = this.resultado();
    if (!r || r.filasConError > 0 || this.confirmando()) return;
    this.confirmando.set(true); this.errores.set([]);
    this.api.confirmarCarga(r.cargaId).subscribe({
      next: (c: ConfirmacionCarga) => {
        this.confirmando.set(false);
        this.exito.set([`Carga confirmada: ${c.insertadas} insertada(s), ${c.actualizadas} actualizada(s) y ${c.rechazadas} rechazada(s).`]);
        this.alertas.ok('La carga se grabó correctamente.');
        this.reiniciar();
        this.cargarHistorial();
      },
      error: (e: unknown) => { this.confirmando.set(false); this.errores.set(this.textos(e)); },
    });
  }

  cancelar(): void {
    const r = this.resultado();
    if (!r) return;
    this.api.cancelarCarga(r.cargaId).subscribe({
      next: () => { this.alertas.info('La carga se canceló: no se grabó ningún dato.'); this.reiniciar(); this.cargarHistorial(); },
      error: (e: unknown) => this.errores.set(this.textos(e)),
    });
  }

  private reiniciar(): void {
    this.resultado.set(null); this.filasPrev.set([]); this.archivo.set(null);
    if (this.fileInput) this.fileInput.nativeElement.value = '';
  }

  verFormato(): void {
    this.mostrarFormato.set(true); this.formato.set([]); this.reglas.set(null); this.errorFormato.set([]);
    this.api.formato(this.tipo()).subscribe({
      next: (f) => { this.reglas.set(f); this.formato.set(f.columnas); },
      error: (e: unknown) => this.errorFormato.set(leerErrores(e).generales),
    });
  }

  descargarPlantilla(): void {
    this.api.plantilla(this.tipo()).subscribe({
      next: (b) => {
        const url = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = url; a.download = `plantilla_carga_${this.tipo() === 'MONTO' ? 'monto' : 'factor'}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: (e: unknown) => this.errores.set(this.textos(e)),
    });
  }

  private cargarHistorial(): void {
    this.api.cargas().subscribe({ next: (p) => this.historial.set(p.items), error: () => this.historial.set([]) });
  }

  private textos(e: unknown): string[] {
    const r = leerErrores(e);
    return [...r.generales, ...Object.values(r.campos).flat()];
  }

  // ---- previsualización
  nroFila(f: Record<string, unknown>, i: number): number {
    for (const k of FILA_CLAVES) { const v = f[k]; if (typeof v === 'number') return v; if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v); }
    return (this.pagPrev() - 1) * this.tamPrev() + i + 1;
  }
  filaConError(f: Record<string, unknown>, i: number): boolean {
    if (this.mapaErrores().has(this.nroFila(f, i))) return true;
    const e = f['errores'];
    return Array.isArray(e) && e.length > 0;
  }
  celda(f: Record<string, unknown>, clave: string): string {
    const m = /^(factores|montos)#(\d+)$/.exec(clave);
    if (m) { const arr = f[m[1]!]; const v = Array.isArray(arr) ? arr[Number(m[2])] : ''; return fmtDec(v as string, m[1] === 'montos' ? 2 : 8); }
    return valorTexto(f[clave], clave);
  }
  celdaHist(h: Record<string, unknown>, clave: string): string {
    const t = valorTexto(h[clave], clave);
    return (clave === 'id' || clave === 'cargaId') && t.length > 12 ? t.slice(0, 8) + '…' : t;
  }
}

const FILA_CLAVES = ['fila', 'filaNro', 'nroFila', 'numeroFila', 'numFila'];
const HIST: [string, string, boolean][] = [
  ['id', 'N°', true], ['cargaId', 'N°', true], ['creadoEn', 'Creada', false], ['fechaUtc', 'Fecha', false], ['fecha', 'Fecha', false], ['usuario', 'Usuario', false],
  ['nombreOriginal', 'Archivo', false], ['nombreArchivo', 'Archivo', false], ['archivo', 'Archivo', false],
  ['tipo', 'Tipo', false], ['estado', 'Estado', false], ['filasTotal', 'Filas', true], ['filasValidas', 'Válidas', true], ['filasConError', 'Con error', true],
  ['filasInsertadas', 'Insertadas', true], ['insertadas', 'Insertadas', true], ['filasActualizadas', 'Actualizadas', true], ['actualizadas', 'Actualizadas', true],
  ['filasRechazadas', 'Rechazadas', true], ['rechazadas', 'Rechazadas', true], ['confirmadoEn', 'Confirmada', false],
];

function tituloDe(k: string): string {
  const t = k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function valorTexto(v: unknown, clave: string): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'SÍ' : 'NO';
  if (typeof v === 'string') {
    if (/fecha|creadoEn|confirmadoEn|ocurridoEn/i.test(clave) && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fmtFechaHora(v);
    if (/fecha/i.test(clave) && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split('-').reverse().join('-');
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => String(x)).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
