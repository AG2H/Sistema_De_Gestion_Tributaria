import { Component, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: `<router-outlet />`,
})
export class AppComponent {
  constructor() {
    // Accesibilidad: tras cada navegación, el foco pasa al encabezado principal de la página nueva.
    const router = inject(Router);
    router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      setTimeout(() => {
        const h1 = document.querySelector<HTMLElement>('main h1, h1');
        if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: false }); }
      }, 50);
    });
  }
}
