import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { fmtEntero } from '../core/format';

@Component({
  selector: 'app-paginador',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="paginador" [attr.aria-label]="etiqueta">
      <div class="paginador-botones">
        <button type="button" class="btn-pag" (click)="ir(1)" [disabled]="pagina <= 1" aria-label="Primera página">⏮</button>
        <button type="button" class="btn-pag" (click)="ir(pagina - 1)" [disabled]="pagina <= 1" aria-label="Página anterior">◀</button>
        @for (p of paginas(); track p) {
          <button type="button" class="btn-pag" [class.activa]="p === pagina" (click)="ir(p)"
                  [attr.aria-current]="p === pagina ? 'page' : null" [attr.aria-label]="'Página ' + p">{{ p }}</button>
        }
        <button type="button" class="btn-pag" (click)="ir(pagina + 1)" [disabled]="pagina >= totalPaginas()" aria-label="Página siguiente">▶</button>
        <button type="button" class="btn-pag" (click)="ir(totalPaginas())" [disabled]="pagina >= totalPaginas()" aria-label="Última página">⏭</button>
      </div>
      <label class="paginador-tamano">Filas por página
        <select [value]="tamano" (change)="cambiarTamano($any($event.target).value)">
          @for (t of tamanos; track t) { <option [value]="t" [selected]="t === tamano">{{ t }}</option> }
        </select>
      </label>
      <p class="paginador-resumen" aria-live="polite">{{ resumen() }}</p>
    </nav>
  `,
})
export class PaginadorComponent {
  @Input() etiqueta = 'Paginación';
  @Input() tamanos: number[] = [25, 50, 100, 200];
  private readonly _total = signal(0);
  private readonly _pagina = signal(1);
  private readonly _tamano = signal(50);
  @Input() set total(v: number) { this._total.set(v); }
  get total(): number { return this._total(); }
  @Input() set pagina(v: number) { this._pagina.set(v); }
  get pagina(): number { return this._pagina(); }
  @Input() set tamano(v: number) { this._tamano.set(v); }
  get tamano(): number { return this._tamano(); }
  @Output() paginaChange = new EventEmitter<number>();
  @Output() tamanoChange = new EventEmitter<number>();

  readonly totalPaginas = computed(() => Math.max(1, Math.ceil(this._total() / this._tamano())));
  readonly paginas = computed(() => {
    const t = this.totalPaginas(), p = this._pagina();
    const ini = Math.max(1, Math.min(p - 2, t - 4));
    const fin = Math.min(t, ini + 4);
    return Array.from({ length: fin - ini + 1 }, (_, i) => ini + i);
  });
  readonly resumen = computed(() => {
    const total = this._total();
    if (total === 0) return 'No hay registros.';
    const ini = (this._pagina() - 1) * this._tamano() + 1;
    const fin = Math.min(total, this._pagina() * this._tamano());
    return `Elementos mostrados ${fmtEntero(ini)} - ${fmtEntero(fin)} de ${fmtEntero(total)}`;
  });

  ir(p: number): void {
    const n = Math.min(Math.max(1, p), this.totalPaginas());
    if (n !== this._pagina()) this.paginaChange.emit(n);
  }
  cambiarTamano(v: string): void { this.tamanoChange.emit(Number(v)); }
}
