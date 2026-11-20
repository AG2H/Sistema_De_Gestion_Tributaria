import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild } from '@angular/core';

/**
 * Diálogo modal accesible basado en <dialog>.showModal():
 * - el navegador atrapa el foco dentro del diálogo y deja inerte el resto de la página,
 * - Esc lo cierra (evento `cerrar`),
 * - al cerrarlo, el foco vuelve al elemento que lo abrió.
 * El contenido va en tres ranuras: cuerpo (por defecto), [pie] y mensajes [alertas].
 */
@Component({
  selector: 'app-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="modal" [class.modal-ancho]="ancho" [class.modal-carga]="variante === 'carga'" [attr.aria-labelledby]="idTitulo"
            (cancel)="onCancel($event)" (click)="clicFondo($event)">
      <div class="modal-caja">
        <header class="modal-cab">
          <h2 [id]="idTitulo" class="modal-titulo">{{ titulo }}</h2>
          <button type="button" class="icono-cerrar" (click)="cerrar.emit()" aria-label="Cerrar ventana">×</button>
        </header>
        <div class="modal-alertas"><ng-content select="[alertas]"></ng-content></div>
        <div class="modal-cuerpo"><ng-content></ng-content></div>
        <footer class="modal-pie"><ng-content select="[pie]"></ng-content></footer>
      </div>
    </dialog>
  `,
})
export class ModalComponent implements AfterViewInit, OnDestroy {
  private static contador = 0;
  @Input({ required: true }) titulo = '';
  @Input() ancho = false;
  @Input() variante: 'normal' | 'carga' = 'normal';
  @Output() cerrar = new EventEmitter<void>();
  @ViewChild('dlg', { static: true }) dlg!: ElementRef<HTMLDialogElement>;
  readonly idTitulo = `modal-titulo-${++ModalComponent.contador}`;

  private origen: HTMLElement | null = null;

  ngAfterViewInit(): void {
    const d = this.dlg.nativeElement;
    this.origen = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!d.open) d.showModal();
  }

  ngOnDestroy(): void {
    const d = this.dlg.nativeElement;
    if (d.open) d.close();
    // Devuelve el foco al control que abrió el diálogo (si sigue en la página).
    const o = this.origen;
    if (o) setTimeout(() => { if (o.isConnected) o.focus(); });
  }

  onCancel(ev: Event): void {
    // Esc: dejamos que el componente padre decida (ev.preventDefault evita el cierre automático del navegador).
    ev.preventDefault();
    this.cerrar.emit();
  }

  clicFondo(ev: MouseEvent): void {
    // Clic fuera de la caja (sobre el ::backdrop) no cierra: evita perder datos por accidente.
    ev.stopPropagation();
  }
}
