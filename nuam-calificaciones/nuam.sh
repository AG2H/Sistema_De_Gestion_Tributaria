#!/usr/bin/env bash
# NUAM - Sistema de Gestión Tributaria (calificaciones tributarias) — equivalente de nuam.ps1 para macOS y Linux.
# Uso: ./nuam.sh [iniciar|detener|estado|logs|respaldar|restaurar [archivo]|limpio]
set -u
cd "$(dirname "$0")"
ACCION="${1:-iniciar}"
PROYECTO="nuam-calificaciones"
ENVF=".env"

info()  { printf '\033[36m[NUAM]\033[0m %s\n' "$*"; }
ok()    { printf '\033[32m[ OK ]\033[0m %s\n' "$*"; }
aviso() { printf '\033[33m[AVISO]\033[0m %s\n' "$*"; }
falla() { printf '\033[31m[ERROR]\033[0m %s\n' "$*"; exit 1; }

get_env() { # clave defecto
  local v; v=$(grep -E "^[[:space:]]*$1[[:space:]]*=" "$ENVF" 2>/dev/null | tail -1 | sed -E "s/^[^=]*=[[:space:]]*//; s/[[:space:]]+$//")
  [ -n "$v" ] && echo "$v" || echo "$2"
}
set_env() { # clave valor
  if grep -qE "^[[:space:]]*$1[[:space:]]*=" "$ENVF" 2>/dev/null; then
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENVF" > "$ENVF.tmp" && mv "$ENVF.tmp" "$ENVF"
  else
    echo "$1=$2" >> "$ENVF"
  fi
}
hex() { openssl rand -hex "$1" 2>/dev/null || head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

puerto_libre() { # 0 = libre
  if command -v lsof >/dev/null 2>&1; then ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else ! (exec 3<>/dev/tcp/127.0.0.1/"$1") 2>/dev/null; fi
}

asegurar_docker() {
  command -v docker >/dev/null 2>&1 || falla "Docker no está instalado. Instálalo desde https://www.docker.com/products/docker-desktop/ y vuelve a ejecutar."
  docker info >/dev/null 2>&1 || falla "Docker está instalado pero no está iniciado. Ábrelo, espera a que diga 'Engine running' y reintenta."
  docker compose version >/dev/null 2>&1 || falla "Se necesita Docker Compose v2 (viene con Docker Desktop reciente)."
  ok "Docker listo."
}

asegurar_env() { # devuelve 0 si lo creó
  [ -f "$ENVF" ] && return 1
  info "No existe .env: se crea uno nuevo con claves aleatorias (solo para desarrollo)."
  {
    echo "# Generado automáticamente por nuam.sh. NO subir a git (está en .gitignore)."
    echo "POSTGRES_PASSWORD=$(hex 16)"
    echo "APP_DB_PASSWORD=$(hex 16)"
    echo "JWT_KEY=$(hex 48)"
    echo "# En un entorno real debe ser true (RNF-01). En la demo local queda en false."
    echo "MFA_OBLIGATORIO=false"
    echo "DEMO_PASSWORD=Demo#2026"
    echo "WEB_PORT=8088"; echo "API_PORT=8089"; echo "DB_PORT=55432"; echo "HTTPS_PORT=8443"
  } > "$ENVF"
  ok ".env creado."
  return 0
}

limpiar_volumen_anterior() {
  if [ -n "$(docker volume ls -q --filter "name=${PROYECTO}_nuam_pgdata" 2>/dev/null)" ]; then
    aviso "Había una base de datos de una ejecución anterior con otras claves. Se reinicia (son datos de demostración)."
    docker compose down -v >/dev/null 2>&1
  fi
}

asegurar_puertos() {
  [ -n "$(docker compose ps -q 2>/dev/null)" ] && return
  local usados=" " clave def p q
  for par in WEB_PORT:8088 API_PORT:8089 DB_PORT:55432 HTTPS_PORT:8443; do
    clave=${par%%:*}; def=${par##*:}; p=$(get_env "$clave" "$def")
    if [[ "$usados" == *" $p "* ]] || ! puerto_libre "$p"; then
      q=$((p+1)); while { [[ "$usados" == *" $q "* ]] || ! puerto_libre "$q"; } && [ "$q" -lt $((p+200)) ]; do q=$((q+1)); done
      aviso "El puerto $p ($clave) está ocupado por otro programa. Se usará el $q."
      set_env "$clave" "$q"; p=$q
    fi
    usados="$usados$p "
  done
}

esperar_web() {
  local url="http://127.0.0.1:$1/health" i
  for i in $(seq 1 80); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$url" 2>/dev/null)" = "200" ] && { echo; return 0; }
    printf '.'; sleep 3
  done
  echo; return 1
}

resumen() {
  local web pass; web=$(get_env WEB_PORT 8088); pass=$(get_env DEMO_PASSWORD 'Demo#2026')
  printf '\n\033[32m=============================================================\n  Listo. Abre:  http://localhost:%s\n=============================================================\033[0m\n\n' "$web"
  echo "  Usuarios de demostración (contraseña de todos: $pass)"
  echo "    analista.tributario   Analista Tributario   (consulta, ingresa, calcula)"
  echo "    analista.operaciones  Analista de Operaciones (cargas masivas CSV)"
  echo "    supervisor            Supervisor            (modifica con justificación, elimina)"
  echo "    auditor               Auditor               (solo lectura y bitácora)"
  echo "    admin                 Administrador TI      (usuarios)"
  echo; echo "  Otros comandos: ./nuam.sh detener | estado | logs | respaldar | restaurar | limpio"; echo "  Datos 100 % sintéticos y claves solo de desarrollo."; echo
}

iniciar() {
  asegurar_docker
  if asegurar_env; then limpiar_volumen_anterior; fi
  asegurar_puertos
  info "Construyendo y levantando los contenedores (la primera vez tarda 5 a 15 minutos)."
  docker compose up -d --build || falla "docker compose falló (¿sin internet, sin espacio en disco o puerto ocupado?)."
  info "Esperando a que el sistema responda..."
  esperar_web "$(get_env WEB_PORT 8088)" || { docker compose ps; falla "El sistema no respondió a tiempo. Mira los registros: ./nuam.sh logs"; }
  resumen
  web=$(get_env WEB_PORT 8088)
  if command -v open >/dev/null 2>&1; then open "http://localhost:$web"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "http://localhost:$web" >/dev/null 2>&1; fi
}

echo; echo "  NUAM · Sistema de Gestión Tributaria (calificaciones) · Proyecto Integrado TIHV43"; echo
case "$ACCION" in
  iniciar) iniciar ;;
  detener) asegurar_docker; docker compose down; ok "Detenido. Los datos de la base se conservan (./nuam.sh limpio los borra)." ;;
  estado)  asegurar_docker; docker compose ps ;;
  logs)    asegurar_docker; docker compose logs -f --tail 100 ;;
  respaldar)
    asegurar_docker; mkdir -p respaldos
    [ -n "$(docker compose ps -q db 2>/dev/null)" ] || falla "El sistema no está levantado. Inicia con ./nuam.sh y vuelve a intentar."
    f="respaldos/nuam_$(date +%Y%m%d_%H%M%S).dump"
    docker compose exec -T db sh -c 'pg_dump -U nuam_owner -d calificaciones -Fc -f /tmp/respaldo.dump' || falla "No se pudo generar el respaldo."
    docker compose cp db:/tmp/respaldo.dump "$f" >/dev/null && docker compose exec -T db rm -f /tmp/respaldo.dump
    ok "Respaldo creado: $f ($(du -h "$f" | cut -f1))" ;;
  restaurar)
    asegurar_docker
    f="${2:-}"; [ -z "$f" ] && f=$(ls -1t respaldos/*.dump 2>/dev/null | head -1)
    [ -n "$f" ] && [ -f "$f" ] || falla "No hay respaldo. Uso: ./nuam.sh restaurar [archivo.dump]"
    aviso "Se reemplazarán TODOS los datos actuales por los de $f."
    read -r -p "Escribe SI para continuar: " r; [ "$r" = "SI" ] || { info "Cancelado."; exit 0; }
    seg="respaldos/antes_de_restaurar_$(date +%Y%m%d_%H%M%S).dump"
    docker compose exec -T db sh -c 'pg_dump -U nuam_owner -d calificaciones -Fc -f /tmp/seg.dump' && docker compose cp db:/tmp/seg.dump "$seg" >/dev/null && info "Copia de lo que había antes: $seg"
    docker compose stop api >/dev/null
    docker compose cp "$f" db:/tmp/restaurar.dump >/dev/null
    docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -q -U nuam_owner -d calificaciones -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO nuam_app;" && pg_restore -U nuam_owner -d calificaciones --no-owner --exit-on-error /tmp/restaurar.dump && rm -f /tmp/restaurar.dump' || { docker compose start api >/dev/null; falla "La restauración falló. Para volver a lo anterior: ./nuam.sh restaurar $seg"; }
    docker compose start api >/dev/null
    esperar_web "$(get_env WEB_PORT 8088)" && ok "Restaurado desde $f." || falla "Restaurado, pero el sistema no responde. Mira ./nuam.sh logs" ;;
  limpio)  asegurar_docker
           aviso "Esto elimina los contenedores y TODOS los datos de la base de demostración."
           read -r -p "Escribe SI para continuar: " r; [ "$r" = "SI" ] || { info "Cancelado."; exit 0; }
           docker compose down -v; iniciar ;;
  *) echo "Uso: ./nuam.sh [iniciar|detener|estado|logs|respaldar|restaurar [archivo]|limpio]"; exit 1 ;;
esac
