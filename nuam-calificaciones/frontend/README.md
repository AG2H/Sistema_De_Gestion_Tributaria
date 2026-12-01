# Frontend — Calificaciones Tributarias (caso NUAM)

Aplicación web (Angular 17, componentes standalone, TypeScript estricto) del Sistema de Gestión Tributaria para Corredora de Bolsa. Es la capa de **presentación**: no calcula ni valida reglas tributarias por su cuenta; el API es la única fuente de verdad. Proyecto académico (Proyecto Integrado TIHV43, INACAP) con **datos sintéticos**.

## Cómo construirlo y ejecutarlo

Desde la raíz del proyecto (`nuam-calificaciones/`):

```bash
docker compose build web          # compila la SPA (ejecuta antes las pruebas de lógica) y la empaqueta en nginx
docker compose up -d --no-deps web   # solo el frontend; http://localhost:8088
docker compose up -d --build         # todo el sistema: base de datos + API + frontend
```

- El contenedor `web` sirve la SPA y reenvía `/api/` y `/health` al contenedor `api` (`http://api:8080`). El navegador solo habla con `localhost:8088`.
- `nginx.conf` incluye cabeceras de seguridad (CSP restrictiva, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`), compresión, caché larga para archivos con hash, `client_max_body_size 11m` y resolución DNS en tiempo de petición (el contenedor arranca aunque el API aún no esté arriba y responde 502 hasta entonces). Los procesos corren sin privilegios de administrador (`nginx-unprivileged`).
- HSTS/TLS 1.3 no se configuran aquí (el contenedor sirve HTTP en `localhost`); en un despliegue real los termina el proxy de entrada.

### Usuarios de demostración
Contraseña común: `Demo#2026` (variable `DEMO_PASSWORD` del API).

| Usuario | Rol | Qué ve |
|---|---|---|
| `analista.tributario` | Analista Tributario | Mantenedor; INGRESAR, MODIFICAR, ELIMINAR (filas locales) |
| `analista.operaciones` | Analista de Operaciones | Mantenedor (consulta) y carga masiva |
| `supervisor` | Jefe de Operaciones | Mantenedor; modificar/eliminar; sobreescribir Bolsa con justificación; carga masiva |
| `auditor` | Oficial de Cumplimiento | Mantenedor en solo lectura y bitácora |
| `admin` | Administrador TI | Solo usuarios |
| `analista.b`, `supervisor.b` | Corredora B | Misma funcionalidad; no ven los datos de la corredora A |

## Estructura

```
frontend/
├── Dockerfile · nginx.conf · .dockerignore
├── package.json · package-lock.json · angular.json · tsconfig*.json
├── scripts/test-logic.mjs        pruebas de lógica pura (formato, permisos, ID de documento, estados); corren al construir la imagen
├── e2e/run.mjs                   pruebas de extremo a extremo con Chrome (puppeteer-core) contra el sistema real
└── src/
    ├── index.html · main.ts · styles.css   estilos globales (paleta de los mockups de NUAM)
    └── app/
        ├── app.routes.ts · app.config.ts · app.component.ts
        ├── core/        modelos del contrato, permisos por rol, formato, ID de documento y estados de carga (cargas-util.ts),
        │                sesión (JWT), interceptor HTTP, guards, avisos
        ├── shared/      modal accesible (<dialog>), paginador, lista de mensajes
        └── features/    login · shell (menú y avisos) · calificaciones (mantenedor + ingreso/modificación) ·
                         cargas · bitacora · usuarios · seguridad (segundo factor) · errores (403/404)
```

Mapa de pantallas (Informe 2, §4.4): `/login` → `/calificaciones` (mantenedor; INGRESAR, MODIFICAR, ELIMINAR, CARGA X FACTOR/X MONTO) → `/cargas` (flujo de 4 pantallas con ID de documento, ver abajo) · `/calificaciones?documento=DOC-AAAA-NNNNNN` (calificaciones de una carga) · `/bitacora` · `/usuarios` · `/seguridad` · `/403` · `/404`. Los textos y botones (BUSCAR, LIMPIAR, INGRESAR, CALCULAR, GRABAR, CANCELAR, VER FORMATO…) siguen los mockups de NUAM.

## Decisiones de diseño

- **Cálculo y reglas en el servidor.** Los factores y montos viajan como *texto* (`"0.12345678"`); el navegador solo los muestra con 8 o 2 decimales (operaciones sobre texto, nunca `float`). CALCULAR llama al API; GRABAR solo se habilita si el cálculo es válido (suma de factores 8 al 19 ≤ 1). Las comprobaciones locales (campos obligatorios, secuencia > 10.000, números bien formados, extensión y tamaño del archivo) son solo comodidad: la validación real es del servidor, que siempre revalida.
- **Permisos.** `core/permisos.ts` decide qué se muestra según el rol y refleja la matriz del Informe 2 tal como la aplica el API. Es solo presentación: cualquier 403 del servidor se muestra con un mensaje claro y los *guards* de ruta llevan a `/403`.
- **Sesión.** JWT solo en `sessionStorage` (se borra al cerrar la pestaña), enviado en `Authorization`; nunca en la URL. Se cierra la sesión al vencer el token o ante un 401. Segundo factor TOTP: pantalla de login con código, y `/seguridad` para habilitarlo (clave y enlace `otpauth`, sin QR). Si el API exige MFA y la cuenta no lo tiene, solo permite llegar a `/seguridad`.
- **Errores.** Mensajes en español de Chile, sin culpar al usuario; errores RFC 7807 (`errors{campo:[…]}`) se asocian al campo y se resumen arriba (`role="alert"`). El login muestra un único mensaje para usuario o contraseña incorrectos (no revela si la cuenta existe). El 429 (límite de frecuencia) tiene mensaje propio.
- **Carga masiva en dos fases con ID de documento** (RNF-10; Informe 2, §4.5 figuras 19 a 22 y §5.8). Un solo componente (`features/cargas`) maneja las cuatro pantallas:
  1. *Selección* (fig. 19): tipo de carga, archivo, VER FORMATO / DESCARGAR PLANTILLA, reglas siempre visibles (.csv UTF-8, 10 MB, 5.000 filas, DD-MM-AAAA, todo o nada), ANALIZAR ARCHIVO y «Cargas recientes».
  2. *Resultado del análisis* (fig. 20): tarjetas con **ID de documento** (`DOC-AAAA-NNNNNN`, destacado y con COPIAR ID), archivo, huella SHA-256 (abreviada; completa al pulsarla), filas totales/válidas/con error y tiempo; aviso «mismo contenido que DOC-…» si el API informa `contenidoRepetidoDe`; aviso de errores («no se puede grabar con errores»); tabla de errores por fila; previsualización paginada con estado ✔ OK / ✖ Error y los mensajes de cada fila; GRABAR (deshabilitado con errores o si el documento quedó RECHAZADO, con su explicación asociada por `aria-describedby`), CANCELAR CARGA y DESCARGAR INFORME DE ERRORES (CSV del API).
  3. *Confirmación* (fig. 21): diálogo modal «¿Confirmar la carga DOC-…?», una sola transacción, qué queda en la bitácora; el **foco inicial está en VOLVER**; Esc o VOLVER devuelven el foco a GRABAR.
  4. *Resultado e historial* (fig. 22): «Carga DOC-… confirmada: N filas insertadas, M actualizadas y K rechazadas», VER CALIFICACIONES DE ESTA CARGA (abre el mantenedor con `?documento=`), NUEVA CARGA e historial con filtro por estado (PREVISUALIZADO, CONFIRMADO, CANCELADO, RECHAZADO, FALLIDO), huella abreviada y acciones por fila.
  El ID nunca se calcula en el navegador: lo asigna el API. El estado de un documento se muestra siempre con texto e ícono.
- **Trazabilidad por documento.** El mantenedor tiene la columna «Documento» (ID de la última carga que creó o actualizó la fila) y el filtro «ID de documento»; la bitácora tiene la columna «Documento» y el mismo filtro.
- **Sin librerías de componentes.** Tabla nativa con `<caption>`, `scope`, columnas fijas (selección, ejercicio, instrumento, origen), desplazamiento horizontal y paginación del servidor; así el bundle inicial pesa ≈ 280 kB (79 kB comprimido).

## Accesibilidad (RNF-07, obligatorio)

- Recorrido completo por teclado; enlace «Saltar al contenido principal»; foco visible de 3 px; tras cada navegación el foco pasa al `<h1>` de la página nueva.
- Todos los campos tienen `<label>` asociado, indican lo obligatorio con texto (`*`, «obligatorio»), y los errores se asocian con `aria-describedby`/`aria-invalid`.
- Diálogos con `<dialog>.showModal()`: el resto de la página queda inerte, Esc cierra (con confirmación si hay cambios sin guardar) y el foco vuelve al botón que abrió el diálogo.
- Estados que no dependen solo del color: el origen es una etiqueta de texto (BOLSA / CORREDOR); las filas con error llevan icono ⚠ y la palabra «CON ERROR»; el resultado del cálculo dice «Válido» o «No válido».
- Regiones `aria-live`/`role="alert"` para avisos y resultados; tablas con título y encabezados; contraste de texto ≥ 4,5:1 según la paleta usada.
- Los botones ocupados usan `aria-disabled` (no `disabled`) para no perder el foco del teclado mientras el servidor responde.
- *Pendiente*: no se ha pasado un lector de pantalla real (NVDA/VoiceOver) ni una auditoría automática de contraste (axe/Lighthouse); lo anterior se verificó por inspección y con las pruebas E2E de teclado.

## Pruebas

1. **Lógica pura** (`npm run test:logic`, se ejecuta al construir la imagen): formato de decimales y fechas, normalización de números, claves de error, la matriz de permisos por rol, formato del ID de documento, huella abreviada, etiquetas de estado, normalización del historial y aviso de contenido repetido.
2. **E2E contra el sistema real** (`e2e/run.mjs`): 67 comprobaciones con capturas `EV-01` a `EV-33` en `docs/capturas/` y el informe `docs/capturas/RESULTADOS_E2E.md` (lo que realmente pasó en la última ejecución). Cubre el flujo de carga masiva completo: ID asignado y copiado, huella, archivo con errores (RECHAZADO, GRABAR bloqueado, informe de errores descargado), confirmación con foco en VOLVER, historial con filtro por estado, ver calificaciones por documento, columna y filtro «Documento» en el mantenedor y la bitácora, mismo contenido, cancelación y recorrido solo con teclado. Cómo ejecutarlas está en el encabezado del script; necesitan Chrome y `puppeteer-core` instalado **fuera** del proyecto.

## Límites conocidos / pendiente

- No hay pruebas unitarias de componentes (Karma/Jest); la cobertura de interfaz es la E2E.
- Los ajustes de `ejercicios cerrados` solo se reflejan deshabilitando acciones; el motivo exacto lo informa el API.
- La vista «Consulta histórica» del Informe 2 se resuelve con el filtro de ejercicio del mantenedor (no hay una pantalla aparte).
- La previsualización de la carga muestra las primeras filas devueltas por el API y se pagina con `GET /api/cargas/{id}/previsualizacion`.
- La ventana de confirmación solo detalla «N insertadas y M actualizadas» si el API las informa en el análisis (`filasAInsertar` / `filasAActualizar`, opcionales); hoy el API no las entrega y el texto muestra solo el total de filas.
- Una carga con errores queda RECHAZADA en el servidor: CANCELAR CARGA responde 409 y la pantalla vuelve a la selección sin tratarlo como falla (el documento queda en el historial con su informe de errores).
- No se probó en Safari ni Firefox; la verificación automática usó Chrome.
