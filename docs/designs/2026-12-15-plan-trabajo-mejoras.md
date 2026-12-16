# Plan de trabajo: mejoras recomendadas (2026-12-15)

Deriva de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`, de su línea base
(`docs/metricas/2026-12-linea-base.md`) y del estado del árbol al 2026-12-15 (último deploy
`cb1f5682`). No inventa fases nuevas: ordena las que faltan, cierra huecos técnicos y pone
la validación y la distribución antes de construir más superficies.

Regla vigente del plan v2: con ~6 cuentas reales y 12 visitas/mes ninguna tasa decide.
Hasta ~50 altas/mes, las fases se aprueban con evidencia cualitativa (test de 5 s, sesiones
observadas, dispositivo) y las métricas solo se registran.

## 1. Orden y dependencias

```
P0 (0.0 CI en verde primero; el resto en paralelo)

P2 validación V2–V4 ─┐
                     ├─► punto de control D3 ─► P3 V5 «Sesión de hoy» ─► V6
D1/D2 ─► D3 canal ───┘

V7, V8: cuando haya hueco          V9: si P2 muestra que la consulta no se descubre
```

- **P0**: 0.0 (CI en verde) va antes que cualquier otro cambio de código; sin él, la
  verificación de §5 no se cumple en CI. Los demás puntos son pequeños e independientes.
- **P1 (D1/D2/D3)** es el cuello de botella real y lo ejecuta Luis; no depende de código.
- **P2** valida lo ya desplegado (V2, V3, V4) antes de apilar V5 encima. No espera a P1.
- **Punto de control D3** (plan v2, §4): si ningún canal trae visitas, se revisan mensaje y
  público antes de construir V5 y V6.
- **P3 (V5)** es la siguiente fase de producto; requiere el punto de control y las decisiones
  #3, E y F de §4.
- **P4** no depende del volumen: V6 va después de V5, V7 y V8 cuando haya hueco y V9 solo si
  P2 lo justifica. Requiere las decisiones #4/#5/#6.

## 2. Fases

### P0. Cierre técnico inmediato (0.0 primero, el resto en paralelo)

| # | Qué | Archivos / comando | Salida verificable |
|---|---|---|---|
| 0.0 | **CI de `main` en verde** (hecho el 2026-12-15; detalle abajo) | `src/client/lib/article-import.test.ts`, `.github/workflows/ci.yml`, `playwright.config.ts` / `wrangler.jsonc`, `docs/flaky-tests.md` | Una corrida de CI en `main` con los 4 jobs en verde y los `@smoke` de WebKit ejecutados |
| 0.1 | **Hecho el 2026-12-15** (`5f849a3`, versión `242c07ee`): POST a páginas estáticas → 303 a la misma URL | `src/worker/canonical-host.ts`, `.test.ts`, `src/worker/index.ts` | `pnpm gate` verde; tras deploy, `POST /inicio/` → 303 (hoy 405) y un GET normal sigue 200 |
| 0.2 | Corregir el contraste del aviso de error del panel «Tu Kindle», que rompe «Recorrido 9» de `critical-journeys`: 2,52 (`#9e3a23` sobre `#141b2b`; mínimo 4,5). `.kindle-panel` reasigna `--vermilion` pero no `--danger`, que se resuelve en la raíz | Reasignar `--danger` en `.kindle-panel` (`src/client/styles/app.css`); el aviso está en `KindleAppearancePanel.tsx:385` | «Recorrido 9» en verde y ninguna otra prueba de `critical-journeys` rota (el archivo tiene 10) |
| 0.3 | **Cerrado (recomendado, decisión B):** el día de los eventos V1 se queda en UTC. Ya está documentado en V1 del plan v2 («Límites conocidos»). Pasarlo a CDMX obligaría a cambiar también lecturas y repasos en `retention-stats.mjs`, y los eventos ya guardados seguirían en UTC | — | Ninguna |
| 0.4 | Prueba manual de la app Android nativa contra producción (login, biblioteca, lectura, sync básica) con una cuenta **ya verificada y con contraseña**: según la prueba del 2026-12-04, alta y enlace mágico no funcionan en la app por Turnstile. La voz del sistema tampoco existe en ese WebView. No bloquea nada | `docs/designs/2026-12-04-app-movil-nativa.md` | Nota de resultado en ese documento y pendientes concretos listados |

**Detalle de 0.0 y 0.2** (hechos el 2026-12-15; CI de `main` en verde en la corrida 49695174273, `25626f1`: 4 jobs, E2E 50/50 con los `@smoke` de WebKit):

- `article-import.test.ts`: en Node 22, jsdom no reconoce el `Blob` nativo que produce el zip y
  guarda el texto `[object Blob]`. Es del entorno de pruebas; los navegadores no se ven afectados.
  CI pasa a Node 24, la versión local.
- e2e: el binding `"ai"` obligaba a `vite preview` a abrir una sesión remota con
  `CLOUDFLARE_API_TOKEN`. `playwright.config.ts` fija `CLOUDFLARE_VITE_FORCE_LOCAL=true`, sin secret.
- Pruebas desactualizadas que el e2e caído ocultaba: `community` y `paper-reading` pulsaban
  «Escuchar» (V4) en lugar de «Opciones del libro»; «Recorrido 9» medía el contraste a media
  animación de entrada.
- `ScreenShelf.test.ts`: sondea en vez de esperar una sola vez; registrada en `docs/flaky-tests.md`.
- 0.2: `--danger` reasignado en `.kindle-panel`.

No toca migraciones ni secrets. Cada punto es un commit atómico si aplica.

### P1. Distribución e investigación (Luis; unas 7 semanas de calendario)

| # | Tarea | Salida verificable |
|---|---|---|
| 1.1 | **D1:** conversar 15–20 min con las personas reales que acepten (objetivo ≥3). Preguntas: cómo llegaron, qué leían, por qué dejaron de abrir Lecta, cómo se la explicarían a un amigo. Sin nombres ni correos | `docs/investigacion/2026-12-conversaciones.md` con frases textuales y a quién buscar primero; alimenta decisiones #7 y #8 |
| 1.2 | **D2:** dar de alta `lectal.app` en Google Search Console y enviar `/sitemap.xml`; pegar `/inicio/` en WhatsApp y comprobar título + imagen | Captura/nota de Search Console e índice; preview de WhatsApp verificado |
| 1.3 | **D3:** elegir el primer canal (decisión #8) y publicar una semana por canal como creador, respetando normas de autopromoción; dos ganchos: `/nivel/` («¿puedo leer este libro en inglés?») y `/inicio/` («leer ya un clásico y consultar palabras difíciles») | `docs/metricas/distribucion.md` con una fila por publicación (fecha, canal, gancho, UTM, visitas, altas, comentarios); logro: 3 canales probados y uno elegido para insistir 4 semanas, o conclusión escrita; referencia ≥200 visitas/mes (desde 12) |

Calendario de D3: 3 semanas para probar tres canales y 4 para insistir en el elegido. El punto de
control previo a P3 se decide al terminar las 3 primeras; la insistencia sigue en paralelo.

Medición lista: los enlaces van a `/inicio/?utm_source=…` o `/nivel/?utm_source=…`; `pnpm landing:stats --days 14` separa por fuente.

### P2. Validación de lo ya desplegado (V2–V4; 1 semana)

Ejecutar antes de V5; el resultado decide ajustes de landing/aviso, no reabre el diseño.

| # | Prueba | Criterio de salida |
|---|---|---|
| 2.1 | Test de 5 segundos a 5 personas fuera del proyecto sobre `/inicio/` | ≥4 dicen qué es Lecta y qué harían primero |
| 2.2 | Sesión observada (5 personas nuevas): llegar a leer el primer párrafo sin ayuda | ≥4 de 5; anotar dónde dudan |
| 2.3 | Sesión observada: encontrar «Escuchar» y «Repasar» en la estantería; guardar primera palabra y entender el aviso V3; encontrar la palabra guardada al crear cuenta | ≥4 de 5 en cada tarea; ninguna lectura interrumpida por el aviso |
| 2.4 | Sesión observada: consultar el significado de una palabra sin ayuda, como tarea propia | Se anota cuántas de 5 lo logran; si ≥2 no lo descubren, se activa V9 |
| 2.5 | Pruebas de dispositivo: sonido en iPhone y en Z Flip5; `share_target` con la PWA instalada en Z Flip5 | Actualizar «Sin comprobar» de `docs/auditoria/superficies-2026-12.md`; si `share_target` falla, abrir incidencia separada |
| 2.6 | Registrar tropiezos repetidos (sin arreglarlos en caliente) | `docs/investigacion/2026-12-sesiones-observadas.md` con una lista priorizada que alimente V9 o ajustes de P4 |

### P3. V5 «Sesión de hoy» (código; 2–3 días + 1 semana de uso)

**Requisito:** punto de control D3 superado (§1).

**Decisiones previas de Luis:**
- **#3:** duración por defecto (recomendada 10 min, ajustable en Tú).
- **E:** qué pasa con el anillo de meta semanal que ya existe en Biblioteca (`Shelf.tsx`).
  Recomendado: el de «Hoy» lo sustituye y la meta semanal queda en Tú y Camino. Con los dos habría
  dos anillos con reglas distintas (un día cuenta desde 1 min) y V6 quedaría contradicha.
- **F:** qué cierra el anillo si la duración se baja de 10 min. La sesión cerrada de la métrica
  norte exige ≥ 10 min. Recomendado: el anillo sigue la duración elegida y la métrica norte no
  cambia; «anillos cerrados» y «sesiones cerradas» se reportan como cifras distintas.

Alcance:
- Tarjeta arriba en Biblioteca con una sola acción principal: «Hoy: 10 min · seguir *X*» y, si hay vencidas, «+ repaso de N palabras» (N ≤ 3). Anillo que se cierra con la sesión cerrada de §2 del plan v2, con la duración que fije la decisión F.
- Reutiliza última posición, `reviewQueue` (`learn.ts`), minutos de `reading-activity` y «Escuchar» de V4. La duración
  se guarda en `dailyGoalMs` de `reading-goal.ts` (admite 1, 3, 5 y 10 min; 15 habría que
  añadirlo), no en una clave nueva. Ojo: ese valor también decide qué día cuenta para la meta semanal, hoy
  1 min por defecto; subirlo a 10 la vuelve más exigente. Gratis: no depende de `GET /api/study-plan`.
- Repaso: N ≤ 3 convive hoy con «Dosis de hoy: 5 palabras» del menú (`AppNav.tsx`). Unificar la cifra
  o el texto en esta fase para no anunciar dos dosis.
- Sin culpa: si ayer no se cerró, no se dice; sin cifras de racha en la tarjeta.
- **Lazy** (chunk bajo demanda) para respetar `check:size` (último dato ~189,4/205 kB gzip).
- Sin migración.

Paso y comprobación:
1. Hook/derivación pura de «sesión de hoy» (estado del día, objetivo de minutos, cola de repaso ≤3, siguiente acción) + pruebas unitarias herméticas.
2. Componente de tarjeta + anillo con tests de UI (estados: sin libro, con libro y vencidas, anillo cerrado).
3. Integración en Biblioteca + `aria` y foco; e2e de humo de la tarjeta.
4. Registro de anillos cerrados con los datos de V1, sin evento nuevo si alcanzan. Si F permite menos de 10 min, no alcanzan: se añade un evento a la lista cerrada existente, sin migración.
5. `pnpm gate` verde y deploy.

Salida: 5 personas la usan 7 días; ≥4 explican qué cierra el anillo sin explicarles; ≥3 lo cierran 3 días o más; preguntas abiertas anotadas.

### P4. Simplificación y contenido (V6 tras V5; V7 y V8 cuando haya hueco; V9 condicional)

| Fase | Qué | Decisión | Salida |
|---|---|---|---|
| V6 | Poda de UI en primera capa: anillo + gato; tinta, sellos, rango, cofres y Exlibris a «Más» en Camino (sin borrar datos) | #4 (rec.: solo el gato) | Prueba de UI que fija indicadores por capa; sesión observada sin preguntas sobre marcadores |
| V7 | Test de 5 s `Herbario` vs `Palabras`; plegar 5 pestañas de Camino a 3 + «Más»; cambiar etiqueta solo si gana | #5 | Resultado escrito; literales de pruebas actualizados si cambia |
| V8 | ≥15 textos nuevos <10 min por idioma en «Lecturas de 10 min», con auditoría de derechos y `catalog-debrand` | #6 (rec.: inglés primero) | ≥3 de 5 terminan uno de una sentada |
| V9 | Solo si P2 muestra que ≥2 de 5 no descubren cómo consultar una palabra: pista única al abrir libro | — | 5 personas nuevas: ≥4 consultan sin ayuda |

## 3. Qué no se hace ahora

- Nuevas funciones de monetización (E9–E12 aún no se han mostrado a nadie; revisar cuando ≥30 pruebas hayan vencido).
- Refactor de `Reader.tsx` (4.416 líneas): deuda aceptada, solo si se toca esa zona.
- Limpieza del código dormido de pantalla/Series; no se toca.
- Nuevas migraciones o secrets: cualquier fase que los necesite se detiene y se pide autorización.

## 4. Decisiones que bloquean trabajo

| # | Fase | Decisión |
|---|---|---|
| A | P0.1 | ¿Se commitea y despliega el arreglo de POST→303 de `canonical-host`? **Sí (Luis, 2026-12-15); desplegado.** |
| B | P0.3 | Día de eventos V1: dejar UTC, ya documentado (recomendado), o pasar a CDMX |
| C | P3 | #3: duración por defecto de «Hoy» (rec. 10 min, ajustable en Tú) |
| D | P4 y D3 | #4, #5, #6 y #7/#8 del plan v2 (primera capa, etiqueta, idioma de contenido, público y canal) |
| E | P3 | ¿El anillo de «Hoy» sustituye al de meta semanal de Biblioteca? (rec. sí) |
| F | P3 | ¿El anillo sigue la duración elegida aunque sea menor de 10 min? (rec. sí, sin cambiar la métrica norte) |
| G | V2 (ya desplegada) | Confirmar #1 (*Marianela* como libro principal) y #2 (titular «Lee libros de verdad sin soltar el hilo») |

## 5. Verificación de cierre por fase

- `pnpm gate` en verde en cada cambio de código (typecheck + lint 0 warnings + test + build + `check:size`).
- CI de `main` en verde tras el push: `pnpm gate` local no basta, porque corre con otra versión de Node y sin e2e.
- E2E de humo (`@smoke`) y, cuando aplique, el e2e específico de la superficie tocada.
- Evidencia de salida escrita en el documento de la fase (sin nombres ni correos de participantes).
