# Superficies: cuántos toques cuesta cada función (2026-12-15)

Fase V4 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`. Meta: un toque o
menos desde donde la persona ya está.

**Cómo se contó.** Leyendo el código de la estantería y del lector, no observando a
personas. Cuenta cada pulsación hasta que la función empieza; no cuenta desplazarse ni
escribir. «Antes» es el commit `194767a`; «Ahora», V4.

| Función | Desde | Antes | Ahora | Notas |
|---|---|---|---|---|
| Leer sin cuenta | Landing o bienvenida | 1 | 1 | Resuelto en V2 (`?probar=`). |
| Escuchar | Estantería | 3 la primera vez, 2 después | **1** | Antes solo costaba 1 en el libro destacado con un punto de escucha guardado. |
| Escuchar | Lector | 2 la primera vez, 1 después | igual | El aviso previo sigue en el lector. |
| Repaso del día | Estantería | 2 | **1** | El botón decía «Repasar» y solo abría el Herbario. |
| Repaso del día | Lector | 3 (Más, Herbario, Repasar) | igual | No se toca: repasar a media lectura la interrumpe. |
| Pegar texto | Estantería | 1 en Gratis, 2 en Lecta+ y prueba | igual | Abrir la hoja; después hay que pegar y pulsar «Leer ahora». |
| Compartir un enlace | Otra app | Compartir y «Importar y leer» | igual | Solo enlaces HTTPS; el texto sin enlace se ignora. Falta probarlo con la PWA instalada. |
| Guardar palabra | Lector, ratón | 2 | igual | Palabra y «Guardar». |
| Guardar palabra | Lector, táctil | 3 | igual | Presión larga, «Significado» y «Guardar». |

## Por qué «Escuchar» y «Repaso del día»

Guardar una palabra en táctil también cuesta 3, pero bajarlo cambia el gesto de consulta,
que el plan deja para V9.

## Qué cambió

- **Escuchar.** Botón con audífonos en cada libro y «Escuchar» en el destacado. Abre el
  libro y arranca donde quedó la lectura, o donde se dejó de oír si fue lo último. No sale
  en guías de papel, series, libros aún sin descargar ni navegadores sin motor de voz.
  - Pulsarlo acepta la voz del dispositivo, sin el aviso previo. La primera vez, el lector
    dice que Lecta no envía el texto a ningún servidor y dónde cambiar la voz.
  - La voz neural solo suena si ya estaba descargada y no se degradó por velocidad. El
    botón no promete segundo plano.
  - La pantalla de regreso (48 h) y la tarjeta de retomar (3 días) no salen al abrir para
    escuchar.
  - Cuando la voz desplaza la página, el reproductor ya no se esconde.
- **Repasar.** Abre la sesión con la primera tarjeta. La cifra del botón y la del globo del
  Herbario usan la misma cola que la sesión, así que ya no cuentan palabras marcadas como
  conocidas.

## Sin comprobar

- Sonido real en un iPhone y en el Z Flip5. En iOS la voz exige un toque y el libro tarda en
  abrir: se gasta una frase muda en el toque (`unlockSystemVoice`), sin probar en un equipo.
- Compartir desde otra app con la PWA instalada en el Z Flip5.
- Si la gente encuentra «Escuchar» sin ayuda (meta: 4 de 5).

Pruebas: `e2e/shelf-one-tap.spec.ts` (con la voz simulada).
