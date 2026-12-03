-- ============================================================================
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

-- Identificación individual de documentos (Informe 2, sec. 5.8): cada carga recibe un código DOC-AAAA-NNNNNN,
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


CREATE TABLE calificacion (
  id                    bigint GENERATED ALWAYS AS IDENTITY,
  ejercicio             smallint NOT NULL REFERENCES ejercicio(anio),
  mercado_codigo        varchar(3) NOT NULL REFERENCES mercado(codigo),
  instrumento_id        bigint NOT NULL REFERENCES instrumento(id),
  fecha_pago            date NOT NULL,
  descripcion           varchar(200),
  secuencia_evento      bigint NOT NULL CHECK (secuencia_evento > 0),
  numero_dividendo      bigint,
  valor_historico       numeric(18,2),
  factor_actualizacion  numeric(18,8),
  acogido_isfut         boolean NOT NULL DEFAULT false,
  origen                varchar(8) NOT NULL CHECK (origen IN ('BOLSA','CORREDOR')),
  corredora_id          int REFERENCES corredora(id),
  factor_08 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_08 CHECK (factor_08 BETWEEN 0 AND 1),
  factor_09 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_09 CHECK (factor_09 BETWEEN 0 AND 1),
  factor_10 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_10 CHECK (factor_10 BETWEEN 0 AND 1),
  factor_11 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_11 CHECK (factor_11 BETWEEN 0 AND 1),
  factor_12 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_12 CHECK (factor_12 BETWEEN 0 AND 1),
  factor_13 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_13 CHECK (factor_13 BETWEEN 0 AND 1),
  factor_14 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_14 CHECK (factor_14 BETWEEN 0 AND 1),
  factor_15 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_15 CHECK (factor_15 BETWEEN 0 AND 1),
  factor_16 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_16 CHECK (factor_16 BETWEEN 0 AND 1),
  factor_17 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_17 CHECK (factor_17 BETWEEN 0 AND 1),
  factor_18 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_18 CHECK (factor_18 BETWEEN 0 AND 1),
  factor_19 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_19 CHECK (factor_19 BETWEEN 0 AND 1),
  factor_20 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_20 CHECK (factor_20 BETWEEN 0 AND 1),
  factor_21 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_21 CHECK (factor_21 BETWEEN 0 AND 1),
  factor_22 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_22 CHECK (factor_22 BETWEEN 0 AND 1),
  factor_23 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_23 CHECK (factor_23 BETWEEN 0 AND 1),
  factor_24 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_24 CHECK (factor_24 BETWEEN 0 AND 1),
  factor_25 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_25 CHECK (factor_25 BETWEEN 0 AND 1),
  factor_26 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_26 CHECK (factor_26 BETWEEN 0 AND 1),
  factor_27 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_27 CHECK (factor_27 BETWEEN 0 AND 1),
  factor_28 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_28 CHECK (factor_28 BETWEEN 0 AND 1),
  factor_29 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_29 CHECK (factor_29 BETWEEN 0 AND 1),
  factor_30 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_30 CHECK (factor_30 BETWEEN 0 AND 1),
  factor_31 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_31 CHECK (factor_31 BETWEEN 0 AND 1),
  factor_32 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_32 CHECK (factor_32 BETWEEN 0 AND 1),
  factor_33 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_33 CHECK (factor_33 BETWEEN 0 AND 1),
  factor_34 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_34 CHECK (factor_34 BETWEEN 0 AND 1),
  factor_35 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_35 CHECK (factor_35 BETWEEN 0 AND 1),
  factor_36 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_36 CHECK (factor_36 BETWEEN 0 AND 1),
  factor_37 numeric(18,8) NOT NULL DEFAULT 0 CONSTRAINT ck_factor_37 CHECK (factor_37 BETWEEN 0 AND 1),
  via_ingreso           varchar(16) NOT NULL CHECK (via_ingreso IN ('BOLSA','MANUAL_MONTOS','MANUAL_FACTORES','CSV_FACTORES','CSV_MONTOS')),
  usuario_actualizacion varchar(60),
  actualizado_en        timestamptz NOT NULL DEFAULT now(),
  lote_id               uuid REFERENCES carga_lote(id),   -- último documento de carga que escribió esta fila (nulo si es de Bolsa, manual o editada a mano)
  PRIMARY KEY (ejercicio, id),
  CONSTRAINT ck_origen_corredora CHECK ((origen = 'CORREDOR' AND corredora_id IS NOT NULL) OR (origen = 'BOLSA' AND corredora_id IS NULL)),
  -- Regla del HDU: secuencia > 10.000 para lo ingresado por el corredor. Rango reservado y generador: decisión D09 (pendiente).
  CONSTRAINT ck_secuencia CHECK (origen = 'BOLSA' OR secuencia_evento > 10000),
  -- REGLA FISCAL: suma de los factores 8 al 19 <= 1. El HDU también menciona 8 al 16: decisión D01 pendiente con el cliente.
  -- Si el cliente decide otro rango, se cambia esta restricción con una migración (DROP CONSTRAINT / ADD CONSTRAINT).
  CONSTRAINT ck_suma_factores_8_19 CHECK (factor_08 + factor_09 + factor_10 + factor_11 + factor_12 + factor_13 + factor_14 + factor_15 + factor_16 + factor_17 + factor_18 + factor_19 <= 1),
  CONSTRAINT uq_llave_negocio UNIQUE NULLS NOT DISTINCT (ejercicio, mercado_codigo, instrumento_id, fecha_pago, secuencia_evento, origen, corredora_id)
) PARTITION BY RANGE (ejercicio);

COMMENT ON CONSTRAINT ck_suma_factores_8_19 ON calificacion IS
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

CREATE TABLE calificacion_monto (
  ejercicio       smallint NOT NULL,
  calificacion_id bigint NOT NULL,
  monto_08 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_08 CHECK (monto_08 >= 0),
  monto_09 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_09 CHECK (monto_09 >= 0),
  monto_10 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_10 CHECK (monto_10 >= 0),
  monto_11 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_11 CHECK (monto_11 >= 0),
  monto_12 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_12 CHECK (monto_12 >= 0),
  monto_13 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_13 CHECK (monto_13 >= 0),
  monto_14 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_14 CHECK (monto_14 >= 0),
  monto_15 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_15 CHECK (monto_15 >= 0),
  monto_16 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_16 CHECK (monto_16 >= 0),
  monto_17 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_17 CHECK (monto_17 >= 0),
  monto_18 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_18 CHECK (monto_18 >= 0),
  monto_19 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_19 CHECK (monto_19 >= 0),
  monto_20 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_20 CHECK (monto_20 >= 0),
  monto_21 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_21 CHECK (monto_21 >= 0),
  monto_22 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_22 CHECK (monto_22 >= 0),
  monto_23 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_23 CHECK (monto_23 >= 0),
  monto_24 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_24 CHECK (monto_24 >= 0),
  monto_25 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_25 CHECK (monto_25 >= 0),
  monto_26 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_26 CHECK (monto_26 >= 0),
  monto_27 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_27 CHECK (monto_27 >= 0),
  monto_28 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_28 CHECK (monto_28 >= 0),
  monto_29 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_29 CHECK (monto_29 >= 0),
  monto_30 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_30 CHECK (monto_30 >= 0),
  monto_31 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_31 CHECK (monto_31 >= 0),
  monto_32 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_32 CHECK (monto_32 >= 0),
  monto_33 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_33 CHECK (monto_33 >= 0),
  monto_34 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_34 CHECK (monto_34 >= 0),
  monto_35 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_35 CHECK (monto_35 >= 0),
  monto_36 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_36 CHECK (monto_36 >= 0),
  monto_37 numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT ck_monto_37 CHECK (monto_37 >= 0),
  PRIMARY KEY (ejercicio, calificacion_id),
  FOREIGN KEY (ejercicio, calificacion_id) REFERENCES calificacion (ejercicio, id) ON DELETE CASCADE
);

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

