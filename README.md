# Arpa virtual

Arpa que se toca con las manos frente a la cámara. TypeScript sin frameworks, MediaPipe para las manos y síntesis Karplus-Strong en un AudioWorklet.

## Probarla en tu equipo

```sh
bun install
bun run dev      # http://localhost:5173
```

La primera compilación descarga el modelo de manos (7,8 MB) y comprueba su integridad. La cámara exige `localhost` o HTTPS.

Comprobaciones: `bun run check`, `bun run lint`, `bun run test`, `bun run fmt`.

## Desplegar en Cloudflare Workers

Es un Worker de solo archivos estáticos. Se configura en `wrangler.jsonc` y las cabeceras de seguridad están en `src/_headers`.

Desde tu equipo (Wrangler necesita Node.js 22.19 o posterior):

```sh
bunx wrangler login   # solo la primera vez
bun run preview       # lo prueba en local, con las cabeceras reales
bun run deploy
```

Para desplegar con cada `git push`, conecta este repositorio a un Worker en el panel de Cloudflare y usa:

| Ajuste | Valor |
| --- | --- |
| Build command | `bun run build` |
| Deploy command | `bun run release` |

Cada despliegue lleva como mensaje el del último commit.

## Módulos

| Archivo | Función |
| --- | --- |
| `src/tracking.ts` | Cámara, HandLandmarker e identidad de cada mano |
| `src/hand-input.ts` | Pasa los puntos de la mano a coordenadas del lienzo |
| `src/physics.ts` | Estirar cuerdas, cruce dedo-cuerda, histéresis y cooldown |
| `src/harp-state.ts` | Cuerdas, nota según el largo, escalas y vibración |
| `src/karplus-strong.ts` | Síntesis, probada sin navegador |
| `src/karplus-strong-processor.ts` | AudioWorkletProcessor |
| `src/audio-engine.ts` | AudioContext, ganancia y limitador |
| `src/renderer.ts` | Canvas 2D: cuerdas, partículas y manos |
| `src/main.ts` | Une los módulos y la interfaz |

## Cómo se toca

- Pellizca con ambas manos y sepáralas: aparece una cuerda con su nota. Al abrir una mano queda colgada.
- La nota depende del largo: 24 notas de la escala C, D, Eb, G, Ab, de C2 (larga) a G6 (corta).
- Cruza la cuerda con los dedos. La velocidad controla volumen y brillo.
- Mantén un pellizco 900 ms sobre una cuerda para quitarla.
- Con ratón: arrastra para estirar y pasa por encima para tocar.

## Decisiones

- La línea de retardo añade un filtro pasa-todo fraccionario. Con `N` redondeado, las notas agudas desafinan.
- El umbral de pellizco (0,045) baja si la mano está lejos, en proporción a la palma.
- La mano que pellizca no toca cuerdas, ni durante los 180 ms siguientes.
- MediaPipe recibe un lienzo, no el vídeo: con la cámara reescalada, los puntos salían desplazados.
