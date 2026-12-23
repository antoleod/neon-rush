# NEON RUSH

Juego web de 20 segundos y un solo toque: cambia entre dos ciudades de neón para esquivar barreras al ritmo de la música.

```
npm start        # http://localhost:8080
npm test
```

Necesita Node 24 o posterior. No hay nada que instalar ni compilar.

## Publicar

Cualquier alojamiento que ejecute un contenedor con **disco persistente** en `/data` (ahí vive el ranking, en SQLite) y **una sola instancia**. Debe servirse por HTTPS: compartir, copiar y la instalación como app lo exigen.

| Variable | Uso |
|---|---|
| `PUBLIC_URL` | Dirección final, por ejemplo `https://tudominio.com`. Se usa en las vistas previas de los enlaces. |
| `TRUST_PROXY=1` | Actívala solo si hay un proxy delante (casi todos los alojamientos). Los límites por IP la necesitan. |
| `DATA_DIR` | Carpeta de la base de datos. `/data` en el contenedor. |
| `PORT` | Puerto, 8080 por defecto. |

## Cómo está hecho

- `public/js/sim.js`: reglas y puntuación, deterministas. Una partida es solo `{seed, taps}`. El servidor la vuelve a simular y calcula él la puntuación; de ahí salen también los fantasmas y los clips. No detecta a un bot que juegue bien.
- `public/js/world.js`: escena Three.js y shaders. `audio.js`: música generada en vivo. `clip.js`: vídeo vertical 720x1280.
- `public/js/store.js`: progreso local, misiones, naves y API. Misiones, orbes y naves son cosméticos y viven en el dispositivo.
- `server.js`: estáticos, ranking, duelos (`/d/CODIGO`) y borrado de datos.

Si cambias las reglas de `sim.js`, vacía el ranking: las puntuaciones antiguas dejan de ser comparables.

Licencias: Three.js (MIT), Tilt Neon y Saira (SIL OFL 1.1).
