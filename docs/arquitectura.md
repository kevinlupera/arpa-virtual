# Arquitectura

El arpa es una página estática en TypeScript, sin frameworks ni servidor. Todo ocurre en el navegador.

## Recorrido de un fotograma

```mermaid
flowchart LR
  camara[Cámara] --> tracking[tracking.ts]
  tracking -->|21 puntos por mano| input[hand-input.ts]
  raton[Ratón o pantalla táctil] --> physics
  input -->|píxeles del lienzo| physics[physics.ts]
  physics <--> state[harp-state.ts]
  physics -->|eventos| main[main.ts]
  main --> audio[audio-engine.ts]
  audio --> worklet[karplus-strong-processor.ts]
  state --> renderer[renderer.ts]
```

El dibujo sigue el ritmo de la pantalla. La detección de manos solo se ejecuta cuando llega un fotograma nuevo de la cámara.

## Módulos

| Archivo | Función |
| --- | --- |
| `src/main.ts` | Une los módulos, los controles y el bucle de dibujo |
| `src/tracking.ts` | Cámara, MediaPipe e identidad estable de cada mano |
| `src/hand-input.ts` | Pasa los puntos de la mano a píxeles del lienzo y descarta los dedos doblados |
| `src/physics.ts` | Pellizcos, estiramiento y cruces dedo-cuerda. Emite eventos |
| `src/harp-state.ts` | Cuerdas, escalas, nota según el largo y vibración |
| `src/audio-engine.ts` | AudioContext, volumen, limitador y recorte suave |
| `src/karplus-strong.ts` | Síntesis de cada cuerda |
| `src/karplus-strong-processor.ts` | Conecta la síntesis con el hilo de audio |
| `src/renderer.ts` | Cuerdas, partículas, manos e imagen de la cámara |

`physics.ts`, `harp-state.ts` y `karplus-strong.ts` no usan el navegador, así que se prueban directamente con `bun test`.

## Gestos

**Pellizco.** Se mide la distancia entre las puntas del pulgar (4) y el índice (8), como fracción del ancho de la imagen.

- Se cierra por debajo de 0,045 y se abre al superar 1,45 veces ese valor. El margen evita que el temblor lo corte.
- Con la mano lejos, el umbral baja al 30 % del tamaño de la palma. Así, unos dedos separados pero pequeños no cuentan como pellizco.

**Crear una cuerda.** Empieza cuando pellizcan las dos manos y termina cuando se abre una. Cada extremo queda donde su mano se vio cerrada por última vez. Hay que abrir ambas manos antes de crear otra.

**Tocar.** Se comprueba si el recorrido del dedo entre dos fotogramas corta la cuerda, de modo que un movimiento rápido no se la salta. Para evitar repeticiones:

- el mismo dedo espera 120 ms y debe alejarse de la cuerda;
- varios dedos no repiten la misma cuerda en 50 ms;
- la mano que pellizca no toca, ni durante los 180 ms siguientes.

Si un dedo cruza varias cuerdas en un fotograma, suenan una tras otra y no a la vez.

## Nota según el largo

El largo se mide como fracción del lado mayor de la ventana: 0,05 da la nota más aguda y 0,75 la más grave. Entre ambos se usa la raíz cuadrada del largo, que deja más espacio a las notas agudas.

La nota se fija al soltar. Cambiar la ventana o el tamaño del arpa mueve las cuerdas, pero no las desafina.

Para añadir una escala, agrega sus semitonos a `SCALES` en `src/harp-state.ts` y una opción al selector de `src/index.html`.

## Sonido

Cada cuerda es una línea de retardo circular que se llena de ruido y se realimenta con un promedio amortiguado:

```
y[n] = damping × 0,5 × (buffer[i] + buffer[i + 1])
```

- **Afinación.** La línea solo admite longitudes enteras, y eso desafina las notas agudas. Un filtro pasa-todo aporta la fracción que falta. Las pruebas exigen menos de 3 cents de error entre C2 y G6.
- **Dinámica.** La velocidad del dedo controla la fuerza del ruido inicial y su brillo.
- **Voces.** Hay 32. Cada una se libera al quedar en silencio; si no hay ninguna libre, se reutiliza la más antigua.

## Decisiones que conviene conocer

- **MediaPipe recibe un lienzo, no el vídeo.** Cuando el navegador reescala la cámara, leer el vídeo directamente devolvía los puntos desplazados.
- **Un análisis por fotograma.** Repetir la misma imagen hacía parecer que el dedo iba más rápido.
- **GPU con alternativa en CPU.** Si la GPU falla o está emulada, la detección pasa a la CPU.
- **El modelo se publica como texto en base64.** Algunos alojamientos rechazan las extensiones binarias desconocidas.
