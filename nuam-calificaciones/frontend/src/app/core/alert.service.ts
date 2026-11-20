import { Injectable, signal } from '@angular/core';

export interface Aviso { id: number; tipo: 'error' | 'ok' | 'info'; texto: string; }

/** Mensajes globales anunciados a lectores de pantalla (región aria-live del layout). */
@Injectable({ providedIn: 'root' })
export class AlertService {
  private n = 0;
  readonly avisos = signal<Aviso[]>([]);

  error(texto: string): void { this.agregar('error', texto); }
  ok(texto: string): void { this.agregar('ok', texto, 8000); }
  info(texto: string): void { this.agregar('info', texto, 8000); }

  cerrar(id: number): void { this.avisos.update((a) => a.filter((x) => x.id !== id)); }
  limpiar(): void { this.avisos.set([]); }

  private agregar(tipo: Aviso['tipo'], texto: string, autoMs = 0): void {
    const id = ++this.n;
    this.avisos.update((a) => [...a.filter((x) => x.texto !== texto), { id, tipo, texto }].slice(-4));
    if (autoMs) setTimeout(() => this.cerrar(id), autoMs);
  }
}
