# Arpa virtual

Un arpa que construyes y tocas en el aire, solo con una cámara web. Estira cuerdas entre las dos manos y crúzalas con los dedos para que suenen.

**[Probar el arpa](https://arpa-virtual.kevinlupera.workers.dev/)**

![Dos manos estiran seis cuerdas, cada una con su nota, y luego un dedo las recorre y suenan](docs/arpa.gif)

<sub>Grabación de la aplicación con manos simuladas.</sub>

## Cómo se toca

| Quiero | Con las manos | Con el ratón |
| --- | --- | --- |
| Crear una cuerda | Pellizca con ambas manos, sepáralas y suelta | Arrastra y suelta |
| Elegir la nota | Cuanto más larga, más grave | Igual |
| Tocar | Cruza la cuerda con los dedos | Pasa por encima |
| Tocar más fuerte y brillante | Muévete más rápido | Igual |
| Quitar una cuerda | Mantén un pellizco sobre ella casi un segundo | Mantén pulsado sobre ella |

La escala por defecto tiene 24 notas, C, D, Eb, G y Ab, desde C2 hasta G6. Arriba a la izquierda puedes elegir otra. En los ajustes están el tamaño del arpa, el volumen, el brillo y el umbral de pellizco.

## Empezar

Necesitas [Bun](https://bun.sh).

```sh
git clone https://github.com/kevinlupera/arpa-virtual
cd arpa-virtual
bun install
bun run dev      # http://localhost:5173
```

La primera compilación descarga el modelo de manos de MediaPipe (7,8 MB) y comprueba su integridad. La cámara solo funciona en `localhost` o con HTTPS.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `bun run dev` | Compila y sirve el arpa en local. Vuelve a ejecutarlo para ver los cambios |
| `bun run build` | Genera `dist/` |
| `bun run check` | Comprueba los tipos |
| `bun run lint` | Revisa el código con Biome |
| `bun run test` | Ejecuta las pruebas |
| `bun run fmt` | Da formato al código |
| `bun run preview` | Prueba el Worker en local, con sus cabeceras reales |
| `bun run deploy` | Compila y despliega en Cloudflare |

## Cómo funciona

- **Manos:** MediaPipe Hand Landmarker detecta 21 puntos por mano.
- **Gestos:** un motor propio detecta los pellizcos y calcula dónde cruza cada dedo una cuerda.
- **Sonido:** síntesis Karplus-Strong en un AudioWorklet, sin grabaciones.
- **Imagen:** Canvas 2D, sin frameworks.

Más detalle en:

- [Arquitectura](docs/arquitectura.md): módulos, gestos, sonido y decisiones técnicas.
- [Despliegue](docs/despliegue.md): Cloudflare Workers, cabeceras y problemas frecuentes.

## Privacidad

La imagen de la cámara se procesa en tu navegador y no se envía a ningún servidor. La página solo pide a terceros la tipografía, que viene de Google Fonts.

## Créditos

El seguimiento de manos usa [MediaPipe](https://github.com/google-ai-edge/mediapipe), con licencia Apache 2.0. La síntesis sigue el algoritmo de Kevin Karplus y Alex Strong (1983).
