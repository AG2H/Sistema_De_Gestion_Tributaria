# Etapa 1: compilar la SPA (Angular 17) con dependencias fijadas por package-lock.json
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run test:logic && npx ng build --configuration production

# Etapa 2: servir con nginx (sin privilegios de root en los procesos de trabajo)
FROM nginxinc/nginx-unprivileged:1.27-alpine
USER root
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/nuam.conf
COPY --from=build /app/dist/nuam-web/browser /usr/share/nginx/html
RUN chown -R 101:101 /usr/share/nginx/html
USER 101
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q --spider http://127.0.0.1/ || exit 1
