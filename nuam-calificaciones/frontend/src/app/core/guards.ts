import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { Rol } from './models';
import { rutaInicial } from './permisos';

export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.autenticado() ? true : inject(Router).createUrlTree(['/login']);
};

/** Permite el acceso solo a los roles indicados en `data.roles`; el resto va a /403. */
export const rolGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.autenticado()) return router.createUrlTree(['/login']);
  if (auth.mfaPendiente()) return router.createUrlTree(['/seguridad']);
  const roles = (route.data['roles'] ?? []) as Rol[];
  return roles.includes(auth.rol() as Rol) ? true : router.createUrlTree(['/403']);
};

/** Si ya hay sesión, /login redirige a la pantalla inicial del rol. */
export const sinSesionGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.autenticado() ? inject(Router).createUrlTree([rutaInicial(auth.rol())]) : true;
};
