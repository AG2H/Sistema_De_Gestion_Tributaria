import { Routes } from '@angular/router';
import { authGuard, rolGuard, sinSesionGuard } from './core/guards';

export const routes: Routes = [
  { path: 'login', canActivate: [sinSesionGuard], title: 'Iniciar sesión · Calificaciones Tributarias', loadComponent: () => import('./features/login/login.component').then((m) => m.LoginComponent) },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./features/shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'calificaciones' },
      { path: 'calificaciones', canActivate: [rolGuard], data: { roles: ['ANALISTA_TRIBUTARIO', 'ANALISTA_OPERACIONES', 'SUPERVISOR', 'AUDITOR'] }, title: 'Calificaciones Tributarias', loadComponent: () => import('./features/calificaciones/calificaciones.component').then((m) => m.CalificacionesComponent) },
      { path: 'cargas', canActivate: [rolGuard], data: { roles: ['ANALISTA_OPERACIONES', 'SUPERVISOR'] }, title: 'Carga masiva de calificaciones', loadComponent: () => import('./features/cargas/cargas.component').then((m) => m.CargasComponent) },
      { path: 'bitacora', canActivate: [rolGuard], data: { roles: ['AUDITOR'] }, title: 'Bitácora de auditoría', loadComponent: () => import('./features/bitacora/bitacora.component').then((m) => m.BitacoraComponent) },
      { path: 'usuarios', canActivate: [rolGuard], data: { roles: ['ADMIN'] }, title: 'Administración de usuarios', loadComponent: () => import('./features/usuarios/usuarios.component').then((m) => m.UsuariosComponent) },
      { path: 'seguridad', title: 'Seguridad de la cuenta', loadComponent: () => import('./features/seguridad/seguridad.component').then((m) => m.SeguridadComponent) },
      { path: '403', title: 'Acceso denegado', loadComponent: () => import('./features/errores/errores.component').then((m) => m.Error403Component) },
    ],
  },
  { path: '**', title: 'Página no encontrada', loadComponent: () => import('./features/errores/errores.component').then((m) => m.Error404Component) },
];
