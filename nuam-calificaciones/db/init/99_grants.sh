#!/bin/bash
# Permisos mínimos para el rol de la aplicación. La bitácora queda solo con INSERT y SELECT.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v app="$APP_DB_USER" <<'SQL'
GRANT USAGE ON SCHEMA public TO :"app";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app";
REVOKE UPDATE, DELETE, TRUNCATE ON bitacora FROM :"app";
-- Los documentos de carga (DOC-AAAA-NNNNNN) nunca se eliminan; su código además es inmutable por trigger.
REVOKE DELETE, TRUNCATE ON carga_lote FROM :"app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app";
SQL
