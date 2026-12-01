import { Injectable, signal } from '@angular/core';
import { FiltroCalificaciones } from '../../core/models';

/** Mantiene los filtros del mantenedor al navegar entre pantallas (solo en memoria). */
@Injectable({ providedIn: 'root' })
export class FiltrosService {
  readonly filtro = signal<FiltroCalificaciones>({ mercado: '', origen: '', ejercicio: '', documento: '', pagina: 1, tamano: 50 });
}
