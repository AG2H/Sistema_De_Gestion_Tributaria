#!/usr/bin/env python3
"""Genera db/init/01_schema.sql con las 30 columnas de factores y de montos explícitas.
Uso: python3 scripts/gen_schema.py > db/init/01_schema.sql   (solo stdlib)"""
F = [f"factor_{n:02d}" for n in range(8, 38)]
M = [f"monto_{n:02d}" for n in range(8, 38)]
suma = " + ".join(F[:12])

print("""-- ============================================================================
-- Esquema de la base de datos (PostgreSQL 16) - Sistema de Gestión Tributaria (caso NUAM)
-- Generado por scripts/gen_schema.py. Sigue el modelo del Informe 2 (sección 5).
-- Se ejecuta una sola vez, como superusuario, al crear el volumen de datos.
-- ============================================================================
SET client_min_messages = warning;

CREATE TABLE rol (
  id     smallint PRIMARY KEY,
  codigo varchar(30) NOT NULL UNIQUE,
  nombre varchar(60) NOT NULL
);

CREATE TABLE corredora (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre varchar(80) NOT NULL UNIQUE
);

CREATE TABLE usuario (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  corredora_id   int NOT NULL REFERENCES corredora(id),
  username       varchar(60) NOT NULL UNIQUE,
  email          varchar(120) UNIQUE,
  nombre         varchar(100) NOT NULL,
  password_hash  varchar(100) NOT NULL,
  activo         boolean NOT NULL DEFAULT true,
  mfa_habilitado boolean NOT NULL DEFAULT false,  -- true cuando el usuario ya enroló su autenticador (TOTP)
  mfa_secreto    text,                            -- secreto TOTP cifrado por la aplicación (AES-256-GCM)
  creado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usuario_rol (
  usuario_id int      NOT NULL REFERENCES usuario(id),
  rol_id     smallint NOT NULL REFERENCES rol(id),
  PRIMARY KEY (usuario_id, rol_id)
);

CREATE TABLE mercado (
  codigo varchar(3)  PRIMARY KEY,
  nombre varchar(60) NOT NULL
);

CREATE TABLE ejercicio (
  anio    smallint PRIMARY KEY,
  cerrado boolean NOT NULL DEFAULT false   -- un ejercicio cerrado bloquea altas, cambios y cargas
);

CREATE TABLE instrumento (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mercado_codigo varchar(3) NOT NULL REFERENCES mercado(codigo),
  nemotecnico    varchar(50) NOT NULL,
  inscrito       boolean NOT NULL DEFAULT true,
  tipo_sociedad  char(1) CHECK (tipo_sociedad IN ('A','C')),
  CONSTRAINT uq_instrumento UNIQUE (mercado_codigo, nemotecnico)
);
""")

print("""-- Identificación individual de documentos (Informe 2, sec. 5.8): cada carga recibe un código DOC-AAAA-NNNNNN,
-- único, inmutable y que no se reutiliza jamás (la secuencia no retrocede ni al cancelar ni al fallar).
CREATE SEQUENCE seq_documento_carga AS bigint START 1 INCREMENT 1 NO CYCLE;

CREATE FUNCTION nuevo_codigo_documento() RETURNS varchar LANGUAGE sql VOLATILE AS $f$
  SELECT 'DOC-' || to_char(now() AT TIME ZONE 'UTC', 'YYYY') || '-' || lpad(nextval('seq_documento_carga')::text, 6, '0')
$f$;

CREATE TABLE carga_lote (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_documento    varchar(15) NOT NULL DEFAULT nuevo_codigo_documento() CONSTRAINT uq_carga_codigo UNIQUE
                      CONSTRAINT ck_carga_codigo CHECK (codigo_documento ~ '^DOC-[0-9]{4}-[0-9]{6}$'),
  usuario_id          int NOT NULL REFERENCES usuario(id),
  tipo                varchar(10) NOT NULL CHECK (tipo IN ('FACTORES','MONTOS')),
  nombre_original     varchar(255) NOT NULL,
  tamano_bytes        bigint NOT NULL,
  sha256              char(64) NOT NULL,
  ip                  inet,
  estado              varchar(14) NOT NULL CHECK (estado IN ('PREVISUALIZADO','CONFIRMADO','CANCELADO','RECHAZADO','FALLIDO')),
  filas_total         int NOT NULL DEFAULT 0,
  filas_validas       int NOT NULL DEFAULT 0,
  filas_con_error     int NOT NULL DEFAULT 0,
  filas_insertadas    int NOT NULL DEFAULT 0,
  filas_actualizadas  int NOT NULL DEFAULT 0,
  filas_rechazadas    int NOT NULL DEFAULT 0,
  tiempo_ms           int,
  creado_en           timestamptz NOT NULL DEFAULT now(),
  confirmado_en       timestamptz
);
CREATE INDEX idx_lote_usuario ON carga_lote (usuario_id, creado_en DESC);
CREATE INDEX idx_lote_sha     ON carga_lote (sha256, creado_en DESC);

-- El código del documento es inmutable y el documento no se elimina (la trazabilidad no se pierde).
CREATE FUNCTION carga_lote_inmutable() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Los documentos de carga no se eliminan (la trazabilidad no se pierde): % sobre carga_lote', TG_OP USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.codigo_documento IS DISTINCT FROM OLD.codigo_documento OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
    RAISE EXCEPTION 'El código de documento % es inmutable (y también su UUID, SHA-256 y fecha de creación)', OLD.codigo_documento
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER trg_carga_lote_inmutable BEFORE UPDATE OR DELETE ON carga_lote FOR EACH ROW EXECUTE FUNCTION carga_lote_inmutable();
CREATE TRIGGER trg_carga_lote_no_truncate BEFORE TRUNCATE ON carga_lote FOR EACH STATEMENT EXECUTE FUNCTION carga_lote_inmutable();

""")

print("CREATE TABLE calificacion (")
print("  id                    bigint GENERATED ALWAYS AS IDENTITY,")
print("  ejercicio             smallint NOT NULL REFERENCES ejercicio(anio),")
print("  mercado_codigo        varchar(3) NOT NULL REFERENCES mercado(codigo),")
print("  instrumento_id        bigint NOT NULL REFERENCES instrumento(id),")
print("  fecha_pago            date NOT NULL,")
print("  descripcion           varchar(200),")
print("  secuencia_evento      bigint NOT NULL CHECK (secuencia_evento > 0),")
print("  numero_dividendo      bigint,")
print("  valor_historico       numeric(18,2),")
print("  factor_actualizacion  numeric(18,8),")
print("  acogido_isfut         boolean NOT NULL DEFAULT false,")
print("  origen                varchar(8) NOT NULL CHECK (origen IN ('BOLSA','CORREDOR')),")
print("  corredora_id          int REFERENCES corredora(id),")
for c in F:
    print(f"  {c} numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_{c} CHECK ({c} BETWEEN 0 AND 1),")
print("  via_ingreso           varchar(16) NOT NULL CHECK (via_ingreso IN ('BOLSA','MANUAL_MONTOS','MANUAL_FACTORES','CSV_FACTORES','CSV_MONTOS')),")
print("  usuario_actualizacion varchar(60),")
print("  actualizado_en        timestamptz NOT NULL DEFAULT now(),")
print("  lote_id               uuid REFERENCES carga_lote(id),   -- último documento de carga que escribió esta fila (nulo si es de Bolsa, manual o editada a mano)")
print("  PRIMARY KEY (ejercicio, id),")
print("  CONSTRAINT ck_origen_corredora CHECK ((origen = 'CORREDOR' AND corredora_id IS NOT NULL) OR (origen = 'BOLSA' AND corredora_id IS NULL)),")
print("  -- Regla del HDU: secuencia > 10.000 para lo ingresado por el corredor. Rango reservado y generador: decisión D09 (pendiente).")
print("  CONSTRAINT ck_secuencia CHECK (origen = 'BOLSA' OR secuencia_evento > 10000),")
print("  -- REGLA FISCAL: suma de los factores 8 al 19 <= 1. El HDU también menciona 8 al 16: decisión D01 pendiente con el cliente.")
print("  -- Si el cliente decide otro rango, se cambia esta restricción con una migración (DROP CONSTRAINT / ADD CONSTRAINT).")
print(f"  CONSTRAINT ck_suma_factores_8_19 CHECK ({suma} <= 1),")
print("  CONSTRAINT uq_llave_negocio UNIQUE NULLS NOT DISTINCT (ejercicio, mercado_codigo, instrumento_id, fecha_pago, secuencia_evento, origen, corredora_id)")
print(") PARTITION BY RANGE (ejercicio);")
print()
print("""COMMENT ON CONSTRAINT ck_suma_factores_8_19 ON calificacion IS
  'Regla fiscal: suma de factor_08..factor_19 <= 1. Decision D01 pendiente: el HDU tambien menciona 8 al 16.';

DO $$
DECLARE y int;
BEGIN
  FOR y IN 2018..2030 LOOP
    EXECUTE format('CREATE TABLE calificacion_%s PARTITION OF calificacion FOR VALUES FROM (%s) TO (%s)', y, y, y + 1);
  END LOOP;
  CREATE TABLE calificacion_default PARTITION OF calificacion DEFAULT;
END $$;

CREATE INDEX idx_calif_filtros    ON calificacion (ejercicio, mercado_codigo, origen);
CREATE INDEX idx_calif_instrumento ON calificacion (instrumento_id);
CREATE INDEX idx_calif_id          ON calificacion (id);
CREATE INDEX idx_calif_lote        ON calificacion (lote_id) WHERE lote_id IS NOT NULL;
CREATE INDEX idx_calif_corredora   ON calificacion (corredora_id) WHERE corredora_id IS NOT NULL;
""")

print("CREATE TABLE calificacion_monto (")
print("  ejercicio       smallint NOT NULL,")
print("  calificacion_id bigint NOT NULL,")
for c in M:
    print(f"  {c} numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_{c} CHECK ({c} >= 0),")
print("  PRIMARY KEY (ejercicio, calificacion_id),")
print("  FOREIGN KEY (ejercicio, calificacion_id) REFERENCES calificacion (ejercicio, id) ON DELETE CASCADE")
print(");")
print("""
-- Tabla de paso (staging) de la fase 1 de la carga. Desvío del Informe 2: columnas tipadas en vez de JSONB,
-- para poder hacer el upsert por conjuntos (INSERT ... SELECT) sin interpretar JSON fila a fila.
CREATE TABLE carga_fila (
  lote_id          uuid NOT NULL REFERENCES carga_lote(id) ON DELETE CASCADE,
  nro_fila         int NOT NULL,
  estado           varchar(5) NOT NULL CHECK (estado IN ('OK','ERROR')),
  errores          jsonb,
  ejercicio        smallint,
  mercado_codigo   varchar(3),
  instrumento      varchar(50),
  fecha_pago       date,
  secuencia_evento bigint,
  numero_dividendo bigint,
  tipo_sociedad    char(1),
  valor_historico  numeric(18,2),
  montos           numeric(18,2)[],
  factores         numeric(18,8)[],
  original         text[],          -- celdas tal como venían en el archivo (solo filas con error, para mostrarlas en la ventana de paso)
  PRIMARY KEY (lote_id, nro_fila)
);

-- Bitácora de auditoría: SOLO INSERCIÓN (ver también el trigger y los permisos al final).
CREATE TABLE bitacora (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ocurrido_en    timestamptz NOT NULL DEFAULT now(),  -- UTC
  usuario_id     int REFERENCES usuario(id),          -- nulo en intentos sin usuario (login fallido, token inválido)
  usuario_nombre varchar(60),
  corredora_id   int,
  ip             inet,
  accion         varchar(30) NOT NULL,
  entidad        varchar(40) NOT NULL,
  entidad_id     text,
  antes          jsonb,
  despues        jsonb,
  lote_id        uuid REFERENCES carga_lote(id),
  correlacion    varchar(40)
);
CREATE INDEX idx_bitacora_fecha   ON bitacora (ocurrido_en DESC);
CREATE INDEX idx_bitacora_usuario ON bitacora (usuario_id);
CREATE INDEX idx_bitacora_accion  ON bitacora (accion);

CREATE FUNCTION bitacora_solo_insercion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La bitácora es de solo inserción: no se permite % sobre bitacora', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER trg_bitacora_inmutable
  BEFORE UPDATE OR DELETE ON bitacora
  FOR EACH ROW EXECUTE FUNCTION bitacora_solo_insercion();

CREATE TRIGGER trg_bitacora_no_truncate
  BEFORE TRUNCATE ON bitacora
  FOR EACH STATEMENT EXECUTE FUNCTION bitacora_solo_insercion();

-- ----------------------------------------------------------------------------
-- Seguridad por filas (Informe 2, A01): una sesión solo ve los registros de Bolsa
-- y los de su propia corredora. La API fija app.corredora_id en cada conexión con la
-- corredora del usuario autenticado. app.contexto = 'sistema' lo usa solo la siembra
-- inicial. El dueño de la tabla (nuam_owner) no queda sujeto a la política.
-- ----------------------------------------------------------------------------
ALTER TABLE calificacion ENABLE ROW LEVEL SECURITY;
CREATE POLICY aislamiento ON calificacion
  USING (origen = 'BOLSA'
         OR corredora_id = nullif(current_setting('app.corredora_id', true), '')::int
         OR current_setting('app.contexto', true) = 'sistema');
""")
