import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/** Lista de mensajes de error o aviso; role="alert" para que los lectores de pantalla la anuncien. */
@Component({
  selector: 'app-mensajes',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (mensajes.length) {
      <div class="caja-mensaje" [class.caja-ok]="tipo === 'ok'" [class.caja-info]="tipo === 'info'" [attr.role]="tipo === 'error' ? 'alert' : 'status'">
        <span class="icono-msg" aria-hidden="true">{{ tipo === 'error' ? '⚠' : tipo === 'ok' ? '✔' : 'ℹ' }}</span>
        <div>
          @if (titulo) { <strong>{{ titulo }}</strong> }
          @if (mensajes.length === 1) { <p>{{ mensajes[0] }}</p> }
          @else { <ul>@for (m of mensajes; track $index) { <li>{{ m }}</li> }</ul> }
        </div>
      </div>
    }
  `,
})
export class MensajesComponent {
  @Input() mensajes: string[] = [];
  @Input() tipo: 'error' | 'ok' | 'info' = 'error';
  @Input() titulo = '';
}
