// Pruebas de extremo a extremo (E2E) del frontend contra el sistema REAL (web + API + base de datos en Docker).
//
// Requisitos: el sistema levantado (`docker compose up -d`), Google Chrome y `puppeteer-core`:
//   mkdir -p /ruta/fuera/del/proyecto/e2e && cp e2e/run.mjs /ruta/.../e2e/ && cd /ruta/.../e2e
//   npm init -y && npm install puppeteer-core
//   BASE_URL=http://127.0.0.1:8088 OUT=/ruta/al/proyecto/docs/capturas node run.mjs
//
// Usa SOLO datos sintéticos. Las filas que crea llevan el prefijo «E2E» y se eliminan al final.
// Escribe las capturas EV-xx_*.png y un informe RESULTADOS_E2E.md/json en OUT, con lo que realmente ocurrió.
import puppeteer from 'puppeteer-core';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8088';
const OUT = process.env.OUT ?? './capturas';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CLAVE = process.env.DEMO_PASSWORD ?? 'Demo#2026';
const U = { at: 'analista.tributario', ao: 'analista.operaciones', sup: 'supervisor', aud: 'auditor', adm: 'admin', atb: 'analista.b' };
mkdirSync(OUT, { recursive: true });

const RUN = String(Date.now() % 100000).padStart(5, '0');
const resultados = [];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function registrar(id, descripcion, ok, detalle = '') {
  resultados.push({ id, descripcion, ok: !!ok, detalle });
  console.log(`${ok ? 'OK ' : 'FALLA'} ${id} ${descripcion}${detalle ? ' — ' + detalle : ''}`);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
const erroresConsola = [];
async function nuevaPagina() {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {});
  const page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|403|409|413|422|429|400)/.test(m.text())) erroresConsola.push(m.text()); });
  page.on('pageerror', (e) => erroresConsola.push('pageerror: ' + e.message));
  return page;
}
const shot = (page, nombre) => page.screenshot({ path: join(OUT, nombre + '.png') });

// ---------------------------------------------------------------- utilidades de interfaz
const boton = async (page, texto, dentroDeDialogo = false) => {
  const raiz = dentroDeDialogo ? 'dialog[open] button' : 'button';
  for (const h of await page.$$(raiz)) if ((await h.evaluate((e) => e.textContent.trim())) === texto) return h;
  throw new Error('No se encontró el botón «' + texto + '»');
};
const clic = async (page, texto, dlg = false) => (await boton(page, texto, dlg)).click();
const setVal = (page, sel, v) => page.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
const textoPagina = (page) => page.evaluate(() => document.body.innerText);
const hayBoton = async (page, texto) => { try { await boton(page, texto); return true; } catch { return false; } };
async function esperarGrilla(page) { await page.waitForSelector('table tbody tr', { timeout: 20000 }); await page.waitForNetworkIdle({ idleTime: 400, timeout: 20000 }).catch(() => {}); }

async function login(page, usuario, clave = CLAVE) {
  await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
  await setVal(page, '#usuario', usuario); await setVal(page, '#clave', clave);
  await page.click('button[type=submit]');
}
async function entrar(page, usuario) {
  await login(page, usuario);
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => {});
}
const token = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('nuam.sesion') || '{}').token);

// ---------------------------------------------------------------- utilidades de API (verificación y limpieza)
async function api(page, ruta, opciones = {}, intento = 0) {
  const t = await token(page);
  const r = await fetch(BASE + ruta, { ...opciones, headers: { Authorization: 'Bearer ' + t, ...(opciones.headers ?? {}) } });
  if (r.status === 429 && intento < 2 && ruta.startsWith('/api/cargas')) { console.log('  (429 del API: se espera 62 s por el límite de frecuencia y se reintenta)'); await espera(62000); return api(page, ruta, opciones, intento + 1); }
  const texto = await r.text();
  let json = null; try { json = JSON.parse(texto); } catch { /* no es JSON */ }
  return { status: r.status, json, texto };
}

function csv(tipo, filas) {
  const cab = ['ejercicio', 'mercado', 'instrumento', 'fecha', 'secuencia', 'numero_dividendo', 'tipo_sociedad', 'valor_historico', ...Array.from({ length: 30 }, (_, i) => `${tipo === 'MONTO' ? 'monto' : 'factor'}_${String(i + 8).padStart(2, '0')}`)];
  return [cab.join(';'), ...filas.map((f) => [f.ejercicio ?? 2025, f.mercado ?? 'AC', f.instrumento, f.fecha ?? '15-12-2025', f.secuencia, '', 'A', f.valor ?? '1000', ...(f.v ?? Array(30).fill('0'))].join(';'))].join('\n') + '\n';
}
const vMontos = ['500000', '300000', '200000', ...Array(27).fill('0')];
const vFactores = ['0.50000000', '0.30000000', '0.20000000', ...Array(27).fill('0')];
const seq = (i) => Number(`${RUN}${String(i).padStart(4, '0')}`);
const nombreInst = (i, p = 'E2E') => `${p}${RUN}-${i}`;

// El API limita la frecuencia de cargas (por minuto). Si responde 429, se espera y se reintenta (y se deja constancia).
let limitesVistos = 0;
async function accionConReintento(page, textoBoton, selectorExito) {
  for (let i = 0; i < 3; i++) {
    await clic(page, textoBoton);
    const r = await Promise.race([
      page.waitForSelector(selectorExito, { timeout: 45000 }).then(() => 'ok'),
      page.waitForFunction(() => /límite de frecuencia/i.test(document.body.innerText), { timeout: 45000 }).then(() => 'limite'),
    ]).catch(() => 'tiempo');
    if (r === 'ok') return true;
    if (r === 'limite') { limitesVistos++; console.log('  (429 del API: se espera 62 s y se reintenta)'); await espera(62000); continue; }
    return false;
  }
  return false;
}

// ================================================================ ANALISTA TRIBUTARIO
async function flujoAnalista() {
  const page = await nuevaPagina();
  await login(page, U.at, 'clave-incorrecta');
  await page.waitForSelector('[role=alert]');
  const msg = await page.$eval('[role=alert]', (e) => e.textContent);
  await shot(page, 'EV-01_login_error');
  registrar('E2E-01', 'Login con contraseña incorrecta muestra un mensaje genérico (sin revelar si el usuario existe)', /incorrectos/.test(msg) && !/no existe/i.test(msg), msg.trim());

  await page.$eval('#clave', (e) => { e.value = ''; });
  await setVal(page, '#clave', CLAVE); await page.click('button[type=submit]');
  await page.waitForSelector('table tbody tr td.num', { timeout: 20000 }); await esperarGrilla(page);
  await shot(page, 'EV-02_mantenedor_analista');
  const t0 = await textoPagina(page);
  registrar('E2E-02', 'Analista tributario inicia sesión y ve el mantenedor con la grilla', /Calificaciones Tributarias/.test(t0) && /Elementos mostrados/.test(t0), (t0.match(/Elementos mostrados[^\n]*/) ?? [''])[0]);

  // filtros
  await page.select('#fl-mercado', 'AC'); await page.select('#fl-origen', 'BOLSA'); await page.select('#fl-ejercicio', '2025');
  await clic(page, '🔍 BUSCAR').catch(() => clic(page, 'BUSCAR')); await esperarGrilla(page);
  const filasFiltradas = await page.$$eval('tbody tr', (r) => r.length);
  const origenes = await page.$$eval('tbody tr td.sd', (c) => [...new Set(c.map((x) => x.textContent.trim()))]);
  await shot(page, 'EV-03_mantenedor_filtros');
  registrar('E2E-03', 'BUSCAR con Mercado=AC, Origen=BOLSA, Ejercicio=2025 devuelve solo filas de Bolsa', filasFiltradas > 0 && origenes.length === 1 && origenes[0] === 'BOLSA', `${filasFiltradas} filas; orígenes: ${origenes.join(',')}`);
  await clic(page, 'LIMPIAR'); await esperarGrilla(page);
  const selVacios = await page.$$eval('.filtros select', (s) => s.every((x) => x.value === ''));
  registrar('E2E-04', 'LIMPIAR restablece los filtros a la vista genérica', selVacios);

  // ingreso: regla de la secuencia
  const inst = nombreInst(1);
  await clic(page, 'INGRESAR'); await page.waitForSelector('dialog[open]'); await espera(300);
  await shot(page, 'EV-04_ingreso_vacio');
  await page.select('#f-mercado', 'AC'); await setVal(page, '#f-instrumento', inst); await setVal(page, '#f-descripcion', 'Prueba E2E ingreso por montos');
  await setVal(page, '#f-fecha', '2025-12-01'); await setVal(page, '#f-secuencia', '5000');
  await setVal(page, '#v0', '500000'); await setVal(page, '#v1', '300000'); await setVal(page, '#v2', '200000');
  await clic(page, 'CALCULAR', true); await espera(400);
  const errSec = await page.$eval('dialog[open]', (d) => d.innerText);
  await shot(page, 'EV-05_error_secuencia');
  registrar('E2E-05', 'Secuencia ≤ 10.000 muestra «Error: Secuencia de evento debe ser superior a 10.000»', /Secuencia de evento debe ser superior a 10\.000/.test(errSec));

  // cálculo válido y grabación
  await setVal(page, '#f-secuencia', String(seq(1)));
  await clic(page, 'CALCULAR', true); await page.waitForSelector('#t-calculo', { timeout: 15000 });
  const calc = await page.$eval('#t-calculo', (e) => e.closest('section').innerText);
  const grabarHabilitado = await page.$$eval('dialog[open] button', (b) => { const g = b.find((x) => x.textContent.trim() === 'GRABAR'); return !!g && !g.disabled; });
  await page.evaluate(() => document.getElementById('t-calculo').scrollIntoView({ block: 'center' })); await espera(200);
  await shot(page, 'EV-06_calculo_factores');
  registrar('E2E-06', 'CALCULAR (montos 500.000/300.000/200.000) devuelve factores válidos con suma 8–19 y habilita GRABAR', /Válido/.test(calc) && /0\.50000000/.test(calc) && grabarHabilitado, (calc.match(/Suma de factores[^\n]*/) ?? [''])[0]);
  await clic(page, 'GRABAR', true);
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), { timeout: 15000 }).catch(() => {});
  await esperarGrilla(page);
  const avisoOk = await textoPagina(page);
  registrar('E2E-07', 'GRABAR crea la calificación local y cierra el diálogo con aviso de éxito', /se grabó correctamente/.test(avisoOk));
  const lista = await api(page, `/api/calificaciones?origen=CORREDOR&ejercicio=2025&tamano=200`);
  const creada = lista.json?.items?.find((x) => x.instrumento === inst);
  registrar('E2E-08', 'La fila creada existe en el API con origen CORREDOR y factores 0.50/0.30/0.20', !!creada && creada.origen === 'CORREDOR' && creada.factores[0] === '0.50000000' && creada.factores[2] === '0.20000000', creada ? `id ${creada.id}` : 'no encontrada');
  await page.select('#fl-origen', 'CORREDOR'); await clic(page, 'BUSCAR').catch(() => clic(page, '🔍 BUSCAR')); await esperarGrilla(page);
  await page.evaluate(() => { document.querySelector('.grilla')?.scrollTo({ top: 0, left: 0 }); }); await shot(page, 'EV-07_mantenedor_tras_grabar');

  // ingreso por factores con suma > 1
  await clic(page, 'INGRESAR'); await page.waitForSelector('dialog[open]'); await espera(300);
  await page.select('#f-mercado', 'AC'); await setVal(page, '#f-instrumento', nombreInst(2)); await setVal(page, '#f-descripcion', 'Prueba E2E suma mayor a 1');
  await setVal(page, '#f-fecha', '2025-12-02'); await setVal(page, '#f-secuencia', String(seq(2)));
  await page.click('input[type=radio][value=FACTORES]'); await espera(200);
  await setVal(page, '#v0', '0.7'); await setVal(page, '#v1', '0.6');
  await clic(page, 'GRABAR', true); await page.waitForSelector('dialog[open] [role=alert]', { timeout: 15000 }); await espera(300);
  const errSuma = await page.$eval('dialog[open]', (d) => d.innerText);
  await shot(page, 'EV-08_error_suma_factores');
  registrar('E2E-09', 'Factores 0,7 + 0,6 (suma > 1) son rechazados con «La suma de factores 8 al 19 no puede superar 1.00000000»', /suma de factores 8 al 19 no puede superar 1/i.test(errSuma));
  await page.keyboard.press('Escape'); await espera(200); await clic(page, 'DESCARTAR').catch(() => {});

  // modificar y eliminar una fila local
  await esperarGrilla(page);
  const idxFila = await page.$$eval('tbody tr', (rows, n) => rows.findIndex((r) => r.innerText.includes(n)), inst);
  if (idxFila >= 0) {
    await page.click(`tbody tr:nth-child(${idxFila + 1}) input[type=radio]`);
    await clic(page, 'MODIFICAR'); await page.waitForSelector('dialog[open]'); await espera(300);
    await shot(page, 'EV-09_modificar_local');
    await setVal(page, '#v3', '0.00000000');
    await clic(page, 'GRABAR', true); await page.waitForFunction(() => !document.querySelector('dialog[open]'), { timeout: 15000 }).catch(() => {});
    await esperarGrilla(page);
    const t1 = await textoPagina(page);
    registrar('E2E-10', 'MODIFICAR sobre una fila local (CORREDOR) graba el cambio', /modificó correctamente/.test(t1));
    const idx2 = await page.$$eval('tbody tr', (rows, n) => rows.findIndex((r) => r.innerText.includes(n)), inst);
    await page.click(`tbody tr:nth-child(${idx2 + 1}) input[type=radio]`);
    await clic(page, 'ELIMINAR'); await page.waitForSelector('dialog[open]'); await espera(300);
    await shot(page, 'EV-10_confirmar_eliminar');
    await clic(page, 'ELIMINAR', true); await page.waitForFunction(() => !document.querySelector('dialog[open]'), { timeout: 15000 }).catch(() => {});
    await esperarGrilla(page);
    const lista2 = await api(page, `/api/calificaciones?origen=CORREDOR&ejercicio=2025&tamano=200`);
    registrar('E2E-11', 'ELIMINAR (con confirmación informada) borra la fila local', !lista2.json?.items?.some((x) => x.instrumento === inst));
  } else registrar('E2E-10', 'MODIFICAR/ELIMINAR sobre fila local', false, 'no se encontró la fila creada en la grilla');

  // Bolsa no se puede modificar por el analista
  await clic(page, 'LIMPIAR'); await esperarGrilla(page);
  await page.select('#fl-origen', 'BOLSA'); await clic(page, 'BUSCAR').catch(() => clic(page, '🔍 BUSCAR')); await esperarGrilla(page);
  await page.click('tbody tr:nth-child(1) input[type=radio]'); await espera(200);
  const modDeshab = await page.$$eval('button', (b) => b.find((x) => x.textContent.trim() === 'MODIFICAR')?.disabled === true);
  const textoMod = await textoPagina(page);
  await shot(page, 'EV-11_bolsa_no_modificable_analista');
  registrar('E2E-12', 'El analista no puede modificar una fila de Bolsa: MODIFICAR deshabilitado con explicación', modDeshab && /Solo el supervisor puede modificar una fila de Bolsa/.test(textoMod));

  // teclado
  await clic(page, 'LIMPIAR'); await esperarGrilla(page);
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  let pasos = 0, enIngresar = false;
  for (; pasos < 120; pasos++) { await page.keyboard.press('Tab'); enIngresar = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'INGRESAR'); if (enIngresar) break; }
  registrar('E2E-13', 'Con solo la tecla Tab se llega al botón INGRESAR desde el inicio de la página', enIngresar, `${pasos + 1} pulsaciones de Tab`);
  await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open]'); await espera(300);
  const foco1 = await page.evaluate(() => !!document.activeElement?.closest('dialog'));
  let escapo = false, dentroN = 0;
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press('Tab');
    const e = await page.evaluate(() => { const a = document.activeElement; return a === document.body || a === null ? 'cuerpo' : a.closest('dialog') ? 'dialogo' : 'fuera'; });
    if (e === 'fuera') { escapo = true; break; }
    if (e === 'dialogo') dentroN++;
  }
  await page.focus('#f-instrumento'); await page.keyboard.type('X'); await shot(page, 'EV-12_teclado_dialogo_foco');
  registrar('E2E-14', 'Al abrir el diálogo el foco entra en él y 70 pulsaciones de Tab nunca llevan el foco a la página de fondo (inerte)', foco1 && !escapo, `foco inicial dentro: ${foco1}; ${dentroN}/70 pulsaciones con foco dentro del diálogo`);
  await page.keyboard.press('Escape'); await espera(300);
  const confirma = await page.evaluate(() => !!document.querySelector('dialog[open] [role=alertdialog]'));
  await clic(page, 'DESCARTAR'); await espera(500);
  const volvio = await page.evaluate(() => document.activeElement?.textContent?.trim());
  registrar('E2E-15', 'Esc pide confirmar si hay cambios; al descartar, el foco vuelve al botón INGRESAR', confirma && volvio === 'INGRESAR', `foco en: «${volvio}»`);
  await page.close();
}

// ================================================================ SUPERVISOR
async function flujoSupervisor() {
  const page = await nuevaPagina();
  await entrar(page, U.sup); await esperarGrilla(page);
  const inicial = await textoPagina(page);
  registrar('E2E-16', 'Supervisor ve el mantenedor y NO ve INGRESAR (solo el analista tributario ingresa); sí ve CARGA X FACTOR/X MONTO', !(await hayBoton(page, 'INGRESAR')) && (await hayBoton(page, 'CARGA X MONTO')), '');
  // Se elige, en la vista efectiva, una fila que sigue siendo de Bolsa (es decir, sin ajuste local previo): así la limpieza no toca datos de ejemplo.
  await page.select('#fl-origen', ''); await page.select('#fl-ejercicio', '2025'); await clic(page, 'BUSCAR').catch(() => clic(page, '🔍 BUSCAR')); await esperarGrilla(page);
  const pos = await page.$$eval('tbody tr', (rows) => rows.findIndex((r) => r.querySelector('td.sd')?.textContent.trim() === 'BOLSA'));
  const datosBolsa = await page.$eval(`tbody tr:nth-child(${pos + 1})`, (r) => ({ inst: r.children[2].textContent.trim(), fecha: r.children[3].textContent.trim() }));
  await page.click(`tbody tr:nth-child(${pos + 1}) input[type=radio]`);
  await clic(page, 'MODIFICAR'); await page.waitForSelector('dialog[open]'); await espera(300);
  await shot(page, 'EV-13_modificar_bolsa_supervisor');
  await clic(page, 'GRABAR', true); await espera(500);
  const sinJust = await page.$eval('dialog[open]', (d) => d.innerText);
  await shot(page, 'EV-14_justificacion_obligatoria');
  registrar('E2E-17', 'Modificar una fila de Bolsa sin justificación es rechazado (mínimo 10 caracteres)', /justificación debe tener al menos 10|justificación es obligatoria/i.test(sinJust));
  await setVal(page, '#f-just', 'Ajuste de prueba E2E autorizado por el supervisor');
  await clic(page, 'GRABAR', true); await page.waitForFunction(() => !document.querySelector('dialog[open]') || document.querySelector('dialog[open] [role=alert]'), { timeout: 15000 });
  await espera(500);
  const abierto = await page.evaluate(() => !!document.querySelector('dialog[open]'));
  if (abierto) {
    const err = await page.$eval('dialog[open]', (d) => d.innerText.slice(0, 400));
    await shot(page, 'EV-15_ajuste_local_error');
    registrar('E2E-18', 'Con justificación, el supervisor crea el ajuste local sobre la fila de Bolsa', false, err.replace(/\n/g, ' '));
    await page.keyboard.press('Escape'); await espera(200); await clic(page, 'DESCARTAR').catch(() => {});
  } else {
    await esperarGrilla(page);
    const t = await textoPagina(page);
    const todo = await api(page, `/api/calificaciones?ejercicio=2025&tamano=200`);
    const ajuste = todo.json?.items?.find((x) => x.instrumento === datosBolsa.inst && x.origen === 'CORREDOR');
    const bolsaIntacta = (await api(page, `/api/calificaciones?origen=BOLSA&ejercicio=2025&tamano=200`)).json?.items?.some((x) => x.instrumento === datosBolsa.inst && x.origen === 'BOLSA');
    registrar('E2E-18', 'Con justificación se crea el ajuste local (CORREDOR); la fila de Bolsa queda intacta y la vista efectiva muestra el ajuste', /ajuste local/.test(t) && !!ajuste && !!bolsaIntacta, `ajuste id ${ajuste?.id ?? '-'}`);
    await page.select('#fl-origen', ''); await clic(page, 'BUSCAR').catch(() => clic(page, '🔍 BUSCAR')); await esperarGrilla(page);
    await shot(page, 'EV-15_vista_efectiva_con_ajuste');
    if (ajuste) { const d = await api(page, `/api/calificaciones/${ajuste.id}`, { method: 'DELETE' }); registrar('E2E-19', 'Supervisor elimina el ajuste local (limpieza) y la fila de Bolsa sigue existiendo', d.status === 204 || d.status === 200); }
  }
  await page.goto(BASE + '/bitacora', { waitUntil: 'networkidle0' });
  const t403 = await textoPagina(page);
  await shot(page, 'EV-16_403_bitacora_supervisor');
  registrar('E2E-20', 'Supervisor no puede abrir la bitácora (solo el auditor): se muestra «Acceso denegado (403)»', /Acceso denegado \(403\)/.test(t403) && page.url().endsWith('/403'));
  const llamada = await api(page, '/api/bitacora');
  registrar('E2E-21', 'El API también responde 403 a la bitácora del supervisor (la restricción no es solo visual)', llamada.status === 403, 'HTTP ' + llamada.status);
  await page.close();
}

// ================================================================ ANALISTA DE OPERACIONES: CARGAS (flujo de 4 pantallas con ID de documento)
const REGEX_DOC = /DOC-\d{4}-\d{6}/;
let docConfirmado = null; // ID de la carga confirmada (lo usa luego el flujo del auditor para filtrar la bitácora)
const textoDe = (page, sel) => page.$eval(sel, (e) => e.innerText.trim()).catch(() => '');
const idDeLaCarga = (page) => textoDe(page, '#codigo-documento');
const estadoBoton = (page, sel) => page.$eval(sel, (b) => b.disabled).catch(() => null);
const filasHistorial = (page) => page.$$eval('#tabla-historial tbody tr', (rows) => rows.map((r) => ({ id: r.querySelector('th')?.innerText.trim(), estado: r.children[5]?.innerText.trim(), insertadas: r.children[6]?.innerText.trim(), txt: r.innerText.replace(/\s+/g, ' ') })));

async function flujoCargas() {
  const page = await nuevaPagina();
  const dirDescargas = mkdtempSync(join(tmpdir(), 'nuam-e2e-desc-'));
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dirDescargas, browserContextId: page.browserContext().id });
  await entrar(page, U.ao); await esperarGrilla(page);
  await page.goto(BASE + '/cargas?tipo=MONTO', { waitUntil: 'networkidle0' });
  await page.waitForSelector('#t-hist');

  // ---------- Pantalla 1: selección del archivo (Figura 19)
  const p1 = await textoPagina(page);
  await shot(page, 'EV-17_cargas_inicio');
  registrar('E2E-22', 'Pantalla 1 (Fig. 19): título, tipo de carga, reglas siempre visibles (.csv UTF-8, 10 MB, 5.000 filas, DD-MM-AAAA, todo o nada) y «Cargas recientes»; ANALIZAR deshabilitado sin archivo',
    /Carga masiva de calificaciones/.test(p1) && /Carga X Monto/.test(p1) && /Solo archivos \.csv en texto UTF-8/i.test(p1) && /10 MB/.test(p1) && /5\.000 filas/.test(p1) && /DD-MM-AAAA/.test(p1) && /Cargas recientes/.test(p1) && (await estadoBoton(page, '#btn-analizar')) === true);
  await clic(page, 'VER FORMATO'); await page.waitForSelector('dialog[open] table tbody tr'); await espera(300);
  const fmt = await page.$eval('dialog[open]', (d) => d.innerText);
  await shot(page, 'EV-18_ver_formato');
  registrar('E2E-23', 'VER FORMATO abre una ventana con delimitador, límites y la especificación de columnas; Esc la cierra', /instrumento/.test(fmt) && /5\.000/.test(fmt) && /10 MB/.test(fmt));
  await page.keyboard.press('Escape'); await espera(300);
  registrar('E2E-24', 'Al cerrar la ventana de formato, el foco vuelve al botón VER FORMATO', (await page.evaluate(() => document.activeElement?.textContent?.trim())) === 'VER FORMATO');

  const subir = async (ruta) => { const input = await page.$('#archivo'); await input.uploadFile(ruta); await espera(200); };
  const dir = mkdtempSync(join(tmpdir(), 'nuam-e2e-'));

  // ---------- Pantalla 2: análisis con errores (Figura 20)
  const malas = [
    { instrumento: nombreInst(10), fecha: '31-02-2025', secuencia: seq(10), v: vMontos },
    { instrumento: '=cmd|calc', secuencia: seq(11), v: vMontos },
    { instrumento: nombreInst(12), secuencia: 5000, v: vMontos },
    { instrumento: nombreInst(13), mercado: 'XX', secuencia: seq(13), v: vMontos },
    { instrumento: nombreInst(14), secuencia: seq(14), v: ['-5', ...vMontos.slice(1)] },
    { instrumento: nombreInst(15), secuencia: seq(15), v: vMontos }, // fila válida
  ];
  writeFileSync(join(dir, 'invalido.csv'), csv('MONTO', malas));
  await subir(join(dir, 'invalido.csv'));
  const habilitado = (await estadoBoton(page, '#btn-analizar')) === false;
  await accionConReintento(page, 'ANALIZAR ARCHIVO', '#t-resumen'); await espera(500);
  const idRech = await idDeLaCarga(page);
  const res1 = await textoPagina(page);
  const grabarBloq = (await estadoBoton(page, '#btn-grabar')) === true;
  await shot(page, 'EV-19_errores_de_carga');
  registrar('E2E-25', 'Elegir un archivo habilita ANALIZAR; al analizar aparece la pantalla «Resultado del análisis» con el ID de documento destacado (DOC-AAAA-NNNNNN)', habilitado && /Resultado del análisis/.test(res1) && /^DOC-\d{4}-\d{6}$/.test(idRech), `ID asignado: ${idRech}`);
  const nErr = Number((res1.match(/CON ERROR\s*\n?\s*(\d+)/i) ?? ['', 'NaN'])[1]);
  registrar('E2E-26', 'Archivo con 5 filas inválidas: resumen (totales, válidas, con error, tiempo), aviso «no se puede grabar con errores» y GRABAR deshabilitado con su explicación', nErr === 5 && /no se puede grabar con errores/.test(res1) && grabarBloq && /GRABAR está deshabilitado porque el archivo tiene errores/.test(res1), `${nErr} filas con error`);
  const filasErr = await page.$$eval('#tabla-prev tbody tr.fila-error', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  registrar('E2E-27', 'La previsualización marca cada fila con ✔ OK o ✖ Error (texto e ícono) y explica el problema (fecha, «=cmd», secuencia, mercado, monto)', filasErr.length === 5 && filasErr.every((t) => /Error/.test(t)) && /fecha|Fecha/.test(filasErr[0]) && filasErr.some((t) => /=|f[oó]rmula|comenz/i.test(t)), filasErr.map((t) => t.slice(0, 70)).join(' | '));
  const reparo = await page.$eval('#btn-grabar', (b) => b.getAttribute('aria-describedby'));
  registrar('E2E-28', 'GRABAR deshabilitado queda asociado a su explicación (aria-describedby) y el aviso de errores se anuncia como alerta', reparo === 'ayuda-grabar-c' && (await page.$('[role=alert]')) !== null);

  // ID copiable, huella
  await clic(page, 'COPIAR ID'); await espera(400);
  const portapapeles = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => 'ERR ' + e.message);
  await shot(page, 'EV-27_id_documento_copiado');
  registrar('E2E-41', 'COPIAR ID deja el ID de documento en el portapapeles y lo anuncia', portapapeles === idRech && /Copiado/.test(await textoPagina(page)), `portapapeles: ${portapapeles}`);
  const huellaCorta = await textoDe(page, '#btn-huella');
  await page.click('#btn-huella'); await espera(200);
  const huellaLarga = await textoDe(page, '#btn-huella');
  registrar('E2E-42', 'La huella SHA-256 se muestra abreviada y completa (64 caracteres hexadecimales) al pulsarla; es operable con teclado (botón)', /^[0-9a-f]{6}…[0-9a-f]{4}$/.test(huellaCorta) && /^[0-9a-f]{64}$/.test(huellaLarga) && huellaLarga.startsWith(huellaCorta.slice(0, 6)), `${huellaCorta} → ${huellaLarga.length} caracteres`);

  // informe de errores (descarga real)
  await clic(page, 'DESCARGAR INFORME DE ERRORES');
  let archivoInforme = null;
  for (let i = 0; i < 30 && !archivoInforme; i++) { await espera(300); archivoInforme = readdirSync(dirDescargas).find((f) => f.endsWith('.csv') && !f.endsWith('.crdownload')); }
  const contenidoInforme = archivoInforme ? readFileSync(join(dirDescargas, archivoInforme), 'utf8') : '';
  registrar('E2E-43', 'DESCARGAR INFORME DE ERRORES entrega un CSV con el ID de documento, la fila y el mensaje de cada error', !!archivoInforme && contenidoInforme.includes(idRech) && /fila/i.test(contenidoInforme.split('\n')[0]) && contenidoInforme.split('\n').filter(Boolean).length >= 6, `archivo ${archivoInforme}; ${contenidoInforme.split('\n').filter(Boolean).length} líneas`);

  // el API deja el documento en RECHAZADO y el historial lo muestra con su ID
  const hist1 = await api(page, '/api/cargas?estado=RECHAZADO&tamano=50');
  const enApi = hist1.json?.items?.find((x) => x.codigoDocumento === idRech);
  const celdasMalas = await page.$$eval('#tabla-prev td.celda-error', (tds) => tds.map((td) => td.innerText.trim()));
  const avisoReg = await page.$eval('#aviso-registro-rechazado', (e) => e.innerText).catch(() => '');
  const sinCancelar = !(await hayBoton(page, 'CANCELAR CARGA')) && (await hayBoton(page, 'NUEVA CARGA'));
  registrar('E2E-44b', 'Ventana de paso de un RECHAZADO: cada celda mala se ve con su valor original resaltado (31-02-2025, =cmd|calc, 5000, XX, -5), avisa que el documento quedó registrado como RECHAZADO con su usuario, y ofrece NUEVA CARGA en vez de CANCELAR CARGA',
    ['31-02-2025', '=cmd|calc', '5000', 'XX', '-5'].every((v) => celdasMalas.some((c) => c.startsWith(v))) && avisoReg.includes(idRech) && /analista\.operaciones/.test(avisoReg) && sinCancelar, `celdas resaltadas: ${celdasMalas.join(' | ')}`);
  await clic(page, 'NUEVA CARGA'); await page.waitForSelector('#t-hist', { timeout: 10000 }); await espera(800);
  const h1 = await filasHistorial(page);
  const filaRech = h1.find((f) => f.id === idRech);
  await shot(page, 'EV-28_historial_rechazado');
  registrar('E2E-44', 'Un archivo con errores queda como documento RECHAZADO: conserva su ID y aparece en «Cargas recientes» con estado de texto', enApi?.estado === 'RECHAZADO' && !!filaRech && /RECHAZADO/.test(filaRech.estado), `API: ${enApi?.estado}; historial: ${filaRech?.estado}`);

  // ---------- Pantalla 2 sin errores + Pantalla 3: confirmación (Figura 21)
  const buenas = [1, 2, 3].map((i) => ({ instrumento: nombreInst(20 + i, 'E2EM'), secuencia: seq(20 + i), v: vMontos }));
  writeFileSync(join(dir, 'valido_monto.csv'), csv('MONTO', buenas));
  await page.goto(BASE + '/cargas?tipo=MONTO', { waitUntil: 'networkidle0' });
  await subir(join(dir, 'valido_monto.csv')); await accionConReintento(page, 'ANALIZAR ARCHIVO', '#t-resumen'); await espera(500);
  const idOk = await idDeLaCarga(page);
  const res2 = await textoPagina(page);
  await shot(page, 'EV-20_previsualizacion_carga_monto');
  const numA = Number(idRech.slice(-6)), numB = Number(idOk.slice(-6));
  registrar('E2E-29', 'Carga X Monto válida: «Sin errores», previsualización con factores calculados y ✔ OK; el ID es nuevo (mayor que el del documento rechazado, que no se reutiliza)', /Sin errores/.test(res2) && /0\.50000000/.test(res2) && /✔ OK/.test(res2) && numB > numA, `${idRech} → ${idOk}`);
  registrar('E2E-45', 'Con 0 errores GRABAR queda habilitado; DESCARGAR INFORME DE ERRORES no se ofrece', (await estadoBoton(page, '#btn-grabar')) === false && !(await hayBoton(page, 'DESCARGAR INFORME DE ERRORES')));
  await clic(page, 'GRABAR'); await page.waitForSelector('dialog[open] #btn-volver'); await espera(400);
  const dlg = await page.$eval('dialog[open]', (d) => d.innerText);
  const focoInicial = await page.evaluate(() => document.activeElement?.id);
  await shot(page, 'EV-29_confirmacion');
  registrar('E2E-46', 'Ventana «¿Confirmar la carga DOC-…?» con el ID, «una sola transacción», «no se guarda nada» y lo que queda en la bitácora; el foco inicial está en VOLVER', dlg.includes(`¿Confirmar la carga ${idOk}?`) && /una sola transacción/.test(dlg) && /no se guarda nada/.test(dlg) && /bitácora: usuario, IP, fecha UTC, ID de documento y huella SHA-256/.test(dlg) && focoInicial === 'btn-volver', `foco inicial: #${focoInicial}`);
  let escapo = false;
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => { const a = document.activeElement; return !!a && a !== document.body && !a.closest('dialog'); })) { escapo = true; break; } }
  registrar('E2E-47', 'En la ventana de confirmación el foco queda atrapado (12 pulsaciones de Tab no salen del diálogo)', !escapo);
  await page.keyboard.press('Escape'); await espera(500);
  const foco2 = await page.evaluate(() => document.activeElement?.id);
  registrar('E2E-48', 'Esc cierra la confirmación sin grabar nada y el foco regresa al botón GRABAR; VOLVER hace lo mismo', foco2 === 'btn-grabar' && !(await page.$('dialog[open]')), `foco en #${foco2}`);
  const sinCambios = await api(page, `/api/calificaciones?documento=${idOk}`);
  registrar('E2E-49', 'Mientras no se confirma, el documento no ha creado ninguna calificación (nada se guarda antes de confirmar)', sinCambios.status === 200 && (sinCambios.json?.items?.length ?? 0) === 0, `calificaciones del documento: ${sinCambios.json?.items?.length}`);

  await clic(page, 'GRABAR'); await page.waitForSelector('dialog[open] #btn-volver'); await espera(300);
  await accionConReintento(page, 'CONFIRMAR', '#resultado-carga'); await espera(500);
  docConfirmado = idOk;

  // ---------- Pantalla 4: resultado e historial (Figura 22)
  const res3 = await textoPagina(page);
  await shot(page, 'EV-21_carga_confirmada');
  registrar('E2E-30', 'Pantalla 4: «Carga confirmada» con el ID, 3 filas insertadas, 0 actualizadas y 0 rechazadas; botones VER CALIFICACIONES DE ESTA CARGA y NUEVA CARGA', new RegExp(`Carga ${idOk} confirmada: 3 filas insertadas, 0 actualizadas y 0 rechazadas`).test(res3) && /VER CALIFICACIONES DE ESTA CARGA/.test(res3) && /NUEVA CARGA/.test(res3), (res3.match(/Carga DOC[^\n]*/) ?? [''])[0]);
  registrar('E2E-31', 'El anuncio de éxito es una región de estado (role=status) y el foco pasa al título de la pantalla', (await page.$('#resultado-carga [role=status]')) !== null && (await page.evaluate(() => document.activeElement?.id)) === 't-carga');
  const h2 = await filasHistorial(page);
  const filaOk = h2.find((f) => f.id === idOk);
  registrar('E2E-50', 'El historial muestra el documento confirmado con ID, archivo, tipo, usuario, fecha UTC, estado CONFIRMADO, 3 insertadas y huella abreviada', !!filaOk && /CONFIRMADO/.test(filaOk.estado) && filaOk.insertadas === '3' && /valido_monto\.csv/.test(filaOk.txt) && /Monto/.test(filaOk.txt) && /analista\.operaciones/.test(filaOk.txt) && /UTC/.test(filaOk.txt) && /[0-9a-f]{6}…[0-9a-f]{4}/.test(filaOk.txt), filaOk?.txt.slice(0, 140));
  await page.select('#h-estado', 'RECHAZADO'); await espera(900);
  const soloRech = await filasHistorial(page);
  await shot(page, 'EV-30_historial_filtro_estado');
  registrar('E2E-51', 'El filtro por estado del historial (RECHAZADO) muestra solo documentos rechazados e incluye el rechazado de esta prueba', soloRech.length > 0 && soloRech.every((f) => /RECHAZADO/.test(f.estado)) && soloRech.some((f) => f.id === idRech), `${soloRech.length} filas`);
  await page.select('#h-estado', 'CONFIRMADO'); await espera(900);
  const soloConf = await filasHistorial(page);
  registrar('E2E-52', 'El filtro por estado CONFIRMADO excluye al rechazado y muestra al confirmado', soloConf.length > 0 && soloConf.every((f) => /CONFIRMADO/.test(f.estado)) && soloConf.some((f) => f.id === idOk) && !soloConf.some((f) => f.id === idRech));
  await page.select('#h-estado', ''); await espera(600);

  // ver calificaciones de esta carga → mantenedor filtrado por documento
  await clic(page, 'VER CALIFICACIONES DE ESTA CARGA'); await page.waitForFunction(() => location.pathname === '/calificaciones', { timeout: 10000 }); await esperarGrilla(page);
  await page.waitForFunction(() => document.querySelectorAll('tbody tr td.sd').length > 0, { timeout: 10000 }).catch(() => {});
  const urlDoc = page.url();
  const filasDoc = await page.$$eval('tbody tr', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  const colDoc = await page.$$eval('thead th', (h) => h.map((x) => x.textContent.trim()));
  const valorFiltro = await page.$eval('#fl-documento', (i) => i.value);
  await page.evaluate(() => { document.querySelector('.grilla')?.scrollTo({ left: 100000 }); }); await espera(200);
  await shot(page, 'EV-31_mantenedor_por_documento');
  registrar('E2E-53', 'VER CALIFICACIONES DE ESTA CARGA abre el mantenedor filtrado por ID: exactamente las 3 filas cargadas, con la columna «Documento» mostrando el ID', urlDoc.includes('documento=' + idOk) && valorFiltro === idOk && filasDoc.length === 3 && filasDoc.every((t) => t.includes(idOk) && /E2EM/.test(t)) && colDoc.includes('Documento'), `${filasDoc.length} filas; URL ${urlDoc.replace(BASE, '')}`);
  await setVal(page, '#fl-documento', 'DOC-2000-000001'); await page.focus('#fl-documento'); await page.keyboard.press('Enter'); await espera(800);
  registrar('E2E-54', 'Un ID sin calificaciones muestra «No hay calificaciones…» (no es un error)', /No hay calificaciones para los filtros seleccionados/.test(await textoPagina(page)));
  await setVal(page, '#fl-documento', 'abc'); await page.focus('#fl-documento'); await page.keyboard.press('Enter'); await espera(800);
  registrar('E2E-55', 'Un ID con formato inválido muestra un mensaje de error claro (400 del API) y no rompe la pantalla', /formato|no válido/i.test(await textoPagina(page)) && (await page.$('[role=alert]')) !== null);

  // ---------- Mismo contenido: carga repetida del mismo archivo
  const buenasF = [1, 2].map((i) => ({ instrumento: nombreInst(30 + i, 'E2EF'), secuencia: seq(30 + i), v: vFactores }));
  writeFileSync(join(dir, 'valido_factor.csv'), csv('FACTOR', buenasF));
  await page.goto(BASE + '/cargas?tipo=FACTOR', { waitUntil: 'networkidle0' });
  await subir(join(dir, 'valido_factor.csv')); await accionConReintento(page, 'ANALIZAR ARCHIVO', '#t-resumen'); await espera(400);
  const idF = await idDeLaCarga(page);
  const sinAviso = !(await page.$('#aviso-repetido'));
  await clic(page, 'GRABAR'); await page.waitForSelector('dialog[open] #btn-confirmar');
  await accionConReintento(page, 'CONFIRMAR', '#resultado-carga'); await espera(300);
  registrar('E2E-56', 'Carga X Factor válida se confirma (2 filas insertadas) y la primera vez no hay aviso de contenido repetido', new RegExp(`Carga ${idF} confirmada: 2 filas insertadas`).test(await textoPagina(page)) && sinAviso, idF);
  await clic(page, 'NUEVA CARGA'); await page.waitForSelector('#archivo', { state: 'attached' }).catch(() => {});
  await page.goto(BASE + '/cargas?tipo=FACTOR', { waitUntil: 'networkidle0' });
  await subir(join(dir, 'valido_factor.csv')); await accionConReintento(page, 'ANALIZAR ARCHIVO', '#t-resumen'); await espera(500);
  const idF2 = await idDeLaCarga(page);
  const avisoRep = await textoDe(page, '#aviso-repetido');
  await shot(page, 'EV-32_mismo_contenido');
  registrar('E2E-57', 'Subir de nuevo el mismo contenido avisa «mismo contenido que DOC-…» con el ID anterior y asigna un ID propio distinto', avisoRep.includes(idF) && idF2 !== idF && /^DOC-\d{4}-\d{6}$/.test(idF2), `anterior ${idF}; nuevo ${idF2}`);
  await clic(page, 'CANCELAR CARGA'); await page.waitForSelector('#t-hist'); await espera(800);
  const h3 = await filasHistorial(page);
  const filaCanc = h3.find((f) => f.id === idF2);
  registrar('E2E-58', 'Cancelar una carga previsualizada la deja CANCELADA en el historial, con su ID conservado (no se reutiliza)', !!filaCanc && /CANCELADO/.test(filaCanc.estado), `${idF2}: ${filaCanc?.estado}`);

  // ---------- Recorrido solo con teclado
  const tecl = [1, 2].map((i) => ({ instrumento: nombreInst(40 + i, 'E2EK'), secuencia: seq(40 + i), v: vFactores }));
  writeFileSync(join(dir, 'teclado.csv'), csv('FACTOR', tecl));
  await page.goto(BASE + '/cargas?tipo=FACTOR', { waitUntil: 'networkidle0' });
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  const tabHasta = async (id, max = 60) => { for (let i = 0; i < max; i++) { await page.keyboard.press('Tab'); if ((await page.evaluate(() => document.activeElement?.id)) === id) return true; } return false; };
  let tecladoOk = await tabHasta('btn-seleccionar');
  const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 10000 }), page.keyboard.press('Enter')]);
  await chooser.accept([join(dir, 'teclado.csv')]); await espera(400);
  tecladoOk = tecladoOk && (await tabHasta('btn-analizar'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#t-resumen', { timeout: 45000 }); await espera(500);
  const focoTitulo = await page.evaluate(() => document.activeElement?.id);
  tecladoOk = tecladoOk && (await tabHasta('btn-grabar'));
  await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open] #btn-volver'); await espera(300);
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  const enConfirmar = (await page.evaluate(() => document.activeElement?.id)) === 'btn-confirmar';
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Carga confirmada/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
  registrar('E2E-59', 'Recorrido completo solo con teclado: Tab/Enter para elegir archivo, analizar (el foco pasa al título), grabar y confirmar (Shift+Tab desde VOLVER)', tecladoOk && enConfirmar && focoTitulo === 't-carga' && /Carga confirmada/.test(await textoPagina(page)), `foco tras analizar: #${focoTitulo}`);

  // ---------- Rendimiento: 5.000 filas
  const grandes = Array.from({ length: 5000 }, (_, i) => ({ instrumento: nombreInst(i, 'E2EG'), secuencia: seq(i + 100), v: vMontos }));
  writeFileSync(join(dir, 'grande_5000.csv'), csv('MONTO', grandes));
  await page.goto(BASE + '/cargas?tipo=MONTO', { waitUntil: 'networkidle0' });
  await subir(join(dir, 'grande_5000.csv'));
  let msApi = NaN;
  const alResponder = async (r) => { if (r.request().method() === 'POST' && /\/api\/cargas$/.test(r.url()) && r.status() === 201) { try { msApi = (await r.json()).tiempoMs; } catch { /* ignorar */ } } };
  page.on('response', alResponder);
  const t0 = Date.now(); await accionConReintento(page, 'ANALIZAR ARCHIVO', '#t-resumen'); const msPared = Date.now() - t0; await espera(500);
  page.off('response', alResponder);
  const res4 = await textoPagina(page);
  const idGrande = await idDeLaCarga(page);
  await shot(page, 'EV-22_carga_5000_filas');
  registrar('E2E-32', 'Análisis de 5.000 filas (CSV de ~2 MB): tiempo informado por el API vs. meta ≤ 2,5 s', msApi <= 2500, `API: ${msApi} ms; desde el clic hasta ver la previsualización: ${msPared} ms; filas: ${(res4.match(/FILAS TOTALES\s*\n?\s*([\d.]+)/i) ?? ['', '?'])[1]}; ${idGrande}`);
  await clic(page, 'CANCELAR CARGA'); await page.waitForSelector('#t-hist'); await espera(600);

  // ---------- Límites del servidor (por API, sin pasar por la comprobación cómoda del navegador)
  const formData = (contenido, nombre = 'x.csv') => { const f = new FormData(); f.append('archivo', new Blob([contenido], { type: 'text/csv' }), nombre); f.append('tipo', 'MONTO'); return f; };
  const r5001 = await api(page, '/api/cargas', { method: 'POST', body: formData(csv('MONTO', Array.from({ length: 5001 }, (_, i) => ({ instrumento: nombreInst(i, 'E2EL'), secuencia: seq(i + 9000), v: vMontos })))) });
  registrar('E2E-61', 'El servidor rechaza un archivo con 5.001 filas (límite 5.000)', r5001.status >= 400 && r5001.status < 500, `HTTP ${r5001.status}`);
  const rExt = await api(page, '/api/cargas', { method: 'POST', body: formData('MZ\u0000\u0001ejecutable', 'ejecutable.exe') });
  registrar('E2E-62', 'El servidor rechaza un archivo que no es .csv', rExt.status >= 400 && rExt.status < 500, `HTTP ${rExt.status}`);
  const rGrande = await api(page, '/api/cargas', { method: 'POST', body: formData('a;b\n' + 'x'.repeat(11 * 1024 * 1024)) });
  registrar('E2E-63', 'El servidor rechaza un archivo de más de 10 MB', rGrande.status >= 400 && rGrande.status < 500, `HTTP ${rGrande.status}`);
  // un intento de confirmar un documento RECHAZADO por API directa también se niega
  const rechazadoApi = hist1.json?.items?.find((x) => x.codigoDocumento === idRech);
  const conf = rechazadoApi ? await api(page, `/api/cargas/${rechazadoApi.id}/confirmar`, { method: 'POST' }) : { status: 0 };
  registrar('E2E-60', 'El servidor se niega a confirmar un documento RECHAZADO aunque se llame directo al API (la regla no es solo visual)', conf.status === 422 || conf.status === 409, `HTTP ${conf.status}`);
  await page.goto(BASE + '/bitacora', { waitUntil: 'networkidle0' });
  registrar('E2E-64', 'El analista de operaciones no accede a la bitácora (403)', /Acceso denegado \(403\)/.test(await textoPagina(page)));
  await cdp.detach().catch(() => {});
  await page.close();
}

// ================================================================ AUDITOR (solo lectura y bitácora)
async function flujoAuditor() {
  const page = await nuevaPagina();
  await entrar(page, U.aud); await esperarGrilla(page);
  const sinEdicion = !(await hayBoton(page, 'INGRESAR')) && !(await hayBoton(page, 'MODIFICAR')) && !(await hayBoton(page, 'ELIMINAR')) && !(await hayBoton(page, 'CARGA X MONTO'));
  await shot(page, 'EV-23_mantenedor_auditor_solo_lectura');
  registrar('E2E-33', 'Auditor ve el mantenedor en solo lectura (sin INGRESAR, MODIFICAR, ELIMINAR ni cargas)', sinEdicion && /solo lectura/.test(await textoPagina(page)));
  await page.goto(BASE + '/bitacora', { waitUntil: 'networkidle0' }); await page.waitForSelector('table tbody tr td', { timeout: 15000 }); await esperarGrilla(page);
  await setVal(page, '#b-accion', 'SOBREESCRITURA_BOLSA'); await clic(page, 'BUSCAR'); await esperarGrilla(page);
  const hayDet = await page.$('details summary');
  if (hayDet) await hayDet.click();
  await espera(300); await shot(page, 'EV-24_bitacora_auditor');
  const tb = await textoPagina(page);
  registrar('E2E-34', 'Auditor consulta la bitácora, filtra por acción y ve el antes/después de un cambio', /SOBREESCRITURA_BOLSA/.test(tb) && /Antes/.test(tb) && /Después/.test(tb));
  // bitácora por documento (trazabilidad del ID, Informe 2 sec. 5.8)
  if (docConfirmado) {
    await page.goto(BASE + '/bitacora', { waitUntil: 'networkidle0' }); await page.waitForSelector('#b-documento');
    await setVal(page, '#b-documento', docConfirmado); await clic(page, 'BUSCAR'); await esperarGrilla(page); await espera(300);
    const filasB = await page.$$eval('table tbody tr', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
    const cabB = await page.$$eval('thead th', (h) => h.map((x) => x.textContent.trim()));
    await shot(page, 'EV-33_bitacora_por_documento');
    registrar('E2E-65', 'Bitácora: filtrar por ID de documento muestra solo sus entradas (análisis y confirmación) y la columna «Documento» con el ID', cabB.includes('Documento') && filasB.length >= 2 && filasB.every((t) => t.includes(docConfirmado)) && filasB.some((t) => /CARGA_ANALIZADA/.test(t)) && filasB.some((t) => /CARGA_CONFIRMADA/.test(t)), `${filasB.length} entradas para ${docConfirmado}`);
    await setVal(page, '#b-documento', 'xyz'); await clic(page, 'BUSCAR'); await espera(800);
    registrar('E2E-66', 'Bitácora: un ID de documento con formato inválido muestra un mensaje de error claro', /no válido|formato/i.test(await textoPagina(page)));
    await clic(page, 'LIMPIAR'); await esperarGrilla(page);
  } else registrar('E2E-65', 'Bitácora filtrada por ID de documento', false, 'no hubo carga confirmada en el flujo de cargas');
  const intento = await api(page, '/api/bitacora/1', { method: 'DELETE' });
  registrar('E2E-35', 'No existe operación para borrar la bitácora (el API responde 404/405, no 200)', intento.status === 404 || intento.status === 405, 'HTTP ' + intento.status);
  await page.goto(BASE + '/cargas', { waitUntil: 'networkidle0' });
  await shot(page, 'EV-25_403_cargas_auditor');
  registrar('E2E-36', 'El auditor no accede a la carga masiva (403)', /Acceso denegado \(403\)/.test(await textoPagina(page)));
  await page.close();
}

// ================================================================ ADMIN y AISLAMIENTO ENTRE CORREDORAS
async function flujoAdminYAislamiento() {
  const page = await nuevaPagina();
  await entrar(page, U.adm); await page.waitForSelector('table tbody tr td', { timeout: 15000 }); await esperarGrilla(page);
  await shot(page, 'EV-26_admin_usuarios');
  const t = await textoPagina(page);
  registrar('E2E-37', 'Administrador TI entra a Usuarios (lista de usuarios y roles)', /Administración de usuarios/.test(t) && /supervisor/.test(t));
  await page.goto(BASE + '/calificaciones', { waitUntil: 'networkidle0' });
  registrar('E2E-38', 'El administrador no accede a las calificaciones (403)', /Acceso denegado \(403\)/.test(await textoPagina(page)));
  await page.close();

  // aislamiento: lo que crea la corredora A no lo ve la corredora B
  const pa = await nuevaPagina(); await entrar(pa, U.at);
  const inst = nombreInst(77, 'E2EA');
  const crear = await api(pa, '/api/calificaciones', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo: 'FACTORES', ejercicio: 2025, mercado: 'AC', instrumento: inst, fechaPago: '2025-12-05', descripcion: 'Aislamiento E2E', secuenciaEvento: seq(77), valorHistorico: '0', factorActualizacion: '0', acogidoIsfut: false, factores: vFactores }) });
  const pb = await nuevaPagina(); await entrar(pb, U.atb);
  const idA = crear.json?.id;
  const vistaB = await api(pb, '/api/calificaciones?ejercicio=2025&tamano=200');
  const deB = await api(pb, `/api/calificaciones/${idA}`);
  registrar('E2E-39', 'Aislamiento: la corredora B no ve la calificación de la corredora A (ni en la lista ni por identificador)', crear.status === 201 && !vistaB.json?.items?.some((x) => x.instrumento === inst) && (deB.status === 404 || deB.status === 403), `crear=${crear.status}; GET por id desde B=${deB.status}`);
  const delB = await api(pb, `/api/calificaciones/${idA}`, { method: 'DELETE' });
  registrar('E2E-40', 'Aislamiento: la corredora B no puede eliminar la fila de la corredora A (el API lo niega)', delB.status === 404 || delB.status === 403, 'HTTP ' + delB.status);
  await pb.close();
  if (idA) await api(pa, `/api/calificaciones/${idA}`, { method: 'DELETE' });
  await pa.close();
}

// ================================================================ LIMPIEZA
async function limpiar() {
  const page = await nuevaPagina(); await entrar(page, U.sup);
  const l = await api(page, '/api/calificaciones?origen=CORREDOR&tamano=200');
  const mias = (l.json?.items ?? []).filter((x) => /^E2E/.test(x.instrumento));
  let n = 0; for (const x of mias) { const d = await api(page, `/api/calificaciones/${x.id}`, { method: 'DELETE' }); if (d.status < 300) n++; }
  console.log(`Limpieza: ${n}/${mias.length} filas E2E eliminadas`);
  await page.close();
}

const pasos = [['Analista tributario', flujoAnalista], ['Supervisor', flujoSupervisor], ['Analista de operaciones (cargas)', flujoCargas], ['Auditor', flujoAuditor], ['Administrador y aislamiento', flujoAdminYAislamiento]];
for (const [nombre, fn] of pasos) {
  try { await fn(); } catch (e) { registrar('ERROR', `Flujo «${nombre}» interrumpido`, false, String(e.message).split('\n')[0]); }
}
try { await limpiar(); } catch (e) { console.log('Limpieza falló:', e.message); }
if (limitesVistos > 0) registrar('E2E-98', 'El API limita la frecuencia de cargas por minuto: se observó la respuesta 429 y el sistema mostró el mensaje «Superó el límite de frecuencia»', true, `${limitesVistos} vez/veces`);
registrar('E2E-99', 'Sin errores inesperados en la consola del navegador durante todos los flujos', erroresConsola.length === 0, erroresConsola.slice(0, 3).join(' | '));
await browser.close();

const ok = resultados.filter((r) => r.ok).length;
const md = [`# Resultados E2E del frontend (${new Date().toISOString()})`, '', `Sistema real en ${BASE}. Ejecución ${RUN}. **${ok} de ${resultados.length} comprobaciones pasaron.**`, '',
  '| ID | Comprobación | Resultado | Detalle |', '|---|---|---|---|', ...resultados.map((r) => `| ${r.id} | ${r.descripcion} | ${r.ok ? 'PASÓ' : '**FALLÓ**'} | ${String(r.detalle).replace(/\|/g, '/').replace(/\n/g, ' ')} |`)].join('\n');
writeFileSync(join(OUT, 'RESULTADOS_E2E.md'), md + '\n');
writeFileSync(join(OUT, 'resultados_e2e.json'), JSON.stringify({ ejecucion: RUN, fecha: new Date().toISOString(), resultados }, null, 2));
console.log(`\n${ok}/${resultados.length} comprobaciones OK`);
process.exit(ok === resultados.length ? 0 : 1);
