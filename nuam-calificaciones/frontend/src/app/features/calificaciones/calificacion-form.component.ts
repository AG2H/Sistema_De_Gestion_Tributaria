import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AlertService } from '../../core/alert.service';
import { leerErrores } from '../../core/http';
import { CalculoResponse, Calificacion, CalificacionRequest, Catalogos } from '../../core/models';
import { NOMBRES_FACTOR, esDecimalValido, fmtDec, fmtFecha, normalizarDecimal, rellenar30 } from '../../core/format';
import { ModalComponent } from '../../shared/modal.component';
import { MensajesComponent } from '../../shared/mensajes.component';

interface Cab { mercado: string; ejercicio: number; instrumento: string; fechaPago: string; descripcion: string; secuenciaEvento: string; valorHistorico: string; factorActualizacion: string; acogidoIsfut: boolean; }

const MSG_SECUENCIA = 'Error: Secuencia de evento debe ser superior a 10.000';

/** Diálogo de INGRESO (HDU-02/03) y de MODIFICACIÓN (HDU-02/05) de una calificación. */
@Component({
  selector: 'app-calificacion-form',
  standalone: true,
  imports: [FormsModule, ModalComponent, MensajesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-modal [titulo]="esModificar ? 'Modificar Calificación Tributaria' : 'Ingresar Calificación'" [ancho]="true" (cerrar)="pedirCerrar()">
      <div alertas>
        @if (confirmandoSalida()) {
          <div class="caja-mensaje caja-info" role="alertdialog" aria-labelledby="t-descartar">
            <span class="icono-msg" aria-hidden="true">ℹ</span>
            <div>
              <strong id="t-descartar">¿Descartar los cambios?</strong>
              <p>Hay datos ingresados que se perderán.</p>
              <div class="fila-botones">
                <button type="button" class="btn btn-borde btn-chico" (click)="confirmandoSalida.set(false)">SEGUIR EDITANDO</button>
                <button type="button" class="btn btn-primario btn-chico" (click)="cerrar.emit()">DESCARTAR</button>
              </div>
            </div>
          </div>
        }
        <app-mensajes [mensajes]="generales()" titulo="Revisa los datos ingresados" />
      </div>

      @if (esModificar && esBolsa) {
        <app-mensajes tipo="info" [mensajes]="['Esta fila proviene de Bolsa y no se modifica. Al grabar se crea un ajuste local (origen CORREDOR) y la acción queda registrada en la bitácora. Requiere autorización del supervisor y una justificación.']" />
      }

      <fieldset class="grupo">
        <legend>Datos de la calificación</legend>
        <div class="rejilla-cab">
          <div class="campo" [class.campo-error]="err('mercado')">
            <label for="f-mercado">Mercado <span class="obligatorio">*</span></label>
            @if (esModificar) { <input id="f-mercado" class="solo-lectura" [value]="cab().mercado" readonly aria-readonly="true" /> }
            @else {
              <select id="f-mercado" [ngModel]="cab().mercado" (ngModelChange)="setCab('mercado', $event)" [attr.aria-invalid]="err('mercado') ? 'true' : null" [attr.aria-describedby]="err('mercado') ? 'e-mercado' : null" aria-required="true">
                <option value="">Seleccione…</option>
                @for (m of catalogos.mercados; track m.codigo) { <option [value]="m.codigo">{{ m.codigo }} · {{ m.nombre }}</option> }
              </select>
            }
            @if (err('mercado')) { <p class="error-campo" id="e-mercado"><span aria-hidden="true">⚠ </span>{{ err('mercado') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('ejercicio')">
            <label for="f-ejercicio">Año (ejercicio) <span class="obligatorio">*</span></label>
            @if (esModificar) { <input id="f-ejercicio" class="solo-lectura" [value]="cab().ejercicio" readonly aria-readonly="true" /> }
            @else {
              <select id="f-ejercicio" [ngModel]="cab().ejercicio" (ngModelChange)="setCab('ejercicio', +$event)" [attr.aria-invalid]="err('ejercicio') ? 'true' : null" [attr.aria-describedby]="err('ejercicio') ? 'e-ejercicio' : null" aria-required="true">
                @for (e of ejercicios(); track e) { <option [ngValue]="e">{{ e }}</option> }
              </select>
            }
            @if (err('ejercicio')) { <p class="error-campo" id="e-ejercicio"><span aria-hidden="true">⚠ </span>{{ err('ejercicio') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('instrumento')">
            <label for="f-instrumento">Instrumento <span class="obligatorio">*</span></label>
            <input id="f-instrumento" type="text" maxlength="30" [class.solo-lectura]="esModificar" [readOnly]="esModificar" [attr.aria-readonly]="esModificar ? 'true' : null"
                   [ngModel]="cab().instrumento" (ngModelChange)="setCab('instrumento', $event)" [ngModelOptions]="{standalone: true}"
                   [attr.aria-invalid]="err('instrumento') ? 'true' : null" [attr.aria-describedby]="err('instrumento') ? 'e-instrumento' : null" aria-required="true" autocomplete="off" />
            @if (err('instrumento')) { <p class="error-campo" id="e-instrumento"><span aria-hidden="true">⚠ </span>{{ err('instrumento') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('descripcion')">
            <label for="f-descripcion">Descripción <span class="obligatorio">*</span></label>
            <input id="f-descripcion" type="text" maxlength="200" [class.solo-lectura]="esModificar" [readOnly]="esModificar" [attr.aria-readonly]="esModificar ? 'true' : null"
                   [ngModel]="cab().descripcion" (ngModelChange)="setCab('descripcion', $event)" [ngModelOptions]="{standalone: true}"
                   [attr.aria-invalid]="err('descripcion') ? 'true' : null" [attr.aria-describedby]="err('descripcion') ? 'e-descripcion' : null" aria-required="true" autocomplete="off" />
            @if (err('descripcion')) { <p class="error-campo" id="e-descripcion"><span aria-hidden="true">⚠ </span>{{ err('descripcion') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('fechaPago')">
            <label for="f-fecha">Fecha de pago <span class="obligatorio">*</span></label>
            @if (esModificar) { <input id="f-fecha" class="solo-lectura" [value]="fechaTexto()" readonly aria-readonly="true" /> }
            @else {
              <input id="f-fecha" type="date" [ngModel]="cab().fechaPago" (ngModelChange)="setCab('fechaPago', $event)" [ngModelOptions]="{standalone: true}"
                     [attr.aria-invalid]="err('fechaPago') ? 'true' : null" [attr.aria-describedby]="err('fechaPago') ? 'e-fecha' : null" aria-required="true" />
            }
            @if (err('fechaPago')) { <p class="error-campo" id="e-fecha"><span aria-hidden="true">⚠ </span>{{ err('fechaPago') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('secuenciaEvento')">
            <label for="f-secuencia">Secuencia del evento <span class="obligatorio">*</span></label>
            <input id="f-secuencia" type="text" inputmode="numeric" maxlength="12" [class.solo-lectura]="esModificar" [readOnly]="esModificar" [attr.aria-readonly]="esModificar ? 'true' : null"
                   [ngModel]="cab().secuenciaEvento" (ngModelChange)="setCab('secuenciaEvento', $event)" [ngModelOptions]="{standalone: true}"
                   [attr.aria-invalid]="err('secuenciaEvento') ? 'true' : null" [attr.aria-describedby]="'a-secuencia' + (err('secuenciaEvento') ? ' e-secuencia' : '')" aria-required="true" autocomplete="off" />
            <p class="ayuda-campo" id="a-secuencia">Debe ser superior a 10.000.</p>
            @if (err('secuenciaEvento')) { <p class="error-campo" id="e-secuencia"><span aria-hidden="true">⚠ </span>{{ err('secuenciaEvento') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('valorHistorico')">
            <label for="f-valor">Valor histórico</label>
            <input id="f-valor" type="text" inputmode="decimal" maxlength="20" [class.solo-lectura]="esModificar" [readOnly]="esModificar" [attr.aria-readonly]="esModificar ? 'true' : null"
                   [ngModel]="cab().valorHistorico" (ngModelChange)="setCab('valorHistorico', $event)" [ngModelOptions]="{standalone: true}"
                   [attr.aria-invalid]="err('valorHistorico') ? 'true' : null" [attr.aria-describedby]="err('valorHistorico') ? 'e-valor' : null" autocomplete="off" />
            @if (err('valorHistorico')) { <p class="error-campo" id="e-valor"><span aria-hidden="true">⚠ </span>{{ err('valorHistorico') }}</p> }
          </div>
          <div class="campo" [class.campo-error]="err('factorActualizacion')">
            <label for="f-factact">Factor de actualización</label>
            <input id="f-factact" type="text" inputmode="decimal" maxlength="20" [class.solo-lectura]="esModificar" [readOnly]="esModificar" [attr.aria-readonly]="esModificar ? 'true' : null"
                   [ngModel]="cab().factorActualizacion" (ngModelChange)="setCab('factorActualizacion', $event)" [ngModelOptions]="{standalone: true}"
                   [attr.aria-invalid]="err('factorActualizacion') ? 'true' : null" [attr.aria-describedby]="err('factorActualizacion') ? 'e-factact' : null" autocomplete="off" />
            @if (err('factorActualizacion')) { <p class="error-campo" id="e-factact"><span aria-hidden="true">⚠ </span>{{ err('factorActualizacion') }}</p> }
          </div>
          <div class="campo campo-check">
            <input id="f-isfut" type="checkbox" [disabled]="esModificar" [ngModel]="cab().acogidoIsfut" (ngModelChange)="setCab('acogidoIsfut', $event)" [ngModelOptions]="{standalone: true}" />
            <label for="f-isfut">Acogido a ISFUT</label>
          </div>
        </div>
      </fieldset>

      @if (esModificar && esBolsa) {
        <div class="campo" [class.campo-error]="err('justificacion')">
          <label for="f-just">Justificación de la sobreescritura <span class="obligatorio">* (mínimo 10 caracteres)</span></label>
          <textarea id="f-just" rows="3" maxlength="500" [ngModel]="justificacion()" (ngModelChange)="justificacion.set($event); limpiar('justificacion')" [ngModelOptions]="{standalone: true}"
                    [attr.aria-invalid]="err('justificacion') ? 'true' : null" [attr.aria-describedby]="err('justificacion') ? 'e-just' : null" aria-required="true"></textarea>
          @if (err('justificacion')) { <p class="error-campo" id="e-just"><span aria-hidden="true">⚠ </span>{{ err('justificacion') }}</p> }
        </div>
      }

      @if (!esModificar) {
        <fieldset class="grupo">
          <legend>Modo de ingreso</legend>
          <div class="fila-radios">
            <label class="radio"><input type="radio" name="modo" value="MONTOS" [ngModel]="modo()" (ngModelChange)="cambiarModo($event)" [ngModelOptions]="{standalone: true}" /> Ingreso por Montos</label>
            <label class="radio"><input type="radio" name="modo" value="FACTORES" [ngModel]="modo()" (ngModelChange)="cambiarModo($event)" [ngModelOptions]="{standalone: true}" /> Ingreso por Factores</label>
          </div>
        </fieldset>
      }

      <fieldset class="grupo">
        <legend>{{ etiquetaValores() }}</legend>
        <p class="ayuda-campo">Usa coma o punto como separador decimal. Los campos vacíos se envían como 0.</p>
        <div class="rejilla-valores">
          @for (n of nombres; track n; let i = $index) {
            <div class="campo campo-chico" [class.campo-error]="errIdx(i)">
              <label [for]="'v' + i">{{ (modo() === 'MONTOS' && !esModificar ? 'Monto ' : '') + n }}</label>
              <input [id]="'v' + i" type="text" inputmode="decimal" maxlength="20" autocomplete="off"
                     [ngModel]="valores()[i]" (ngModelChange)="setValor(i, $event)" [ngModelOptions]="{standalone: true}"
                     [attr.aria-invalid]="errIdx(i) ? 'true' : null" [attr.aria-describedby]="errIdx(i) ? 'ev' + i : null" />
              @if (errIdx(i)) { <p class="error-campo" [id]="'ev' + i"><span aria-hidden="true">⚠ </span>{{ errIdx(i) }}</p> }
            </div>
          }
        </div>
      </fieldset>

      @if (calculo(); as c) {
        <section class="resultado-calculo" aria-labelledby="t-calculo" [class.calculo-invalido]="!c.valido">
          <h3 id="t-calculo">Resultado del cálculo</h3>
          <p class="suma" role="status">
            @if (c.valido) { <span aria-hidden="true">✔ </span><strong>Válido.</strong> } @else { <span aria-hidden="true">✖ </span><strong>No válido.</strong> }
            Suma de factores 8 al 19: <strong class="num">{{ fmt8(c.sumaFactores8a19) }}</strong> (no puede superar 1.00000000)
          </p>
          @for (m of c.mensajes; track $index) { <p class="error-campo"><span aria-hidden="true">⚠ </span>{{ m }}</p> }
          <div class="rejilla-factores" role="table" aria-label="Factores calculados">
            @for (f of c.factores; track $index) {
              <div class="celda-factor" role="row"><span class="celda-nombre" role="rowheader">{{ nombres[$index] }}</span><span class="num" role="cell">{{ fmt8(f) }}</span></div>
            }
          </div>
        </section>
      }

      <div pie class="fila-botones fila-botones-fin">
        <button type="button" class="btn btn-borde" (click)="pedirCerrar()">CANCELAR</button>
        @if (!esModificar && modo() === 'MONTOS') {
          <button type="button" class="btn btn-secundario" (click)="calcular()" [attr.aria-disabled]="ocupado() ? 'true' : null">{{ calculando() ? 'CALCULANDO…' : 'CALCULAR' }}</button>
        }
        <button type="button" class="btn btn-primario" (click)="grabar()" [disabled]="!puedeGrabar()" [attr.aria-disabled]="ocupado() ? 'true' : null"
                [attr.aria-describedby]="!puedeGrabar() ? 'ayuda-grabar' : null">{{ guardando() ? 'GRABANDO…' : 'GRABAR' }}</button>
        @if (!puedeGrabar() && !esModificar) { <p class="ayuda-campo ayuda-grabar" id="ayuda-grabar">Presiona CALCULAR: GRABAR se habilita cuando el cálculo es válido.</p> }
      </div>
    </app-modal>
  `,
})
export class CalificacionFormComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly alertas = inject(AlertService);

  @Input({ required: true }) catalogos!: Catalogos;
  @Input() calificacion: Calificacion | null = null;
  @Output() guardado = new EventEmitter<Calificacion>();
  @Output() cerrar = new EventEmitter<void>();

  readonly nombres = NOMBRES_FACTOR;
  readonly modo = signal<'MONTOS' | 'FACTORES'>('MONTOS');
  readonly cab = signal<Cab>({ mercado: '', ejercicio: 0, instrumento: '', fechaPago: '', descripcion: '', secuenciaEvento: '', valorHistorico: '', factorActualizacion: '', acogidoIsfut: false });
  readonly valores = signal<string[]>(rellenar30(null));
  readonly justificacion = signal('');
  readonly calculo = signal<CalculoResponse | null>(null);
  private readonly calculoVigente = signal(false);
  readonly calculando = signal(false);
  readonly guardando = signal(false);
  readonly ocupado = computed(() => this.calculando() || this.guardando());
  readonly confirmandoSalida = signal(false);
  private readonly sucio = signal(false);

  private readonly errCampos = signal<Record<string, string[]>>({});
  readonly generales = signal<string[]>([]);
  /** Solo los ejercicios abiertos admiten altas (los cerrados no admiten cambios). */
  readonly ejercicios = computed(() => {
    const cerrados = this.catalogos?.ejerciciosCerrados ?? [];
    const abiertos = (this.catalogos?.ejercicios ?? []).filter((e) => !cerrados.includes(e));
    return abiertos.length ? abiertos : [this.catalogos?.ejercicioVigente ?? new Date().getFullYear()];
  });

  get esModificar(): boolean { return this.calificacion !== null; }
  get esBolsa(): boolean { return this.calificacion?.origen === 'BOLSA'; }

  readonly etiquetaValores = computed(() => (this.esModificar ? 'Factores (Factor-08 a Factor-37)' : this.modo() === 'MONTOS' ? 'Montos (uno por factor, Factor-08 a Factor-37)' : 'Factores (Factor-08 a Factor-37)'));
  readonly puedeGrabar = computed(() => {
    if (this.esModificar) return true;
    if (this.modo() === 'FACTORES') return true;
    return this.calculoVigente() && !!this.calculo()?.valido;
  });

  ngOnInit(): void {
    const c = this.calificacion;
    if (c) {
      this.cab.set({ mercado: c.mercado, ejercicio: c.ejercicio, instrumento: c.instrumento, fechaPago: c.fechaPago, descripcion: c.descripcion, secuenciaEvento: String(c.secuenciaEvento), valorHistorico: fmtDec(c.valorHistorico, 2), factorActualizacion: String(c.factorActualizacion ?? ''), acogidoIsfut: c.acogidoIsfut });
      this.valores.set(rellenar30(c.factores).map((x) => fmtDec(x, 8)));
      this.modo.set('FACTORES');
    } else {
      this.cab.update((x) => ({ ...x, ejercicio: this.ejercicios()[0] ?? new Date().getFullYear(), factorActualizacion: '0', valorHistorico: '0' }));
    }
  }

  fechaTexto(): string { return fmtFecha(this.cab().fechaPago); }
  fmt8(v: string): string { return fmtDec(v, 8); }

  setCab<K extends keyof Cab>(k: K, v: Cab[K]): void {
    this.cab.update((x) => ({ ...x, [k]: v }));
    this.sucio.set(true);
    this.limpiar(String(k));
  }
  setValor(i: number, v: string): void {
    this.valores.update((a) => a.map((x, j) => (j === i ? v : x)));
    this.sucio.set(true);
    this.calculoVigente.set(false);
    this.limpiar(`#${i}`);
  }
  cambiarModo(m: 'MONTOS' | 'FACTORES'): void {
    this.modo.set(m);
    this.valores.set(rellenar30(null));
    this.calculo.set(null);
    this.calculoVigente.set(false);
    this.errCampos.set({});
    this.generales.set([]);
  }

  err(campo: string): string { return (this.errCampos()[campo] ?? [])[0] ?? ''; }
  errIdx(i: number): string { return (this.errCampos()[`#${i}`] ?? [])[0] ?? ''; }
  limpiar(campo: string): void {
    if (this.errCampos()[campo]) this.errCampos.update((e) => { const { [campo]: _omit, ...resto } = e; return resto; });
  }

  pedirCerrar(): void {
    if (this.sucio() && !this.confirmandoSalida()) { this.confirmandoSalida.set(true); return; }
    this.cerrar.emit();
  }

  // ---- validación local (comodidad; la validación real es del servidor)
  private validarCabecera(): Record<string, string[]> {
    const e: Record<string, string[]> = {};
    const c = this.cab();
    if (!this.esModificar) {
      if (!c.mercado) e['mercado'] = ['Selecciona un mercado.'];
      if (!c.instrumento.trim()) e['instrumento'] = ['Ingresa el instrumento.'];
      if (!c.descripcion.trim()) e['descripcion'] = ['Ingresa la descripción.'];
      if (!c.fechaPago) e['fechaPago'] = ['Selecciona la fecha de pago.'];
      const sec = c.secuenciaEvento.trim().replace(/\./g, '');
      if (!/^\d+$/.test(sec)) e['secuenciaEvento'] = ['Ingresa la secuencia como número entero. ' + MSG_SECUENCIA];
      else if (BigInt(sec) <= 10000n) e['secuenciaEvento'] = [MSG_SECUENCIA];
      if (c.valorHistorico.trim() && !esDecimalValido(c.valorHistorico, 8)) e['valorHistorico'] = ['Ingresa un número válido (solo dígitos y coma o punto decimal).'];
      if (c.factorActualizacion.trim() && !esDecimalValido(c.factorActualizacion, 8)) e['factorActualizacion'] = ['Ingresa un número válido (solo dígitos y coma o punto decimal).'];
    }
    return e;
  }
  private validarValores(): Record<string, string[]> {
    const e: Record<string, string[]> = {};
    const dec = this.modo() === 'MONTOS' && !this.esModificar ? 2 : 8;
    this.valores().forEach((v, i) => {
      if (v.trim() && !esDecimalValido(v, dec)) {
        e[`#${i}`] = [dec === 2 ? 'Número inválido: solo dígitos y hasta 2 decimales.' : 'Número inválido: solo dígitos y hasta 8 decimales.'];
      }
    });
    return e;
  }
  private valoresEnviar(): string[] { return this.valores().map((v) => (normalizarDecimal(v) === '' ? '0' : normalizarDecimal(v))); }

  private mostrarErrores(e: Record<string, string[]>, generales: string[] = []): void {
    this.errCampos.set(e);
    // Resumen de errores al inicio del diálogo (role="alert"): lo anuncian los lectores de pantalla y evita buscar campo por campo.
    const resumen = Object.entries(e).map(([k, v]) => (k.startsWith('#') ? `${this.nombres[Number(k.slice(1))]}: ` : '') + (v[0] ?? ''));
    this.generales.set([...generales, ...resumen]);
    const primero = Object.keys(e)[0];
    setTimeout(() => {
      const id = !primero ? null : primero.startsWith('#') ? `v${primero.slice(1)}` : ({ mercado: 'f-mercado', ejercicio: 'f-ejercicio', instrumento: 'f-instrumento', descripcion: 'f-descripcion', fechaPago: 'f-fecha', secuenciaEvento: 'f-secuencia', valorHistorico: 'f-valor', factorActualizacion: 'f-factact', justificacion: 'f-just' } as Record<string, string>)[primero];
      (id ? document.getElementById(id) : document.querySelector<HTMLElement>('app-calificacion-form [role="alert"]'))?.focus();
    });
  }

  /** Reparte los errores del servidor entre campos de cabecera, campos numéricos y mensajes generales. */
  private erroresServidor(e: unknown): void {
    const r = leerErrores(e);
    const campos: Record<string, string[]> = {};
    const gen = [...r.generales];
    for (const [k, v] of Object.entries(r.campos)) {
      const m = /^(montos|factores)(?:\[|\.)?(\d+)\]?$/i.exec(k);
      if (m) (campos[`#${m[2]}`] ??= []).push(...v);
      else if (['mercado', 'ejercicio', 'instrumento', 'descripcion', 'fechaPago', 'secuenciaEvento', 'valorHistorico', 'factorActualizacion', 'justificacion'].includes(k)) (campos[k] ??= []).push(...v);
      else gen.push(...v);
    }
    this.mostrarErrores(campos, gen);
  }

  calcular(): void {
    if (this.ocupado()) return;
    const e = { ...this.validarCabecera(), ...this.validarValores() };
    if (Object.keys(e).length) { this.mostrarErrores(e); this.calculo.set(null); return; }
    this.errCampos.set({}); this.generales.set([]);
    this.calculando.set(true);
    this.api.calcular(this.valoresEnviar()).subscribe({
      next: (r) => {
        this.calculando.set(false);
        this.calculo.set(r);
        this.calculoVigente.set(true);
        if (!r.valido) this.generales.set(r.mensajes.length ? r.mensajes : ['Error: La suma de factores 8 al 19 no puede superar 1.00000000']);
        setTimeout(() => document.getElementById('t-calculo')?.scrollIntoView({ block: 'nearest' }));
      },
      error: (er: unknown) => { this.calculando.set(false); this.erroresServidor(er); },
    });
  }

  grabar(): void {
    if (this.ocupado()) return;
    const e = { ...this.validarCabecera(), ...this.validarValores() };
    if (this.esModificar && this.esBolsa && this.justificacion().trim().length < 10) e['justificacion'] = ['La justificación debe tener al menos 10 caracteres.'];
    if (Object.keys(e).length) { this.mostrarErrores(e); return; }
    this.errCampos.set({}); this.generales.set([]);
    const c = this.cab();
    const base: CalificacionRequest = {
      modo: this.esModificar ? 'FACTORES' : this.modo(),
      ejercicio: c.ejercicio, mercado: c.mercado, instrumento: c.instrumento.trim(), fechaPago: c.fechaPago, descripcion: c.descripcion.trim(),
      secuenciaEvento: Number(c.secuenciaEvento.replace(/\./g, '')),
      valorHistorico: normalizarDecimal(c.valorHistorico) || '0',
      factorActualizacion: normalizarDecimal(c.factorActualizacion) || '0',
      acogidoIsfut: c.acogidoIsfut,
    };
    const req: CalificacionRequest = this.esModificar || this.modo() === 'FACTORES'
      ? { ...base, factores: this.valoresEnviar() }
      : { ...base, montos: this.valoresEnviar() };
    if (this.esModificar && this.esBolsa) req.justificacion = this.justificacion().trim();
    this.guardando.set(true);
    const obs = this.esModificar ? this.api.actualizar(this.calificacion!.id, req) : this.api.crear(req);
    obs.subscribe({
      next: (r) => {
        this.guardando.set(false);
        this.alertas.ok(this.esModificar
          ? (this.esBolsa ? 'Se creó el ajuste local (origen CORREDOR). La fila de Bolsa no se modificó.' : 'La calificación se modificó correctamente.')
          : 'La calificación se grabó correctamente.');
        this.guardado.emit(r);
      },
      error: (er: unknown) => { this.guardando.set(false); this.erroresServidor(er); },
    });
  }
}
