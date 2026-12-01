// Pruebas de la lógica pura (formato y permisos) con el ejecutor de pruebas integrado de Node.
// Transpila los .ts con esbuild (ya incluido por la cadena de compilación de Angular).
import { buildSync } from 'esbuild';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'nuam-logic-'));
const compilar = (entrada, salida) => {
  const r = buildSync({ entryPoints: [entrada], bundle: true, format: 'esm', platform: 'node', write: false });
  const f = join(dir, salida);
  writeFileSync(f, r.outputFiles[0].text);
  return import(pathToFileURL(f).href);
};
const fmt = await compilar('src/app/core/format.ts', 'format.mjs');
const perm = await compilar('src/app/core/permisos.ts', 'permisos.mjs');
const cu = await compilar('src/app/core/cargas-util.ts', 'cargas-util.mjs');
const { fmtDec, normalizarDecimal, esDecimalValido, fmtFecha, fmtFechaHora, fmtEntero, rellenar30, normalizarClaveError, NOMBRES_FACTOR } = fmt;

test('fmtDec rellena y corta sin redondear (solo texto)', () => {
  assert.equal(fmtDec('0.5', 8), '0.50000000');
  assert.equal(fmtDec('0.123456789', 8), '0.12345678');
  assert.equal(fmtDec('1000', 2), '1000.00');
  assert.equal(fmtDec('12,5', 2), '12.50');
  assert.equal(fmtDec('', 8), '');
  assert.equal(fmtDec(null, 8), '');
  assert.equal(fmtDec('abc', 8), 'abc');
  assert.equal(fmtDec('3.9', 0), '3');
});
test('normalizarDecimal y esDecimalValido', () => {
  assert.equal(normalizarDecimal(' 1 234,5 '), '1234.5');
  assert.equal(esDecimalValido('123,45', 2), true);
  assert.equal(esDecimalValido('123.456', 2), false);
  assert.equal(esDecimalValido('=1+1', 2), false);
  assert.equal(esDecimalValido('-5', 2), false);
  assert.equal(esDecimalValido('', 2), false);
});
test('fechas y enteros', () => {
  assert.equal(fmtFecha('2025-04-01'), '01-04-2025');
  assert.equal(fmtFecha('2025-04-01T10:00:00Z'), '01-04-2025');
  assert.equal(fmtFechaHora('2025-04-01T10:20:30Z'), '01-04-2025 10:20:30 UTC');
  assert.equal(fmtEntero(1234567), '1.234.567');
});
test('30 factores y claves de error', () => {
  assert.equal(NOMBRES_FACTOR.length, 30);
  assert.equal(NOMBRES_FACTOR[0], 'Factor-08');
  assert.equal(NOMBRES_FACTOR[29], 'Factor-37');
  assert.equal(rellenar30(['1']).length, 30);
  assert.equal(normalizarClaveError('SecuenciaEvento'), 'secuenciaEvento');
  assert.equal(normalizarClaveError('$.montos[3]'), 'montos[3]');
});
test('permisos de presentación por rol (matriz del Informe 2)', () => {
  const { puede } = perm;
  assert.equal(puede.ingresar('AUDITOR'), false);
  assert.equal(puede.ingresar('SUPERVISOR'), false);
  assert.equal(puede.ingresar('ANALISTA_TRIBUTARIO'), true);
  assert.equal(puede.cargar('ANALISTA_TRIBUTARIO'), false);
  assert.equal(puede.cargar('ANALISTA_OPERACIONES'), true);
  assert.equal(puede.cargar('SUPERVISOR'), true);
  assert.equal(puede.modificar('ANALISTA_TRIBUTARIO', 'CORREDOR'), true);
  assert.equal(puede.modificar('ANALISTA_TRIBUTARIO', 'BOLSA'), false);
  assert.equal(puede.modificar('SUPERVISOR', 'BOLSA'), true);
  assert.equal(puede.modificar('AUDITOR', 'CORREDOR'), false);
  assert.equal(puede.eliminar('SUPERVISOR', 'BOLSA'), false);
  assert.equal(puede.eliminar('SUPERVISOR', 'CORREDOR'), true);
  assert.equal(puede.eliminar('ANALISTA_TRIBUTARIO', 'CORREDOR'), true);
  assert.equal(puede.eliminar('ANALISTA_OPERACIONES', 'CORREDOR'), false);
  assert.equal(puede.verBitacora('AUDITOR'), true);
  assert.equal(puede.verBitacora('SUPERVISOR'), false);
  assert.equal(puede.verBitacora('ADMIN'), false);
  assert.equal(puede.administrarUsuarios('ADMIN'), true);
  assert.equal(puede.verCalificaciones('ADMIN'), false);
  assert.equal(perm.rutaInicial('ADMIN'), '/usuarios');
  assert.equal(perm.rutaInicial('AUDITOR'), '/calificaciones');
});

test('ID de documento DOC-AAAA-NNNNNN', () => {
  assert.equal(cu.esCodigoDocumento('DOC-2026-000042'), true);
  assert.equal(cu.esCodigoDocumento('DOC-2026-42'), false);
  assert.equal(cu.esCodigoDocumento('doc-2026-000042'), false);
  assert.equal(cu.esCodigoDocumento('DOC-2026-0000421'), false);
  assert.equal(cu.esCodigoDocumento(null), false);
  assert.equal('DOC-2026-000042'.length, 15);
});
test('huella SHA-256 abreviada', () => {
  const h = '9f2c61' + 'a'.repeat(54) + 'a71e';
  assert.equal(h.length, 64);
  assert.equal(cu.abreviarHuella(h), '9f2c61…a71e');
  assert.equal(cu.abreviarHuella('abc'), 'abc');
  assert.equal(cu.abreviarHuella(null), '');
});
test('estados de documento: siempre texto e ícono', () => {
  for (const e of ['PREVISUALIZADO', 'CONFIRMADO', 'CANCELADO', 'RECHAZADO', 'FALLIDO']) {
    const t = cu.etiquetaEstado(e);
    assert.equal(t.texto, e);
    assert.ok(t.icono.length > 0 && t.clase.startsWith('estado-'));
  }
  assert.equal(cu.etiquetaEstado('confirmado').texto, 'CONFIRMADO');
  assert.equal(cu.etiquetaEstado(undefined).texto, '—');
  assert.equal(cu.etiquetaEstado('RECHAZADO').clase, 'estado-error');
  assert.equal(cu.etiquetaEstado('CONFIRMADO').clase, 'estado-ok');
});
test('historial de cargas: normaliza nombres de campo del API', () => {
  const h = cu.normalizarHistorial({ id: 'u1', codigoDocumento: 'DOC-2026-000041', nombreOriginal: 'a.csv', tipo: 'FACTOR', usuario: 'supervisor', creadoEn: '2026-11-20T15:02:00Z', estado: 'confirmado', filasInsertadas: 980, filasActualizadas: '40', sha256: 'x' });
  assert.deepEqual(h, { id: 'u1', codigoDocumento: 'DOC-2026-000041', archivo: 'a.csv', tipo: 'FACTOR', usuario: 'supervisor', fecha: '2026-11-20T15:02:00Z', estado: 'CONFIRMADO', insertadas: 980, actualizadas: 40, sha256: 'x' });
  const v = cu.normalizarHistorial({ cargaId: 7 });
  assert.equal(v.id, '7');
  assert.equal(v.insertadas, null);
  assert.equal(v.codigoDocumento, '');
});
test('aviso de errores usa el texto del Informe 2', () => {
  assert.equal(cu.avisoErrores(5), 'El archivo tiene 5 filas con errores. Corrija el archivo y vuelva a cargarlo: no se puede grabar con errores.');
  assert.equal(cu.avisoErrores(1200).includes('1.200'), true);
});
test('aviso de contenido repetido acepta el objeto del API o solo el ID', () => {
  assert.equal(cu.avisoContenidoRepetido(null), '');
  assert.equal(cu.avisoContenidoRepetido({ codigoDocumento: '' }), '');
  const a = cu.avisoContenidoRepetido({ codigoDocumento: 'DOC-2026-000041', estado: 'CONFIRMADO' });
  assert.match(a, /mismo contenido/);
  assert.match(a, /DOC-2026-000041 \(CONFIRMADO\)/);
  assert.match(cu.avisoContenidoRepetido('DOC-2026-000040'), /DOC-2026-000040/);
});
