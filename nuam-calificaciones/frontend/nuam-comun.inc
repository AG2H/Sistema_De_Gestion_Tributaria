  root /usr/share/nginx/html;
  index index.html;

  server_tokens off;
  client_max_body_size 11m;

  # Docker DNS: nginx arranca aunque el API aún no esté arriba (responde 502 hasta entonces).
  resolver 127.0.0.11 valid=10s ipv6=off;
  set $api_upstream http://api:8080;

  gzip on;
  gzip_comp_level 5;
  gzip_min_length 1024;
  gzip_vary on;
  gzip_types text/plain text/css application/javascript application/json image/svg+xml;

  # Cabeceras de seguridad. HSTS solo se emite cuando la conexión es HTTPS (ver map $nuam_hsts).
  add_header X-Content-Type-Options "nosniff" always;
  add_header Strict-Transport-Security $nuam_hsts always;
  add_header X-Frame-Options "DENY" always;
  add_header Referrer-Policy "no-referrer" always;
  add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;

  location /api/ {
    proxy_pass $api_upstream;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 5s;
    proxy_send_timeout 60s;
    proxy_read_timeout 60s;
    proxy_request_buffering on;
    add_header Cache-Control "no-store" always;
    add_header X-Content-Type-Options "nosniff" always;
  add_header Strict-Transport-Security $nuam_hsts always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
  }

  location = /health {
    proxy_pass $api_upstream;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_connect_timeout 3s;
    proxy_read_timeout 5s;
    add_header Cache-Control "no-store" always;
  }

  # Archivos con hash en el nombre: caché larga.
  location ~* \.(?:js|css|woff2?|ico|png|svg)$ {
    expires 1y;
    add_header Cache-Control "public, immutable";
    add_header X-Content-Type-Options "nosniff" always;
  add_header Strict-Transport-Security $nuam_hsts always;
    try_files $uri =404;
  }

  # SPA: cualquier otra ruta devuelve index.html (sin caché para tomar siempre la última versión).
  location / {
    add_header Cache-Control "no-cache" always;
    add_header X-Content-Type-Options "nosniff" always;
  add_header Strict-Transport-Security $nuam_hsts always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;
    try_files $uri $uri/ /index.html;
  }
