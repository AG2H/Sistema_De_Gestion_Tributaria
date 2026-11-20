import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { rutaInicial } from '../../core/permisos';

@Component({
  selector: 'app-error-403',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="pagina-estado">
      <h1>Acceso denegado (403)</h1>
      <p>Tu rol no tiene permiso para ver esta pantalla. Si crees que es un error, pide a un administrador que revise tu rol.</p>
      <a class="btn btn-primario" [routerLink]="inicio">VOLVER AL INICIO</a>
    </section>
  `,
})
export class Error403Component {
  inicio = rutaInicial(inject(AuthService).rol());
}

@Component({
  selector: 'app-error-404',
  standalone: true,
  imports: [RouterLink],
  template: `
    <main class="pagina-estado pagina-completa">
      <h1>Página no encontrada (404)</h1>
      <p>La dirección que buscas no existe o fue movida.</p>
      <a class="btn btn-primario" routerLink="/">IR AL INICIO</a>
    </main>
  `,
})
export class Error404Component {}
