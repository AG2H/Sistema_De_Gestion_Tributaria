# Decisiones de diseño, desvíos del Informe 2 y pendientes con el cliente

Backend y base de datos del módulo de calificaciones tributarias (caso NUAM). Stack: .NET 8 (minimal APIs) + Npgsql/Dapper + PostgreSQL 16, en Docker. El diseño de referencia es el **Informe 2** (sección 5 modelo de datos, 6 seguridad, 7 plan de pruebas); este documento dice dónde se separó de él y por qué.

## 1. Criterios aplicados
- **Los requerimientos no funcionales son obligatorios por ética.** No hay «metas opcionales»: cada RNF tiene una prueba (ver `RESULTADOS_PRUEBAS.md`). Lo que no se pudo probar está dicho como tal.
- **Los archivos CSV no se guardan en disco.** Se leen en memoria y se descartan; solo se aceptan como texto CSV validado, se procesan únicamente como datos, nunca se ejecutan ni se abren con intérpretes, y se neutralizan las fórmulas.

## 2. Cálculo de factores (clase `FactorCalculator`) — regla por confirmar con el cliente
- `factor_i = monto_i / (suma de los montos de los casilleros 8 al 19)`, también para los casilleros 20 a 37. Sale de la hoja «3.2 Homologacion columnas» del HDU (`B9 = B8 / suma(B8:M8)`). Se verificó con los números del propio Excel (prueba `PF-HDU`).
- 8 decimales. Para los casilleros 8–19 se usa el **método del mayor resto**: se trunca cada factor a 8 decimales y las unidades de 1e-8 que faltan para llegar a 1 se asignan a los factores con mayor resto. Así la suma 8–19 es **exactamente 1,00000000** (el redondeo simple de 1/6 seis veces da 1,00000002 > 1 y se rechazaría un cálculo correcto) y cada factor difiere del valor exacto en menos de 1e-8. Los casilleros 20–37 se redondean al 8.º decimal (away from zero) y deben quedar entre 0 y 1.
- Denominador 0 → error explícito (nunca NaN ni excepción). Todo con `decimal` (RNF-06); nunca `float`.
- **D01 pendiente:** el HDU menciona la suma «8 al 19» y «8 al 16». Se implementó 8–19 (Informe 2) y está aislada en `ck_suma_factores_8_19` (SQL) y en `FactorCalculator.Suma8a19` (código). Cambiarla es una migración y una constante. **D03 pendiente:** fórmula y redondeo definitivos por ejercicio.

## 3. Desvíos del modelo del Informe 2 (y razones)
| Informe 2 | Implementado | Razón |
|---|---|---|
| `carga_fila.datos/errores` como JSONB | columnas **tipadas** + `errores` JSONB | permite el upsert por conjuntos (`INSERT … SELECT`) sin interpretar JSON fila a fila y la validación por conjuntos en SQL |
| `bitacora.usuario_id NOT NULL`, `accion VARCHAR(12)` | `usuario_id` **nulo**, + `usuario_nombre`, `corredora_id`, `correlacion`; `accion VARCHAR(30)` | un login fallido o un token inválido no tienen usuario; hay acciones más largas que 12 caracteres; el auditor ve solo lo de su corredora |
| `usuario.mfa_habilitado` por defecto TRUE | por defecto **false**; pasa a true al confirmar el autenticador | el obligatorio lo decide `MFA_OBLIGATORIO` (ver 4); evita un usuario «habilitado» sin secreto |
| `mercado.codigo CHAR(3)` | `VARCHAR(3)` | `CHAR` rellena con espacios («AC ») y rompe las comparaciones |
| estados de lote `PREVISUALIZADO/CONFIRMADO/RECHAZADO/FALLIDO` | `PREVISUALIZADO/CONFIRMADO/CANCELADO/RECHAZADO/FALLIDO` | se agregó `CANCELADO` (acción del usuario, distinta de un rechazo del sistema). Desde el 1-dic-2026 se usan los nombres del Informe 2 (antes eran `PREVISUALIZADA/CONFIRMADA/…`); ver sección 8 |
| baja **lógica** del ajuste local (D10) | baja **física** + snapshot completo en la bitácora | provisorio: la historia queda en la bitácora; al eliminar el ajuste reaparece el dato de Bolsa. El cliente debe decidir (D10) |
| `calificacion` sin `descripcion` | `descripcion VARCHAR(200)` | la pide el mockup y el contrato |
| seguridad por filas (RLS) de PostgreSQL | **no implementada**: el aislamiento por corredora está en la aplicación (toda consulta filtra por corredora) y probado (PS-01.4) | RLS exige fijar la sesión (`app.corredora_id`) por conexión del pool; queda como defensa en profundidad pendiente |
| `ejercicio` vigente | variable `EJERCICIO_VIGENTE` (por defecto 2025); ejercicios ≤ 2024 sembrados como cerrados | la matriz del Informe 2 impide al Analista de Operaciones consultar ejercicios anteriores |
| `ON CONFLICT … RETURNING (xmax = 0)` para contar insertadas | se cuenta con una consulta previa de coincidencias | PostgreSQL no permite leer `xmax` en tablas particionadas; el conflicto de unicidad sigue siendo la red de seguridad ante carreras |

Otras decisiones del modelo:
- `uq_llave_negocio` es `UNIQUE NULLS NOT DISTINCT (ejercicio, mercado, instrumento, fecha, secuencia, origen, corredora_id)`: Bolsa y CORREDOR coexisten para la misma llave y el `ON CONFLICT` por columnas funciona sobre la tabla particionada (probado).
- **D09 (secuencia > 10.000):** `ck_secuencia` obliga a `secuencia_evento > 10000` para lo ingresado por el corredor, pero un ajuste que sobrescribe un dato de Bolsa debe repetir **la misma** secuencia. Si Bolsa trae una secuencia ≤ 10.000 no se puede crear el ajuste local (el API responde 409 con la explicación). La semilla incluye 6 eventos antiguos así para mostrarlo. El cliente debe definir el rango reservado.
- Los instrumentos nuevos nacen como **no inscritos** (`inscrito = false`), como pide HDU-02.
- Particiones por ejercicio 2018–2030 + `DEFAULT`; índices `(ejercicio, mercado, origen)`, `(instrumento)`, `(id)`.
- El rol de la aplicación (`nuam_app`) solo tiene SELECT/INSERT/UPDATE/DELETE; sobre `bitacora` solo SELECT e INSERT, más un trigger que impide UPDATE/DELETE/TRUNCATE incluso al dueño. No puede crear ni alterar tablas.

## 4. Seguridad (RNF-01, 02, 03, 07–12)
- **Autenticación:** contraseñas con BCrypt (costo 11); mensaje genérico en caso de fallo y verificación de hash ficticia cuando el usuario no existe (tiempo igualado); bloqueo de 15 min tras 5 fallos por nombre de usuario; límite de 30 logins/min por IP. JWT HS256 de 60 min, con `iss`, `aud`, `exp`, `nbf`; solo se acepta HS256 (se rechazan `alg=none` y claves ajenas); sin acortar la clave: se exige ≥ 32 bytes.
- **MFA (TOTP RFC 6238, ventana ±1, sin reutilizar códigos):** `MFA_OBLIGATORIO=false` (demo local) → opcional pero funcional; `=true` → un usuario sin autenticador recibe un token **limitado** que solo sirve para enrolarlo, y recién entonces obtiene sesión completa. El secreto TOTP se guarda cifrado en la base (AES-256-GCM, clave derivada de `Jwt__Key`).
- **Autorización:** política de respaldo = autenticado + MFA completo; cada endpoint declara su política (matriz del Informe 2). Aislamiento por corredora: lo ajeno responde 404. Los 403 y los tokens inválidos o vencidos quedan en la bitácora.
- **CSRF (RNF-11):** la sesión viaja en la cabecera `Authorization` (no en cookies), así que el navegador no la adjunta por sí solo y el ataque CSRF clásico no aplica. Si algún día se usara una cookie de sesión, habría que agregar `SameSite=Strict` y antiforgery.
- **Entradas:** consultas **siempre parametrizadas** (los únicos fragmentos SQL dinámicos son nombres de columna fijos); validación de tipos, rangos, largos y fechas en el servidor; los filtros de la URL se validan contra listas; el cuerpo JSON no puede pasar de 1 MB (salvo cargas).
- **Carga de archivos:** extensión `.csv` + tipo MIME de una lista blanca + contenido UTF-8 estricto (se rechazan NUL y caracteres de control); ≤ 10 MB y ≤ 5.000 filas; cabecera exacta; neutralización de celdas que empiezan con `= + - @` (también TAB y CR); números solo con dígitos y punto decimal; el nombre del archivo es solo un dato descriptivo (no se usa como ruta, no se guarda en disco); huella SHA-256; fase 1 aislada en la tabla de paso y fase 2 en **una** transacción ACID con reversa total; confirmación idempotente.
- **Errores y registros:** los errores no devuelven trazas ni SQL; cada solicitud lleva un identificador de correlación (`X-Correlation-Id`, el mismo `traceId` del error y de la bitácora); los registros de la aplicación no incluyen contraseñas, tokens ni datos de las filas. Cabeceras: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'`, `Cache-Control: no-store`, `Permissions-Policy`; sin cabecera `Server`. Sin Swagger en producción.
- **Secretos:** en variables de entorno / `.env` (fuera del repositorio, ver `.gitignore`); el `.env.example` no trae valores reales. Las contraseñas de los usuarios demo son solo para desarrollo local.
- **TLS 1.3 + HSTS (RNF-02) — no incluido en el compose de desarrollo.** Se terminaría en un proxy inverso delante de nginx/API, p. ej.: `ssl_protocols TLSv1.3; add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;` con un certificado válido (Let's Encrypt o el de la institución), y el API publicado solo en la red interna. El API ya emite `Strict-Transport-Security` cuando la solicitud llega por HTTPS (`X-Forwarded-Proto`).
- **Cifrado en reposo (RNF-02):** PostgreSQL 16 **no trae TDE nativo**. Se plantea cifrado del volumen (LUKS/BitLocker/cifrado de disco del proveedor) y, si hace falta cifrar columnas, `pgcrypto`. En esta entrega solo está cifrado a nivel de aplicación el secreto TOTP.

## 5. Rendimiento (RNF-04)
Tácticas: la fase 1 lee el archivo una sola vez en memoria (≤ 10 MB), valida fila a fila sin tocar la base, carga todo con **COPY binario** en una sola ida, hace la validación contra Bolsa **por conjuntos** en SQL y la fase 2 hace el upsert por conjuntos (no hay consultas por fila). Los catálogos se leen una vez por carga. La búsqueda usa índices por `(ejercicio, mercado, origen)` y particiones por ejercicio. Mediciones reales en `RESULTADOS_PRUEBAS.md`.

## 6. Pendientes con el cliente (NUAM) que afectan este backend
D01 suma 8–16 u 8–19 · D02 29 campos frente a 30 casilleros (se implementaron 30: 8 al 37) · D03 fórmula/redondeo y relación DJ 1948/1949/1922 y certificados 70/44 · D06 largo 9 y «1 entero, 8 decimales» (se aceptan ≤ 8 decimales, 1 entero) · D07 formato de fecha del archivo (se exige DD-MM-AAAA) · D08 llave de actualización (se usó ejercicio+mercado+instrumento+fecha+secuencia+origen+corredora) · D09 rango de secuencia reservado · D10 qué ocurre al dar de baja un ajuste · D12 documento histórico/retención · códigos de mercado (el HDU usa «ACN» en su ejemplo; aquí AC/CFI/FM, configurables en la tabla `mercado`) · plazo de retención de la bitácora.

## 7. Limitaciones conocidas (honestas)
- Bloqueo por intentos de login y anti-reutilización de TOTP están **en memoria**: valen para una sola instancia del API y se reinician con ella. Con varias instancias hay que moverlos a Redis o a la base.
- `ForwardedHeaders` confía en cualquier proxy; es correcto solo mientras el API sea alcanzable únicamente desde nginx/localhost (así lo publica el compose: `127.0.0.1`).
- Sin control de concurrencia optimista en `PUT` (dos supervisores editando a la vez: gana el último). Mejora pendiente (RF05 del Informe 2).
- La bitácora de una carga registra un evento resumen por documento (usuario, IP, hora, código, nombre, tamaño, huella, conteos y los **ids** de las calificaciones insertadas y actualizadas), no una línea por cada fila. La fila de `calificacion` guarda además el `lote_id` del último documento que la escribió; el documento anterior que la tenía queda solo en el «antes» de la bitácora.
- Los documentos `RECHAZADO` conservan sus filas de análisis en la tabla de paso (para el informe de errores): no hay purga automática; con una retención definida (pendiente con el cliente) bastaría un trabajo periódico que las borre.
- No hay conservación de los archivos originales ni exportaciones (RF10, RF11, RF12 del informe corregido no aplican a este informe).
- RLS de PostgreSQL, TLS, cifrado de volumen, respaldo/restauración y alta disponibilidad (RNF-05) **no están implementados ni probados**: ver `RESULTADOS_PRUEBAS.md`.
- `docker compose` aquí es un entorno de desarrollo (HTTP local, usuarios demo, contraseñas de ejemplo), no de producción.

## 8. Identificación individual de documentos (ID por carga) — desvíos y decisiones
Implementa la sección 5.8 del Informe 2 (código `DOC-AAAA-NNNNNN`, Tablas 15/18/19) y los casos PC-01…PC-08 de la sección 7.4. Resumen de cómo y dónde se apartó:

| Informe 2 | Implementado | Razón |
|---|---|---|
| El código lo arma «el API» con `'DOC-' \|\| año \|\| lpad(nextval(...))` | lo arma la **base** como `DEFAULT nuevo_codigo_documento()` (función SQL sobre `seq_documento_carga`); el API solo hace `INSERT … RETURNING codigo_documento` | una sola definición del formato (la usan la API, la semilla y cualquier INSERT directo) y no depende de que el código de aplicación «se acuerde» de generarlo |
| `UNIQUE` + `CHECK` del código | igual (`uq_carga_codigo`, `ck_carga_codigo`), más **trigger** `trg_carga_lote_inmutable` | el rol de la aplicación necesita `UPDATE` sobre `carga_lote` (cambia el estado), así que `GRANT/REVOKE` no basta para la inmutabilidad: el trigger impide cambiar `codigo_documento`, `id`, `sha256` y `creado_en`, incluso al dueño de la base |
| (no dice si se pueden borrar) | `DELETE` y `TRUNCATE` sobre `carga_lote` bloqueados (permiso revocado a la aplicación + trigger) | la trazabilidad no se puede perder; un código nunca queda «libre» |
| La secuencia no se reutiliza | `CREATE SEQUENCE … NO CYCLE`; el número **no se reinicia por año** (`DOC-2027-000151` seguiría a `DOC-2026-000150`) | evita colisiones al cambiar de año y simplifica la unicidad; el año del código es solo informativo (UTC) |
| Un archivo se rechaza por formato/tamaño sin código | igual, y se amplió a **todo** rechazo previo a tener filas analizables: extensión, MIME, > 10 MB, UTF-8 inválido, cabecera incorrecta, > 5.000 filas | sin filas analizables no hay documento que identificar; queda en la bitácora (`CARGA_RECHAZADA`, `codigoDocumento: null`). **Supuesto a validar con el docente/cliente:** si se quisiera código también para esos rechazos, bastaría registrar el documento antes de validar la estructura |
| Un análisis con errores deja el lote «previsualizado» y se corrige | el documento queda **`RECHAZADO` de inmediato** (todo o nada) y conserva sus filas de paso para consultar/descargar el informe; no se puede confirmar ni cancelar: se corrige el archivo y se carga de nuevo (código nuevo) | coincide con la política todo o nada y con el estado `RECHAZADO` del Informe 2; evita documentos «colgados» que nunca podrían confirmarse |
| Mismo contenido dos veces | dos documentos y **advertencia** `contenidoRepetidoDe` (el documento anterior más reciente con el mismo SHA-256 y tipo **de la misma corredora**, en cualquier estado) | un archivo idéntico puede ser legítimo (reproceso); decide la persona. No se compara entre corredoras para no revelar la existencia de archivos ajenos |
| `calificacion.lote_id` | columna `lote_id uuid REFERENCES carga_lote(id)` + índice parcial; el upsert de la fase 2 lo fija también en `DO UPDATE` | una fila actualizada por un segundo documento pasa a figurar bajo ese último documento (el anterior queda en el «antes» de la bitácora). **Decisión provisoria:** una edición manual (`PUT`) pone `lote_id = NULL` porque la fila ya no corresponde al contenido del documento |
| Bitácora con `lote_id` | además se devuelve `codigoDocumento` y se puede filtrar `?documento=`; `CARGA_CONFIRMADA` incluye los ids de las calificaciones insertadas y actualizadas | PC-05: poder pasar del documento a sus filas y de las filas al documento |
| `carga_fila.datos` JSONB | sigue con columnas tipadas (ver sección 3) | sin cambios |

Informe de errores: el validador entrega mensajes de texto por fila; el «campo» del `errores.csv` se **deduce del texto del mensaje** (`CodigoDocumento.CampoDe`: el prefijo `columna:` o los casilleros 8–37). Es suficiente para los mensajes actuales (hay una prueba que lo verifica con mensajes reales), pero un mensaje nuevo sin prefijo caería en el campo genérico `fila`; lo más robusto a futuro es que el validador devuelva el campo como dato estructurado.

Pruebas: PC-01 (formato) y la deducción de campos tienen pruebas unitarias xUnit (`CodigoDocumentoTests`); **PC-02 a PC-08 son pruebas de integración en `scripts/smoke_test.py`** (necesitan la secuencia y los triggers reales de PostgreSQL), no xUnit. Resultados en `RESULTADOS_PRUEBAS.md`.
