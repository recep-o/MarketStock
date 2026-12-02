# PazaryeriHub paneli: Vite ile derlenir, nginx ile servis edilir. /api ve /health istekleri API konteynerine
# yönlendirilir (aynı köken: SameSite=Strict oturum çerezi çalışır). Yapı bağlamı: panel/ klasörü.
FROM node:20-alpine AS build
WORKDIR /panel
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /panel/dist /usr/share/nginx/html
EXPOSE 80
