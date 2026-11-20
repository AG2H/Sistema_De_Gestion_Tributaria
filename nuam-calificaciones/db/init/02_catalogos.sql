-- Catálogos base (datos sintéticos / de configuración)
INSERT INTO rol (id, codigo, nombre) VALUES
 (1, 'ANALISTA_TRIBUTARIO',  'Analista Tributario'),
 (2, 'ANALISTA_OPERACIONES', 'Analista de Operaciones'),
 (3, 'SUPERVISOR',           'Jefe de Operaciones / Supervisor'),
 (4, 'AUDITOR',              'Oficial de Cumplimiento / Auditor'),
 (5, 'ADMIN',                'Administrador del Sistema TI');

-- Códigos de mercado: el HDU usa «ACN» en su ejemplo y el informe usa AC; por confirmar con el cliente (ver docs/DECISIONES_DISENO.md).
INSERT INTO mercado (codigo, nombre) VALUES
 ('AC',  'Acciones'),
 ('CFI', 'Cuotas de Fondos de Inversión'),
 ('FM',  'Fondos Mutuos');

-- Ejercicios: los ya declarados (hasta 2024) quedan cerrados; el 2025 y siguientes están abiertos.
INSERT INTO ejercicio (anio, cerrado) SELECT y, (y <= 2024) FROM generate_series(2018, 2030) AS y;

INSERT INTO corredora (nombre) VALUES ('Corredora Demo A S.A.'), ('Corredora Demo B S.A.');
