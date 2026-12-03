# Resultados E2E del frontend (2026-12-03T12:49:22.640Z)

Sistema real en http://127.0.0.1:8088. Ejecución 03870. **68 de 68 comprobaciones pasaron.**

| ID | Comprobación | Resultado | Detalle |
|---|---|---|---|
| E2E-01 | Login con contraseña incorrecta muestra un mensaje genérico (sin revelar si el usuario existe) | PASÓ | ⚠Usuario o contraseña incorrectos. |
| E2E-02 | Analista tributario inicia sesión y ve el mantenedor con la grilla | PASÓ | Elementos mostrados 1 - 50 de 408 |
| E2E-03 | BUSCAR con Mercado=AC, Origen=BOLSA, Ejercicio=2025 devuelve solo filas de Bolsa | PASÓ | 50 filas; orígenes: BOLSA |
| E2E-04 | LIMPIAR restablece los filtros a la vista genérica | PASÓ |  |
| E2E-05 | Secuencia ≤ 10.000 muestra «Error: Secuencia de evento debe ser superior a 10.000» | PASÓ |  |
| E2E-06 | CALCULAR (montos 500.000/300.000/200.000) devuelve factores válidos con suma 8–19 y habilita GRABAR | PASÓ | Suma de factores 8 al 19: 1.00000000 (no puede superar 1.00000000) |
| E2E-07 | GRABAR crea la calificación local y cierra el diálogo con aviso de éxito | PASÓ |  |
| E2E-08 | La fila creada existe en el API con origen CORREDOR y factores 0.50/0.30/0.20 | PASÓ | id 426 |
| E2E-09 | Factores 0,7 + 0,6 (suma > 1) son rechazados con «La suma de factores 8 al 19 no puede superar 1.00000000» | PASÓ |  |
| E2E-10 | MODIFICAR sobre una fila local (CORREDOR) graba el cambio | PASÓ |  |
| E2E-11 | ELIMINAR (con confirmación informada) borra la fila local | PASÓ |  |
| E2E-12 | El analista no puede modificar una fila de Bolsa: MODIFICAR deshabilitado con explicación | PASÓ |  |
| E2E-13 | Con solo la tecla Tab se llega al botón INGRESAR desde el inicio de la página | PASÓ | 11 pulsaciones de Tab |
| E2E-14 | Al abrir el diálogo el foco entra en él y 70 pulsaciones de Tab nunca llevan el foco a la página de fondo (inerte) | PASÓ | foco inicial dentro: true; 69/70 pulsaciones con foco dentro del diálogo |
| E2E-15 | Esc pide confirmar si hay cambios; al descartar, el foco vuelve al botón INGRESAR | PASÓ | foco en: «INGRESAR» |
| E2E-16 | Supervisor ve el mantenedor y NO ve INGRESAR (solo el analista tributario ingresa); sí ve CARGA X FACTOR/X MONTO | PASÓ |  |
| E2E-17 | Modificar una fila de Bolsa sin justificación es rechazado (mínimo 10 caracteres) | PASÓ |  |
| E2E-18 | Con justificación se crea el ajuste local (CORREDOR); la fila de Bolsa queda intacta y la vista efectiva muestra el ajuste | PASÓ | ajuste id 427 |
| E2E-19 | Supervisor elimina el ajuste local (limpieza) y la fila de Bolsa sigue existiendo | PASÓ |  |
| E2E-20 | Supervisor no puede abrir la bitácora (solo el auditor): se muestra «Acceso denegado (403)» | PASÓ |  |
| E2E-21 | El API también responde 403 a la bitácora del supervisor (la restricción no es solo visual) | PASÓ | HTTP 403 |
| E2E-22 | Pantalla 1 (Fig. 19): título, tipo de carga, reglas siempre visibles (.csv UTF-8, 10 MB, 5.000 filas, DD-MM-AAAA, todo o nada) y «Cargas recientes»; ANALIZAR deshabilitado sin archivo | PASÓ |  |
| E2E-23 | VER FORMATO abre una ventana con delimitador, límites y la especificación de columnas; Esc la cierra | PASÓ |  |
| E2E-24 | Al cerrar la ventana de formato, el foco vuelve al botón VER FORMATO | PASÓ |  |
| E2E-25 | Elegir un archivo habilita ANALIZAR; al analizar aparece la pantalla «Resultado del análisis» con el ID de documento destacado (DOC-AAAA-NNNNNN) | PASÓ | ID asignado: DOC-2026-000007 |
| E2E-26 | Archivo con 5 filas inválidas: resumen (totales, válidas, con error, tiempo), aviso «no se puede grabar con errores» y GRABAR deshabilitado con su explicación | PASÓ | 5 filas con error |
| E2E-27 | La previsualización marca cada fila con ✔ OK o ✖ Error (texto e ícono) y explica el problema (fecha, «=cmd», secuencia, mercado, monto) | PASÓ | 1 ✖ Error 2025 AC E2E03870-10 31-02-2025 (celda con error) 38700010 A  / 2 ✖ Error 2025 AC =cmd/calc (celda con error) 15-12-2025 38700011 A 10 / 3 ✖ Error 2025 AC E2E03870-12 15-12-2025 5000 (celda con error) A 1000 / 4 ✖ Error 2025 XX (celda con error) E2E03870-13 15-12-2025 38700013 A  / 5 ✖ Error 2025 AC E2E03870-14 15-12-2025 38700014 A 1000 -5 (celda con |
| E2E-28 | GRABAR deshabilitado queda asociado a su explicación (aria-describedby) y el aviso de errores se anuncia como alerta | PASÓ |  |
| E2E-41 | COPIAR ID deja el ID de documento en el portapapeles y lo anuncia | PASÓ | portapapeles: DOC-2026-000007 |
| E2E-42 | La huella SHA-256 se muestra abreviada y completa (64 caracteres hexadecimales) al pulsarla; es operable con teclado (botón) | PASÓ | 08639a…5af2 → 64 caracteres |
| E2E-43 | DESCARGAR INFORME DE ERRORES entrega un CSV con el ID de documento, la fila y el mensaje de cada error | PASÓ | archivo informe_errores_DOC-2026-000007.csv; 6 líneas |
| E2E-44b | Ventana de paso de un RECHAZADO: cada celda mala se ve con su valor original resaltado (31-02-2025, =cmd|calc, 5000, XX, -5), avisa que el documento quedó registrado como RECHAZADO con su usuario, y ofrece NUEVA CARGA en vez de CANCELAR CARGA | PASÓ | celdas resaltadas: 31-02-2025 (celda con error) / =cmd/calc (celda con error) / 5000 (celda con error) / XX (celda con error) / -5 (celda con error) |
| E2E-44 | Un archivo con errores queda como documento RECHAZADO: conserva su ID y aparece en «Cargas recientes» con estado de texto | PASÓ | API: RECHAZADO; historial: ✖ RECHAZADO |
| E2E-29 | Carga X Monto válida: «Sin errores», previsualización con factores calculados y ✔ OK; el ID es nuevo (mayor que el del documento rechazado, que no se reutiliza) | PASÓ | DOC-2026-000007 → DOC-2026-000008 |
| E2E-45 | Con 0 errores GRABAR queda habilitado; DESCARGAR INFORME DE ERRORES no se ofrece | PASÓ |  |
| E2E-46 | Ventana «¿Confirmar la carga DOC-…?» con el ID, «una sola transacción», «no se guarda nada» y lo que queda en la bitácora; el foco inicial está en VOLVER | PASÓ | foco inicial: #btn-volver |
| E2E-47 | En la ventana de confirmación el foco queda atrapado (12 pulsaciones de Tab no salen del diálogo) | PASÓ |  |
| E2E-48 | Esc cierra la confirmación sin grabar nada y el foco regresa al botón GRABAR; VOLVER hace lo mismo | PASÓ | foco en #btn-grabar |
| E2E-49 | Mientras no se confirma, el documento no ha creado ninguna calificación (nada se guarda antes de confirmar) | PASÓ | calificaciones del documento: 0 |
| E2E-30 | Pantalla 4: «Carga confirmada» con el ID, 3 filas insertadas, 0 actualizadas y 0 rechazadas; botones VER CALIFICACIONES DE ESTA CARGA y NUEVA CARGA | PASÓ | Carga DOC-2026-000008 confirmada: 3 filas insertadas, 0 actualizadas y 0 rechazadas. |
| E2E-31 | El anuncio de éxito es una región de estado (role=status) y el foco pasa al título de la pantalla | PASÓ |  |
| E2E-50 | El historial muestra el documento confirmado con ID, archivo, tipo, usuario, fecha UTC, estado CONFIRMADO, 3 insertadas y huella abreviada | PASÓ | DOC-2026-000008 valido_monto.csv Monto analista.operaciones 03-12-2026 12:48:49 UTC ✔ CONFIRMADO 3 0 a550c8…feff VER CALIFICACIONES |
| E2E-51 | El filtro por estado del historial (RECHAZADO) muestra solo documentos rechazados e incluye el rechazado de esta prueba | PASÓ | 2 filas |
| E2E-52 | El filtro por estado CONFIRMADO excluye al rechazado y muestra al confirmado | PASÓ |  |
| E2E-53 | VER CALIFICACIONES DE ESTA CARGA abre el mantenedor filtrado por ID: exactamente las 3 filas cargadas, con la columna «Documento» mostrando el ID | PASÓ | 3 filas; URL /calificaciones?documento=DOC-2026-000008 |
| E2E-54 | Un ID sin calificaciones muestra «No hay calificaciones…» (no es un error) | PASÓ |  |
| E2E-55 | Un ID con formato inválido muestra un mensaje de error claro (400 del API) y no rompe la pantalla | PASÓ |  |
| E2E-56 | Carga X Factor válida se confirma (2 filas insertadas) y la primera vez no hay aviso de contenido repetido | PASÓ | DOC-2026-000009 |
| E2E-57 | Subir de nuevo el mismo contenido avisa «mismo contenido que DOC-…» con el ID anterior y asigna un ID propio distinto | PASÓ | anterior DOC-2026-000009; nuevo DOC-2026-000010 |
| E2E-58 | Cancelar una carga previsualizada la deja CANCELADA en el historial, con su ID conservado (no se reutiliza) | PASÓ | DOC-2026-000010: ⊘ CANCELADO |
| E2E-59 | Recorrido completo solo con teclado: Tab/Enter para elegir archivo, analizar (el foco pasa al título), grabar y confirmar (Shift+Tab desde VOLVER) | PASÓ | foco tras analizar: #t-carga |
| E2E-32 | Análisis de 5.000 filas (CSV de ~2 MB): tiempo informado por el API vs. meta ≤ 2,5 s | PASÓ | API: 213 ms; desde el clic hasta ver la previsualización: 329 ms; filas: 5.000; DOC-2026-000012 |
| E2E-61 | El servidor rechaza un archivo con 5.001 filas (límite 5.000) | PASÓ | HTTP 422 |
| E2E-62 | El servidor rechaza un archivo que no es .csv | PASÓ | HTTP 422 |
| E2E-63 | El servidor rechaza un archivo de más de 10 MB | PASÓ | HTTP 413 |
| E2E-60 | El servidor se niega a confirmar un documento RECHAZADO aunque se llame directo al API (la regla no es solo visual) | PASÓ | HTTP 422 |
| E2E-64 | El analista de operaciones no accede a la bitácora (403) | PASÓ |  |
| E2E-33 | Auditor ve el mantenedor en solo lectura (sin INGRESAR, MODIFICAR, ELIMINAR ni cargas) | PASÓ |  |
| E2E-34 | Auditor consulta la bitácora, filtra por acción y ve el antes/después de un cambio | PASÓ |  |
| E2E-65 | Bitácora: filtrar por ID de documento muestra solo sus entradas (análisis y confirmación) y la columna «Documento» con el ID | PASÓ | 2 entradas para DOC-2026-000008 |
| E2E-66 | Bitácora: un ID de documento con formato inválido muestra un mensaje de error claro | PASÓ |  |
| E2E-35 | No existe operación para borrar la bitácora (el API responde 404/405, no 200) | PASÓ | HTTP 404 |
| E2E-36 | El auditor no accede a la carga masiva (403) | PASÓ |  |
| E2E-37 | Administrador TI entra a Usuarios (lista de usuarios y roles) | PASÓ |  |
| E2E-38 | El administrador no accede a las calificaciones (403) | PASÓ |  |
| E2E-39 | Aislamiento: la corredora B no ve la calificación de la corredora A (ni en la lista ni por identificador) | PASÓ | crear=201; GET por id desde B=404 |
| E2E-40 | Aislamiento: la corredora B no puede eliminar la fila de la corredora A (el API lo niega) | PASÓ | HTTP 404 |
| E2E-99 | Sin errores inesperados en la consola del navegador durante todos los flujos | PASÓ |  |
