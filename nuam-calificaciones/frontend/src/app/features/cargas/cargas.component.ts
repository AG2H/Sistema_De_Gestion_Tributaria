import { ChangeDetectionStrategy, Component, ElementRef, Input, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AlertService } from '../../core/alert.service';
import { leerErrores } from '../../core/http';
import { abreviarHuella, avisoContenidoRepetido, avisoErrores, etiquetaEstado } from '../../core/cargas-util';
import { CargaHistorial, CargaResultado, ColumnaFormato, ConfirmacionCarga, ESTADOS_CARGA, ErrorFila, FormatoCarga, TipoCarga } from '../../core/models';
import { NOMBRES_FACTOR, fmtDec, fmtEntero, fmtFechaHora } from '../../core/format';
import { MensajesComponent } from '../../shared/mensajes.component';
import { ModalComponent } from '../../shared/modal.component';
import { PaginadorComponent } from '../../shared/paginador.component';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ERRORES_VISIBLES = 200;

interface Columna { clave: string; titulo: string; num?: boolean; }
type Vista = 'seleccion' | 'analisis' | 'confirmada';

/**
 * CARGA MASIVA por archivo CSV (HDU-04), con el flujo de cuatro pantallas del Informe 2 (sec. 4.5):
 * 1) selección del archivo, 2) resultado del análisis y previsualización, 3) ventana de confirmación y
 * 4) resultado e historial de documentos. Cada carga tiene un ID de documento DOC-AAAA-NNNNNN (sec. 5.8).
 */
@Component({
  selector: 'app-cargas',
  standalone: true,
  imports: [FormsModule, MensajesComponent, ModalComponent, PaginadorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- ============ PANTALLA 1 · SELECCIÓN DEL ARCHIVO ============ -->
    @if (vista() === 'seleccion') {
      <h1 id="t-carga" tabindex="-1">Carga masiva de calificaciones</h1>
      <p class="ayuda">Suba un archivo CSV para analizarlo. Nada se guarda hasta que usted confirme.</p>

      <fieldset class="grupo" id="bloque-tipo">
        <legend>Tipo de carga</legend>
        <div class="fila-radios">
          <label class="radio"><input type="radio" name="tipoCarga" value="FACTOR" [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)" /> Carga X Factor <span class="tenue">(el archivo ya trae los factores)</span></label>
          <label class="radio"><input type="radio" name="tipoCarga" value="MONTO" [ngModel]="tipo()" (ngModelChange)="cambiarTipo($event)" /> Carga X Monto <span class="tenue">(el sistema calcula los factores)</span></label>
        </div>
      </fieldset>

      <fieldset class="grupo" id="bloque-archivo">
        <legend>Archivo</legend>
        <div class="zona-archivo">
          <input #fileInput id="archivo" type="file" accept=".csv,text/csv" class="sr-only" (change)="alElegir($event)" tabindex="-1" aria-hidden="true" />
          <button type="button" class="btn btn-borde" id="btn-seleccionar" (click)="fileInput.click()" aria-describedby="nombre-archivo">SELECCIONAR ARCHIVO</button>
          <p class="ayuda-campo zona-archivo-texto" id="nombre-archivo" aria-live="polite">
            @if (archivo(); as a) { <strong>{{ a.name }}</strong> · {{ tamanoLegible(a.size) }} } @else { Ningún archivo seleccionado. }
          </p>
        </div>
        <div class="fila-botones">
          <button type="button" class="btn btn-borde btn-chico" (click)="verFormato()">VER FORMATO</button>
          <button type="button" class="btn btn-borde btn-chico" (click)="descargarPlantilla()">DESCARGAR PLANTILLA</button>
        </div>
      </fieldset>

      <p class="regla-carga" id="reglas-carga">Solo archivos <strong>.csv</strong> en texto UTF-8 · máximo <strong>10 MB</strong> y <strong>5.000 filas</strong> · fechas en formato <strong>DD-MM-AAAA</strong> · la carga se aplica completa o no se aplica.</p>

      <app-mensajes [mensajes]="errores()" titulo="No se pudo analizar el archivo" />
      <div class="fila-botones">
        <button type="button" class="btn btn-primario" id="btn-analizar" (click)="analizar()" [disabled]="!archivo() || analizando()">{{ analizando() ? 'ANALIZANDO…' : 'ANALIZAR ARCHIVO' }}</button>
        <button type="button" class="btn btn-borde" id="btn-limpiar" (click)="limpiarSeleccion()" [disabled]="!archivo() || analizando()">CANCELAR</button>
      </div>
    }

    <!-- ============ PANTALLA 2 · RESULTADO DEL ANÁLISIS ============ -->
    @if (vista() === 'analisis' && resultado(); as r) {
      <h1 id="t-carga" tabindex="-1">Resultado del análisis</h1>
      <p class="ayuda">Revise la previsualización. Los datos aún no están en la base definitiva.</p>

      <section aria-label="Datos del documento y resumen del análisis">
        <dl class="tarjetas" id="t-resumen">
          <div class="tarjeta tarjeta-id">
            <dt id="lbl-id">ID de documento</dt>
            <dd>
              <span class="codigo-doc" id="codigo-documento" aria-labelledby="lbl-id">{{ r.codigoDocumento || 'sin asignar' }}</span>
              @if (r.codigoDocumento) {
                <button type="button" class="btn btn-borde btn-chico" id="btn-copiar-id" (click)="copiarId(r.codigoDocumento)" [attr.aria-label]="'Copiar el ID de documento ' + r.codigoDocumento">COPIAR ID</button>
              }
              <span class="sr-only" role="status" aria-live="polite">{{ copiado() ? 'ID de documento copiado al portapapeles.' : '' }}</span>
              @if (copiado()) { <span class="copiado" aria-hidden="true">✔ Copiado</span> }
            </dd>
          </div>
          <div class="tarjeta"><dt>Archivo</dt><dd class="archivo-nombre">{{ r.nombreOriginal || archivo()?.name }}</dd></div>
          <div class="tarjeta">
            <dt id="lbl-huella">Huella SHA-256</dt>
            <dd>
              <button type="button" class="huella" id="btn-huella" (click)="huellaVisible.set(!huellaVisible())" [attr.aria-expanded]="huellaVisible()" aria-labelledby="lbl-huella btn-huella"
                      title="Pulse para ver la huella completa">{{ huellaVisible() ? r.sha256 : abrev(r.sha256) }}</button>
            </dd>
          </div>
          <div class="tarjeta"><dt>Filas totales</dt><dd class="num cifra">{{ n(r.filasTotal) }}</dd></div>
          <div class="tarjeta"><dt>Válidas</dt><dd class="num cifra texto-ok">{{ n(r.filasValidas) }}</dd></div>
          <div class="tarjeta"><dt>Con error</dt><dd class="num cifra" [class.texto-error]="r.filasConError > 0">{{ n(r.filasConError) }}</dd></div>
          <div class="tarjeta"><dt>Tiempo</dt><dd class="num cifra">{{ tiempo(r.tiempoMs) }}</dd></div>
        </dl>
      </section>

      @if (repetido(r)) {
        <app-mensajes tipo="info" id="aviso-repetido" titulo="Mismo contenido que una carga anterior" [mensajes]="[repetido(r)]" />
      }

      @if (r.filasConError > 0 || bloqueada()) {
        <app-mensajes [mensajes]="[aviso(r)]" />
        @if (bloqueada()) { <app-mensajes tipo="info" id="aviso-registro-rechazado" titulo="Documento registrado como RECHAZADO" [mensajes]="[registroRechazado(r)]" /> }
      } @else {
        <app-mensajes tipo="ok" [mensajes]="[sinErrores(r)]" />
      }
      <app-mensajes [mensajes]="errores()" titulo="No se pudo completar la operación" />

      @if (r.errores.length) {
        <h2 class="h-sec" id="t-errores">Errores por fila</h2>
        <div class="grilla grilla-corta" role="region" aria-labelledby="t-errores" tabindex="0">
          <table class="tabla">
            <caption class="sr-only">Errores por fila del archivo</caption>
            <thead><tr><th scope="col" class="num">Fila</th><th scope="col">Detalle del error</th></tr></thead>
            <tbody>
              @for (e of erroresVisibles(); track e.fila) {
                <tr class="fila-error"><th scope="row" class="num"><span aria-hidden="true">✖ </span>{{ e.fila }}</th><td><ul class="lista-sin-vineta">@for (m of e.mensajes; track $index) { <li>{{ m }}</li> }</ul></td></tr>
              }
            </tbody>
          </table>
        </div>
        @if (r.errores.length > maxErrores) { <p class="ayuda-campo">Se muestran los primeros {{ maxErrores }} errores. Descargue el informe de errores para verlos todos.</p> }
      }

      <h2 class="h-sec" id="t-prev">Previsualización del archivo</h2>
      <div class="grilla" role="region" aria-labelledby="t-prev" tabindex="0">
        <table class="tabla tabla-factores" id="tabla-prev">
          <caption class="sr-only">Previsualización de las filas del archivo antes de grabar, con su estado y los errores de cada fila</caption>
          <thead><tr>
            <th scope="col" class="num">Fila</th>
            <th scope="col">Estado</th>
            @for (c of columnas(); track c.clave) { <th scope="col" [class.num]="c.num">{{ c.titulo }}</th> }
            <th scope="col">Errores</th>
          </tr></thead>
          <tbody>
            @if (cargandoPrev()) { <tr><td [attr.colspan]="columnas().length + 3" class="estado-tabla">Cargando…</td></tr> }
            @for (f of filasPrev(); track $index) {
              <tr [class.fila-error]="filaConError(f, $index)">
                <th scope="row" class="num">{{ nroFila(f, $index) }}</th>
                <td>@if (filaConError(f, $index)) { <span class="estado-fila estado-error"><span aria-hidden="true">✖ </span>Error</span> } @else { <span class="estado-fila estado-ok"><span aria-hidden="true">✔ </span>OK</span> }</td>
                @for (c of columnas(); track c.clave) {
                  <td [class.num]="c.num" [class.celda-error]="celdaConError(f, c.clave)" [attr.title]="celdaConError(f, c.clave) ? mensajeCelda(f, c.clave) : null">
                    {{ celda(f, c.clave) }}@if (celdaConError(f, c.clave)) { <span class="sr-only"> (celda con error)</span> }
                  </td>
                }
                <td class="c-errores">{{ erroresDeFila(f, $index) }}</td>
              </tr>
            }
            @if (!cargandoPrev() && !filasPrev().length) { <tr><td [attr.colspan]="columnas().length + 3" class="estado-tabla">No hay registros para previsualizar.</td></tr> }
          </tbody>
        </table>
      </div>
      <app-paginador etiqueta="Paginación de la previsualización" [total]="r.filasTotal" [pagina]="pagPrev()" [tamano]="tamPrev()" [tamanos]="[25, 50, 100]"
                     (paginaChange)="cargarPrev($event, tamPrev())" (tamanoChange)="cargarPrev(1, $event)" />

      <div class="fila-botones acciones-carga">
        <button type="button" class="btn btn-primario" id="btn-grabar" (click)="abrirConfirmacion()"
                [disabled]="r.filasConError > 0 || bloqueada() || confirmando()" [attr.aria-describedby]="(r.filasConError > 0 || bloqueada()) ? 'ayuda-grabar-c' : null">GRABAR</button>
        @if (bloqueada()) {
          <button type="button" class="btn btn-borde" id="btn-otra-carga" (click)="otraCarga()">NUEVA CARGA</button>
        } @else {
          <button type="button" class="btn btn-borde" id="btn-cancelar-carga" (click)="cancelar()" [disabled]="confirmando()">CANCELAR CARGA</button>
        }
        @if (r.filasConError > 0) {
          <button type="button" class="btn btn-borde" id="btn-informe-errores" (click)="descargarInforme(r.cargaId, r.codigoDocumento)">DESCARGAR INFORME DE ERRORES</button>
        }
      </div>
      @if (r.filasConError > 0 || bloqueada()) { <p class="ayuda-campo" id="ayuda-grabar-c">GRABAR está deshabilitado porque el archivo tiene errores: corríjalo y vuelva a cargarlo (se creará un documento nuevo).</p> }
    }

    <!-- ============ PANTALLA 4 · RESULTADO DE LA CARGA ============ -->
    @if (vista() === 'confirmada') {
      <h1 id="t-carga" tabindex="-1">Carga confirmada</h1>
      @if (confirmacion(); as c) {
        <app-mensajes tipo="ok" id="resultado-carga" [mensajes]="['Carga ' + codigoConfirmado() + ' confirmada: ' + n(c.insertadas) + ' filas insertadas, ' + n(c.actualizadas) + ' actualizadas y ' + n(c.rechazadas) + ' rechazadas.']" />
      }
      <div class="fila-botones">
        <button type="button" class="btn btn-primario" id="btn-ver-calificaciones" (click)="verCalificaciones(codigoConfirmado())">VER CALIFICACIONES DE ESTA CARGA</button>
        <button type="button" class="btn btn-borde" id="btn-nueva-carga" (click)="nuevaCarga()">NUEVA CARGA</button>
      </div>
    }

    <!-- ============ HISTORIAL DE DOCUMENTOS (pantallas 1 y 4) ============ -->
    @if (vista() !== 'analisis') {
      <section aria-labelledby="t-hist" class="historial">
        <h2 id="t-hist">{{ vista() === 'seleccion' ? 'Cargas recientes' : 'Historial de cargas' }}</h2>
        <div class="filtros filtros-hist">
          <div class="campo">
            <label for="h-estado">Filtrar por estado</label>
            <select id="h-estado" name="estadoHist" [ngModel]="filtroEstado()" (ngModelChange)="cambiarFiltroEstado($event)">
              <option value="">TODOS</option>
              @for (e of estados; track e) { <option [value]="e">{{ e }}</option> }
            </select>
          </div>
        </div>
        <p class="sr-only" role="status" aria-live="polite">{{ cargandoHist() ? 'Cargando historial…' : totalHist() + ' cargas en el historial.' }}</p>
        <div class="grilla grilla-corta" role="region" aria-labelledby="t-hist" tabindex="0">
          <table class="tabla" id="tabla-historial">
            <caption class="sr-only">Historial de documentos cargados, del más reciente al más antiguo</caption>
            <thead><tr>
              <th scope="col">ID de documento</th><th scope="col">Archivo</th><th scope="col">Tipo</th><th scope="col">Usuario</th><th scope="col">Fecha (UTC)</th>
              <th scope="col">Estado</th><th scope="col" class="num">Insertadas</th><th scope="col" class="num">Actualiz.</th><th scope="col">Huella</th><th scope="col">Acciones</th>
            </tr></thead>
            <tbody>
              @for (h of historial(); track h.id || $index) {
                <tr>
                  <th scope="row" class="mono">{{ h.codigoDocumento || '—' }}</th>
                  <td>{{ h.archivo }}</td>
                  <td>{{ tipoLegible(h.tipo) }}</td>
                  <td>{{ h.usuario }}</td>
                  <td>{{ fechaHist(h.fecha) }}</td>
                  <td><span class="estado-etiqueta" [class]="est(h.estado).clase"><span aria-hidden="true">{{ est(h.estado).icono }} </span>{{ est(h.estado).texto }}</span></td>
                  <td class="num">{{ h.insertadas ?? '' }}</td>
                  <td class="num">{{ h.actualizadas ?? '' }}</td>
                  <td class="mono"><span [title]="h.sha256">{{ abrev(h.sha256) }}</span></td>
                  <td>
                    <div class="acciones-fila">
                      @if (h.estado === 'CONFIRMADO' && h.codigoDocumento) { <button type="button" class="btn btn-borde btn-chico" (click)="verCalificaciones(h.codigoDocumento)" [attr.aria-label]="'Ver calificaciones de ' + h.codigoDocumento">VER CALIFICACIONES</button> }
                      @if ((h.estado === 'RECHAZADO' || h.estado === 'FALLIDO') && h.id) { <button type="button" class="btn btn-borde btn-chico" (click)="descargarInforme(h.id, h.codigoDocumento)" [attr.aria-label]="'Descargar informe de errores de ' + h.codigoDocumento">INFORME DE ERRORES</button> }
                    </div>
                  </td>
                </tr>
              }
              @if (!historial().length) { <tr><td colspan="10" class="estado-tabla">{{ cargandoHist() ? 'Cargando…' : (filtroEstado() ? 'No hay cargas con ese estado.' : 'Aún no hay cargas registradas.') }}</td></tr> }
            </tbody>
          </table>
        </div>
        <app-paginador etiqueta="Paginación del historial de cargas" [total]="totalHist()" [pagina]="pagHist()" [tamano]="tamHist()" [tamanos]="[10, 20, 50]"
                       (paginaChange)="cargarHistorial($event, tamHist())" (tamanoChange)="cargarHistorial(1, $event)" />
        <p class="ayuda-campo nota-permanencia">Cada documento conserva su ID para siempre, aunque la carga se cancele o se rechace. En el mantenedor, la columna «Documento» de cada calificación muestra el ID de la última carga que la creó o la actualizó.</p>
      </section>
    }

    <!-- ============ PANTALLA 3 · CONFIRMACIÓN ============ -->
    @if (mostrarConfirmacion() && resultado(); as r) {
      <app-modal [titulo]="'¿Confirmar la carga ' + (r.codigoDocumento || '') + '?'" (cerrar)="cerrarConfirmacion()">
        <div alertas><app-mensajes [mensajes]="errorConfirmar()" titulo="No se pudo grabar la carga" /></div>
        <p id="texto-confirmacion">{{ textoConfirmacion(r) }}</p>
        <p class="auditoria">Se registrará en la bitácora: usuario, IP, fecha UTC, ID de documento y huella SHA-256.</p>
        <div pie class="fila-botones">
          <button type="button" class="btn btn-primario" id="btn-confirmar" (click)="confirmar()" [disabled]="confirmando()">{{ confirmando() ? 'GRABANDO…' : 'CONFIRMAR' }}</button>
          <button type="button" class="btn btn-borde" id="btn-volver" autofocus (click)="cerrarConfirmacion()" [disabled]="confirmando()">VOLVER</button>
        </div>
      </app-modal>
    }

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
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;

  /** Se enlaza al parámetro ?tipo= de la URL (withComponentInputBinding). */
  @Input('tipo') set tipoEntrada(v: string | undefined) { if (v === 'MONTO' || v === 'FACTOR') this.tipo.set(v); }

  readonly estados = ESTADOS_CARGA;
  readonly maxErrores = MAX_ERRORES_VISIBLES;
  readonly vista = signal<Vista>('seleccion');
  readonly tipo = signal<TipoCarga>('FACTOR');
  readonly archivo = signal<File | null>(null);
  readonly analizando = signal(false);
  readonly confirmando = signal(false);
  readonly resultado = signal<CargaResultado | null>(null);
  readonly confirmacion = signal<ConfirmacionCarga | null>(null);
  readonly codigoConfirmado = signal('');
  readonly mostrarConfirmacion = signal(false);
  readonly errorConfirmar = signal<string[]>([]);
  readonly errores = signal<string[]>([]);
  readonly huellaVisible = signal(false);
  readonly copiado = signal(false);
  readonly filasPrev = signal<Record<string, unknown>[]>([]);
  readonly cargandoPrev = signal(false);
  readonly pagPrev = signal(1);
  readonly tamPrev = signal(50);
  readonly historial = signal<CargaHistorial[]>([]);
  readonly totalHist = signal(0);
  readonly pagHist = signal(1);
  readonly tamHist = signal(10);
  readonly cargandoHist = signal(false);
  readonly filtroEstado = signal('');
  readonly mostrarFormato = signal(false);
  readonly formato = signal<ColumnaFormato[]>([]);
  readonly reglas = signal<FormatoCarga | null>(null);
  readonly errorFormato = signal<string[]>([]);
  readonly resumenFormato = computed(() => {
    const r = this.reglas();
    if (!r) return 'Archivo CSV de texto.';
    const mb = r.maximoBytes ? `${Math.round(r.maximoBytes / 1048576)} MB` : '10 MB';
    return `Archivo CSV de texto (${r.codificacion ?? 'UTF-8'}), separado por «${r.delimitador ?? ';'}», decimales con «${r.decimal_ ?? '.'}». Máximo ${mb} y ${fmtEntero(r.maximoFilas ?? 5000)} filas.`;
  });

  /** Una carga ya rechazada por el servidor no se puede grabar, aunque el conteo de errores llegara en cero. */
  readonly bloqueada = computed(() => (this.resultado()?.estado ?? '').toUpperCase() === 'RECHAZADO');
  readonly erroresVisibles = computed<ErrorFila[]>(() => (this.resultado()?.errores ?? []).slice(0, MAX_ERRORES_VISIBLES));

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
        if (vistos.has(k) || FILA_CLAVES.includes(k) || OCULTAS.includes(k)) continue;
        const esLista30 = k === 'factores' || k === 'montos';
        // Las filas con error no traen factores ni montos: se espera a ver una fila válida para armar sus 30 columnas.
        if (esLista30 && !(Array.isArray(v) && v.length === 30)) continue;
        vistos.add(k);
        if (esLista30) {
          NOMBRES_FACTOR.forEach((nombre, i) => cols.push({ clave: `${k}#${i}`, titulo: k === 'montos' ? `Monto ${nombre.replace('Factor-', '')}` : nombre, num: true }));
        } else {
          cols.push({ clave: k, titulo: tituloDe(k), num: typeof v === 'number' || (typeof v === 'string' && /^-?\d+([.,]\d+)?$/.test(v) && k !== 'instrumento') });
        }
      }
    }
    return cols;
  });

  ngOnInit(): void { this.cargarHistorial(1, this.tamHist()); }

  n(v: number): string { return fmtEntero(v); }
  abrev(h: string): string { return abreviarHuella(h); }
  est(e: string) { return etiquetaEstado(e); }
  tiempo(ms: number): string { return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${ms} ms`; }
  fechaHist(f: string): string { return f ? fmtFechaHora(f) : ''; }
  tipoLegible(t: string): string { return /^FACTOR/i.test(t) ? 'Factor' : /^MONTO/i.test(t) ? 'Monto' : t; }
  tamanoLegible(b: number): string { return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} bytes`; }
  repetido(r: CargaResultado): string { return avisoContenidoRepetido(r.contenidoRepetidoDe); }
  aviso(r: CargaResultado): string { return avisoErrores(r.filasConError); }
  sinErrores(r: CargaResultado): string {
    const extra = r.filasAInsertar != null && r.filasAActualizar != null ? `: ${fmtEntero(r.filasAInsertar)} filas nuevas y ${fmtEntero(r.filasAActualizar)} por actualizar` : '';
    return `Sin errores${extra}. Revise la previsualización y presione GRABAR para continuar.`;
  }
  textoConfirmacion(r: CargaResultado): string {
    const base = `Se aplicarán ${fmtEntero(r.filasValidas)} filas en una sola transacción`;
    const det = r.filasAInsertar != null && r.filasAActualizar != null ? `: ${fmtEntero(r.filasAInsertar)} insertadas y ${fmtEntero(r.filasAActualizar)} actualizadas` : '';
    return `${base}${det}. Si algo falla, no se guarda nada.`;
  }

  cambiarTipo(t: TipoCarga): void { this.tipo.set(t); this.errores.set([]); }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    this.errores.set([]);
    if (!f) { this.archivo.set(null); return; }
    // Comprobación de comodidad: la validación real (extensión, contenido, tamaño y filas) es del servidor.
    if (!/\.csv$/i.test(f.name)) { this.archivo.set(null); input.value = ''; this.errores.set(['El archivo debe tener extensión .csv.']); return; }
    if (f.size > MAX_BYTES) { this.archivo.set(null); input.value = ''; this.errores.set([`El archivo pesa ${this.tamanoLegible(f.size)} y supera el máximo de 10 MB.`]); return; }
    if (f.size === 0) { this.archivo.set(null); input.value = ''; this.errores.set(['El archivo está vacío.']); return; }
    this.archivo.set(f);
  }

  limpiarSeleccion(): void {
    this.archivo.set(null); this.errores.set([]);
    if (this.fileInput) this.fileInput.nativeElement.value = '';
  }

  analizar(): void {
    const f = this.archivo();
    if (!f || this.analizando()) return;
    this.errores.set([]);
    this.analizando.set(true);
    this.api.subirCarga(f, this.tipo()).subscribe({
      next: (r) => {
        this.analizando.set(false);
        this.resultado.set(r);
        this.filasPrev.set(r.previsualizacion ?? []);
        this.pagPrev.set(1); this.huellaVisible.set(false); this.copiado.set(false);
        this.vista.set('analisis');
        const rechazada = r.filasConError > 0 || (r.estado ?? '').toUpperCase() === 'RECHAZADO';
        this.alertas.info(rechazada
          ? `Análisis terminado: ${r.filasConError} fila(s) con error. No se puede grabar con errores.`
          : `Análisis terminado en ${r.tiempoMs} ms: ${r.filasValidas} fila(s) válida(s), sin errores.`);
        this.enfocarTitulo();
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

  abrirConfirmacion(): void {
    const r = this.resultado();
    if (!r || r.filasConError > 0 || this.bloqueada() || this.confirmando()) return;
    this.errorConfirmar.set([]);
    this.mostrarConfirmacion.set(true);
  }
  cerrarConfirmacion(): void { if (!this.confirmando()) this.mostrarConfirmacion.set(false); }

  confirmar(): void {
    const r = this.resultado();
    if (!r || r.filasConError > 0 || this.bloqueada() || this.confirmando()) return;
    this.confirmando.set(true); this.errorConfirmar.set([]);
    this.api.confirmarCarga(r.cargaId).subscribe({
      next: (c: ConfirmacionCarga) => {
        this.confirmando.set(false);
        this.mostrarConfirmacion.set(false);
        this.confirmacion.set(c);
        this.codigoConfirmado.set(c.codigoDocumento || r.codigoDocumento || '');
        this.alertas.ok(`La carga ${this.codigoConfirmado()} se grabó correctamente.`);
        this.vista.set('confirmada');
        this.resultado.set(null); this.filasPrev.set([]);
        this.limpiarSeleccion();
        this.cargarHistorial(1, this.tamHist());
        this.enfocarTitulo();
      },
      error: (e: unknown) => {
        this.confirmando.set(false);
        this.errorConfirmar.set(this.textos(e));
        this.cargarHistorial(this.pagHist(), this.tamHist());
      },
    });
  }

  cancelar(): void {
    const r = this.resultado();
    if (!r || this.confirmando()) return;
    const volver = (): void => { this.resultado.set(null); this.filasPrev.set([]); this.limpiarSeleccion(); this.vista.set('seleccion'); this.cargarHistorial(1, this.tamHist()); this.enfocarTitulo(); };
    this.api.cancelarCarga(r.cargaId).subscribe({
      next: () => { this.alertas.info(`La carga ${r.codigoDocumento ?? ''} se canceló: no se grabó ningún dato. Su ID queda en el historial.`); volver(); },
      error: (e: unknown) => {
        // Una carga ya rechazada no tiene tabla de paso que descartar: se vuelve a la selección sin tratarlo como falla.
        if (this.bloqueada() || r.filasConError > 0) { this.alertas.info(`El documento ${r.codigoDocumento ?? ''} quedó en el historial. Corrija el archivo y cárguelo de nuevo.`); volver(); }
        else this.errores.set(this.textos(e));
      },
    });
  }

  /** Documento RECHAZADO: ya quedó registrado (no se cancela); se vuelve a la selección para cargar el archivo corregido. */
  otraCarga(): void {
    this.resultado.set(null); this.filasPrev.set([]); this.limpiarSeleccion(); this.errores.set([]);
    this.vista.set('seleccion'); this.cargarHistorial(1, this.tamHist()); this.enfocarTitulo();
  }

  registroRechazado(r: CargaResultado): string {
    const u = this.auth.usuario()?.username ?? '';
    return `El documento ${r.codigoDocumento} quedó registrado como RECHAZADO a nombre de ${u}, con fecha y hora, archivo, huella y sus ${fmtEntero(r.filasConError)} filas con error. ` +
      'Se conserva en «Cargas recientes» y en la bitácora, con su informe de errores; no se grabó ningún dato. Corrija el archivo y vuelva a cargarlo: se creará un documento nuevo.';
  }

  nuevaCarga(): void {
    this.confirmacion.set(null); this.errores.set([]); this.vista.set('seleccion'); this.enfocarTitulo();
  }

  verCalificaciones(codigo: string): void {
    if (!codigo) return;
    void this.router.navigate(['/calificaciones'], { queryParams: { documento: codigo } });
  }

  copiarId(codigo: string): void {
    const ok = (): void => { this.copiado.set(true); setTimeout(() => this.copiado.set(false), 4000); };
    const respaldo = (): void => {
      const t = document.createElement('textarea');
      t.value = codigo; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { if (document.execCommand('copy')) ok(); } finally { t.remove(); }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(codigo).then(ok, respaldo); else respaldo();
  }

  descargarInforme(id: number | string, codigo?: string): void {
    this.api.informeErrores(id).subscribe({
      next: (b) => this.guardarArchivo(b, `informe_errores_${codigo || id}.csv`),
      error: (e: unknown) => this.errores.set(this.textos(e)),
    });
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
      next: (b) => this.guardarArchivo(b, `plantilla_carga_${this.tipo() === 'MONTO' ? 'monto' : 'factor'}.csv`),
      error: (e: unknown) => this.errores.set(this.textos(e)),
    });
  }

  cambiarFiltroEstado(e: string): void { this.filtroEstado.set(e); this.cargarHistorial(1, this.tamHist()); }

  cargarHistorial(pagina: number, tamano: number): void {
    this.pagHist.set(pagina); this.tamHist.set(tamano);
    this.cargandoHist.set(true);
    this.api.cargas(this.filtroEstado(), pagina, tamano).subscribe({
      next: (p) => { this.historial.set(p.items); this.totalHist.set(p.total); this.cargandoHist.set(false); },
      error: () => { this.historial.set([]); this.totalHist.set(0); this.cargandoHist.set(false); },
    });
  }

  private guardarArchivo(b: Blob, nombre: string): void {
    const url = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private enfocarTitulo(): void { setTimeout(() => document.getElementById('t-carga')?.focus()); }

  private textos(e: unknown): string[] {
    const r = leerErrores(e);
    return [...r.generales, ...Object.values(r.campos).flat()];
  }

  // ---- previsualización
  nroFila(f: Record<string, unknown>, i: number): number {
    for (const k of FILA_CLAVES) { const v = f[k]; if (typeof v === 'number') return v; if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v); }
    return (this.pagPrev() - 1) * this.tamPrev() + i + 1;
  }
  erroresDeFila(f: Record<string, unknown>, i: number): string {
    const delApi = this.mapaErrores().get(this.nroFila(f, i))?.mensajes;
    if (delApi?.length) return delApi.join(' · ');
    for (const k of ['errores', 'mensajes', 'error']) {
      const v = f[k];
      if (Array.isArray(v) && v.length) return v.map(String).join(' · ');
      if (typeof v === 'string' && v) return v;
    }
    return '';
  }
  filaConError(f: Record<string, unknown>, i: number): boolean { return this.erroresDeFila(f, i) !== ''; }
  /** Posición en el archivo (0 = ejercicio … 8 = casillero 8) de la columna mostrada; -1 si no corresponde al tipo de carga. */
  private indiceOriginal(clave: string): number {
    if (clave in POS_ORIGINAL) return POS_ORIGINAL[clave]!;
    const m = /^(factores|montos)#(\d+)$/.exec(clave);
    if (!m) return -1;
    const delArchivo = this.tipo() === 'MONTO' ? 'montos' : 'factores';
    return m[1] === delArchivo ? 8 + Number(m[2]) : -1;
  }
  /** Campo del informe de errores (ejercicio, factor_08, monto_12…) al que corresponde una columna. */
  private campoDe(clave: string): string {
    if (clave in CAMPO_DE_CLAVE) return CAMPO_DE_CLAVE[clave]!;
    const m = /^(factores|montos)#(\d+)$/.exec(clave);
    return m ? `${m[1] === 'montos' ? 'monto' : 'factor'}_${String(8 + Number(m[2])).padStart(2, '0')}` : '';
  }
  celdaConError(f: Record<string, unknown>, clave: string): boolean {
    const campos = f['camposError'];
    if (!Array.isArray(campos) || !campos.length) return false;
    const campo = this.campoDe(clave);
    if (!campo) return false;
    for (const c of campos as string[]) {
      if (c === campo) return true;
      if (c === 'llave de negocio' && LLAVE.includes(clave)) return true;
      const rango = /^(factor|monto)_(\d+)\.\.(?:factor|monto)_(\d+)$/.exec(c);
      if (rango && campo.startsWith(rango[1]! + '_')) { const n = Number(campo.slice(-2)); if (n >= Number(rango[2]) && n <= Number(rango[3])) return true; }
    }
    return false;
  }
  mensajeCelda(f: Record<string, unknown>, clave: string): string {
    const campo = this.campoDe(clave);
    const errs = (f['errores'] as string[] | undefined) ?? [];
    const propios = errs.filter((e) => e.startsWith(campo + ':'));
    return (propios.length ? propios : errs).join(' · ');
  }
  celda(f: Record<string, unknown>, clave: string): string {
    // Fila con error: se muestran las celdas tal como venían en el archivo (así se ve exactamente qué celda falló).
    const orig = f['original'];
    if (Array.isArray(orig)) { const i = this.indiceOriginal(clave); return i >= 0 ? String(orig[i] ?? '') : ''; }
    const m = /^(factores|montos)#(\d+)$/.exec(clave);
    if (m) { const arr = f[m[1]!]; const v = Array.isArray(arr) ? arr[Number(m[2])] : ''; return fmtDec(v as string, m[1] === 'montos' ? 2 : 8); }
    return valorTexto(f[clave], clave);
  }
}

const FILA_CLAVES = ['fila', 'filaNro', 'nroFila', 'numeroFila', 'numFila'];
const POS_ORIGINAL: Record<string, number> = { ejercicio: 0, mercado: 1, instrumento: 2, fecha: 3, secuencia: 4, dividendo: 5, tipoSociedad: 6, valorHistorico: 7 };
const CAMPO_DE_CLAVE: Record<string, string> = { ejercicio: 'ejercicio', mercado: 'mercado', instrumento: 'instrumento', fecha: 'fecha', secuencia: 'secuencia', dividendo: 'numero_dividendo', tipoSociedad: 'tipo_sociedad', valorHistorico: 'valor_historico' };
const LLAVE = ['ejercicio', 'mercado', 'instrumento', 'fecha', 'secuencia'];
const TITULOS: Record<string, string> = { tipoSociedad: 'Tipo soc.', valorHistorico: 'Valor histórico', dividendo: 'Dividendo' };
const OCULTAS = ['errores', 'estado', 'mensajes', 'error', 'valida', 'esValida', 'valido', 'original', 'camposError'];

function tituloDe(k: string): string {
  if (TITULOS[k]) return TITULOS[k]!;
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
