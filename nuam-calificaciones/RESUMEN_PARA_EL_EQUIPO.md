# Resumen para el equipo — Sistema de calificaciones tributarias (caso NUAM)

*Estado al 1 de diciembre de 2026 · Proyecto Integrado TIHV43 · INACAP · datos 100 % sintéticos.*

Este documento resume qué quedó construido, cómo levantarlo, cómo probarlo y qué falta. La guía paso a paso para probar está en
[`docs/GUIA_DE_PRUEBAS_EQUIPO.md`](docs/GUIA_DE_PRUEBAS_EQUIPO.md).

## 1. Qué es

Mantenedor web de **calificaciones tributarias** para una corredora de bolsa: consulta, ingresa y modifica calificaciones, **calcula los factores 8 al 37** a partir de los montos, valida la regla de la suma, y permite **cargas masivas por CSV** en dos fases (primero se analiza, después se graba). Todo queda en una **bitácora de solo inserción**.
Pila: Angular 17 (nginx) + API .NET 8 + PostgreSQL 16, todo en Docker.

## 2. Estado actual

| Parte | Estado |
|---|---|
| Login con roles (analista tributario, analista de operaciones, supervisor, auditor, administrador) | ✅ funciona; el segundo factor (MFA/TOTP) está implementado pero **apagado por defecto** en la demo |
| Mantenedor: filtros (mercado, origen, ejercicio, documento), grilla con factores 8–37, paginación | ✅ |
| Ingreso por montos o por factores, botón **CALCULAR** (factores a 8 decimales, suma 8–19 ≤ 1), modificar y eliminar | ✅ |
| Prevalencia local: ajuste de la corredora sobre el dato de Bolsa (supervisor, con justificación); Bolsa nunca se modifica | ✅ |
| **Carga masiva en 4 pantallas** (selección → análisis con errores por fila → confirmación → historial), VER FORMATO, plantilla, informe de errores CSV | ✅ |
| **ID de documento** `DOC-AAAA-NNNNNN` por cada carga: único, inmutable, ligado a cada calificación y a la bitácora; columna «Documento» y filtro | ✅ nuevo |
| Estados del documento: PREVISUALIZADO, CONFIRMADO, CANCELADO, RECHAZADO, FALLIDO; aviso «mismo contenido que DOC-…» | ✅ nuevo |
| Bitácora de solo inserción (auditor), con filtro por documento; administración de usuarios | ✅ |
| Seguridad: validación en el servidor, consultas parametrizadas, límites (10 MB, 5.000 filas), rechazo de celdas con fórmula, permisos por rol, límite de intentos de login | ✅ |
| Docker: arranque con un clic (`INICIAR.bat` / `./nuam.sh`) | ✅ |
| **HTTPS** con TLS 1.3 y HSTS en https://localhost:8443 (certificado autofirmado de demostración) | ✅ nuevo |
| **Seguridad por filas (RLS)** de PostgreSQL con la política del Informe 2: cada sesión solo ve Bolsa y su corredora, también con SQL directo | ✅ nuevo |
| **Respaldo y restauración** de la base (`./nuam.sh respaldar` / `restaurar`), probada: vuelve al punto exacto, con el contador de IDs | ✅ nuevo |
| Integración continua (GitHub Actions: xUnit, build del frontend, sistema completo con pruebas de humo) | 🟡 escrita; falta ver la primera ejecución en GitHub |

## 3. Cómo levantarlo (Windows)

1. Instalar y abrir **Docker Desktop**.
2. `git clone -b sistema-docker https://github.com/AG2H/Sistema_De_Gestion_Tributaria.git`
3. Entrar a `Sistema_De_Gestion_Tributaria/nuam-calificaciones` y hacer **doble clic en `INICIAR.bat`**
   (la primera vez tarda 5 a 15 minutos). Abre http://localhost:8088. En Mac/Linux: `./nuam.sh`.
4. Para empezar con datos limpios: `REINICIAR-LIMPIO.bat` (o `./nuam.sh limpio`).

**Usuarios** (contraseña de todos: `Demo#2026`): `analista.tributario`, `analista.operaciones`, `supervisor`, `auditor`, `admin`.

## 4. Cómo probarlo

- Sigan [`docs/GUIA_DE_PRUEBAS_EQUIPO.md`](docs/GUIA_DE_PRUEBAS_EQUIPO.md): casos por rol, con pasos, resultado esperado y una columna para anotar ✔/✖.
- Archivos CSV listos para cargar: [`datos_demo/`](datos_demo/) (8 archivos del sistema) y [`datos_demo/equipo/`](datos_demo/equipo/) (uno **correcto** y uno **con 9 errores**, para mostrar la ventana de previsualización).
- Si algo falla, anoten el caso, los pasos, el usuario, qué esperaban y qué pasó, y adjunten una captura (formato al final de la guía).

## 5. Resultados medidos (1 de diciembre de 2026, equipo de desarrollo, un cliente)

| Prueba | Resultado |
|---|---|
| Pruebas de código (xUnit) | 82 de 82 |
| Humo y seguridad (`scripts/smoke_test.py`) | 185 de 185 |
| Pruebas de punta a punta en navegador (`frontend/e2e`) | 68 de 68, con 33 capturas en `docs/capturas/` |
| Análisis de 5.000 filas (meta del equipo ≤ 2,5 s) | mediana ≈ 70 ms (por factor) y ≈ 88 ms (por monto) |
| Búsqueda paginada con ≈ 10.400 registros (meta ≤ 1,5 s, p95) | ≈ 42 ms |
| 100 cargas simultáneas | 100 códigos de documento distintos |

Son mediciones **locales** (un equipo, un cliente); no prueban disponibilidad ni carga de producción.

## 6. Qué falta (ver `docs/PLAN_DE_CIERRE.md`)

**En el sistema**
- Ensayar el **MFA** con una app de autenticación (está implementado y probado; se activa con `MFA_OBLIGATORIO=true`, ver README).
- Confirmar que la **integración continua** (GitHub Actions, archivo `.github/workflows/ci.yml`) queda en verde en el repositorio.
- Ensayar la demostración completa dos veces (hay un guion de 11 minutos en el plan).

**En los informes**
- Completar los **resultados observados** de PF-01, PS-01 y los casos del Informe 3, y las evidencias EV-01 a EV-11, con los resultados reales.
- Corregir las redacciones que el sistema no puede cumplir tal como están escritas (por ejemplo, cifrado en reposo, 99,5 % de disponibilidad, almacenamiento privado del CSV, OIDC).
- Pruebas con usuarios (cada integrante hace un rol y anota tiempos y errores).

**Límites declarados:** el cifrado en reposo se plantea con cifrado de volumen o equivalente (PostgreSQL 16 no trae cifrado nativo); la disponibilidad del 99,5 % no se puede demostrar en una demo local; el certificado HTTPS es autofirmado (de demostración); el MFA está apagado por defecto.

## 7. Documentos del repositorio

| Documento | Para qué sirve |
|---|---|
| [`README.md`](README.md) | Cómo levantar el sistema y las cuentas demo |
| [`docs/GUIA_DE_PRUEBAS_EQUIPO.md`](docs/GUIA_DE_PRUEBAS_EQUIPO.md) | Casos de prueba para el equipo |
| [`docs/AUDITORIA_PROMESAS.md`](docs/AUDITORIA_PROMESAS.md) | Promesas de los informes frente a lo que hace el sistema |
| [`docs/PLAN_DE_CIERRE.md`](docs/PLAN_DE_CIERRE.md) | Brechas priorizadas, guion de demostración y lista de verificación |
| [`docs/RESULTADOS_PRUEBAS.md`](docs/RESULTADOS_PRUEBAS.md) | Resultados reales de las pruebas |
| [`docs/API.md`](docs/API.md) · [`docs/DECISIONES_DISENO.md`](docs/DECISIONES_DISENO.md) | Contrato del API y decisiones de diseño |
| [`docs/capturas/`](docs/capturas/) | Capturas de pantalla de las pruebas de punta a punta |
