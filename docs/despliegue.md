# Despliegue

El arpa se publica en Cloudflare Workers como un Worker de solo archivos estáticos: <https://arpa-virtual.kevinlupera.workers.dev/>.

## Automático

Cada push a `main` se despliega solo. Antes de subir un cambio:

```sh
bun run fmt
bun run lint
bun run check
bun run test
bun run build
```

Ajustes en Cloudflare, en **Settings > Build**:

| Ajuste | Valor |
| --- | --- |
| Rama de producción | `main` |
| Build command | `bun run build` |
| Deploy command | `bun run release` |

`bun run release` usa el mensaje del último commit como mensaje del despliegue. `bunx wrangler deploy` también funciona, pero sin ese mensaje.

## Desde tu equipo

Wrangler necesita Node.js 22.19 o posterior.

```sh
bunx wrangler login   # solo la primera vez
bun run preview       # prueba local del Worker
bun run deploy
```

## Configuración

- `wrangler.jsonc`: nombre, URL `workers.dev`, Observability y carpeta publicada.
- `src/_headers`: política de contenido, permiso de cámara y caché.

Si añades un recurso externo, permítelo en `Content-Security-Policy`. Si no, el navegador lo bloqueará. Pruébalo con `bun run preview`, porque `bun run dev` no aplica esas cabeceras.

`frame-ancestors 'none'` impide insertar el arpa en otra web con un iframe.

## Problemas frecuentes

| Síntoma | Qué revisar |
| --- | --- |
| "No URLs enabled" | Que haya terminado un despliegue y que `workers.dev` esté activo en **Settings > Domains & Routes** |
| Observability no muestra registros | Es normal: los archivos estáticos no ejecutan código del Worker, así que no generan registros |
| La compilación falla al descargar el modelo | Que haya acceso a `storage.googleapis.com` |
| "El modelo descargado no es el esperado" | El archivo cambió o llegó incompleto. Repite la compilación antes de tocar la huella en `scripts/fetch-model.ts` |
| La cámara no se abre | El permiso del navegador, y que la página use HTTPS o `localhost` |
