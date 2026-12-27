# Lecta — notas del proyecto

## Principios de trabajo con código (karpathy-guidelines)

Inspirados en las observaciones de Andrej Karpathy sobre errores típicos de LLMs al programar
(plugin `andrej-karpathy-skills`, MIT). Aplican a todo cambio; para tareas triviales, criterio propio.

1. **Piensa antes de programar.** Declara supuestos. Si hay varias interpretaciones, preséntalas
   en vez de elegir en silencio. Si algo no está claro, para y pregunta. Si existe un enfoque más
   simple, dilo.
2. **Simplicidad primero.** Solo lo pedido: sin abstracciones para un único uso, sin
   configurabilidad no solicitada, sin manejo de errores para escenarios imposibles. Si algo
   podría ser 50 líneas y tiene 200, reescríbelo.
3. **Cambios quirúrgicos.** Toca solo lo necesario y respeta el estilo existente. No «mejores»
   código, comentarios ni formato ajenos. El código muerto que no es tuyo se menciona, no se borra.
   Quita solo los imports, variables y funciones que tu cambio dejó huérfanos. Cada línea
   modificada debe poder rastrearse hasta la petición.
4. **Ejecución guiada por objetivos.** Define el criterio verificable antes de codificar: un test
   que reproduzca el bug y luego pase; tests antes y después de un refactor. Para tareas de varios
   pasos, enuncia un plan corto con una comprobación por paso. Un criterio débil («que funcione»)
   obliga a preguntar constantemente.

## Convenciones de Testing y CI

- **Herramientas de Bun (2026-12-27)**: `bun test`, `bun lint`, `bun check` y `bun fmt` (Bun 1.5.0 fijado en `devDependencies`) reemplazan a Vitest, la CLI de ESLint, `tsc --noEmit` y Prettier. pnpm, Vite, Playwright y los scripts de Node no cambian. Las pruebas siguen importando de `"vitest"`: Bun sirve ese módulo con la semántica de Vitest (`vi.mock`, `vi.fn`) y sus tipos salen de `bun-types/vitest`; no pasarlas a `bun:test`, que se comporta como Jest. `bun lint` lee `eslint.config.js` (por eso siguen sus paquetes) y `bun fmt` lee `.prettierrc`.
- **`bunfig.toml` lleva `env = false`**: Bun carga `.env` solo y ahí `DATABASE_URL` es producción. No quitarlo.
- **Entorno de cada prueba**: `node` por defecto; toda prueba de `src/client/**` empieza con `// @vitest-environment jsdom` (o `node` si no toca el DOM). `scripts/test-preload.ts` quita el `Worker` global de Bun, que Node y jsdom no tienen.
- **Procesos y memoria**: `pnpm test` usa `--parallel=4` (procesos aparte, cada archivo aislado) y CI `--parallel=2 --retry=1`, para no agotar la memoria en runners de 2 vCPUs. Un archivo: `pnpm test <ruta>`. `bun test` sin `--parallel` falla con la suite entera (~264 pruebas): comparte globales entre archivos y no usa el script de `package.json`.
- **Regla de cobertura Ratchet (`pnpm coverage:ratchet`)**: los umbrales viven en `scripts/coverage-thresholds.json` y los exige `scripts/coverage-check.mjs` (`pnpm test:coverage`), porque Bun solo admite un umbral global. Solo aumentan, jamás disminuyen. Un archivo que ninguna prueba carga cuenta con 0 % de líneas. Bun no mide ramas: el `branches: 60` de `page-gesture.ts` pasó a líneas y funciones ≥ 90. Nuevos módulos deben nacer con pruebas unitarias herméticas.
- **CI Paralelizado en 4 Jobs (`.github/workflows/ci.yml`)**: `static` (check + lint, 5m), `unit` (cobertura con `bun test`, 10m), `build` (compilación y check:size, 8m) corren en paralelo desde t=0; `e2e` (Playwright, 15m) descarga el artefacto `dist/` tras el build.
- **Pruebas E2E y Tag `@smoke`**: `e2e/smoke-journeys.spec.ts` cubre los 3 recorridos críticos (apertura EPUB, TTS y sincronización de estado entre contextos). En CI, el proyecto WebKit ejecuta exclusivamente tests con `@smoke` (`pnpm test:e2e:smoke`), mientras Chromium corre la suite completa.
- **Guardia de la posición del lector (`e2e/reader-position.spec.ts`)**: importa `fixtures/scroll.epub` (generado por `scripts/make-scroll-fixture.mjs`), lee a media página, espera el guardado perezoso, recarga, abre el libro **desde la estantería** y exige el mismo párrafo con el mismo desplazamiento dentro de él, dos aperturas seguidas. Reimportar el EPUB en cada reapertura era el paso frágil (parsea el zip y pega contra la API simulada del arnés), no la app: se reabre pulsando el libro. Falla con `desplazamiento dentro del párrafo: antes 229px, después 0px` si se pierde la fracción intra-párrafo.
- **El service worker no recarga la primera visita**: `registerServiceWorker` (`src/client/lib/sw-register.ts`) sólo recarga en `controllerchange` si la página **ya estaba** controlada. `public/sw.js` hace `skipWaiting()` y `clients.claim()`, así que en la primera visita el SW tomaba el control y recargaba la página encima de la importación del libro, la primera sección o la posición restaurada (rompía `smoke-journeys` de forma intermitente). Un arnés e2e que necesite inmunidad total puede stubear `navigator.serviceWorker.register`.
- **Navegación del SW sin abort + aviso `LECTA_NAV_STALE`**: si la red tarda más de `NAVIGATION_TIMEOUT_MS` (3500 ms) se sirve el `index.html` guardado *sin cortar el fetch*; cuando la copia fresca llega se guarda en caché y se avisa `LECTA_NAV_STALE` — el cliente recarga sólo en los primeros 45 s de sesión (`NAV_STALE_WINDOW_MS`), después la copia ya queda para la próxima apertura. `/sw-manifest.json` y `/manifest.webmanifest` están excluidos del fetch handler (siempre a red): el install/activate pide el manifiesto con `?v=<ts>` porque sus propios fetch los intercepta el SW viejo activo, que si no le serviría el manifiesto del deploy anterior desde caché. Por la misma razón el install **no** precachea `/` ni `/index.html` directo: pide `/__lecta_shell__` (`shellRequest()`, ruta que el SW viejo no trata como navegación → cae a la red → el fallback SPA devuelve el HTML del deploy vigente) y lo guarda con `cache.put` bajo ambas claves. Pedirlas directo dejaba al SW viejo servir el HTML anterior por el fallback de red lenta y el precaché quedaba envenenado con la versión vieja hasta borrar caché. El precaché del install tolera fallos por archivo (`cache.add` individual); un `cache.addAll` todo-o-nada descartaba el SW nuevo ante un solo 404.
- **Política de Flaky Tests (`docs/flaky-tests.md`)**: Pruebas con fallos intermitentes se registran con causa raíz. Si un test acumula 3 reintentos en 2 semanas, se aísla con `.fixme` y se programa su corrección.
- **Smoke Tests Post-Deploy (`deploy-smoke.yml`)**: Verificación automática post-despliegue con `pnpm smoke:auth` y `pnpm smoke:sync` usando exponential backoff en `/api/health` para absorber la propagación de Cloudflare Workers, autenticación sobre cuenta canónica (UPSERT idempotente) y reporte automático de issues con etiqueta `smoke-regression` ante fallos.

## Verificación

- `pnpm check` (tipos de cliente + worker + MCP; `pnpm typecheck` es un alias), `pnpm lint`, `pnpm test`, `pnpm build`.
- `pnpm fmt` / `pnpm fmt:check`: el repo **no** está formateado entero (~850 archivos cambiarían) y el gate no lo exige. No correr `pnpm fmt` sin rutas dentro de otro cambio: mueve las líneas de `docs/auditoria/claims.json`. El pre-commit solo formatea CSS y JSON.
- `pnpm gate` corre las pruebas con `scripts/test-trace.mjs`: si fallan, deja el log
  completo en `artifacts/test-failures/<fecha>.log` y resume en la terminal el
  archivo y la prueba. (Existe porque un fallo del gate se perdió una vez por
  filtrar la salida con un grep: un fallo sin nombre cuesta una tarde.)
- `pnpm gate` encadena check + lint + test + build + check:size: es la puerta de
  cierre de cada fase de `docs/plan-8-fases.md`. `pnpm lint` tiene un tope duro de **0
  warnings** (bajó de 28 con la auditoría UX del 2026-10-24, que dejó de bailar el análisis
  del React Compiler y limpió los 20 que quedaban): un warning nuevo rompe el gate.
  `check:size` va en **199.70 kB** de **205 kB** gzip (2026-11-24; avisa al 90 %, es decir a
  partir de 184.5 kB — el aviso sale siempre y hay que fijarse en el margen que imprime, no en
  su presencia): quedan 5.30 kB. **Mide el grafo estático real** (los `import "./x.js"` de cada
  chunk desde el HTML, no solo las etiquetas): antes contaba 210 kB cuando el arranque bajaba
  ~330 kB, porque `lexicon-banks` (103 kB) y compañía entraban por imports estáticos fuera del
  preload. Falla si `calibration-bank` o `english-core-lexicon` entran al arranque. `ts-fsrs`
  tampoco debería entrar (el script no lo comprueba): el arranque usa `src/client/lib/fsrs-light.ts` (con una copia de `Rating` fijada por
  prueba); `fsrs.ts` queda para quien programa repasos.
- La suite corre con **4 workers** y timeouts de 15 s. Son 379 archivos, la mayoría con
  jsdom en un portátil de 8 GB que además corre IDE: con un worker por núcleo, un pico de memoria
  mata workers y tumba archivos que no tienen que ver con el cambio (visto el 2026-10-22: 6
  archivos y 18 pruebas de golpe, sin reproducirse después). Con 4 workers tarda **~20 s**
  con Bun (~66 s con Vitest) y aguanta carga.
- `pnpm smoke:auth` corre contra un server vivo y **escribe** en él (dos cuentas
  nuevas, un EPUB en R2 y vocab); `SMOKE_URL=<url>` para producción, una sola vez
  por deploy y anotando las cuentas creadas.
- `pnpm smoke:sync` (`scripts/smoke-sync.mjs`) verifica el contrato de sync de
  punta a punta: crea una cuenta temporal y comprueba que el pull incremental
  devuelve `syncedAt`, que el cursor no repite filas y que una fila escrita con
  `updatedAt` atrasado **sí** aparece por sello de servidor. Igual que
  `smoke:auth`, escribe: apúntalo a dev o anota la cuenta. Contra producción el
  2026-10-24 pasó completo antes y después del deploy.
- `pnpm db:setup` / `pnpm db:auth` aplican esquema y tablas de Better Auth (usan `DATABASE_URL` de `.env`).
- `pnpm db:migrate` aplica `db/migrations/*.sql` en orden a la base del `.env` (idempotente, registra en `lecta_schema_migrations`). Migraciones nuevas van solo a `lecta_dev` salvo autorización.
- El migrador exige que `current_database()` coincida con `LECTA_MIGRATE_TARGET` (default `lecta_dev`). Para producción: `LECTA_MIGRATE_TARGET=lecta` + `DATABASE_URL` con el nombre cambiado a `lecta` — solo con autorización expresa.
- `pnpm db:migrate` aplica `db/migrations/*.sql` en orden (registra lo aplicado en `lecta_schema_migrations`; idempotente).
- `pnpm db:migrate` falla rápido si una tabla destino tiene `schema_locked=true`; no espera indefinidamente. Desbloquéala solo para esa migración (`ALTER TABLE ... SET (schema_locked = false)`), migra y vuelve a bloquearla. `LECTA_MIGRATE_TIMEOUT_MS` ajusta el límite de sentencia (default 120000 ms).
- **039 aplicada en `lecta_dev` y en `lecta` (prod) el 2026-12-25 (26 UTC), con autorización de Luis**: `lecta_user_plan` desbloqueada, `db:migrate` y re-bloqueada en cada base; columna `pass_expires_at` y registro verificados, cola de esquema vacía. En prod ninguna fila tenía suscripción, cliente de Stripe ni vencimiento. La 038 no está en `main`: `038_gutenberg_books_seeded.sql` figura solo en `lecta_dev` y su archivo vive en un stash.
- **036 aplicada en `lecta_dev` y en `lecta` (prod) el 2026-11-28, con autorización de Luis**: en cada base `lecta_user_annotations` desbloqueada, `db:migrate` (dev con `DATABASE_URL=$DATABASE_URL_DEV`; prod con `LECTA_MIGRATE_TARGET=lecta`) y re-bloqueada; columna `color` (text) y registro verificados, sin jobs de esquema en cola antes ni después. El worker `cfeb45f1` ya la escribe y la lee: el tono de los pasajes viaja entre dispositivos.
- **033 aplicada en `lecta` (prod) el 2026-11-25 04:10 UTC, con autorización de Luis**: `lecta_user_plan` desbloqueada, `db:migrate` con `LECTA_MIGRATE_TARGET=lecta` y re-bloqueada; columnas `reengage_opt_out` y `reengage_sent_at` verificadas y registrada en `lecta_schema_migrations`. Esperó ~2 h a que venciera el job `SCHEMA CHANGE GC` que dejó la misma migración en `lecta_dev` (la cola de esquema es del cluster, no de la base: migrar dev también bloquea prod). Ojo al esperar la cola con `pg`: `count(*)::int` llega como **string** (`"0" !== 0`); compara con `Number(...)` o el bucle nunca sale.
- **030/031/032 aplicadas en `lecta` (prod) el 2026-11-17, con autorización de Luis**: `gutenberg_books`, `lecta_user_plan` y `lexicon_entries` desbloqueadas y re-bloqueadas; sin jobs de GC en cola antes ni durante. El `ADD COLUMN` de 030 sobre 28 052 filas excedió el timeout por sentencia de 120 s (en dev el mismo statement tardó ~122 s): reintento con `LECTA_MIGRATE_TIMEOUT_MS=600000`. Verificado tras migrar: columnas (`search_tokens`, `digest_opt_in`, `digest_unsubscribe_token`, `ipa`), índice invertido, backfill con 0 filas sin tokens y cerrojos en `true`.
- `pnpm build` elimina `dist/lecta/.dev.vars` (secretos) al terminar. Para probar
  auth, sync o IA en local con `vite preview`, usa `pnpm preview:local`
  (`LECTA_KEEP_DEV_VARS=1`): conserva ese archivo solo en tu máquina.
- **CockroachDB serializa los cambios de esquema y un job `SCHEMA CHANGE GC`
  ocupa la cola mientras espera MVCC GC.** El TTL de la base es
  `gc.ttlseconds = 4500` (75 min): tras un `DROP INDEX`/`DROP TABLE`, cualquier
  `CREATE INDEX` o `ALTER TABLE` se queda colgado hasta que expira. Verificado el
  2026-10-22 con migraciones de 20 s bloqueadas más de 5 min. Reglas: no crear
  índices de prueba y borrarlos el mismo día de una migración; si una migración
  se cuelga, mirar `SHOW JOBS` antes de tocar nada (un GC en `waiting for MVCC GC`
  es la causa, y ni `CANCEL JOB` ni `PAUSE JOB` lo liberan).
- **Un `CREATE INDEX` cuyas columnas clave incluyen la PK completa se cuelga**
  (bug del cluster, verificado el 2026-10-22 en `lecta_user_activity`,
  `lecta_user_reviews` y `lecta_user_knowledge`). CockroachDB ya añade las
  columnas de la PK de forma implícita al índice, así que la solución es dejar
  fuera las que completan la PK: `(user_id, ended_at, id)` → `(user_id, ended_at)`.
  Los índices de prod `idx_user_activity_user_ended_id`,
  `idx_user_reviews_user_created_id` e `idx_user_knowledge_user_updated_lang_lemma`
  se crearon así (`SHOW INDEXES` los muestra con las columnas de la PK añadidas,
  que es justo el efecto buscado).
- **Sourcemaps de producción**: `vite.config.ts` compila con `sourcemap: "hidden"` y
  `sourcemapVault()` mueve los `.map` fuera de `dist/` a
  `artifacts/sourcemaps/<build-id>/` con índice en `artifacts/sourcemaps/index.json`
  (retiene 20 builds; `artifacts/` es gitignored). Sin eso, `@cloudflare/vite-plugin`
  los publicaría en `/assets/*.map` con el fuente descargable. Para leer un frame
  guardado en `lecta_error_signatures` (llegan como `index-CMW2Mu5g.js:2:2667`):
  `pnpm symbols "<frame>"`, o `pnpm symbols --db [--days 7] [--json]` para la tabla
  entera resuelta. Usa `@jridgewell/trace-mapping` (devDependency, 0 kB de bundle) y
  solo lee: nunca escribe. Detalle en `docs/observabilidad-errores.md` §6.
- `pnpm model:upload` sube el modelo de Kitten TTS a R2
  (`models/kitten-tts-nano-0.8-int8-v1.onnx`; el nombre lleva versión porque la
  ruta se sirve con `Cache-Control: immutable` durante un año).
  Requiere credenciales de escritura de R2 (`wrangler login` o `CLOUDFLARE_API_TOKEN`).
  `pnpm model:upload --verify` exige `MODEL_SHA256` y aborta si falta o no coincide;
  sin `--verify` avisa y sube igual. Origen: `KittenML/kitten-tts-nano-0.8-int8`
  (`kitten_tts_nano_v0_8.onnx`, 24 369 971 bytes,
  SHA-256 `f7b0afcbee92870b32b8e0276d855b954dc25470c9f051b376ac7eee537c76fc`).
- `node scripts/check-model.mjs --url https://lecta.luis-sg9915.workers.dev`
  verifica desde fuera que `/models/…` responde 200 con el tamaño, `ETag` y caché
  inmutable. No necesita credenciales; úsalo tras subir el modelo o cambiar la ruta.
- La configuración del modelo (URL, hash, nombre de caché) vive en
  `src/client/lib/kittenModel.ts`, compartida por el motor, el worker de inferencia
  y el service worker. **El cliente verifica el SHA-256 antes de cachear** y guarda
  el sello en la respuesta (`x-model-sha256`); `isModelDownloaded` compara el sello,
  no recalcula 24 MB en cada arranque. No hay fallbacks a Hugging Face: si R2 no
  sirve el binario, la voz HD falla y hay que arreglar el despliegue.
  Subir un modelo nuevo = cambiar versión en URL y caché (`lecta-kitten-tts-vN`).

## Posición del lector

- La posición vive en el **scroll del documento** (`src/client/styles/reader.css`), no en una caja
  interna: `scrollRatioNow()` divide `window.scrollY` entre `scrollHeight - innerHeight`.
- `SavedBookPosition` (`src/client/lib/idb.ts`) guarda `sectionIndex`, `ratio`, `progress`, `anchor`
  (texto del primer bloque visible) y **`anchorOffset`**: la fracción 0–1 del bloque ancla que quedó
  por encima de la ventana. El texto del ancla no distingue «empezando el párrafo» de «229 px dentro»;
  la fracción sí, y sobrevive a cambios de letra o de ancho.
- `viewTopAnchor()` / `scrollToAnchor(container, anchor, { offset })` (`src/client/lib/reading-location.ts`)
  son la pareja capturar/restaurar. El `anchorOffset` viaja en `ReaderNavRestore`, en las decisiones de
  `resolveEntryTarget` (`src/client/lib/book-start.ts`), en los puntos de retorno (notas, enlaces internos)
  y en el `resumeRequest` de `App.tsx`.
- `keepAnchorStable()` vigila el bloque ancla 2,5 s (400 ms de corrección por cuadro y luego sólo cuando
  cambia `scrollHeight`): el contenido refluye al asentar fuentes, imágenes y resaltados, y sin ese
  corrector el punto se iba una pantalla atrás. Se aparta en cuanto el lector toca (`wheel`, `pointerdown`,
  `touchstart`, `keydown`).
- **Guardar al salir es un solo camino.** `closeReader` (`src/client/App.tsx`) pide al lector su última
  posición (`positionFlushRef`) y **espera** ese guardado antes de desmontar y de llamar `syncPositions()`.
  El callback que deja «atrás» en el historial (`openBook` → `pushOverlay`) también llama `closeReader`:
  antes sólo hacía `setBook(null)`, así que el gesto de retroceso salía sin guardar y sin subir la posición
  a la cuenta, y el pull de la siguiente apertura devolvía una fila vieja. La flecha interna (`handleBack`)
  ya guardaba.
- **Qué NO medir al cerrar.** Cuando el libro sale de la pantalla el documento queda con el alto de la
  estantería y `window.scrollY` cae a 0: una medición nueva en ese instante guarda «principio del capítulo»
  encima del punto leído. `useReaderPersistence` expone `saveLatest()` (la última posición capturada en la
  ref, sin volver a medir) y el cierre usa esa; `closedRef` corta el guardado perezoso pendiente y el del
  desmontaje, que si no escupía el tope del capítulo después del cierre.
- **La limpieza de desmontaje del hook tiene que depender sólo de `bookHash`.** Con las funciones del lector
  en el array (cambian de identidad en cada render) el efecto se reprogramaba en cada render y escribía en
  IndexedDB cientos de veces por segundo (medido en el arnés: 9 081 escrituras en una apertura). Las
  funciones se guardan en refs (`saveLatestRef`, `closeActivityRef`).
- **El servidor ya guarda `anchorOffset`**: la migración `019_positions_anchor_offset.sql`
  (aplicada en `lecta_dev` y `lecta` el 2026-10-29) añadió la columna `anchor_offset FLOAT8` a
  `lecta_user_positions` y `/api/positions` la persiste y la devuelve, así que la fracción
  intra-párrafo viaja entre dispositivos. Al mezclar el pull (`src/client/lib/positions-sync.ts`)
  se conserva el `anchorOffset` local si la fila remota apunta al mismo `anchor`; un `anchor`
  distinto gana (viene de otro dispositivo). Filas escritas por clientes viejos llegan con
  `anchor_offset` nulo → `undefined` en el JSON.

## Audio en segundo plano (TTS)

- **Opt-in**: `backgroundAudio` (`ttsSettings.ts`, default apagado), toggle «Escuchar en segundo plano» en el popover de la luna del dock. Con él y voz **neural** (Kitten/Piper) el efecto de pausas de `useReaderTts` no llama `pause("visibility")` (`ctl.canPlayInBackground()`), el motor activa `keepAlive` (no libera el worker al ocultar ni por inactividad; se apaga al pausar y terminar) y `ttsMediaSession.ts` publica MediaSession (título por `bookDisplayName`, capítulo, icono de `/icons/`, play/pausa/oración ant./sig./stop).
- **Chrome Android exige un elemento multimedia sonando** para mantener la pestaña y mostrar la notificación: `startSilentKeepAlive()` reproduce un `<audio loop>` en silencio (WAV generado en memoria) y debe arrancar dentro de un gesto (`onTtsRequest`).
- **Watchdog por reloj del AudioContext**: `armPlaybackWatchdog` mide con `ctx.currentTime`; en pausa o pantalla bloqueada no avanza en falso. `source.onended` sigue siendo la señal real.
- **Límites que no se pueden arreglar**: en **iOS** (Safari/WebView) la voz se detiene al bloquear la pantalla — el toggle va deshabilitado con aviso (`IS_IOS`). La **voz del sistema** (`speechSynthesis`) se pausa al ocultarse la pestaña en Android e iOS: el background solo se promete con voz neural en Chrome Android.
- **Verificado en un Z Flip5 (SM-F731B, Chrome) el 2026-11-23** con voz neural + «Escuchar en segundo plano»: con la app en segundo plano (Inicio) el audio sigue ~90 s a ~4,5 frases/10 s y el capítulo avanza. Pantalla bloqueada: ~50 s con el keep-alive viejo; **sin repetir con el deploy `d51c6517`** (bloquear exige el PIN del usuario). Sin probar: controles de lockscreen.
- **El keep-alive tiene que durar ≥5 s** (`silentWavUrl`, `ttsMediaSession.ts`: 10 s). Con ~1 s Chromium lo trata como medio «transitorio»: no registra MediaSession ni servicio en primer plano y Android mueve el renderer al cgroup `background` (cpuset 0–2, núcleos pequeños, `uclamp.max=16`). El worker WASM de Kitten pasa de RTF ~0,32 a ≥2,7 (~9× más lento; frases a ~1/10 s) y a los ~60 s sale `TTS inference timed out after 30000ms` → cae a la voz del sistema con «La voz neural no está disponible». Medido: nice del hilo y timers del hilo principal no cambian; la causa es el cgroup. Y la **CSP necesita `media-src 'self' blob:`** (`public/_headers`): sin ella el `<audio>` del WAV en `blob:` se bloquea en silencio y no hay keep-alive. Diagnóstico por adb: `dumpsys media_session` (sesión `com.android.chrome`), `dumpsys activity services com.android.chrome` (`isForeground=true`) y `/proc/<pid>/task/*/cgroup` (`top-app` vs `background`). El `.wasm` se servía con MIME duplicado (`wasm streaming compile failed… Expected 'application/wasm'`): corregido con una sola regla en `_headers` (deploy `070090d0`).
- **Dos fallos que hacían sonar la voz «demasiado rápido» (2026-11-23).** (1) *Watchdog huérfano*: `play()` armaba un watchdog por fuente pero `stopCurrentSource()` no lo cancelaba; al vencer detenía la fuente NUEVA y avanzaba el cursor, y dejaba otro huérfano: cada oración se cortaba a mitad y se saltaban oraciones. Ahora `cancelCurrentWatchdog` muere con la fuente y el watchdog solo detiene la suya. Cómo verlo: enganchar `AudioBufferSourceNode.prototype.start/stop` por CDP y comparar el hueco entre `start` con la `duration` del buffer (antes menor; ahora igual). (2) *Caché del modelo borrada por el SW*: el `activate` de `public/sw.js` borra toda caché `lecta-*` fuera de `PERSISTENT_DLC_CACHES` y `lecta-tts-models-v1` (Piper, ~63 MB, `PIPER_CACHE_NAME`) no estaba: tras cada deploy `engine: "auto"` caía a la voz del sistema (≈16 caracteres/s en un Samsung) hasta volver a descargar. Cualquier caché persistente nueva con prefijo `lecta-` debe ir en esa lista; la prueba de `sw-register.test.ts` vigila Piper y Kitten. El selector «Elegir voz» muestra «descarga única ~63 MB» cuando el modelo no está.
- **Cierre del popover de la luna al cambiar de oración**: reportado por Luis con «Escuchar en segundo plano» activo; **no se reprodujo** con la neural sonando (el popover siguió abierto entre las oraciones 225 y 232; la prueba de alternar la casilla fue inconclusa). Hipótesis sin demostrar: era consecuencia de los cortes de arriba (se llegaba antes al fin de sección, `Reader.tsx` desmonta el dock si `state !== "ready"`). Si reaparece, instrumentar `SmartReaderDock.tsx` (desmontaje y rama 274-276 de `isAudioMode`). En CDP los `mouse.click` no abrían el popover de forma fiable; `el.click()` sí.
- **Pruebas por adb en este móvil (Z Flip5):** hay dos pantallas, usar `screencap -d <id>`; varias pestañas de Lecta abiertas desvían los toques, cerrar las sobrantes; un Playwright `connectOverCDP` deja `setInterval` y observers vivos en la página: recargar entre pruebas. Pantallas del Flip: `adb exec-out screencap -p -d <id>` (dos displays; el principal es 1080x2640). El avance de capítulo oculto **no depende del rAF**: `useReaderSectionLoader` hace `setState("ready")` síncrono (el efecto `[state, sectionIndex]` de `useReaderTts` dispara `onSectionRendered` sin pintar) y el callback de restauración ya usa `document.hidden ? setTimeout(cb, 50) : requestAnimationFrame(cb)` (fallback previo al plan de audiolibro). Con la pestaña audible (keep-alive + neural) Chrome no estrangula los timers.

## Voz neural (Kitten): voces, estilo y respaldo por velocidad

- **Voces 0.8 como asset estático** (2026-11-23): los vectores de voz del código eran de la 0.1 y daban
  estática con el modelo 0.8. La tabla oficial (8 voces × 400 filas × 256 float32, 3 276 800 bytes) vive en
  `public/tts/kitten-voices-v1.bin`, generada con `node scripts/kitten-voices-pack.mjs [voices.npz]` (sin
  argumento baja el de Hugging Face; imprime el SHA-256 para `KITTEN_VOICES_SHA256` en `kittenModel.ts`).
  El motor la baja con `ensureKittenVoices` (tamaño + SHA-256 antes de guardar), la guarda en la misma caché
  del modelo (`lecta-kitten-tts-v2`, con su `x-model-sha256`) y se la manda al worker en `INIT`
  (`voicesBuffer`); quien ya tenía los 24 MB solo baja estos 3,2 MB. Sin voces el worker falla con error
  claro: jamás vuelve a vectores propios. `_headers` `/tts/*` inmutable, `!/tts/*` en `run_worker_first` y
  fuera del precaché del SW (`vite.config.ts`). Si cambia el contenido, subir el nombre a `-v2.bin`.
- **Estilo constante**: `voiceStyle` usa el PROMEDIO de las 400 filas de la voz. KittenTTS oficial indexa la
  fila por la longitud del texto, pero las filas de una voz se parecen solo 0.86–0.98 (coseno): el timbre
  cambiaba de oración a oración («otra persona»). Calidad espectral medida igual a la fila exacta.
- **Sin `speed_priors`**: el config oficial los trae en 0.8 (0.9 en `expr-voice-4-m`); aplicados daban ~88
  palabras/min. La velocidad la decide el ajuste del usuario.
- **Respaldo por velocidad** (`ttsController.ts`, `kittenTtsEngine.getSynthRtf`): RTF = synthMs/audioMs;
  con 2 oraciones válidas tras el calentamiento usa la menor (decide solo si ambas son lentas) y con 3 la mediana (la 1.ª y las de <1 s no cuentan). Si
  > `NEURAL_SLOW_RTF` (1.0: por encima el móvil no sintetiza en tiempo real y la CPU queda al máximo; un Android real daba 1.05–1.2 y 1.6–3.0 según el calor) pasa a la voz del sistema con aviso, libera el worker y no toca
  `settings.engine`. La bandera (`neuralSlowDemoted`) vive en el módulo (la pestaña), no en el controlador;
  `setKittenVoice`/`setEngine("kitten-neural")` la borran y apagan la medición hasta recargar. Medido en un
  Android real (LMR-LX9, Chrome): RTF 1.6–3.0 con un hilo WASM (un Mac: ~0.43), pausas de ~20 s y móvil
  caliente; con 3 muestras el respaldo saltó a los ~95 s; con 2 debería ser ~30 s. Pendiente: multihilo (exige COOP/COEP; riesgo con Turnstile).
- **Cómo medirlo en un Android**: `adb forward tcp:9223 localabstract:chrome_devtools_remote_<pid de Chrome>`
  (el socket sin pid suele ser de otro navegador) y Playwright `connectOverCDP`; enganchar
  `AudioBuffer.prototype.copyToChannel` o los `message` del Worker para ver `synthMs`/`audioMs`. Para
  comparar la forma de onda: cruces por cero ~0.06 y energía >6 kHz ≈ 0 = voz limpia; ~0.27 y ~23 % = estática.

## Ficha de palabra (WordPanel)

- **Dos variantes de `/api/ai/explain-in-passage`.** El servidor elige el prompt
  *compacto* (sólo matiz, ≤80 tokens) únicamente cuando llega `localDefinition`;
  sin ella usa el prompt completo, que devuelve `directMeaning` además del matiz.
  La clave de caché del worker lleva la variante (`c:`/`f:` + lema + pasaje
  normalizado): una respuesta compacta nunca se sirve a una petición completa.
- **El significado va primero y la explicación sólo al tocar.** Al abrir, el
  panel sólo consulta el diccionario; si no hay definición y hay sesión + IA,
  una sola llamada (variante completa) cubre el Significado (`directMeaning ||
  inPassageMeaning`) y deja la respuesta lista para «En esta frase» — tocar el
  botón no gasta una segunda consulta. El botón es «¿Qué significa aquí?».
- **Nunca se pinta el mismo texto dos veces**: si `inPassageMeaning` normalizado
  coincide con el significado mostrado, la frase sólo muestra `Tono: …` (el tono
  «Literario» de relleno del servidor se omite, igual que el `catTip` genérico
  «Fíjate en cómo resuena…», que ya no se pinta en el panel — sigue en
  «Preguntar»).
- **El cuaderno guarda el significado mostrado** (diccionario o IA), jamás el
  matiz de la frase. La caché de sesión de explicaciones lleva versión
  `passage_meaning:v2:<variante>:`; las entradas `v1` se ignoran solas (es
  caché efímera, no hace falta migración).
- **Ninguna petición de IA sale sin un «sí»** (2026-12-22): todo pasa por `aiFetch` (`src/client/lib/ai-consent.ts`),
  nunca por `accountFetch` directo. Sin respuesta guardada, un toque abre `AiConsentPrompt` y lo automático
  (`ask: false`) se calla. `loadUseAi` solo decide si se ofrecen los botones; no autoriza a enviar.
- **Comunidad** (2026-12-22): compartir deja la guía en `guides/<hash>.json` (pendiente); otros lectores solo ven
  `guides-approved/<hash>.json`, que el dueño aprueba en el panel de análisis (`src/worker/community-review.ts`,
  `docs/retiro-de-contenido.md`).
- **`canExplain` = hay sesión** y la preferencia «Usar IA» (`useAi`) se respetan:
  sin sesión no hay consultas automáticas y el panel muestra el aviso de
  iniciar sesión en vez de un botón que siempre fallaría con 401.

## Diccionario local descargable (dict-*)

- **Un paquete por idioma** (`public/dict/dict-<lang>-v1.bin`, TSV+gzip):
  `es` 4.8 MB (126 905 lemas · 336 248 formas), `en` 501 KB (15 233 lemas ·
  49 155 formas con glosas en español — el Wikcionario en español documenta
  palabras inglesas). Los genera `scripts/lexicon-pack.mjs --lang=es|en` desde
  el catálogo de `lecta_dev`; regenerar = subir la versión en la URL y pegar
  el SHA-256 nuevo en `DICTIONARY_PACKS` (`src/client/lib/dictionaryPack.ts`).
- **El orden de acepciones refleja al servidor**: fichas por `freq_rank NULLS
  LAST` y luego cantidad de acepciones («casa» abre sustantivo, «ser» verbo).
  Acepciones: Wikcionario si la ficha tiene; si no, la semilla propia
  (`source IS NULL`); las de IA nunca se empaquetan.
- **Instalación silenciosa al abrir un libro es/en** (`Reader.tsx`,
  `requestIdleCallback`): descarga → verifica bytes + SHA-256 → parseo en
  streaming → IndexedDB `lecta-dict-<lang>` (una base por idioma para que la
  reinstalación solo purgue al suyo). La meta `pack` se escribe al final; un
  fallo reintenta en la próxima apertura. `lookupDictionaryPack` entra en
  `lookupWordRaw` tras cuaderno/memoria y antes del banco de calibración y
  la red — `offline: true` y sin gastar la cuota de IA.
- **La extensión `.bin` es a propósito**: con `.gz` vite dev sirve
  `Content-Encoding: gzip` y el fetch llega descomprimido, rompiendo el hash.
  Y viven en `/dict/`, no `/lexicon/`, porque en `_headers` de Cloudflare las
  reglas que coinciden se concatenan (se medía un Cache-Control doble).
- **Catálogo inglés en el servidor**: `lexicon-wiktionary.mjs --lang=en` con
  el dump `data/lexicon/en-wiktionary.jsonl.gz` (sección «Inglés» de kaikki
  eswiktionary). Cargado en `lecta_dev` y en `lecta` el 2026-11-03 (19 011
  fichas, 32 317 acepciones, 65 832 formas; fuente `kaikki-eswiktionary-en`).
  `LEXICON_CATALOG_REV` quedó `es:1, en:7` — los manifiestos `bookVocab:v1:`
  con otra rev se re-analizan solos.
- **Análisis de libro propio con `slim`** (`slimBatchLookup`, `book-vocab.ts`): `POST /api/lexicon/batch`
  acepta `slim: true` y responde entradas sin acepciones (`BATCH_SLIM_SQL`, sin `LEFT JOIN lexicon_senses`;
  ~420 RU por lote de 2000 frente a ~830). No pasa por `batchMemory` ni `saveCachedLexiconBatch`: analizar un
  libro ya no calienta la caché IndexedDB, así que `getBookDictionaryStatus` (`offline-dictionary.ts`) mostrará
  menos porcentaje hasta que la maleta corra `precacheBookDictionary`.

## Portal Kindle (/k)

Portal server-rendered para e-ink (`src/worker/kindle/`): HTML+CSS inline,
JS mínimo ES5 con mejora progresiva — todo funciona solo con enlaces y
formularios. Código: `routes.ts` (rutas), `views.ts` (HTML), `epub-reader.ts`
(zip/EPUB/sanitizar/paginar), `cache.ts` (caché), `timing.ts` (Server-Timing).

- **Caché de capítulos y recursos en R2** (`cache.ts`): claves
  `kcache/ch/{hash}/{sección}.json` (versión `v` dentro del JSON,
  `KINDLE_CHAPTER_CACHE_V`) y `kcache/res/{hash}/{ruta}`. Escrituras
  **best-effort** (`waitUntil`): un fallo de caché nunca rompe la lectura.
  Hay segunda capa en memoria del isolate (TTL 30 min, máx. 24 capítulos,
  solo artefactos de texto — jamás conexiones `pg` ni objetos de request).
  **Al cambiar sanitize, paginación o estructura del artefacto (p. ej. TOC),
  subir `KINDLE_CHAPTER_CACHE_V`**: las entradas viejas leen miss y se
  reescriben solas, sin purga manual. `purgeKindleBookCache(bucket, hash)`
  borra ambos prefijos; se llama al eliminar el libro y en el reset de cuenta.
- **Preferencias por cuenta**: tabla `lecta_kindle_prefs` (migración 020,
  una fila por usuario). Fuente única del vocabulario: `src/shared/kindle-prefs.ts`
  (valores, `KindlePrefs`, `normalizeKindlePrefs`, `KINDLE_PREF_LABELS`,
  `KINDLE_PREF_FIELDS`) — la usan el worker, `/k/ajustes`, la API y el panel
  del celular. **Precedencia en `/k/read`: parámetro explícito > fila de la
  cuenta > cookie del dispositivo > default**; sin fila guardada la cookie
  mantiene su efecto. El código tolera que la tabla no exista: lectura cae a
  defaults y escritura responde 503 amable (permite desplegar antes de migrar).
- **Rutas**: `/k` (estantería; sin sesión redirige a `/kindle` con el código
  directo), `/kindle` (vinculación por código de 4 letras), `/k/login`,
  `/k/read/{hash}` (`?section`,`?page`,`?mode`,`?size`,`?margin`,`?layout`,
  `?toc=1` índice real, `?prep=1` antesala Rasch/ZPD), `/k/read/{hash}/resource`,
  `/k/lookup`, `/k/vocab/add`, `/k/knowledge/mark`, `/k/practice`,
  `/k/ajustes` (form sin JS), `/k/preview` (marco) + `/k/preview/page`
  (página real del lector, overrides `font,size,lh,margin,align,mode,layout`).
  API JSON: `GET/PUT /api/kindle/prefs`, `GET /api/kindle/status?code=`,
  `POST /api/kindle/link`.
- **Viewport real**: el lector escribe la cookie `lecta_k_vp` con
  `innerWidth×innerHeight` una sola vez (ES5). Se valida con formato estricto
  `\d{2,5}x\d{2,5}` dentro de 240–4096 y `paginateChapter` escala
  presupuestos por área (tope 0.7–1.6) y caracteres/línea por ancho
  (0.8–1.35). Sin cookie → presupuesto de referencia 600×800.
- **Medición**: `Server-Timing` por etapa en `/k/read` (`db`, `r2`, `parse`,
  `render`). `pnpm bench:kindle` mide el pipeline CPU sobre un EPUB sintético
  o `--epub <ruta>` (base medida: ≤5 ms; el coste real es red R2+DB).
  `pnpm calibrate:kindle` corre un arnés Playwright que renderiza las páginas
  con el HTML+CSS reales en Chromium a 600×800 / 758×1024 / 1072×1448 y
  reporta % de páginas desbordadas, llenado mediano y escala sugerida;
  opciones `--epub`, `--sections`, `--sizes`, `--vp`. Presupuestos
  calibrados en `KINDLE_PAGE_BUDGETS`/`KINDLE_CHARS_PER_LINE`
  (`epub-reader.ts`): `sm`1060/`md`830/`lg`625/`xl`460/`xxl`395.
- **Fuentes auto-hospedadas**: `public/fonts/*.woff2` (Literata, Source
  Serif 4, Atkinson, OpenDyslexic), servidas como assets estáticos;
  `@font-face` vive en `KINDLE_CSS` (`views.ts`) con `unicode-range` y
  `font-display: swap`. Cambiar una familia = archivo nuevo + declaración;
  nunca CDN.
- **Panel del celular**: `KindleAppearancePanel` (Cuenta → «Tu Kindle»)
  carga/guarda vía `/api/kindle/prefs` y pinta una maqueta local instantánea
  con los mapas de `src/shared/kindle-prefs.ts` (ver «Tu Kindle es vista
  previa local»); «Ver con mi libro» abre en otra pestaña `/k/preview` con
  los ajustes actuales (`font`, `size`, `lh`, `margin`, `align`, `mode`,
  `layout`), que embebe `/k/preview/page` en un iframe `sandbox` con el
  render real y el primer libro de la cuenta. La navegación DENTRO del marco funciona: los enlaces `/k/read/…`
  se reescriben a `/k/preview/page?book=…` conservando los overrides (los
  de salida `/k`, `/k/ajustes` abren pestaña real con `target="_blank"`).
  **CSP**: todo el portal `/k*` envía `frame-ancestors 'self'`
  (`kindleHtmlCspFor`) porque el iframe navega entre sus páginas; el resto
  del HTML del worker conserva `'none'`. La app madre permite
  `frame-src 'self'` por `default-src`.
- **Fondo invertido** (`theme`: `normal`/`inverted`, 2026-12-02): pref por cuenta (migración **037**, aplicada en `lecta_dev` y en `lecta` (prod) el 2026-12-02 13:3x UTC, con autorización de Luis: `lecta_kindle_prefs` desbloqueada, `db:migrate` con `LECTA_MIGRATE_TARGET=lecta`, re-bloqueada; columna `theme` y registro verificados, cola de esquema vacía antes). Precedencia en `resolveKindleInverted` (`routes.ts`): `?invert=` > fila de la cuenta (solo si trae la columna) > cookie `lecta_k_invert` > claro. Sin la 037 el worker lee/guarda lo demás (42703) y el fondo cae a la cookie. Un cliente que no manda `theme` no lo pisa (`hasKindleTheme`). El lector lleva `&invert=` en `renderQuerySuffix`; `/k`, `/k/lookup` y `/k/practice` leen la fila (PK). CSS `body.inverted`/`html.inverted` al final de `KINDLE_CSS` (solo hex, navegador viejo). No entra al artefacto cacheado: no sube `KINDLE_CHAPTER_CACHE_V`. Sin prueba en un Kindle real.
- **Reanudación y enlaces**: la estantería y «Seguir leyendo» nunca fijan
  `page=` al reanudar — el lector restaura por `anchor`/`ratio`. Los enlaces
  internos del EPUB (`notas.xhtml#f7`) se reescriben a
  `/k/read/{hash}?section=N#f7` (aterrizan en la página 0 de la sección:
  el fragmento exacto es mejora pendiente). TOC real desde nav EPUB3 y NCX.
- **Actividad del Kindle**: cada paso de página inserta un evento puntual
  veraz en `lecta_user_activity` (`started_at = ended_at`, 0 minutos) —
  la bitácora es append-only por `id` y los intervalos fabricados serían
  descartados por el merge.
- **Migración 020 verificada en producción** (`lecta`, 2026-11-17): `020_kindle_prefs.sql`
  ya estaba registrada en `lecta_schema_migrations` y la tabla `lecta_kindle_prefs`
  existe (también en `lecta_dev`). Endpoints sin sesión responden como se espera
  (`/k`, `/k/ajustes`, `/k/preview` → 302; `/api/kindle/prefs` → 401). No fue
  necesario correr `db:migrate`. Verificación C3/C4 del plan de cierre. (C4:
  `lecta` y `lecta_dev` tienen `lecta_user_plan`, `lecta_stripe_events` y
  `gutenberg_books`; ambas bases en migración 029.)

## MCP

- `mcp/` es un servidor MCP local (stdio, solo lectura) que proxya la API HTTP
  de Lecta. `pnpm mcp:build` compila y `pnpm mcp:typecheck` verifica tipos.
  Detalle y configuración de clientes en `mcp/README.md`.
- `pnpm test` incluye las pruebas de `mcp/src` (configuración, cookies y
  manejo de errores HTTP). `mcp/dist/` es artefacto y está ignorado.
- `opencode.json` lo registra como servidor `lecta` y lo recompila al arrancar.
  Credenciales solo por entorno: `LECTA_EMAIL` + `LECTA_PASSWORD` o
  `LECTA_COOKIE`; `LECTA_BASE_URL` para apuntar a dev. Sin credenciales
  funcionan las herramientas públicas.
- El MCP no se conecta a la base ni escribe: si se agregan herramientas de
  escritura, deben pasar por la API y respetar la sincronización por sello de
  `updatedAt` (nada de SQL directo).

## Producción

- URL: **`https://lectal.app`** (Custom Domain del Worker en `wrangler.jsonc`) — deploy con `pnpm run deploy`.
  `https://lecta.luis-sg9915.workers.dev` sigue activo (`workers_dev: true`) pero sus **páginas** responden
  301 a `lectal.app` (`src/worker/canonical-host.ts`); `/api/*`, archivos con extensión (`/sw.js`,
  `/assets/*`…), `/__lecta_shell__` y todo lo que no sea GET/HEAD se atienden ahí mismo: el webhook de
  Stripe está registrado en workers.dev y el SW viejo tiene que poder actualizarse. Por eso
  `run_worker_first` es `"/*"` con negativos para los directorios estáticos y el Worker devuelve a
  `env.ASSETS` lo que no es ruta suya (`isWorkerRoute`). El SW navega con `redirect: "manual"`: con
  `"follow"` el 301 a otro origen fallaba y servía la copia cacheada. IndexedDB, cookies y SW son por
  origen: al pasar a `lectal.app` cada usuario vuelve a iniciar sesión y lo no sincronizado se queda en
  workers.dev. Scripts y MCP (`DEFAULT_BASE_URL`) siguen en workers.dev: la API no se redirige.
- Último deploy: **2026-12-25** (cuarto del día; 01:50 UTC del 26), versión `3f22a3db-25ce-4be5-b351-c5dc3b79f763`, Lecta **v0.2.16** (commit `621913f`, PR #35): **el pase guarda su propia fecha**. `plan_expires_at` sigue siendo el vencimiento efectivo y `pass_expires_at` (migración 039) la parte del pase: la renovación fallida o la baja de una suscripción vuelve a esa fecha. Al terminar la suscripción guardada, la cuenta pasa a otra viva (`successor`, `billing.ts`); borrar la cuenta las cancela todas (`listLiveSubscriptions`, `stripe.ts`: por cliente y por `metadata.user_id`; la búsqueda de Stripe ignora mayúsculas, así que el id se compara exacto, y tarda ~1 min en indexar). La baja por impago ya no regala días y la de una cuenta borrada responde 200. Con pase y suscripción a la vez, el Carné no promete renovación. Sin secrets. Desplegado desde un worktree limpio. Verificado antes: CI del PR y de `main` en verde, `pnpm gate` (5176 pruebas, JS 191,01/205 kB), revisión adversarial y las consultas nuevas en `lecta_dev` (transacción revertida). En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt`, `/api/health` y `/k/login` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions`, `/api/account/state` y checkout sin sesión → 401, webhook con firma falsa → 400, `index-BdHtH7GU.js` igual al build; `deploy-smoke.yml` a mano (run 51880177819) en verde. Sin probar con Stripe real. Límite: con dos suscripciones vivas el portal solo alcanza la del cliente guardado.
- Deploy anterior: **2026-12-25** (tercero del día; 00:42 UTC del 26), versión `3095b7f0-502c-4dad-b490-4f289386870c`, Lecta **v0.2.16** (commit `1f7dc32`, PR #34): **una suscripción vieja ya no borra el año pagado**. La cuenta tiene un solo `plan_expires_at`: `subscriptionPatch` (`billing.ts`) decide con la fila bloqueada (`lockStoredPlan`) y una suscripción solo acorta lo que ella pagó. El pase suma desde esa fila, va sin `eventCreated` y suelta `stripe_subscription_id` solo si Stripe confirma que terminó. El checkout pregunta a Stripe por las suscripciones del cliente: 409 `SUBSCRIPTION_ALIVE` si queda una viva (el Carné ofrece el portal), 502 si no responde. Sin migraciones ni secrets. Desplegado desde un worktree limpio. Verificado antes: CI del PR y de `main` en verde, `pnpm gate` (5165 pruebas, JS 191,00/205 kB), revisión adversarial sin bloqueos y la consulta `FOR UPDATE` en `lecta_dev`. En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt`, `/api/health` y `/k/login` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` y checkout sin sesión → 401, webhook con firma falsa → 400, `index-OlpFMJjJ.js` igual al build; `deploy-smoke.yml` a mano (run 51872549784) en verde. Sin probar con Stripe real.
- Deploy anterior: **2026-12-25** (segundo del día), versión `4d5a591b-a4c1-466c-a09e-7a711fdb4793`, Lecta **v0.2.16** (commit `565ef0c`, PR #33): **cobro al borrar la cuenta y cuatro pérdidas de datos**. (1) `cancelBillingForDeletion` siempre pregunta a Stripe: con `past_due` el periodo sale vencido y la suscripción sigue viva. (2) `saveBook` guarda `localOnly` y `estimatedMinutes`; arma el registro campo a campo, así que todo campo nuevo de `StoredBook` hay que añadirlo ahí. Los artículos guardados antes no tienen la marca. (3) `fillSavedWordMeaning` trata la cadena vacía como hueco; la ficha reescribía en bucle. (4) `restoreBackupToDb` no borra registros sin archivo con `paperOnly` o `mediaKind`. (5) Al ocultar la app, `pushIfMoved` (`useReaderPersistence`) sube la posición solo si cambió desde la apertura o el último envío. Sin migraciones ni secrets. Desplegado desde un worktree limpio. Verificado antes: CI del PR y de `main` en verde, `pnpm gate` (5152 pruebas, JS 191,00/205 kB) y e2e 59/59 con Chrome (nueva `reader-exit-sync`). En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt`, `/api/health` y `/k/login` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-BjGCpTbu.js` y `Reader-C7f3kFKm.js` iguales al build; `deploy-smoke.yml` a mano (run 51837299295) en verde. Sin probar: Stripe real, un teléfono, una cuenta real y la app Android instalada (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-25**, versión `76da81a9-70b3-4786-a6d0-28560e8b3a54`, Lecta **v0.2.16** (commit `d9fc288`, PR #32): **subida de libros, portadas y portal Kindle endurecidos**. (1) `PUT /api/user/books/:id/file` exige que el SHA-256 del contenido sea el identificador (`sha256Hex`, `book-store.ts`): la caché `kcache/` es común a todas las cuentas, así que toda subida nueva debe comprobarlo. Solo un dueño la purga al borrar, y borrar quita también la copia de `user-books/`. (2) `sanitizeKindleHtml` usa listas cerradas de etiquetas, atributos y esquemas de URL, y codifica `=`, `'` y `$` en los valores porque los pasos siguientes buscan atributos con regex; no volver a transformar etiquetas ya limpias sin añadir la carga a `sanitize-hostile.test.ts`. `KINDLE_CHAPTER_CACHE_V` = 9. (3) CSP de `/k*` con nonce por petición (`kindleScriptNonce`); una vista sin script recibe `script-src 'none'` y los atributos `on*=` ya no funcionan. (4) El tipo de una portada sale de sus bytes (`rasterImageType`); SVG no se sirve. (5) `smoke:sync` ya no trae contraseña: fuera de local exige `SMOKE_SYNC_PASSWORD` (secret de Actions); la cuenta canónica cambió de contraseña y pasó de fundadora a `free` en `lecta`. Sin migraciones ni secrets del worker. Desplegado desde un worktree limpio. Verificado antes: CI del PR y de `main` en verde, `pnpm gate` (5148 pruebas, JS 190,96/205 kB) y el nonce en Chrome (pasar página y «Ya la sé»). En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt`, `/api/health` y `/k/login` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` y la subida sin sesión → 401, webhook con firma falsa → 400; `deploy-smoke.yml` a mano (run 51806225127) en verde. Sin probar en un Kindle real.
- Deploy anterior: **2026-12-23** (segundo del día), versión `53518f85-6c74-49b8-b8ae-d24cbf15934d`, Lecta **v0.2.16** (commit `a562d5e`, PR #30 y #31): **toques perdidos al arrancar y aviso de calibración tapado**. (1) React apaga sus eventos (`_enabled`) mientras prepara un `<ViewTransition>`; el de `app-main` (`App.tsx`) se activaba con cada carga diferida, y un toque o un EPUB elegido en ese hueco se perdía sin error (14–22 ms en un Mac; explica los fallos de `smoke-journeys` en WebKit). Ahora solo anima con `addTransitionType("nav")`: toda navegación nueva que deba animarse tiene que llamarlo dentro de su `startTransition`, y no hay que volver a un `<ViewTransition>` sin tipo. (2) Con `.reader-prep` a la vista el carril flotante sube a cualquier ancho y la altura del reproductor cede (`reader.css`); antes «Volver a donde estaba» tapaba el aviso con la voz activa. (3) `pnpm run deploy` pasa por `scripts/deploy.mjs`: exige `main` limpio e igual a `origin/main`, su CI en verde y el gate. Sin migraciones ni secrets. Desplegado desde un worktree limpio (los sourcemaps se copiaron a `artifacts/` de este checkout). Verificado antes: CI de `main` en verde, `pnpm gate` (5123 pruebas, JS 190,96/205 kB) y e2e 58/58 con Chrome instalado. En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt` y `/api/health` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-DDvW9as2.js` y `Reader-CdUKTge9.js` iguales al build; las cuatro pruebas nuevas (`shelf-lost-taps` y «no pisa el aviso») 4/4 contra producción con sesión y voz simuladas. Sin probar: un teléfono, una cuenta real y la app Android instalada (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-23**, versión `bc41609b-1ea0-44e6-9764-78a85668fad9`, Lecta **v0.2.16** (commit `aafc37e`): **«reintentando sincronizar» permanente en cuentas con Kindle**. El móvil baja los eventos puntuales del Kindle (duración 0, id de más de 64 letras) y los volvía a subir; `cleanActivity` los descarta y un lote solo con ellos daba 400 «Faltan los intervalos.», así que el cursor de `activity` no avanzaba y cada reintento bajaba lo mismo. Ahora `pushActivityToServer` filtra con el mismo `cleanActivity` antes de enviar; el servidor no cambia. Sin migraciones ni secrets. Construido desde un worktree limpio de `main`. Verificado antes: CI de `main` en verde (4 jobs) y `pnpm gate` (5112 pruebas, JS 190,91/205 kB). En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt` y `/api/health` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-DjaUYmZs.js` y `reading-sync-CTipOVFd.js` iguales al build. **Probado en un Android real (LMR-LX9, Brave Beta) con cuenta real**: tras recargar pasó de «reintentando sincronizar» a «Sincronizado» y el cursor de `activity` avanzó. Sin probar en la app Android instalada (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-22** (quinto del día), versión `ecbe4fa8-49e6-4f85-bb5c-8fdf588bd377`, Lecta **v0.2.16** (commit `ac6bd6b`, PR #29): **la voz lee frases completas en los clásicos de Gutenberg**. `collectTextPieces` (`ttsSentences.ts`) cambia los saltos de línea dentro de un párrafo por espacios, carácter a carácter (`Intl.Segmenter` cierra oración en `\n` y la voz paraba en cada renglón); respeta los que siguen a un `<br>` y los de `<pre>`. Las frases de más de 240 letras (`MAX_SPOKEN_LENGTH`) se parten en `;`/`:`, coma o entre palabras, en todos los libros: la voz descargada tiene un límite de 12–30 s por frase. El 240 sale de las longitudes del catálogo, no de medir esa voz. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (5110 pruebas, JS 190,81/205 kB), e2e 54/54 con Chrome instalado, CI del PR en verde y ~26 s de *Marianela* en el Z Flip5 con la voz del dispositivo. En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt` y `/api/health` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-BeCsiFmP.js` y `Reader-Bg3w_vm1.js` iguales al build; con Chrome limpio y la voz simulada, 60 frases de *Marianela* y 72 de *Alice* sin cortes a media frase. Sin probar: la voz descargada, una cuenta real y la app Android instalada (`pnpm cap:sync` y recompilar). (Lo de «Volver a donde estaba» encima del aviso de calibración quedó resuelto en `53518f85`.)
- Deploy anterior: **2026-12-22** (cuarto del día), versión `90d2568d-42a6-49fe-a784-62001a6eb4c9`, Lecta **v0.2.16** (commit `8043b8c`, PR #28): **cierre de los P2 de la auditoría del lector**. (1) Abrir un resultado de búsqueda marca la palabra 6 s (`markSearchHit`, `passage-marks.ts`, highlight `lecta-search-hit`) y la deja a la vista, en desplazamiento y en páginas (`pageForRange`); `applyPassageMarks` la vuelve a pintar porque las marcas de palabras parten los nodos. Una coincidencia a menos de 24 letras del final del párrafo llevaba al inicio del capítulo (`scrollToSnippet`). (2) «Escuchar» empieza en la frase que cruza el borde superior de la ventana (`firstVisibleSentence`), nunca antes del ancla guardada; la barra superior no se descuenta: tapa a ratos y, si la frase cabía debajo, se la saltaba (falló en CI). (3) `TtsConsentDialog` sin nombres de motores ni datos técnicos («Descargar voz natural», «Usar la voz de mi dispositivo»), opaco y en z 60; no volver a poner Piper, Kitten ni kHz en textos visibles. (4) El menú de selección muestra una sombra por donde sigue. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (5104 pruebas, JS 190,81/205 kB), e2e 54/54 con Chrome instalado y CI del PR en verde. En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt` y `/api/health` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-1fAzBS_F.js` y `Reader-koHN2hxr.js` iguales al build; con Chrome limpio y `?probar=marianela`, la búsqueda marca la palabra a la vista y el diálogo sale con el texto nuevo. Probado en el Z Flip5 con la build local, salvo (3) el z del diálogo y (2) el ajuste de la barra. Sin probar con cuenta real ni en la app Android instalada (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-22** (tercero del día), versión `75aba541-c143-40eb-bf86-0f1a482f9fe5`, Lecta **v0.2.16** (commit `7228698`, PR #26 y #27): **seis P2 de la auditoría del lector**. (1) En páginas `.book-content` va sin `padding-bottom` (el hueco del dock ya está en `.reader-body`): ~3 líneas más por página. La franja plegada de `PageEndCard`, el aviso `.reader-prep` y el carril flotante bajan al hueco del dock cuando las barras están ocultas (`data-dock-ghost="true"`); con ellas a la vista pueden tapar unas líneas. (2) `.reader-prep` ya no achica el visor en páginas (repaginaba, 38 → 46). «Llevas N %…» se oculta en páginas y cuando hay otro aviso en el carril. (3) «Atrás» quita la selección antes de cerrar el libro (`useSelectionBackLayer`): lo que se abra desde el menú de selección debe llamar antes a `leaveSelection()` o deja un «atrás» muerto. (4) `sanitizeSectionDocument` devuelve nodos del documento inerte de DOMPurify: crearlos en `document` pedía cada `<img src>` al servidor (68 peticiones al importar un libro ilustrado). (5) Rayas de diálogo unidas a su palabra (`lib/dialogue-dash.ts`, span `.dash-bind`, sin tocar `textContent`); quien reparta nodos de texto directos de un párrafo tiene que soltarlas antes, como `applySyntacticLines`. (6) Los tiradores de selección cancelan `touchstart` (no pasivo): el arrastre lento era una presión larga para Android. Sin migraciones ni secrets. Verificado antes: los dos PR juntos con `pnpm gate` (5094 pruebas, JS 190,80/205 kB) y e2e 51/51 con Chrome instalado; CI de ambos en verde. En caliente: `/`, `/inicio/`, `/nivel/`, `/robots.txt` y `/api/health` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-D5L-LEJU.js` y `Reader-ojUKCwtz.js` iguales al build; con Chrome limpio y `?probar=marianela`, «atrás» quita la selección sin salir y no se pide ninguna imagen del libro. Los seis se probaron en el Z Flip5 con la build local; sin repetir ahí tras el deploy y sin probar en la app Android instalada (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-22** (segundo del día), versión `10a6b442-cf4b-40ea-950b-e9a5fd044632`, Lecta **v0.2.16** (commit `745a7b7`, PR #25): **cinco fallos del lector y capítulos con «constructor»**, de una auditoría en el Z Flip5. (1) «Libro terminado» solo por `progress >= 0.99` (`game.ts`, `journey.ts`): `ratio` es la posición dentro del capítulo y daba «Primer libro cerrado» al final de cualquiera. (2) La barra superior desvanecida vuelve entera al tocar y no se apaga hasta ocultarse (`useReaderChrome`; el dedo solo la despierta por sí mismo en los 72 px de arriba, `useReaderZenFade`). (3) `PageEndCard` nace plegada si taparía texto; la franja de 44 px cabe en los 88 px de `padding-bottom` de `.book-content`: no reducirlos sin mover la franja. (4) `css-guard` solo purga y recarga si el mensaje de `vite:preloadError` es de carga de chunk y `/sw-manifest.json` responde; el evento también salta cuando falla la función encadenada a un `import()`. (5) El diccionario se instala en `workers/dictionary-pack.worker.ts` (`dictionary-install.ts`); el `fetch` sigue en el hilo principal porque `platform/native.ts` lo sustituye. (6) Todo diccionario indexado por palabras del libro se crea con `formDict` (`form-dict.ts`, sin prototipo) y se vuelve a envolver tras `JSON.parse` o un spread: `entries["constructor"]` devolvía la función de Object y el capítulo no abría. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (5077 pruebas, JS 190,81/205 kB), CI del PR en verde y e2e 47/47 con Chrome instalado. En caliente: `/`, `/inicio/`, `/nivel/`, `/api/health` y `/robots.txt` en `lectal.app` → 200; en workers.dev `/sw.js` → 200, `/api/positions` → 401, webhook con firma falsa → 400, `index-DPBveIxZ.js` igual al build; con Chrome limpio y `?probar=marianela`, la barra pasa de 0,15 a 1 al tocar y el diccionario se instala sin bloqueos repetidos. Los cinco primeros se probaron en el Z Flip5 con la build local; sin repetir ahí tras el deploy, sin probar «constructor» en móvil y la app Android instalada sigue con la versión vieja (`pnpm cap:sync` y recompilar).
- Deploy anterior: **2026-12-22**, versión `a14d926a-f9a2-46a4-ae3d-b15394980e19`, Lecta **v0.2.16** (commit `f3126fb`, PR #24): **tres fallos del aprendizaje**, más el consentimiento de IA (`ab0d82a`) y la revisión de guías de Comunidad (`4848150`), que estaban sin desplegar. (1) Guardar con significado fija `presentedAt` y vence mañana en todas las rutas (`withFirstReview`, `idb.ts`; Kindle en `/vocab/add` y `/priming/action`; `cardDueTomorrow` y `FSRS_STEPS` viven en `src/shared/first-review.ts`); la hoja de preparación no, a propósito. Sin vencidas, la Biblioteca ofrece «Aprender N palabras». (2) `reencounter` fuera de la tasa de acierto y de los conteos de repasos. (3) Acierto en `/k/practice` = `good` con los pasos de la web: con `hard` y los pasos por defecto la palabra nunca graduaba. Sin migraciones ni secrets. Las guías compartidas antes no se ven hasta aprobarlas en el panel de análisis. Verificado antes: `pnpm gate` (5051 pruebas, quedan 14,41 kB de JS), CI del PR en verde y 20 e2e con Chrome instalado. En caliente (`lectal.app`): `/`, `/inicio/`, `/nivel/`, `/api/health`, `/sw.js`, `/robots.txt` y `/api/catalog` → 200, `/api/positions` → 401, webhook con firma falsa en workers.dev → 400, `index-DJ8Eq5AX.js` igual al build. Sin probar con cuenta real ni en un Kindle.
- Deploy anterior: **2026-12-15** (quinto del día; 03:00 UTC del 16), versión `242c07ee-e2d1-4898-89bb-d879d7f8b959`, Lecta **v0.2.16** (commit `5f849a3`): **un POST sobre una página responde 303 a la misma URL** (`pageMethodRedirect`, `canonical-host.ts`); antes, 405 con cuerpo vacío y el navegador pintaba «Esta página no funciona». `Location` es absoluta a propósito: con la ruta sola, `POST //otro.com/` era una redirección abierta. `/api/*`, `/k*`, `/models/*` y los archivos con extensión no cambian. En `vite preview` ese caso sí sale a `otro.com` (Vite arma mal `request.url`); en `workerd` y en producción, no. Sin migraciones ni secrets. Construido desde un worktree limpio. Verificado antes: CI de `main` en verde (4 jobs, E2E 50/50) y `pnpm gate` (5035 pruebas). En caliente (`lectal.app`): `POST /` y `POST /inicio/?x=1` → 303 y, al seguirlo, GET 200; `POST //otro.com/` se queda en `lectal.app`; `POST /sw.js` → 405; webhook de Stripe en workers.dev con firma falsa → 400; `/`, `/inicio/`, `/nivel/`, `/api/health`, `/sw.js` y `/robots.txt` → 200, `/api/positions` → 401; `index-C-_vwb0M.js` igual al build.
- Deploy anterior: **2026-12-15** (cuarto del día; 01:52 UTC del 16), versión `7a7262aa-8798-44e3-84c9-9fbdee41602e`, Lecta **v0.2.16** (commit `25626f1`): **el punto de lectura ya no se pierde al reabrir un libro**. Un scroll tardío podía llegar con el lector montado y sin texto, y el guardado perezoso escribía el principio del capítulo antes de leer la fila con el punto real; `capturePosition` devuelve `null` sin texto montado. Además: en páginas, «Fin del libro» no sale antes de contar las páginas (`setPageCount(0)` hasta medir) y contraste del aviso de error de «Tu Kindle» (`--danger` en `.kindle-panel`). Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: CI de `main` en verde (4 jobs, E2E 50/50) y `pnpm gate` (5031 pruebas, quedan 15,58 kB de JS). En caliente (`lectal.app`): `/`, `/api/health`, `/sw.js`, `/inicio/`, `/nivel/` y `/robots.txt` → 200, `/api/positions` → 401, `index-C-_vwb0M.js` y `Reader-BIsVLFJY.js` iguales al build; dos pruebas de `reader-position` contra producción con sesión simulada, 2/2. Sin probar con cuenta real ni en el teléfono.
- Deploy anterior: **2026-12-15** (tercero del día; 18:32 UTC), versión `cb1f5682-75a5-43b2-882b-15de434443d5`, Lecta **v0.2.16** (commit `23c7627`): **«Escuchar» y «Repasar» a un toque** (V4 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`; tabla en `docs/auditoria/superficies-2026-12.md`). «Escuchar» (hero y audífonos en cada tarjeta) acepta la voz del dispositivo sin diálogo (`consentTts`, `unlockSystemVoice` dentro del gesto) y pide al lector `resumeRequest.resumeAudio`; sin `sectionIndex` arranca donde abra el libro y con él en el landing vigente (`currentTtsLanding`: caduca si la lectura se selló más de 2 min después). El audio espera a la restauración (`pendingPageRef`), no salen el overlay de 48 h ni la tarjeta de 3 días, y el scroll de la voz ya no esconde el reproductor. «Repasar» abre la sesión (`reviewRequested` en `Vocabulary`, espera `ready` de `useNotebookData`) y la cifra sale de `reviewQueue`. Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: `pnpm gate` (5031 pruebas, JS 189,41/205 kB) y e2e con Chrome instalado (nuevo `shelf-one-tap`); «Recorrido 9» de `critical-journeys` falla por contraste en «Tú», también en el commit anterior. La activación dio 500 (código 10013) de la API de Cloudflare durante ~14 min y entró al repetir `wrangler deploy`. En caliente (`lectal.app`): `/`, `/api/health`, `/sw.js`, `/inicio/`, `/nivel/` y `/robots.txt` → 200, `/api/positions` → 401, `index-DN-1Jjkb.js`, `Reader-BRJ-_elH.js` y `Vocabulary-ZwbrRbnW.js` iguales al build; `shelf-one-tap` 4/4 contra producción con sesión y voz simuladas. Sin probar: sonido en un iPhone y en el Z Flip5, `share_target` con la PWA instalada y sesión observada.
- Deploy anterior: **2026-12-15** (segundo del día; 16:51 UTC), versión `9fc20b39-7c5d-4f3e-86e3-bc46cbf12060`, Lecta **v0.2.16** (commit `edd1f47`): **cuenta al guardar la primera palabra** (V3 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`). En `?probar=` sin sesión, la primera palabra nueva trae `TrialSignupNote` en `ReaderFloatingLane` (`useTrialSignupNote`; no modal, espera a que se cierre la ficha o cualquier hoja, descarte en `sessionStorage`); «Crear cuenta» usa `handleBack`. Eventos anónimos `app:trial-word-saved`, `app:trial-signup-prompt` y `app:trial-signup-prompt-cta` (una vez por pestaña; en `landing:stats` cuenta la columna total). Arreglo: la cuenta creada en la misma pestaña de `?probar=` reabre el libro (antes se borraba `lecta:resume-trial-book`). Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: `pnpm gate` (5027 pruebas) y e2e 18/18 con Chrome instalado (nuevo `trial-signup`). En caliente (`lectal.app`): `/`, `/api/health`, `/sw.js`, `/inicio/`, `/nivel/` y `/robots.txt` → 200, `/api/positions` → 401, `index-DRzc9A6K.js` y `Reader-D3aKinCp.js` iguales al build; con Chrome limpio a 375 y 1280 px, guardar en *Marianela* muestra el aviso y su botón abre la bienvenida (eventos bloqueados para no ensuciar las métricas). Sin probar: registro real con correo de punta a punta y celular físico. Pendiente: sesiones observadas (4 de 5).
- Deploy anterior: **2026-12-15** (06:09 UTC), versión `a266b385-2738-435d-bf67-b7d409907cc5`, Lecta **v0.2.16** (commit `b6411cc`): **landing «probar primero»** (V2 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`). Hero, barra fija y cierre de `/inicio/` abren *Marianela* sin cuenta (`?probar=marianela`, `cta:try-es`); «Crear cuenta gratis» es secundario; titular «Lee libros de verdad sin soltar el hilo». Solo subió `/inicio/index.html`. Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: `pnpm gate` (5020 pruebas, JS 188,72/205 kB). En caliente (`lectal.app`): `/`, `/api/health`, `/sw.js`, `/inicio/`, `/nivel/` y `/robots.txt` → 200, `/api/positions` → 401; con Chrome limpio, los botones de Marianela y Alice abren el libro sin cuenta y «Crear cuenta gratis» abre la bienvenida. El HTML servido de `/inicio/` ya no sirve para comparar SHA-256: Cloudflare le inyecta un script (`challenge-platform`) distinto en cada petición. Pendiente: test de 5 segundos y sesiones observadas; `og.jpg` conserva el lema anterior.
- Deploy anterior: **2026-12-14** (tercero del día; 05:57 UTC del 15), versión `8463d6c8-b114-4058-b871-bba12d747a66`, Lecta **v0.2.16** (commit `2abb199`): **métricas de sesión** (V1 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`). Eventos por cuenta `app:chapter-closed` (`chapterClosedBy` en `chapters.ts`; una vez por capítulo y apertura) y `app:listen-session` (1 min con la voz en marcha, `useReaderTts`) en `lecta_plan_events`, con `trackPlanEvent(…, { repeat: true })`; `retention:stats` suma sesiones cerradas, capítulos, primera palabra y escucha; aviso de privacidad actualizado. Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: `pnpm gate` (5020 pruebas, JS 188,72/205 kB) y e2e del lector 11/11 con Chrome instalado. En caliente (`lectal.app`): `/api/health`, `/sw.js`, `/inicio/`, `/nivel/`, `/robots.txt` y `/sitemap.xml` → 200, `/api/positions` → 401, `index-mAEvUUas.js` igual al build y `Reader-DTisVE2O.js` con `app:chapter-closed`. Sin probar con cuenta real que los eventos lleguen a la base.
- Deploy anterior: **2026-12-14** (segundo del día), versión `10024078-754c-494f-bd3b-b639382ff6b6`, Lecta **v0.2.16** (commit `93989da`): `robots.txt` y `sitemap.xml` (`/inicio/` y `/nivel/`; antes respondían el HTML de la app por el fallback SPA), fuera del precaché del SW. Sin migraciones ni secrets. Construido desde un worktree limpio: los cambios sin commitear de `canonical-host*`/`index.ts` no salieron. Verificado antes: `pnpm gate` (5010 pruebas, JS 188,73/205 kB); solo subieron esos dos assets. En caliente (`lectal.app`): `/robots.txt` → 200 `text/plain`, `/sitemap.xml` → 200 `application/xml`, `/inicio/`, `/nivel/`, `/api/health` y `/sw.js` → 200, `/api/positions` → 401. Pendiente: Search Console y vista previa del enlace en WhatsApp.
- Deploy anterior: **2026-12-14**, versión `7cddf905-46ea-4297-9e96-719250ad6727`, Lecta **v0.2.16** (`main` hasta `351a5aa`): Workers AI pasa de `@cf/deepseek-ai/deepseek-v4.1-flash-1017` a `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (`WORKERS_AI_MODEL`, `src/worker/ai.ts`; DeepSeek directo sigue de respaldo). El nuevo acepta lo que ya mandaba el worker (`max_completion_tokens`, `reasoning_effort: "none"`, `response_format` JSON) y responde en `choices[0].message.content`; $0.30/$1.20 por M tokens de entrada/salida, exige Workers Paid. Lleva también los commits desde `e9cb8c2` que no tenían deploy anotado (Folio Editorial, Recorrido en 5 pestañas, accesos a la mascota, tarjeta «Tu gato», Workers AI como primario `aa02df7`, arreglos Android). Sin migraciones ni secrets. Los cambios sin commitear de `canonical-host*`/`index.ts` se apartaron con stash y no salieron. Verificado antes: `pnpm gate` (5008 pruebas, JS 188,73/205 kB). En caliente (workers.dev): `/api/health` y `/sw.js` → 200, `/api/positions` y `POST /api/ai/translate` sin sesión → 401. Sin probar una llamada real a la IA con cuenta.
- Deploy anterior: **2026-12-05** (segundo del día), versión `d36e41c7-b8a8-4db1-bc55-a97c8d9eb3a5`, Lecta **v0.2.16** (commit `e9cb8c2`): CORS de `/dict/*` y `/tts/*` (`_headers`, `Access-Control-Allow-Origin: https://localhost`) y de `/models/*` (`cors` en `app.ts`, lista `APP_ORIGINS`) para la app Android; polyfills solo nativos para WebView viejo (`Object.groupBy` faltaba en Huawei WebView 114 y abrir un libro fallaba). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (5004 pruebas, JS 188,56/205 kB). En caliente: los tres recursos responden 200 con `access-control-allow-origin: https://localhost`, `/api/health` → 200, `/api/positions` → 401. Sin repetir el diccionario ni el modelo en el móvil tras el deploy.
- Deploy anterior: **2026-12-05**, versión `b0de3382-995d-4f04-9aa4-07491f08a71f`, Lecta **v0.2.16** (commit `30790b0`, rama `feat/android-spike` y `feat/android-assets-stripe`): **soporte de la app Android (Capacitor)**. Worker: `bearer({ requireSignature: true })` con `set-auth-token` solo para la app (`isNativeAppRequest`: origen `https://localhost` + `x-lecta-client: android/…`), CORS de `/api/*` con lista cerrada `APP_ORIGINS` y `trustedOrigins`. Cliente web: carpeta `src/client/platform/` (puerto `Platform`, carga nativa por `import()`), sin cambio visible en la web (`viewport-fit=cover` solo en el `index.html` empaquetado en la app, `pnpm cap:sync`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (5001 pruebas, JS 188,56/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, preflight desde `https://localhost` → 204 con `access-control-allow-origin`, desde un origen ajeno → sin él; `sign-in/email` web con credenciales falsas → 401 sin `set-auth-token`. Sin probar la app contra producción con una cuenta real. Detalle y pendientes: `docs/designs/2026-12-04-app-movil-nativa.md`.
- Deploy anterior: **2026-12-04**, versión `d314e38d-e4e9-48b0-a144-d7a913b7e9b0`, Lecta **v0.2.16** (commit `d5a2e9b`, lote Kindle/WIP de 18 archivos): (1) **Seguridad y rendimiento e-ink**: CSP de `/k/*` endurecida con `font-src 'self'`, protección CSRF por origen en rutas mutantes del portal Kindle (incluyendo `POST /kindle/priming/action`), CSS del portal servido en `/k/kindle.css`, mejoras de parseo/paginación EPUB y flujo de recortes/ajustes de Kindle (`kindle-clippings.ts`, `KindleAppearancePanel.tsx`, `Account.tsx`, `plan-middleware.ts`). (2) **Diccionario raro/guardado**: glosario de capítulo prioriza palabras raras/frontera (`zipf < 4.2` o sin zipf con definición, máx. 250 entradas), tarjetas `:target` incluyen palabras guardadas del usuario (`lecta_user_words`) y `KINDLE_CHAPTER_CACHE_V` sube de 7 a 8. (3) **Antesala opcional**: `/k/read/:hash` ya no intercepta automáticamente `pageIndex === 0`, se abre bajo demanda con `?priming=1` desde enlace discreto `Antes de leer` en `#readerMenuContent`, y `+ Repasar` envía `form`, `pos`, `meaning` y `context` completos. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (362/362 suites, 4990/4990 pruebas, JS 188,26/205 kB, CSS 23,80/55 kB). Upload 3224,24 KiB (gzip 757,78 KiB), startup 32 ms; sourcemaps preservados en `artifacts/sourcemaps/` (`226cc9417e` worker, `ddd3b5e58d` client). En caliente: `/api/health`, `/sw.js` y `/k/kindle.css` → 200, `/k/login` → 200 con `content-security-policy` incluyendo `font-src 'self'`, `POST /kindle/priming/action` con `Origin` ajeno → 403. Sin probar aún en un Kindle real.
- Deploy anterior: **2026-12-03**, versión `6b8d5715-4953-4db6-b078-9391f986f2f2`, Lecta **v0.2.16** (commits `d674966`–`b408465`, renovación integral del aprendizaje sin agobio en 6 prioridades + 3 pulidos; desplegado desde worktree limpio sin incluir los 17 archivos WIP locales): (1) **FSRS y repaso ligero**: fin de la trampa de 6 min (`learning_steps: ["1m"]`, `EXERCISE_RATING.correct` y `episodicRating` limpios → `Rating.Good` gradúan a días), `ReviewDone` y `tryRescue` honestos, 2 gestos + «Ya la sé» + sanguijuelas (`lapses ≥ 4`), fuera reloj/auto-pista de 8 s, dosis diaria de 5 palabras y «Repartir en la semana». (2) **Lector sereno**: desvanecimiento de marcas en tema oscuro/OLED, reencuentros guardados sin tope de 8 lemas, `recordLookupLapse` diferido, guardado con significado fija `presentedAt` + vencimiento mañana (salta «Por aprender»), `PrimingCardView` conectada, fuera `MidChapterRecallCard` y reloj de 10 s, pulso «¿Seguiste el hilo?» + «La tengo clara» en `ChapterEndCard`. (3) **Progreso honesto sin culpa**: `FluencyForecast` por consolidación real + `lecta_user_knowledge`, cobertura ponderada por `occurrences`, `reengage`/`coach`/`weekly-digest` sin culpa, `Calibration` con `sampleContext` e idioma activo, relato corto en bienvenida, `Camino` plegado con «Antes te detuvo, hoy fluye», Escudo de Ronroneo único, sin upsell en festejos y Buzón del Gato vivo. (4) **Lectura bimodal adaptativa**: `0.8×`, «Ritmo de escucha» fuera de la luna de sueño, modo «Acompañado» (`~0.85×` sobre palabras en aprendizaje/vencidas), «Glosa susurrada» offline (0 IA), «Volver a oír la frase» tras `WordPanel` y reconocidas al oído al cierre. (5) **Herbario multicontexto y 60 s**: `SavedWord.contexts` (máx. 4 citas en IDB) + `userSentence`, 3 gestos literarios (nuevo `bridge` offline, fuera `GrammarGame`), «Micro-lectura de 60 s» en idioma del libro + mosaico offline, reformulador bilingüe (`naturalVersion`, `guardDailyAi`, `sanitizeLangCode`) y «Escucha fluida» de un solo motor TTS. (6) **Reentrada, H8 y L2**: andamiaje de párrafo en 2 pasos (glosas locales 0 IA → traducción bajo demanda) para cualquier par L2, `page-recap` de 3 viñetas con caché IDB + «Escuchar», `companion-note` determinista (0 cuota) y `POST /api/ai/chapter-question` (cierre H8 sin nota, caché R2 solo catálogo público verificado con `BOOKS.head` + respaldo offline). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (362/362 suites, 4983/4983 pruebas, JS 188,26/205 kB, CSS 23,80/55 kB). Sourcemaps preservados en `artifacts/sourcemaps/` (`243004183f` worker, `2fbd363354` client). En caliente: `/api/health` y `/sw.js` → 200, `POST /api/ai/chapter-question` sin sesión → 401. Sin probar aún en móvil real.
- Deploy anterior: **2026-12-02** (segundo del día), versión `a06e948e-0d23-41d6-88c0-a5f2ac4fce9a`, Lecta **v0.2.16** (commit `1bba830`): **fondo invertido del Kindle por cuenta** (ver «Fondo invertido» en «Portal Kindle»). Sin secrets. **Migración 037 aplicada en `lecta` después (2026-12-02 13:3x UTC)**; antes el fondo vivía solo en la cookie (el worker tolera 42703). Verificado antes: `pnpm gate` (JS 185.56/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/kindle/prefs` sin sesión → 401, `index-DTK6-4Ag.js` igual al build local. Sin prueba en un Kindle real.
- Deploy anterior: **2026-12-02**, versión `6e1837bf-92b5-49eb-9df1-9742258532b8`, Lecta **v0.2.16** (commits `8c122b2`, `cdbbced`, `1547e9d`, arreglos de la prueba en el Z Flip5 del deploy anterior): (1) **fin del libro en páginas**: `pageOfElement`/`blockFragments` (`pagination.ts`) suman los ancestros TABLE/TD/TH (`offsetLeftInFlow`); antes una `td` de INDICE como ancla medía `offsetLeft` desde la tabla y el remedido de la última página (el pie crece 3 px con «Fin del libro · Ver colofón») la mandaba a la página 3. (2) Deshacer de citas dura 10 s (`Vocabulary.tsx` tenía otro temporizador con `UNDO_MS` = 5 s). (3) `.reader-floating-lane` sube a 9 rem en páginas (la regla sobre `.reader-return` no actuaba: dentro del carril es `static`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4820 pruebas, JS 185,55/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-Xt2LvlAS.js` igual al build local. **Sin probar en el móvil** (adb desconectado): píldora sobre el contador (los 9 rem son estimación), fin del libro en Alma vasca y Deshacer a 10 s. Pendiente: el botón de fin cambia el alto del pie (30→33 px); etiquetas de la última sección de Alma vasca (XVIII colgado) sin revisar.
- Deploy anterior: **2026-12-01** (cuarto del día), versión `3bbb0d5e-1e9a-4deb-ab75-ad1d19e6e453`, Lecta **v0.2.16** (commits `d2fd755`–`fb433b3`, 6ª vuelta de repaso: diagnóstico con Opus, implementación con Sonnet en 4 lotes y 3 decisiones de Luis): (1) **lector en páginas**: `.reader-return` sobre el contador (`calc(9rem + safe-area)`, 9 rem estimado, sin medir), tablas partidas entre páginas, ← desde la primera página cae en la última de la sección anterior (`pageAnchorRef = null` en `pending.at === "end"`), barra superior desvanecida con `pointer-events: none`. (2) **Ficha**: «En esta frase» no se corta en saltos de línea duros (`findSentence` segmenta con `\r\n` → espacio, mismos offsets). (3) **Capítulos** (`chapters.ts`): `TOC_LABELS` (INDICE no cuenta), `targetAt` toma la última entrada que cubre, `isHangingTarget` falso para `other`, `findAuxiliarySections(book, tocSections)` marca auxiliar la última sección corta (≤1500 letras y ≤12000 bytes, umbrales sin medir contra el EPUB real) sin entrada propia → «Fin del libro» al final de la última lineal. (4) **Gato/Camino**: fuera `pelaje-negro`/`pelaje-dorado` de `COAT_LEVELS`; `withLiveFinishedBooks` (unión, nunca revoca) y `Journey` usa `companion.state.finishedBooks`; fuera «N puntos» del gato en la UI (un solo sistema visible: tinta del Sendero); Deshacer de citas 10 s; plan «Para seguir: «X»» sin número. (5) Docs: el toque solo alterna barras, consulta por presión larga + «Significado». Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4819 pruebas, JS 185,55/205 kB) y e2e Chromium 38/38. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` y `/api/coach/weekly` → 401, `index-CAb1B-u_.js` igual al build local. **Sin verificar en el Z Flip5**: posición de la píldora, tablas, ← entre secciones, aviso final de Alma vasca, barra desvanecida. Pendiente: coach con cifras distintas a Camino y texto de respaldo (`source:"fallback"`), menores B13.
- Deploy anterior: **2026-12-01** (tercero del día), versión `ffdd2538-e054-460b-bcd7-750d5adf1ad6`, Lecta **v0.2.16** (commits `2823cd4`–`f9fcc1b`, 5ª vuelta de repaso: diagnóstico con Opus, implementación con Sonnet en 6 lotes): (1) **láminas**: `findAuxiliarySections` (`chapters.ts`) marca como auxiliares las secciones con `linear="no"` o ≤20 letras, una imagen y un enlace (26 en Alma vasca); `Siguiente`, `goPage`, las flechas del teclado y el progreso las saltan, el progreso llega a 100 % y en páginas la última página muestra «Fin del libro · Ver colofón»; `isHangingTarget` por caracteres restantes (600) y no por fracción 0,7 (XXII salía XXI); «Volver a la lectura» con `anchorOffset`. (2) Paginado: salto por fragmento con ancla en el bloque destino (`fragmentAnchor`), `table`/`blockquote` sin `break-inside: avoid`, `max-height: 30rem` compacto, documento sin scroll en páginas. (3) Coach: días con `//` en hora de México, `coach-v3`, plurales. (4) Gato/Camino: contadores desde las palabras vivas (`withLiveWordCounts`), locuciones y «Joya» dan crédito, `articleLabel`, Vestidor vuelve a Camino, premios solo los del Vestidor, sellos tocables. (5) Herbario: «Más filtros» (`.nb-tools-row > .nb-filters`), «Ver todas», «atrás» en práctica como «Terminar por hoy», Deshacer 10 s. (6) Rendimiento: extracto de contexto solo de las 40 filas, `foldContainer` una vez por operación; Diagnóstico con estado de error. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4811 pruebas, JS 185,43/205 kB) y e2e 13/13 (nuevo `reader-plates` con `fixtures/plates.epub`). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` y `/api/coach/weekly` → 401, `index-DTECkQCp.js` igual al build local. **Sin verificar en el Z Flip5** (adb sin dispositivos tras el deploy): láminas al final de Alma vasca, tablas en páginas, saltos del índice en páginas, contadores del gato, «Más filtros», sellos, coach. Riesgo: la consulta del coach usa `//` sin validar contra CockroachDB.
- Deploy anterior: **2026-12-01** (segundo del día), versión `f8a607d4-82d6-4c98-8541-d2c7c17bfde9`, Lecta **v0.2.16** (commits `aae90a8`–`0fb4f91`): «Antes de leer» abierta desde la Biblioteca ya nombra el capítulo restaurado (`relabelPrep` actualiza `prepRef` además del estado; el análisis al terminar pisaba la etiqueta). «Tu cinta»/«Marcador en» con el capítulo (`ribbonLabel`). Personajes ignora preliminares, índice, colofón y créditos (`castSkipsPiece`). En páginas, tocar el lateral sobre una ilustración enlazada pasa página (`isLinkedImageSideTap`). «ES» con zona táctil 44×44 (`::after`). El «Ir» de la cinta no fallaba: la cinta estaba en el cap. II y se probaba desde ella; e2e `reader-ribbon-jump` lo vigila. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4779 pruebas, JS 184,93/205 kB) y e2e 12/12. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-Dx35OGiD.js` igual al build local. **Probado en el Z Flip5**: «Preparar el capítulo» abre «Antes de leer — I LA INMENSIDAD VERDE · ~3 min» e índice «Tu cinta: II EL CEREMONIOSO TAMBORIL». Pendiente: los pies de lámina («Ramón Zubiaurre, pint.») siguen contando en Personajes; `CompanionPanel` usa otra ruta sin el filtro; optimizar `extractChapterContextSnippet` y `foldContainer` en la apertura.
- Deploy anterior: **2026-12-01**, versión `b17a4009-2d92-46b5-b276-d2605e94fc0b`, Lecta **v0.2.16** (commits `655a53d`–`8fcee6f`, 4ª vuelta del repaso con Opus): `chapter-place.ts` sin imports para la estantería (Shelf arrastraba `chapters.ts` al arranque: JS inicial 188,47 → 184,93 kB); pie en páginas con `pageLabel` (capítulo real); `relabelPrepSheet` para «Antes de leer» abierta desde la Biblioteca; aviso de retorno con `resumeStatusText`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4771 pruebas, JS 184,93/205 kB) y e2e del lector 10/10. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-D1SJPNdq.js` igual al build local. **En el Z Flip5 el arreglo de «Antes de leer» no actúa**: abierta con «Preparar el capítulo» sigue «Antes de leer — ALMA VASCA · ~1 min» aunque la barra diga «I LA INMENSIDAD VERDE» (en curso). También en curso: «Ir» de la cinta no salta dentro de la misma sección en desplazamiento, Personajes sin preliminares, toque lateral sobre imagen enlazada pasa página, «ES» de 44×44 px. Medido en el móvil: apertura de Alma vasca 469 ms (tarea larga 222 ms; `extractChapterContextSnippet` 113 ms y `foldContainer` 100 ms de tiempo propio), A Christmas Carol 653 ms (205 ms).
- Deploy anterior: **2026-11-30** (quinto del día), versión `0944c8dc-6101-4eec-b897-16e2fbec1e69`, Lecta **v0.2.16** (commits `f218988`–`25b1370`, decisiones de Luis): (1) Glosario: «Voces poco comunes» por lema (`groupGlossaryByLemma`), consultar/guardar con una forma de la obra (`glossaryBookForm`). (2) Menú: «Glosario de la obra» y «Herbario». (3) Etiquetas con el capítulo actual en libros de una sola sección (`chapter-labels.ts`): pie en páginas, «Antes de leer», Personajes, voz/MediaSession/«Continuar escuchando» (`chapterLabelAt`) y «Capítulo N de M» por el índice en la estantería (`lecta:chapter_place:<hash>`, solo local; con posición de otro dispositivo vuelve a contar secciones). «Antes de leer» calcula los minutos con las palabras del capítulo y el ritmo (180 ppm por defecto) y oculta «+0 gotas». (4) **Traducción al español por párrafo**: el interruptor nunca estuvo conectado (`5b50bee`) y no persistía; ahora en libros en inglés con sesión e IA cada párrafo lleva «ES» (bajo demanda, caché por pestaña, nota de plan con 402) en un `div.paragraph-translation` hermano que ignoran voz, marcas, pasajes y consulta de palabras; en español la fila se oculta. `BilingueParagraph`/`activeBilingualParagraph` quedan sin uso. (5) Tarjeta de cierre plegable en páginas, aviso de calibración sobre el dock visible, «Un párrafo a la vez» devuelve el modo anterior (`presetBeforeParagraphFocus`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4765 pruebas; **JS inicial 188.47/205 kB**, +3,8 kB respecto al anterior) y e2e del lector 10/10 (nuevo `reader-paragraph-translation`). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-C8hZM_Yp.js` igual al build local. **Probado en el Z Flip5**: menú con «Glosario de la obra»/«Herbario», estantería «Capítulo 1 de 23» en Alma vasca, y en A Christmas Carol «ES» trajo la traducción (1 `POST /api/ai/translate` 200, scroll intacto); el interruptor se volvió a apagar. Pendiente: revisar qué entró al arranque (+3,8 kB).
- Deploy anterior: **2026-11-30** (cuarto del día), versión `4ce95972-fcc9-497a-8187-2e389c3ea805`, Lecta **v0.2.16** (commits `ba4d36d`–`069489d`; el tercero, `d1de2004`, llevaba todo menos la píldora): (1) **bucle de repaginación en la tarjeta de cierre en páginas**: la tarjeta iba en el flujo bajo `.page-viewport` y al aparecer achicaba el visor (604→287), repaginaba y cambiaban `fragmentFractions`/`closedChapterTarget`, así que se ocultaba y volvía (17 cambios de página en 4 s en el Z Flip5) y `capturePosition` guardaba una posición de otra paginación (reabría en 81/218). Ahora va superpuesta (`.page-end-card`), `fragmentFraction` mide por texto una vez por sección, la repaginación sin ancla conserva la fracción (`samePlaceAfterRepaginate`) y `capturePosition` usa el ancla rastreada; e2e `reader-chapter-end` con `fixtures/hanging.epub` (`scripts/make-hanging-fixture.mjs`). Riesgo: superpuesta tapa las últimas líneas si la página va llena. (2) Avisos al pie: el hueco va en `.reader-body` (el de `.book-content` no alcanzaba `nav.reader-end`). (3) «Siguiente» abre el capítulo con encabezado colgado (`isHangingTarget`). (4) «STAVE» cuenta como capítulo (A Christmas Carol abría en la portada interna). (5) La vista previa del catálogo ya no muestra `issued` (fecha del libro digital). (6) Píldora «Capítulo rico…» en dos renglones y bajo la barra (antes la tapaba: Aa, índice y cinta no respondían), fija en páginas. (7) Cabecera del Herbario sin partir, «Escuchar repasos», leyenda del mapa de tinta y `aria-pressed` en Modo Simple/Avanzado. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4721 pruebas, JS 184.65/205 kB) y e2e del lector 9/9. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-C62AtjvW.js` igual al build local. **Probado en el Z Flip5** (sobre `d1de2004`): Alma vasca en páginas, última página de la sección con la tarjeta «Cerraste «XVII MEDITACIÓN EN LA CUMBRE»»: 4 s con 218/218 fijo, visor en 604 px y la tarjeta visible. La píldora bajo la barra se comprobó inyectando el CSS. Ajustes de Alma vasca y A Christmas Carol devueltos a desplazamiento y Alma vasca a su cinta (cap. I, 3 %). Pendientes de decisión: etiquetas que usan la sección («ALMA VASCA») en vez del capítulo actual (pie en páginas, MediaSession, «Antes de leer», Personajes, estantería), «~30 min» inventado y «+0 gotas de tinta» en «Antes de leer», aviso de calibración contra el dock, «Traducción al español por párrafo» sin efecto, nombre «Cultismos» (y conteo por forma), «Un párrafo a la vez» que cambia el modo, menús «Personajes y glosario»/«Cuaderno de notas», texto repetido en la vista previa.
- Deploy anterior: **2026-11-30** (segundo del día), versión `42f53f2e-814e-41f0-8c9f-e85a96132573`, Lecta **v0.2.16** (commits `8a56a6d`–`fece704`, pendientes del repaso orquestados con Opus, decisiones de Luis): (1) `Dialog`/`Sheet` registran su capa de historial (`closeOnBack`, true por defecto, `useCloseOnBack`); los llamadores que ya empujan capa pasan `false`. (2) Coach: `promptVersion` en el caché y revalidación del texto viejo con `coachClaimsMatch` (respaldo con `keep`, sin IA ni cuota). (3) Glosario: zipf máximo entre homógrafos, cultismo < 3,0 (`RARE_ZIPF_BELOW`), pestaña «Sin ficha». (4) Camino: sin `strategiesCount` inventado, carta con el rango real, «Nivel del compañero» / «Sendero de tinta»; ritmo con tope 600 ppm (`isCredibleDwellPace`) y «Ritmo ágil»; Buzón y Meta como `Dialog`. (5) Afinidad única: «Lectura fluida» ≥95, «Reto a tu medida» 86–94, «Con apoyo» <86, etiqueta desde el número y «Estimación» con confianza baja (estantería, Explora, Comunidad); `catalogVocab` por `catalogRev`. Modos: Papel/Enfoque/Cadencia/Escucha (`readingModeLabel`). (6) Lector: `pageTopAnchor`/`pageForAnchor` con `anchorOffset` entre scroll y páginas (e2e), `closedChapterTarget` para la tarjeta de cierre, hueco de 152 px con `.reader-prep`, un solo aviso al guardar, «Preparar el capítulo» abre el lector con «Antes de leer» (`useReaderPrepIntent`). (7) Cierre del repaso, saludo del gato, atajos solo con teclado, «Ancho de página» oculto <40rem, «Guardar en mi Kindle» inactivo sin cambios, Carné «ahorras $209 al año». Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4712 pruebas, JS 184.65/205 kB) y e2e del lector 8/8. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` y `/api/coach/weekly` → 401, `index-D9VL7R9S.js` igual al build local. **Probado en el Z Flip5**: «atrás» cierra Opciones del libro (queda la Biblioteca), «Preparar el capítulo» abre el lector con «Antes de leer» (un «atrás» la cierra, otro sale del libro con la posición intacta), el Buzón se cierra sin cerrar Camino, «Continuar leyendo · Papel» y «Nivel del compañero 2 · Apuntador». Detalles vistos: la hoja dice «Antes de leer — ALMA VASCA» (etiqueta de sección, no del capítulo I) y «+0 gotas de tinta».
- Deploy anterior: **2026-11-30**, versión `eb1421cd-fafa-4c00-9351-3dcac3a469ac`, Lecta **v0.2.16** (commits `ceae600`–`57c660c`, del repaso con Opus en el Z Flip5): (1) paginado: `shouldSuppressClick` se apaga a los 350 ms (`CLICK_SUPPRESS_MS`, `use-page-gesture.ts`; el primer toque tras deslizar no pasaba página) y `onCenterTap` solo actúa fuera de `.book-content` (con el click de `ReaderContent` las barras cambiaban y volvían en ~60 ms). (2) Historial: Chrome fija el destino de `back()` al llamarlo, así que un `pushState` antes de su popstate se perdía (push 16, back, push 17 → pop 15) y el siguiente «atrás» cerraba el lector; `pushOverlay` (`history.ts`) encola el `pushState` mientras hay un `back()` pendiente. El popover de modos del dock pide su capa. (3) Glosario: clíticos y «-mente» usan la ficha del manifiesto (82 de 343 formas sin ficha en «Alma vasca»). (4) «Traducción al español por párrafo» (decía «al inglés»). (5) Vista previa de Tu Kindle con los nombres de fuente de `fonts.css` y título centrado. (6) CSS: aviso de calibración en dos renglones a 360 px, `.reader-return-btn`/`-dismiss` sin el gris nativo, tarjeta de cierre sin la raya de `.card-context`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4665 pruebas, JS 183.44/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-9q35eK-B.js` igual al build local. **Probado en el Z Flip5**: «atrás» de Android cierra «Personajes y glosario» abierto desde Herramientas y el popover de modos del dock sin salir del libro. Sin probar en el teléfono tras el deploy: los gestos del paginado (solo unitarias y CSS inyectado). Pendientes de decisión del mismo repaso: hojas sin capa de historial (Opciones del libro, Buzón del Gato, Acerca de), ritmo de lectura sin tope, cifras de afinidad distintas entre estantería y Explora, nombres de modos distintos, dos sistemas de rango, tarjeta de cierre con el capítulo siguiente en EPUB con encabezado al final de la sección, reflujo scroll↔páginas sin `anchorOffset`.
- Deploy anterior: **2026-11-29** (vigesimoctavo del día), versión `4d3c6e4f-24d2-48d2-ba70-f76333b6d6b0`, Lecta **v0.2.16** (commits `40a6a37`–`cb224d0`): (1) `scrollToFragment` deja 60 px bajo la barra fija al saltar a un capítulo o resultado (el «III» del título quedaba debajo); solo en saltos a fragmento, la restauración por ancla sigue al píxel. (2) Buscar en el libro: cada resultado lleva la última entrada del índice que lo precede (`chapterMarks`/`reaches` en `book-search.ts`, con `SearchTocRow.target.fragment`); en un libro de una sola sección decían todos «ALMA VASCA». `.search-results` sin `list-style` (viñeta suelta) y Enter cierra el teclado. (3) En sesión del Herbario el título va a `--fs-lg`: con el relleno lateral de la barra, «Aprender» se partía en «Aprend / er» a 360 px. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4657 pruebas, JS 183.40/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-DNgiSm_H.js` igual al build local. **Probado en el Z Flip5**: «tamboril» da «I LA INMENSIDAD VERDE», «II EL CEREMONIOSO TAMBORIL»…, sin viñetas y con el teclado cerrado tras Enter; saltar al III deja su título a 55 px (barra hasta 52) y «Volver a donde estaba» regresa al capítulo I.
- Deploy anterior: **2026-11-29** (vigesimoséptimo del día; el vigesimosexto, `60fb3a21`, salió sin el arreglo de la carga inicial del contador), versión `281bff8a-9762-487c-80d2-bec268b3e175`, Lecta **v0.2.16** (commits `1003b18`–`587104a`): (1) el índice y el título del lector marcan el capítulo real en libros de una sola sección: el fragmento activo se buscaba entre todos los `data-frag-id` («Alma vasca»: 390, con páginas e imágenes) y el último sobre la vista era `page_10`, así que `targetAt` caía a la primera entrada; `tocFragElements` (`scroll-fragments.ts`) deja solo las anclas del índice. (2) «Llevas N % · X palabras nuevas esta semana» del dock cuenta los lemas guardados en 7 días (`countWordsSavedThisWeek`, `journey.ts`), recalculado al abrir el libro, al guardar y al quitar; `getWeeklyLearnedWordsCount` leía una caché que nadie llenaba (siempre 0). Ancla de `Reader.tsx` en `claims.json` → 3914. (3) Postal: `grid-template-columns: minmax(0, 1fr)` (con `1fr` la columna crecía a 497 px y la vista previa se salía en el móvil). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4654 pruebas, JS 183.38/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-C2-Js1xt.js` igual al build local. **Probado en el Z Flip5**: dock «Llevas 3% · 5 palabras nuevas esta semana», título «I LA INMENSIDAD VERDE» y el índice con esa entrada como actual; la postal se vio entera con el CSS inyectado antes del deploy.
- Deploy anterior: **2026-11-29** (vigesimoquinto del día), versión `6fbc52a3-9219-4082-a064-d115d02df603`, Lecta **v0.2.16** (commits `5f1469b`–`657dd3a`): (1) guardar desde la ficha vuelve a dar `award({ kind: "saved", zipf })` (`WordPanel.tsx`): se había perdido al rehacer la ficha en `6a8036d` (2026-10-17), así que `stats.saved` no subía desde el lector y los sellos «Palabras guardadas»/«raras» no avanzaban (lo guardado antes no se recupera). Ancla `H4-jol` de `claims.json` → línea 972. (2) Coach (`coach-v2`): el prompt dice que los días no son seguidos y que repasos y palabras son totales de la semana, y `coachClaimsMatch` (`ai.ts`) descarta el párrafo si una cifra junto a días, repasos o palabras no es la recibida, o si habla de rachas o promedios diarios (se sirve el respaldo). Con 5 días y 4 repasos había dicho «¡Siete días seguidos!» y «4 repasos al día». El texto ya cacheado en R2 de la semana en curso no se regenera. (3) `.nb-card` empieza el texto después del filete de `.index-card::before` (estaba justo encima) y la barra sticky de la sesión del Herbario lleva relleno lateral. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4652 pruebas, JS 183.37/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` y `/api/coach/weekly` → 401, `index-BW-uAbYD.js` igual al build local, `.nb-card` con `calc(var(--s-6) + var(--s-3))` en el CSS servido. **Probado en el Z Flip5**: guardar «cantábrico» desde la ficha dejó el evento `saved` sincronizado en `/api/companion?kind=events`.
- Deploy anterior: **2026-11-29** (vigesimocuarto del día), versión `0f590c23-fbe3-45d9-88b6-cf270b92acb6`, Lecta **v0.2.16** (commits `f17b36d`–`2edf54f`): (1) la nota al margen queda a la vista con el teclado: `.reader-passage-bar--note` llevaba el `top` del renglón calculado antes del teclado y con `interactive-widget=resizes-content` la ventana baja (777 → 420 px en el Z Flip5): campo y «Guardar nota» quedaban debajo; en `pointer: coarse` va arriba de la ventana (`reader.css`). (2) Con `CATALOG_PG_FETCH` apagado `/api/catalog/search` solo devuelve las obras `pg-` con EPUB en R2 (`bucket.head(catalog/v2/pg-<n>.epub)`, sin más páginas) y marca `paused: true`; `GutenbergSearch` lo explica en vez de «No encontramos». Antes todo «Obtener» fallaba con «No se pudo descargar». Hoy no hay ninguna `pg-` en `catalog/v2/` (la descarga se apagó el 15-nov, antes de existir esa ruta), así que la búsqueda sale vacía hasta reactivar la descarga cuando gutenberg.org vuelva. (3) `Journey.test.ts` esperaba solo 60 ms al `ExlibrisModal` perezoso y con la suite entera fallaba: hasta 2 s. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4649 pruebas, JS 183.36/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-CJuklvN0.js` igual al build local, `/api/catalog/search?q=dickens` → 0 libros con `paused: true`. **Probado en el Z Flip5**: «dickens» en Libros gratuitos muestra el aviso de pausa; con toques reales por adb, «Ver nota» de un subrayado deja el campo (21–85 px) y «Guardar nota» (hasta 137 px) sobre el teclado (ventana de 420 px).
- Deploy anterior: **2026-11-29** (vigesimotercero del día), versión `6e4212f5-ae2d-4bb5-8cb6-eba7eb401f68`, Lecta **v0.2.16** (commit `1fd117c`): Comunidad (Explora) pide guías y cobertura solo cuando la sección se acerca a la pantalla (`IntersectionObserver`, margen 600 px, `CommunityShelf.tsx`; sin el API, como antes). `CommunityShelf` monta con la Biblioteca y Explora queda ~3 pantallas abajo: cada recarga lanzaba ~26 `POST /api/lexicon/batch` (~30 000 formas, lotes de 2 000) contra CockroachDB. La memoria de `batchLookup` no sobrevive a recargar. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4646 pruebas, JS 183.37/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-LUD2q7Xi.js` igual al build local. **Medido en el Z Flip5**: recargar sin bajar → 0 `lexicon/batch`; al bajar a Explora → 20 (36 517 formas) y las insignias de afinidad se pintan.
- Deploy anterior: **2026-11-29** (vigesimosegundo del día), versión `ba65008b-8bab-47aa-a1ad-f29a293ff33a`, Lecta **v0.2.16** (commit `1722ab4`): el nivel de la estantería espera al banco de calibración. `inputsForCoverage` (`coverage.ts`) carga `loadCalibrationBank()` en paralelo con `batchLookup` antes de `resolveEvidence`: si el catálogo respondía primero, las palabras sin ficha quedaban sin zipf y no movían el umbral. `calibration-bank` (41 kB) se sigue bajando en la estantería a propósito: es el respaldo de zipf del nivel. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (JS 183.37/205 kB); la prueba nueva falla sin el arreglo. En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-DDdApj7s.js` igual al build local. Sin probar en el teléfono.
- Deploy anterior: **2026-11-29** (vigesimoprimero del día), versión `32d9d433-0298-4cde-bde3-81dfed841790`, Lecta **v0.2.16** (commit `2c37414`): `english-core-lexicon` (311 kB) bajo demanda. `character-helper.ts` lo importaba de forma estática y colgaba del chunk `Reader` que la estantería precarga en reposo; ahora `ensureEnglishLexicon()` lo carga al abrir un libro en inglés (`Reader.tsx`, junto a `setLanguage`) y `getCharactersOnPageWithoutSpoilers` y `CharacterCastSheet` lo esperan. Mientras no llega, ninguna palabra cuenta como inglés común. No volver a importarlo de forma estática desde código del lector (lo vigila `character-helper.test.ts`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4644 pruebas, JS 183.37/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-CtjMaRH0.js` igual al build local. **Probado en el Z Flip5**: estantería y libro en español sin `english-core-lexicon`; `calibration-bank` (41 kB) aún se baja en la estantería por otra ruta.
- Deploy anterior: **2026-11-29** (vigésimo del día), versión `7354a985-8625-4686-aa4a-89c46be7590b`, Lecta **v0.2.16** (commit `75c59d4`): arreglos del recorrido de lector en el Z Flip5. `firstSentenceWith` (`section-words.ts`) indexa palabra → oración una vez por capítulo (re-segmentaba el capítulo por palabra: tarea larga de ~2 s al abrir un libro; ahora máx. 276 ms). `sw.js` solo acepta un `.wasm` con `Content-Type` exacto y vuelve a pedir con `cache: "reload"` la copia vieja con MIME duplicado (la caché HTTP inmutable la reinyectaba en cada install); tras el reintento la usa igual, sin purgar. `batchLookup` recuerda 10 min lo que respondió la red (volver a la Biblioteca: 14 → 0 `POST /api/lexicon/batch`); `enrichBatch`/`enrichWord` olvidan esas formas y el sondeo de `useReaderKnowledge` pide `{ fresh: true }`. `listRemoteBooks` une las peticiones simultáneas (arranque: 6 → 2 `GET /api/books`). La línea «Estás probando Lecta+» ya no estira su renglón (un `<button>` nunca es del todo inline: zona táctil por `::after`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4642 pruebas, JS 183.43/205 kB). En caliente (workers.dev): `/api/health` y `/sw.js` → 200 (con `isUsableRetry`), `/api/positions` → 401, `sw-manifest.json` con `index-Cv-MCgG_.js` (igual al build local). **Probado en el Z Flip5** con las cifras de arriba. Ojo al probar visual en ese móvil: Chrome tiene «oscurecer sitios web» y pinta oscura a Lecta en tema claro; para capturas fieles, CDP `Emulation.setAutoDarkModeOverride({enabled:false})`.
- Deploy anterior: **2026-11-29** (decimonoveno del día), versión `9c1295db-7e28-4992-a9ed-aeb004751f2c`, Lecta **v0.2.16** (commit `d0911b6`): la frase que sonaba al pasar el repaso en audio a segundo plano ya no se pierde. Android la corta con `interrupted` (no `synthesis-failed`) y se daba por dicha; `speakWord` devuelve también `"interrupted"` (`SpeakWordFailure`) y `speakWithBestVoice` la repite, salvo si la cortó una parada nuestra (generación vieja). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4636 pruebas, JS 183.43/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `index-C4p_XYdS.js` igual al build local. **Probado en el Z Flip5** (voz del sistema forzada un momento en `lecta:tts` y restaurada): «last the Caterpillar…» sonaba al pulsar Inicio, llegó `interrupted`, se reintentó cada 2 s en segundo plano y al volver se dijo entera antes de seguir.
- Deploy anterior: **2026-11-29** (decimoctavo del día), versión `99a3971f-be56-4e5b-bdb3-8accbd1ee534`, Lecta **v0.2.16** (commit `8b145d1`, sobre el decimoséptimo `b84b5820` / `ad450d2`): el repaso en audio ya no corre en silencio en segundo plano. Chrome en Android no deja hablar a `speechSynthesis` con la app oculta: cada frase fallaba al instante con `synthesis-failed` y el repaso iba de la 3 a la 12 en ~30 s sin sonar. `speakWord` (`speech.ts`) devuelve `"synthesis-failed"` y `speakWithBestVoice` espera a que la pestaña vuelva (`whenVisible`) y además reintenta la misma frase cada `SYSTEM_VOICE_RETRY_MS` (2 s) mientras falle así; parar corta la espera. La espera por visibilidad sola (`b84b5820`) no bastó: el Z Flip5 seguía diciendo `document.hidden = false` con Chrome en segundo plano. La voz neural sigue sonando oculta. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4634 pruebas, JS 183.42/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `index-Dlo4d0Ck.js` igual al build local. **Probado en el Z Flip5** (voz del sistema forzada un momento en `lecta:tts` y restaurada): en segundo plano 40 s quieto en «2 de 12» reintentando; al volver habló esa frase y siguió; el retén aguantó un `controllerchange` con el repaso abierto y al cerrarlo recargó en ~0,5 s. La frase cortada al pasar a segundo plano se arregló en el deploy siguiente.
- Deploy anterior: **2026-11-29** (decimosexto del día), versión `7f3b098b-2b9b-4644-a290-3077f591a0e8`, Lecta **v0.2.16** (commit `9e09848`): la recarga del service worker con un libro abierto vuelve a ese libro. `reloadToDestination()` (`sw-register.ts`): con destino va ahí con `location.replace`, sin él recarga la página; `App.tsx` fija `/?abrir=<hash>` mientras hay libro (el enlace directo del correo de regreso, que lo reabre en su posición; un hash que no sea sha256 vuelve a la estantería). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4628 pruebas, JS 183.42/205 kB) y e2e `smoke-journeys` + `reader-position` 7/7. En caliente: `/api/health` → 200 e `index-cjayJMdz.js` igual al build local. **Probado en el Z Flip5** con «El proceso» y voz neural, disparando `controllerchange` en la página (el evento de un deploy): 6 s sin recargar con la voz sonando; al detenerla recargó en ~0,5 s y volvió al lector en el mismo párrafo. También quedó probado ahí el retén de `useReaderTts` (deploy anterior).
- Deploy anterior: **2026-11-29** (decimoquinto del día), versión `c07d711a-ca2f-4147-8d44-abeee6ec8594`, Lecta **v0.2.16** (commit `ff13e2f`): la lectura en voz alta del lector también retiene la recarga del service worker (`useReaderTts` pide `holdServiceWorkerReload` mientras el TTS no está en `idle` ni `stopping`, pausa incluida). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4626 pruebas, JS 183.35/205 kB) y `smoke-journeys` 5/5 en Chromium. En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-DIe5ZdUt.js` igual al build local y `Reader-DhdvY_fw.js` → 200. Sin probar con un deploy real mientras suena.
- Deploy anterior: **2026-11-29** (decimocuarto del día), versión `82a67454-195f-4c40-a19d-6297dc6d4e3b`, Lecta **v0.2.16** (commit `3fb15b1`): un deploy ya no corta el repaso en audio. `holdServiceWorkerReload()` (`sw-register.ts`) es un retén: mientras haya alguno, las recargas que pide el SW (`controllerchange`, `LECTA_NAV_STALE`, `ASSET_MISMATCH_RELOAD`) esperan y salen una sola vez al soltar el último (recargar sigue siendo necesario: el SW nuevo ya controla y los chunks viejos pueden faltar). `AudioReviewPlayer` lo pide mientras está abierto (la lectura en voz alta, desde el deploy siguiente). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4626 pruebas, JS 183.36/205 kB). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-BSgY720Z.js` igual al build local y `Vocabulary-CGbtfoRZ.js` → 200. Sin probar en el teléfono (exige otro deploy con el repaso sonando).
- Deploy anterior: **2026-11-29** (decimotercero del día), versión `48300523-6573-45b6-8596-a3ea6d08b09d`, Lecta **v0.2.16** (commit `bec61e2`, sobre el duodécimo `9facc75d` / `2732da9`): repaso en audio sin voces solapadas y con respaldo por velocidad propio (`speakWithBestVoice`, `audio-review.ts`). Parar o pasar de palabra sube `speakGeneration` y la frase en curso ya no cae a la voz del sistema encima de la siguiente. Por motor (Kitten/Piper) y por pestaña: un fallo, o dos esperas de más de `NEURAL_SLOW_WAIT_MS` (4 s) hasta el primer audio, pasan a la voz del sistema; `getSynthRtf` no decide aquí porque el repaso alterna motores y cada cambio reinicia las muestras. `speakWord` acepta `{ neural: false }`: sin eso, en inglés volvía a Kitten si estaba cargado y el respaldo no cambiaba nada (visto en el móvil con `9facc75d`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4623 pruebas, JS 183.28/205 kB). En caliente: `/api/health` → 200 e `index-Bz4oMCyF.js` igual al build local. **Probado en el Z Flip5** (Chrome 158, cuenta real, solo «Solo escuchar», sin calificar): antes ~34 s por palabra, con Kitten venciendo a los 12 s en frases inglesas largas; ahora 6 palabras en 120 s, el inglés pasa a la voz del sistema tras las dos esperas (4,8 y 8,1 s) y tras «Siguiente» solo suena la palabra nueva. MediaSession «PLAYING» y servicio en primer plano. Ojo: justo después de un deploy, el service worker nuevo recarga la pestaña al tomar el control y cierra el repaso a medias.
- Deploy anterior: **2026-11-29** (undécimo del día), versión `7971fff3-6672-4d1b-b875-aab2e4b1ab64`, Lecta **v0.2.16** (commit `a37b580`): las hojas de la estantería se centran en la ventana. `.shelf-enter` animaba `transform` con `animation-fill-mode: both`; al terminar, Chromium deja a `.shelf` como bloque contenedor de lo `position: fixed` y el fondo de cada `Dialog` medía la estantería entera (1197 px), así que la hoja quedaba a media página y en escritorio «Leer ahora» de la hoja de artículos se salía por abajo. Ahora `backwards` (venía de `c83b801`). Ojo: una animación de `transform` con relleno `forwards`/`both` en un contenedor de hojas repite el fallo. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.28/205 kB, CSS 23.72/55 kB) y en Chromium (fondo 0–860 a 1280×860; hoja 53–648 y botón a 622 px a 1280×700 y 412×700). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-FjID8gra.js` igual al build local y `index-CNE6M2rd.css` con `.shelf-enter{… backwards shelf-enter}`.
- Deploy anterior: **2026-11-29** (décimo del día), versión `cc75568a-2ae7-4d39-a029-8c46b39e4d0e`, Lecta **v0.2.16** (commit `01dbddb`): la hoja de artículos ya no promete «incluido durante tus 14 días de prueba» a cuentas free (una cuenta en prueba ya es `lecta_plus`, así que ese texto solo lo veía quien ya no la tiene). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.27/205 kB). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-CW4M9bIg.js` igual al build local y `ArticleImportSheet-BNlijasp.js` sin «incluido durante».
- Deploy anterior: **2026-11-29** (noveno del día), versión `d674ca5c-ca92-4863-b6e9-e59753c8304b`, Lecta **v0.2.16** (commit `33c378e`): la hoja de artículos se anuncia con su título visible («Leer artículo por enlace» o «Leer texto pegado»); antes el `Dialog` decía siempre «por enlace», también en «Pegar texto» (que es como abre en Gratis). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.27/205 kB). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-xWclC4fR.js` igual al build local y `ArticleImportSheet-CI-ci1pL.js` → 200.
- Deploy anterior: **2026-11-29** (octavo del día), versión `6876064f-244b-4332-9a6a-2c8f38ff50d5`, Lecta **v0.2.16** (commit `6a3ea2f`): los campos de la hoja de artículos (enlace, título y texto) llegan al ancho del selector: `.shelf-community-search` trae `max-width: 22rem` (352 px) y la hoja mide 366 px; `maxWidth: "none"` en línea, sin tocar el CSS compartido con los buscadores de Explora. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.27/205 kB) y en Chromium (selector y los tres campos a 290 px en 412 y a 366 px en 1280). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-BQPmQY34.js` igual al build local y `ArticleImportSheet-ZDkS6dBt.js` con los tres `maxWidth`.
- Deploy anterior: **2026-11-29** (séptimo del día), versión `d93800c0-730d-4f8f-add2-d2f030d9f71d`, Lecta **v0.2.16** (commit `c468b25`): el selector «Por enlace / Pegar texto» de la hoja de artículos usa `.segmented--fill` (todo el ancho, opciones iguales, sin máscara). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.27/205 kB); sin revisión en el navegador. En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-BhJPTUHw.js` igual al build local y `ArticleImportSheet-X2jaQnpw.js` con `segmented--fill`.
- Deploy anterior: **2026-11-29** (sexto del día), versión `8da00563-b109-462e-8098-a450d4dfa8ab`, Lecta **v0.2.16** (commit `764d41d`): el selector «Repaso activo / Solo escuchar» del repaso en audio ocupa todo el ancho (variante `.segmented--fill` en `components.css`: opciones iguales y sin la máscara de desbordamiento). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas) y en Chromium a 412 px (330/330 px, dos opciones de 160 px). En caliente (workers.dev): `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-Bcbxb7WM.js` igual al build local y el CSS servido con `segmented--fill`.
- Deploy anterior: **2026-11-29** (quinto del día), versión `9f9d8826-7951-421c-9bf7-22d1379fc351`, Lecta **v0.2.16** (commit `19de035`): un capítulo que cabe entero en pantalla cuenta como leído para el progreso (`capturePosition` en `Reader.tsx`: final del texto a la vista o una sola página, con texto ya pintado; el `ratio` de restauración no cambia). Antes la fracción de scroll daba 0 sin desplazamiento posible y un capítulo final corto dejaba el libro en 63 % (sin «Terminados» ni «Ver colofón» en la estantería). Ojo: mirar solo `scrollHeight − innerHeight` no basta (el relleno del dock deja algo de scroll) y `stateRef` aún no es «ready» cuando se guarda tras pintar. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.28/205 kB) y e2e del lector 12/12 (`book-colophon` comprueba «100% leído» y «Ver colofón»). En caliente (workers.dev): `/api/health` → 200 `db:connected`, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-CorRq6cD.js` igual al build local y `Reader-xxYDitF9.js` → 200 con el cambio.
- Deploy anterior: **2026-11-29** (cuarto del día), versión `f34b5534-f16b-4366-9a30-5bf114cf4258`, Lecta **v0.2.16** (commit `e3ccd14`): el pie del lector al final del último capítulo dice «Fin del libro · Ver colofón» y abre el colofón siempre. Antes solo se llegaba por la tarjeta de cierre (sale solo con actividad en el capítulo) o por la estantería (≥99 %, que un capítulo final corto no alcanza: el arnés lo dejó en 63 %, pendiente). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.26/205 kB) y e2e del lector 11/11 con el nuevo `book-colophon`. En caliente (workers.dev): `/api/health` → 200 `db:connected`, `/sw.js` → 200, `/api/positions` → 401, `/` → 301, `index-DAo-zBi3.js` igual al build local y `Reader-DSydWe3D.js` → 200 con «Fin del libro · Ver colofón». Probado antes en Chromium con el arnés e2e (sesión simulada): maleta sin conexión de punta a punta (instala el diccionario y termina en «Listo para leer sin señal») y colofón guardando la impresión. `lectal.app` en el navegador del panel sigue en el desafío de Cloudflare.
- Deploy anterior: **2026-11-29** (tercero del día), versión `565f264b-3385-4a8d-9438-1f8442a09961`, Lecta **v0.2.16** (commits `4ca5782`–`82912ed`): mejoras del documento de producto (A3–A7, B1–B6). Citas y Hallazgos con búsqueda, filtros por libro y tinta, nota editable, «Exportar .md», «Abrir en el libro» (`resumeRequest.snippet`) e importación de `My Clippings.txt` (solo libros de la Biblioteca); «Pegar texto» en la hoja de artículos (local, también en Gratis); barra del subrayado al tocarlo (tinta, nota, postal, quitar) y filete de nota al margen; captura «Joya» por frecuencia con alternativas y «Escuchar aquí»; «Personajes (hasta aquí)» sin spoilers; la tarjeta de cierre nombra los reencuentros; ritmo de escucha L2 (respiro / doble); colofón del libro con impresión como anotación `kind: "colophon"` (sin migración: `cleanAnnotation` la acepta desde este worker); maleta sin conexión; repaso en audio activo (Good/Again solo en vencidas, voz neural si ya está descargada, MediaSession); tintas con nombre (`localStorage`) y buscador de citas y notas en el Herbario. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4618 pruebas, JS 183.27/205 kB, CSS 23.68/55 kB) y e2e del lector 15/15 en Chromium. En caliente (workers.dev): `/api/health` → 200 `db:connected`, `/sw.js` → 200, `/api/positions` y `/api/annotations` sin sesión → 401, `/` → 301, `sw-manifest.json` con `index-ChYlPcDn.js` (igual al build local) y los chunks `BookColophonSheet`, `CharacterCastSheet` y `OfflineKitSheet` → 200. Sin prueba con cuenta real en el navegador ni en un teléfono (audio en segundo plano, MediaSession).
- Deploy anterior: **2026-11-29** (segundo del día), versión `e66ce3ba-1690-4b20-afe4-07b17fa459d1`, Lecta **v0.2.16** (commits `bacd012`–`e9bc7d4`): cierre de hallazgos de la auditoría integral (lotes P0, P1, P2 y quick win A1 de `WordPanel`: matiz contextual, acepción elegida y locuciones en 1 toque). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (JS 182.64/205 kB gzip, CSS 23.36/55.00 kB gzip). En caliente (workers.dev): `/api/health` → 200 (`{"ok":true,"db":"connected","status":"ok"}`). Sin prueba en el navegador ni en Kindle.
- Deploy anterior: **2026-11-29**, versión `54f4ca63-49f3-44d6-b59c-b80554a1e8d9`, Lecta **v0.2.16** (commits `5e89898`–`9e5dd05`): **nivel único** (ver «Nivel único» en «Auditoría de la estrategia de aprendizaje»). Preparación sin `userTheta`, Explora, Cuenta, Camino y el resultado del ajuste rápido leen el umbral de la evidencia (θ = 4 − umbral, `levelThetaOf`/`defaultLevelTheta`); `vocabLevelOf` corta en 1.75 y 0.75. Efecto visible: un nativo sin evidencia sale «amplio» y muchos libros sin cobertura medida pasan a «Lectura relajada»; marcas, predicción y cobertura no cambian. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4556 pruebas, JS 182.27/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y los chunks `Account-B90RIPZr.js`, `Calibration-D21YnsNh.js`, `DiscoverRail-8qbw-EIy.js`, `Journey-CzAVJUDz.js` → 200, `/api/positions` sin sesión → 401. Sin prueba en el navegador.
- Deploy anterior: **2026-11-28** (décimo del día), versión `cfeb45f1-7ed8-4e0a-8db9-ace05866aee7`, Lecta **v0.2.16** (commits `d38015c`–`2ee96c4`): pendientes restantes de la auditoría. «Atrás» tras el aviso de posición pasa por `closeReader` (guarda y sube); reiniciar la cuenta borra `lecta_user_highlights` (SAVEPOINT); la mini-barra «Continuar» usa `bookDisplayName` y el progreso que devuelve `saveLatest`; «¿Pasaje denso?» respeta `isFocusSuggestionMuted`; la voz del sistema elige voz del idioma del libro (fr, de…) y la neural solo en es/en; `loadSection` descarta cargas viejas (`loadSeqRef`); tokens CSS sin respaldo mapeados a reales con prueba que los deriva sola, y contraste medido del foco de párrafo (≥4.5) y de las flechas laterales (opacidad 0.7, ≥3:1); θ de la antesala Kindle con β = 4 − zipf de hasta 300 lemas (`kindleThetaRecords`); el tono de los pasajes viaja con `color` (migración **036**, aplicada después en `lecta_dev` y `lecta`; el worker repite sin la columna ante 42703 y el cliente no borra el tono local con una fila remota sin él). Verificado antes: `pnpm gate` (4552 pruebas, JS 182.27/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js`, `Reader-AVFbDxhW.js` e `index-BW318rk2.js` → 200, `/api/annotations` y `/api/positions` sin sesión → 401. Sin prueba en el navegador ni en Kindle.
- Deploy anterior: **2026-11-28** (noveno del día), versión `e09d4241-474e-46cf-98e9-64341c0d3c19`, Lecta **v0.2.16** (commits `6881a6a`–`ca54043`): pendientes de decisión de la auditoría. Al volver a un libro sale una sola capa por tramos (`returnLayerFor`, `reading-activity.ts`: 6–48 h burbuja solo con «Recordar personajes» y con la última lectura de ESE libro, 48 h–3 días overlay, ≥3 días tarjeta); Retiro con final suave («Tiempo cumplido» y resumen al siguiente gesto; «Cumpliste tus N min» frente a «Retiro interrumpido»; pantalla completa solo si se pidió) y sin tarjetas de logro durante el Retiro (`celebrationBlocked`); «Tu fluidez» cuenta consolidada con estabilidad ≥ 21 días; modo «acepción» con opciones mezcladas (`shuffleOptions`); Cuenta muestra el nivel por θ (`catLevelLabel`; fuera `estimateStoredProfile` y `vocabLevelLabel`); «Tu Kindle» suma «Ver con mi libro» (`/k/preview` con los ajustes sin guardar) y la regla zero-friction lo refleja. Kindle: `/k/practice` toma siempre la primera vencida, fija el total en `total=` y completa distractores con glosas del Cuaderno; la antesala en inglés da zipf al núcleo (banco o 4.0) y ya no ofrece vocabulario frecuente; una nota abierta con `from=link` muestra «← Volver a la lectura». Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4538 pruebas, JS 182.24/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js`, `Reader-D1CVZljL.js` (con «Tiempo cumplido») y `Account-DpzEr35q.js` (con «Ver con mi libro») → 200, `/api/positions` y `/api/fluency-forecast` sin sesión → 401, `/k/practice` → 301. Sin prueba en el navegador ni en Kindle.
- Deploy anterior: **2026-11-28** (octavo del día), versión `110ad1cb-02d0-4ca2-9dcb-5915c51790d9`, Lecta **v0.2.16** (commits `8587062`–`42cbc90`): la ficha de palabra suma un botón «Lento» junto al altavoz (`speakSlow`, 0.6×, zona de 44 px) y `Shift+P` en teclado; la presión larga sobre el altavoz sigue funcionando. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4525 pruebas, JS 182.22/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-CHrJNNfd.js` (con «Pronunciar despacio») → 200, `/api/positions` sin sesión → 401. Sin prueba en el navegador.
- Deploy anterior: **2026-11-28** (séptimo del día), versión `f47f1491-e1c4-42e5-99af-41a9c084b265`, Lecta **v0.2.16** (commits `4b90a90`–`361a327`): consulta de palabra con teclado. `D` abre la ficha de la palabra seleccionada o de la del cursor de texto (`wordHitFromSelection`, `words.ts`; navegación con cursor F7) y, sin ninguna, la que está bajo el ratón como antes; una selección con Shift+flechas, Inicio o Fin marca `lastPointerTypeRef = "keyboard"` y ya no abre la ficha sola a medio extender (`useReaderSelectionMenu`); la lista de atajos lo explica. Límites: Safari no tiene navegación con cursor y ← → sin Shift siguen pasando página con F7 activo. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4523 pruebas, JS 182.24/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-CKgZ0n5C.js` (con «Seleccionar con el teclado») → 200, `/api/positions` sin sesión → 401. Sin prueba en el navegador.
- Deploy anterior: **2026-11-28** (sexto del día), versión `2f415c52-4dd7-420d-ab10-805ac4fe8be6`, Lecta **v0.2.16** (commits `0c28279`–`7f14d64`): accesibilidad de la auditoría. `TtsConsentDialog` y `TtsVoiceSelector` con `useModalBehavior` (foco, Tab atrapado, fondo inerte; Escape no cierra durante la descarga); `WordPanel` toma el foco al abrir y lo devuelve (no es modal: tocar otra palabra la reemplaza); `ThemeMenu` es `role="group"`; campos y selectores a 16 px mínimo con `pointer: coarse` (`base.css`); fuera los emojis de cliente y worker (prueba `no-pictographic-emoji.test.ts` con `Emoji_Presentation`; la IA del compañero limpia pictogramas, `companion-note-v2`); cierre de la píldora de enfoque tocable en 44 px; «No recordar personajes» sin opacidad sobre `--ink-faint` (2.6 → 5.2:1); «Saltar al contenido», lector con `role="main"` y `<h1>` oculto en la estantería. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4517 pruebas, JS 182.23/205 kB) y auditorías en 0. En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-C5L5J-Yj.js` (con `role:`main``) → 200, `index-BHmLLtRi.js` con «Saltar al contenido», `/api/positions` sin sesión → 401. Sin prueba en el navegador ni con lector de pantalla.
- Deploy anterior: **2026-11-28** (quinto del día), versión `89bf03b4-e982-407a-8454-d8c0d7cb1ade`, Lecta **v0.2.16** (commits `db20e00`–`89d75d0`): pendientes de decisión de la auditoría. Sin ronroneo al acertar en minijuegos ni repaso del Cuaderno (prueba `companion-sound-scope.test.ts`; sigue al tocar/acariciar el gato y al abrir cofre); lenguaje llano en vez de Zipf/FSRS/i+1; el chequeo de 30 días no reprograma un acierto (`retentionCheck`); el cliente atiende `CHECK_HABIT_NOTIFICATION` del SW; tres días seguidos recargan un escudo de racha (`grantShieldForStreak`, `serializeGoal`; Cuenta ya no borra escudos y la estantería solo dice «Tu escudo cuidó tu progreso» si se gastó ayer); «ocultar indicadores secundarios» esconde la línea de progreso y la píldora del dock (`data-hide-indicators`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4507 pruebas, JS 182.23/205 kB) y `audit:cuaderno` en 0. En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-bTRwbCam.js` (con `data-hide-indicators`) → 200, `/api/positions` sin sesión → 401. Sin prueba en el navegador.
- Deploy anterior: **2026-11-28** (cuarto del día), versión `dc73d7eb-8306-4b9a-a87a-7704f6f70054`, Lecta **v0.2.16** (commits `f126e35`–`fdc2c20`): P2 de la auditoría. Kindle: «Repaso del día» de `/k` cuenta con `KINDLE_DUE_SQL` + `meaning IS NOT NULL` (igual que `/k/practice`); la práctica manda `language` oculto y `/k/practice/answer` filtra por él (homógrafas es/en), distractores del mismo idioma; enlaces internos con fragmento llevan `&from=link`, que no guarda posición ni muestra antesala (`KINDLE_CHAPTER_CACHE_V` → 5). Web: «Elegir palabra» rota distractores por `card.reps` (sal en `pickDistractors`); `/api/fluency-forecast` deduplica por idioma + lema; `WordPanel` vuelve a pintar la locución (`phrase`, perdida en `e83cd20`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4495 pruebas, JS 181.86/205 kB); `audit:cuaderno` sale 1 por C3 y C16, patrones viejos previos a este cambio. En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-CfixdnHH.js` (con `phrase-hit`) → 200, `/k` → 301, `/api/fluency-forecast` sin sesión → 401. Sin prueba en el navegador ni en Kindle.
- Deploy anterior: **2026-11-28** (tercero del día), versión `65928971-5d8b-43f4-a322-8c15cd7a3bd4`, Lecta **v0.2.16** (commits `a2e45e6`–`1918b77`): P1 de concentración de la auditoría. La sugerencia «¿Pasaje denso?» al pasar página respeta Retiro y los 5 min de acomodación (`DENSE_STALL_SETTLING_IN_MS`) y la telemetría de fatiga usa las palabras reales de la página (antes `wordCountOnPage: 80`); el michi de Lienzo Puro solo aparece con gato activo y presencia distinta de «off» (fuera `onExitPureCanvas`); el récord del mes no se comprueba en Retiro; el lector ya no ronronea con `goal_completed` ni al cumplirse el Retiro (Cuenta promete sonido solo al abrir la hoja o acariciar; minijuegos y repaso siguen sonando, pendiente de decidir). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4488 pruebas, JS 181.85/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y `Reader-VdQIVbbm.js` → 200. Sin prueba en el navegador.
- Deploy anterior: **2026-11-28** (segundo del día), versión `01cf9539-2426-426c-b37a-4e723b4785d9`, Lecta **v0.2.16** (commit `befa240`): fuera el checkbox «Dosificar repasos» de `ResumeSessionOverlay` (no había lógica detrás ni callback desde `Reader.tsx`); con él salen sus props, su CSS y el conteo de vencidas al reabrir. Ancla H4-jol en `Reader.tsx:3636`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4483 pruebas, JS 181.84/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y el chunk `Reader-B26getFn.js` → 200; el chunk servido con «Retomar lectura» no contiene «Dosificar». Sin prueba en el navegador.
- Deploy anterior: **2026-11-28**, versión `fed187b4-3c42-4a4b-8df5-d9d94560eb3d`, Lecta **v0.2.16** (hasta `c59df34`; incluye lo commiteado desde el 2026-11-26, fases M1–M4 entre ello): remediación de la auditoría integral (lotes 1–9). `css-guard` ya no borra las cachés DLC y la lista del cliente incluye Piper; `/dict/`, `/fonts/` y `/README.md` fuera del precaché (142 archivos, 7,36 MB) y borrados los `.bin` v1–v6; modo «auto» del TTS sin descarga de Piper por `isReady()` global, Piper reconocido en arranque en frío y sondeo del `.wasm` por `caches.match` antes del HEAD; ids de fuente del `ThemeMenu` desde `READER_FONTS`; `/api/ai/translate` con `responseFormat: "text"` (antes DeepSeek rechazaba `json_object` y la ruta devolvía el original) y `to` real; Espacio activa botones y flechas con modificador no pasan página; núcleo inglés solo para `language` en; Kindle conserva `font` al paginar; paisaje sonoro calla con `preparing`/`playing`/`stopping`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4484 pruebas, JS 181.84/205 kB). En caliente (workers.dev): `/api/health`, `/sw.js` y `/sw-manifest.json` → 200 (`SW_VERSION = e8191b3fad`, 142 assets, 0 de `/dict/` o `/fonts/`), `/dict/dict-es-v7.bin` → 200, `dict-es-v6.bin` → HTML de respaldo, `POST /api/ai/translate` sin sesión → 401. Sin prueba en el navegador, con cuenta real ni en Kindle/Android. `wrangler deploy` terminó pero el proceso no salió solo (se detuvo a mano).
- Deploy anterior: **2026-11-26** (segundo del día), versión `e0266ba2-4afb-4720-97c7-fc54c71b0e27`, Lecta **v0.2.16** (commits `1a052d3`–`10c6eef`): **fase I** (Carné sobre el lector, eventos de plan por cuenta, `unpaid` corta el plan), **modos de lectura** Papel/Enfoque/Cadencia con receta óptica, y las correcciones de su revisión: `past_due` devuelve `plan_expires_at` a `current_period_start` (al renovar, Stripe adelanta el periodo con `active` antes de cobrar); marcapasos que reintenta sin chunks, no vuelve al chunk 0 y funciona en páginas; `resolveSettingsPatch` (`settings.ts`) conserva el modo al tocar una pieza; los modos ya no tocan espaciado ni sonido; receta óptica solo con lo cambiado y «a todos» vía `applyPatchToAllReaderSettings`; regla que se fija al tocar y flechas a 16 px; foco de párrafo solo por opacidad; SW: un asset sin red da 503 en vez de purgar el caché. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4380 pruebas, JS 2.42 kB de margen). En caliente (workers.dev): `/api/health`, `/sw.js` (con `networkFailure`), `/assets/index-YSapIAAz.js` y `Reader-byD3JSv3.js` → 200, `sw-manifest.json` con el `index-` nuevo, `/api/account/state` sin sesión → 401, webhook con firma falsa → 400. Sin prueba en el navegador ni con cuenta real; sin probar marcapasos y regla en un dispositivo.
- Deploy anterior: **2026-11-26**, versión `b76738ea-f775-4c3d-bf9c-841ee827fc7b`, Lecta **v0.2.16** (commit `817d319`): **fase H**, correcciones de la revisión visual de la monetización: el `body` del CSS crítico hereda `font-family` (antes `system-ui` pisaba `--font-ui` en toda la app), `.app-notices` sin `transform` (aviso del primer EPUB legible en móvil), áreas táctiles de 44 px, `TrialEndSheet` sin anillo de foco y con «MXN», badge «Modo sin conexión» oculto en 402, chips y `aria-live` en `ResumeSessionOverlay`, una sola invitación en `AttachBookSheet`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4322 pruebas, JS 201.86/205 kB, 3.14 kB de margen). En caliente (workers.dev): `/api/health` y `/sw.js` → 200, `/api/account/state` sin sesión → 401. Sin comparar estantería y Journey antes/después del cambio de fuente y sin prueba con cuenta real.
- Deploy anterior: **2026-11-25** (cuarto del día), versión `9c58de9c-863d-4dd9-9620-60cdbfed2c52`, Lecta **v0.2.16** (commit `61434c9`): **F19 + línea de prueba visible** (ver nota «F19 + línea de prueba»). Migración **035** aplicada en `lecta` antes del deploy (con autorización de Luis; tabla creada y bloqueada, registrada). Sin secrets. Verificado antes: `pnpm gate` (4321 pruebas, JS 201.87/205 kB, 3.13 kB de margen). En caliente (workers.dev): `/api/health` y `/sw.js` → 200, `/api/account/state` y `/api/coach/weekly` sin sesión → 401, `POST /api/landing-events` 204. Sin prueba con cuenta real ni verificación visual de `TrialStatusLine`.
- Deploy anterior: **2026-11-25** (tercero del día), versión `6ac41e39-aaca-40ef-9ada-9e973e964deb`, Lecta **v0.2.16** (commit `a12080d`): **fase G**, correcciones tras la revisión de monetización (ver «Fase G» en «Planes Gratis / Lecta+»). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4310 pruebas, JS 201.80/205 kB, 3.20 kB de margen). En caliente (workers.dev): `/api/health` y `/sw.js` → 200; `/api/account/state`, `/api/account/trial-summary`, `/api/coach/weekly`, `/api/study-plan` y `/api/fluency-forecast` sin sesión → 401; `POST /api/landing-events` 204. Sin prueba con cuenta real ni con la IA real del coach.
- Deploy anterior: **2026-11-25** (segundo del día), versión `5dd82cef-3778-47d5-9fc3-72bbb95b8764`, Lecta **v0.2.16** (commit `e8ca89e`): **monetización Lecta+ fase E**: F15 coach semanal, F16 plan de estudio y F17 predicción de fluidez (ver notas en «Planes Gratis / Lecta+»). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4278 pruebas, JS 201.47/205 kB, 3.53 kB de margen). En caliente (workers.dev): `/api/health` y `/sw.js` → 200; `/api/study-plan`, `/api/fluency-forecast`, `/api/coach/weekly` y `/api/account/state` sin sesión → 401. Sin prueba con cuenta real, sin IA real del coach y sin revisión visual.
- Deploy anterior: **2026-11-25**, versión `fb75393f-b9ef-4254-830e-4b1723f446c5`, Lecta **v0.2.16** (commit `a99d0f9`): **monetización Lecta+ fases A–D** (ver «Planes Gratis / Lecta+»; incluye el trabajo del lector que estaba sin commitear). Migración **034** aplicada en `lecta` antes del deploy (con autorización de Luis; cola de esquema vacía, tabla re-bloqueada, columna y registro verificados). Sin secrets nuevos. Verificado antes: `pnpm gate` (4249 pruebas, JS 201.48/205 kB, 3.52 kB de margen). En caliente (workers.dev): `/api/health` y `/sw.js` → 200, `/api/account/state` y `/api/account/trial-summary` sin sesión → 401, `POST /api/landing-events` → 204. Sin prueba con cuenta real ni revisión visual (papel/noche, 390/1440 px). Las pruebas de los 14 días vencen el 2026-12-08 18:00 CDMX: leer `pnpm retention:stats` y `landing:stats` desde el 2026-12-09.
- Deploy anterior: **2026-11-24** (noveno del día; 03:15 UTC del 25), versión `16f0b588-7d8b-49be-8be4-cc65bebce8fc`, Lecta **v0.2.16** (commit `545b6be`): **enlace directo al libro en el correo de regreso**. `continueUrl(bookHash)` (`reengage.ts`) añade `&abrir=<sha256>` cuando la última posición es de un libro con hash sha256; el cliente lee `?abrir=` (`parseOpenBookParam`, `src/client/lib/deep-link.ts`, solo sha256), lo quita de la URL y, cuando hay sesión y la biblioteca cargó, abre ese libro una vez (`findDeepLinkItem` + `openShelfItem` en `App.tsx`). Sin el libro en la estantería se queda en la estantería. Sin migraciones ni secrets. En caliente: `/api/health` y `/sw.js` → 200, `lectal.app/?src=regreso&abrir=<hash>` → 200 y el bundle `index-BCg06KhD.js` con `abrir`. Sin probar en el navegador con cuenta real.
- Deploy anterior: **2026-11-24** (octavo del día), versión `9dde40fc-ffc3-4917-9a22-e634b6c9eed8`, Lecta **v0.2.16** (commit `28e9418`): **casilla del correo de regreso en «Tú»** (tarjeta «Correos de Lecta», `GET/POST /api/reengage/preferences`; el POST hace UPSERT de `reengage_opt_out` sin tocar el plan, sin la columna responde 503 y el GET da `enabled: true`). Sin secrets. Necesitaba la 033 para guardar (aplicada después, ver «Verificación»).
- Deploy anterior: **2026-11-24** (séptimo del día), versión `7e73d436-ca5a-4f88-b5a7-4853ec4d8c48`, Lecta **v0.2.16** (commit `fb71928`): **correo de regreso a los 7 días** (`docs/designs/2026-11-24-correo-de-regreso.md`, `src/worker/reengage.ts`): el cron de las 05:00 UTC envía por Resend un correo con el último libro, su progreso y las palabras vencidas del Cuaderno a cuentas verificadas (no de prueba) con última actividad hace 7–14 días, una vez por ausencia y máximo una cada 30 días, tope 200 por corrida; `reengage_sent_at` solo si Resend acepta. Baja de un clic firmada con HMAC (`/api/reengage/unsubscribe`, GET confirma y POST da de baja; `List-Unsubscribe-Post`). Aviso de privacidad actualizado. Migración **033** (`reengage_opt_out`, `reengage_sent_at`); sin ella el cron no envía (tolera 42703). Sin secrets nuevos.
- Deploy anterior: **2026-11-24** (sexto del día), versión `91e79eb1-05fd-4c45-b2dc-add2ba8471db`, Lecta **v0.2.16** (commit `30672da`): `loadUserPlan` descarta un acierto de caché cuya prueba inversa ya venció y vuelve a leer la base (antes seguía dando `lecta_plus` hasta 30 s). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4160 pruebas; la prueba nueva de `plan-cache.test.ts` falla sin el arreglo). En caliente: `/api/health` y `/sw.js` → 200, `/api/account/state` y `/api/kindle/prefs` sin sesión → 401.
- Deploy anterior: **2026-11-24** (quinto del día), versión `e5034abd-0df3-494f-bc4f-725004f1f484`, Lecta **v0.2.16** (commit `b14eb53`): el reintegro de la cortesía de IA usa el mismo instante que el consumo (`guardAiCourtesy`, `ai-routes.ts`), así que una IA que falla pasada la medianoche UTC devuelve el uso al bucket del día en que se consumió; el 402 de cortesía agotada dice «de hoy» (antes «de este mes»). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4159 pruebas; la prueba nueva falla sin el arreglo). En caliente: `/api/health` y `/sw.js` → 200, `/api/account/state` y `POST /api/ai/explain-in-passage` sin sesión → 401, `/api/lexicon/lookup` en `lectal.app` → 200 con `x-lecta-cache`.
- Deploy anterior: **2026-11-24** (cuarto del día), versión `c740b47b-4553-4b79-9bb6-9ea3287c4256`, Lecta **v0.2.16** (commit `df3f9cb`): **Cache API para el léxico**. `withEdgeCache` (`src/worker/edge-cache.ts`) sirve desde `caches.default` `GET /api/lexicon/lookup` (10 min; los 404, 1 min, porque el cliente reintenta hasta 5 variantes) y `GET /api/lexicon/sample` (1 h). Clave: URL sintética `/__edge/lexicon/…?v=1&…` sin cookies (forma en minúsculas: la SQL usa `lower($2)`); subir `v=` invalida todo. Solo guarda 200 y, si se pide, 404; al navegador siempre `no-store` y `x-lecta-cache: hit|miss`. No se invalida al enriquecer: una palabra nueva puede seguir en «no encontrada» hasta 1 min en otro centro de datos. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4158 pruebas). En caliente: `perenne` y una forma inexistente dan `miss` y luego `hit`, tanto en `lectal.app` como en `workers.dev` (la Cache API sí guarda en workers.dev); `/api/health` → 200.
- Deploy anterior: **2026-11-24** (tercero del día), versión `b8fd73b0-df52-4626-85b4-9668c4e82f47`, Lecta **v0.2.16** (commit `58c308d`): **sonda de cambios de sync** (`docs/designs/2026-11-24-sonda-de-cambios-sync.md`). `GET /api/sync/changes` (`vocab-sync.ts`) devuelve en una consulta el último `synced_at` por clave de cursor del cliente (`vocab:<idioma>`, `annotations`, `activity`, `reviews`, `positions`, `knowledge`; sin filas la clave falta), con los índices `synced_at` de la 015 (EXPLAIN en `lecta_dev`: sin full scan). `runFullSync` la pide primero y cada colección salta su pull con `canSkipPull` (`src/client/lib/sync-changes.ts`) si el sello no pasa su cursor, **sin mover el cursor**; el push nunca se salta; las colecciones corren en serie. En palabras, `maxUpdated` es compartido entre idiomas: el cursor de un idioma saltado no avanza y los idiomas que solo están en el servidor entran por `syncChangeLanguages`. `knowledge:<idioma>` no está en la sonda y nunca se salta. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4152 pruebas, JS 200.09/205 kB) y e2e `smoke-journeys` + `reader-position` 7/7 en Chromium (el arnés no simula la sonda: falla y la app descarga todo, así que el salto solo lo cubren las pruebas unitarias). En caliente: `/api/sync/changes` sin sesión → 401, `/api/health` → 200, chunk `reading-sync-*.js` servido con la sonda. Pendiente: medir en `statement_statistics` cuánto bajan los pulls.
- Deploy anterior: **2026-11-24** (segundo del día), versión `329df1f3-416d-44e2-93d8-356e4e0aeed1`, Lecta **v0.2.16** (commit `73dd0f7`): **prueba inversa de 14 días sin tarjeta y cortesía de IA de 3 al día** (ver «Planes Gratis / Lecta+»). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4140 pruebas, JS 199.74/205 kB). En caliente: `/api/health` y `/sw.js` → 200, `/api/account/state`, `/api/positions` y `POST /api/billing/checkout` sin sesión → 401, `/inicio/` en `lectal.app` con «14 días de prueba sin tarjeta» y «3 explicaciones con IA al día», chunk `Account-*.js` con «Prueba de Lecta+» → 200; la consulta nueva de `getUserPlan` corrida en solo lectura contra `lecta`: las cuentas free sin fila quedan en prueba hasta el 2026-12-09 (`user_created_at` llega como string y `toStamp` lo convierte). Sin prueba con cuenta real en el navegador ni pago de Stripe durante la prueba.
- Deploy anterior: **2026-11-24**, versión `8bf90655-d8d3-42f3-96b3-f8d4947121f6`, Lecta **v0.2.16** (commit `331f935`): **fin del bucle de reparación de libros**. `R2.list()` no devuelve `customMetadata` sin `include: ["customMetadata"]` (con `compatibility_date` ≥ 2022-08-04), así que `GET /api/books` veía cada libro sin título ni `repairAttemptedAt` y en cada petición reescribía hasta 5 EPUB + portada en R2 y la fila de `user_books` (medido en `crdb_internal.statement_statistics`: ~1 500 `INSERT user_books` al día con una sola cuenta, y probable origen del 10058 de R2); la portada `/k` reescribía un EPUB por visita y le borraba `language`/`hasCover`. Toda llamada a `list()` que lea metadatos debe pasar `include`; el mock de `books.test.ts` ya lo respeta como R2 real. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (JS 199.70/205 kB) y la prueba nueva falla sin el arreglo. En caliente (workers.dev): `/api/health` → 200, `/api/books` y `/api/positions` sin sesión → 401, `/k` → 301, `/sw.js` → 200. Pendiente: confirmar en las estadísticas de sentencias que `INSERT INTO user_books` cae a casi 0 al día.
- Deploy anterior: **2026-11-23** (duodécimo del día), versión `365887e9-ca70-491a-9860-905f795c063c`, Lecta **v0.2.16** (commit `74a2029`): **la caché del modelo Piper sobrevive a los deploys** — `public/sw.js` la añade a `PERSISTENT_DLC_CACHES` (ver «Audio en segundo plano»). Sin migraciones ni secrets. Verificado antes: `sw-register.test.ts` 18/18 (la prueba nueva falla sin el arreglo). En caliente: `/api/health` → 200 y `lecta-tts-models-v1` en el `/sw.js` servido. Con el modelo ya reinstalado en el Z Flip5, la voz neural vuelve a sonar. El árbol tenía cambios ajenos sin commitear (`src/worker/kindle/routes.ts`, `.claude/launch.json`): se apartaron con stash y no salieron.
- Deploy anterior: **2026-11-23** (undécimo del día), versión `e3d1371a-4c20-4e57-bb07-ee9310f0ecf0`, Lecta **v0.2.16** (commit `40c53d0`): **el watchdog de una fuente de audio reemplazada ya no corta la oración nueva ni avanza el cursor** (`kittenTtsEngine.ts`). Sin migraciones ni secrets. Verificado antes: `kittenAudioEngine.test.ts` 16/16 (la prueba nueva falla sin el arreglo), 181 pruebas de TTS, lint y typecheck. Medido en el Z Flip5 con la neural instalada: cada `start()` llega cuando acaba la anterior (2,13 → +2,14 s; 3,19 → +3,2 s; 0,91 → +0,93 s), antes cortaba a los 1,2–2,8 s de 3–3,8 s.
- Deploy anterior: **2026-11-23** (décimo del día), versión `070090d0-7951-4eb0-a2e2-31d383e24e5b`, Lecta **v0.2.16** (commit `077d842`): una sola regla `/*.wasm` en `public/_headers` (con dos, el `Content-Type` salía `application/wasm, application/wasm` y `compileStreaming` fallaba). En caliente: un solo `content-type: application/wasm`; el `cache-control` sigue repetido dos veces (coincide `/assets/*`), inocuo. Sin comprobar en el móvil que desaparezca el aviso de la consola.
- Deploy anterior: **2026-11-23** (noveno del día), versión `d51c6517-da3b-49dc-9795-29de1fed266e`, Lecta **v0.2.16** (commit `cc2ec06`): **keep-alive silencioso de 10 s** (antes ~1 s) para que Chrome Android registre MediaSession y servicio en primer plano y el renderer no caiga al cgroup `background` (ver «Audio en segundo plano»). Sin migraciones ni secrets. Verificado antes: `ttsMediaSession` 4/4 y typecheck; no se corrió `pnpm gate` completo. En el Z Flip5 con el deploy real: Inicio a los ~17 s, 90 s de voz neural a ~4,5 frases/10 s (frases 165 → 201), sin timeout ni aviso de voz del sistema; Chrome con sesión de medios activa y servicio en primer plano. Sin probar con pantalla bloqueada. El árbol tenía un cambio ajeno sin commitear en `src/worker/kindle/routes.ts`: se apartó con stash para construir y no salió.
- Deploy anterior: **2026-11-23** (octavo del día), versión `af1b374f-90c0-4b70-896b-35d9ebeebd58`, Lecta **v0.2.16** (commits `809b2db` + `6ecbed5` + `b6bb98e`): `media-src 'self' blob:` en la CSP de `public/_headers` (el WAV `blob:` del keep-alive se bloqueaba) y reintento del `put` de portadas en R2 ante el límite por objeto (10058; tras 3 intentos 429 `Retry-After: 2`, en `src/worker/books.ts`) — este último no era mío y solo se probó con las 8 pruebas del archivo. Sin migraciones ni secrets. En caliente: `/api/health` → 200 y `media-src` en la CSP servida (también en el HTML que recibe el móvil tras recargar). Por sí sola la CSP no arregló el segundo plano (ver el deploy siguiente).
- Deploy anterior: **2026-11-23** (séptimo del día), versión `bb961984-06de-4e1a-93ff-aab6551b2426`, Lecta **v0.2.16**: `Shelf` muestra el esqueleto hasta el primer `loadShelfBootstrap` (`bootReady`; también si falla) para que el hero no aparezca de golpe. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (JS 210.37/215 kB, 4.63 kB de margen). En Brave con cuenta real: tras recargar el hero es el último abierto; escuchar un libro con altavoz, abrir otro en inglés sin altavoz y volver dejó el hero en el último abierto.
- Deploy anterior: **2026-11-23** (sexto del día), versión `ead2c678-0625-4bfc-aa14-ad09fb2fdf09`, Lecta **v0.2.16** (commit `c83b801`): **la estantería destaca el último libro abierto** — `latestBookHash` (`session` en IndexedDB) solo se escribía al importar, así que el hero se quedaba en el último importado o en el de «Continuar escuchando»; `openBook` (`App.tsx`) ahora llama `markBookOpened` (`idb.ts`). Además `LoadingScreen` (puntos + esqueleto con brillo) reemplaza los «Abriendo…» de texto plano y la estantería muestra un esqueleto mientras `checking` (`.skeleton*`, `.loading-screen*` en `shelf.css`, respetan `prefers-reduced-motion`). El ancla `H5-pasiva` de `claims.json` se movió a `idb.ts:2168`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4128 pruebas, JS 210.35/215 kB, 4.65 kB de margen). En caliente: `/api/health` y `/sw.js` → 200, `/api/positions` → 401; en Brave con cuenta real, abrir «El proceso» y volver dejó el hero en ese libro y primero en «Recientes». Sin probar el caso con audio.
- Deploy anterior: **2026-11-23** (quinto del día), versión `a7a55620-8c9f-473c-b675-2ac5d2f8c2f1`, Lecta **v0.2.16** (commit `6c6184b`): **refactor sin cambios funcionales** — `app.ts` del worker partido en sub-apps Hono (`account`, `ops`, `vocab-sync`, `user-books`, `lexicon-routes`, `ai-routes`, `books`; 3 731 → 220 líneas) y `Reader.tsx` con cinco hooks/componentes extraídos (4 110 → 3 713; ver «Deuda de complejidad»). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4116 pruebas) y e2e `smoke-journeys` + `reader-position` 7/7 en Chromium. En caliente (workers.dev): `/api/health`, `/sw.js`, `/api/catalog` y `/api/lexicon/lookup?form=casa` → 200; `/api/positions`, `/api/account/state`, `/api/vocab`, `/api/sync/counts`, `/api/books`, `/api/books/community` y `POST /api/ai/translate` sin sesión → 401; `/api/user/books` sin sesión → 200 `{"books":[]}` (igual que antes); `/api/error-reports` → 404; `POST /api/client-errors` y `/api/landing-events` → 204; `POST /api/lexicon/batch` de 200 KB → 413; `/k` → 301; `/wp-login.php` → 404. Sin `smoke:auth`/`smoke:sync` ni prueba con cuenta real: las rutas con sesión (subida de libros, sync, IA) solo las cubre la suite unitaria.
- Deploy anterior: **2026-11-23** (cuarto del día), versión `217f85e1-1b86-4915-acfe-cd49bf8064db`, Lecta **v0.2.16** (commit `abf18a3`): **404 a las sondas de WordPress y PHP** (`isProbePath`, `canonical-host.ts`, al principio del `fetch` de `index.ts`, antes de la redirección del host viejo y de los assets). Antes `/wp-*` y `*.php` caían al fallback SPA y respondían 200 con el `index.html`; Cloudflare alertaba `PotentialVulnerabilityScan` (2026-11-23 06:35 UTC, `GET /wp-admin/install.php`). El deploy anterior (`21f81236`) ya llevaba el cambio desde el árbol sin commit; este deja la versión alineada con el commit. Sin migraciones ni secrets. Verificado antes: `pnpm gate`. En caliente (workers.dev): `/wp-admin/install.php`, `/wp-login.php`, `/xmlrpc.php` y `/WP-content/x` → 404, `/api/health` → 200, `/api/positions` → 401, `/` → 301, `/sw.js` → 200, `POST /k/login` de 70 KB → 413.
- Deploy anterior: **2026-11-23** (tercero del día), versión `21f81236-28e7-4c91-b4f2-a2569f71e922`, Lecta **v0.2.16** (commit `237a645`): **tope de 64 KB a los formularios del portal Kindle** (`KINDLE_FORM_MAX_BYTES`, `bodyLimit` en `/k/*` y `/kindle/*` de `app.ts`), que cierra el pendiente del deploy anterior: `/k/login` es público y hacía `parseBody()` sin límite. Responde 413 en texto plano «Formulario demasiado grande.». Sin migraciones ni secrets. Verificado antes: `pnpm gate` (284 archivos / 4111 pruebas). En caliente (workers.dev): `/api/health` → 200, `POST /k/login` normal → 401 y con 70 KB → 413, `/api/lexicon/batch` con 200 KB → 413.
- Deploy anterior: **2026-11-23** (segundo del día), versión `14799e54-1ddc-4442-936d-652148459402`, Lecta **v0.2.16** (commit `c0967f0`): **topes de cuerpo y de descompresión** (DoS barato contra el isolate de 128 MB). `/api/*` pasa por `apiBodyLimitFor` (`app.ts`): 128 KB en `/api/lexicon/batch` (público), 50 MB (`EPUB_MAX_BYTES`) en `/api/books`, `/api/books/:hash` y `/api/user/books/:bookId/file`, 300 KB en la portada y 4 MB por defecto (el lote de sync legítimo más grande, 500 anotaciones, ronda 2,3 MB); `/api/ai/*` conserva sus 64 KB. Responde 413 `Payload too large`. `readZipEntryBytes` de `src/shared/epub-meta.ts` lee por trozos y corta en `MAX_UNCOMPRESSED_ENTRY_BYTES` (10 MB por entrada), igual que el lector del Kindle. Pendiente: los formularios de `/k*` (`/k/login` es público y hace `parseBody()`) siguen sin tope. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (284 archivos / 4109 pruebas). En caliente (workers.dev): `/api/health` → 200, `/api/positions` → 401, `/` → 301, `/api/lexicon/batch` con `casa` → 200 y con 200 KB → 413.
- Deploy anterior: **2026-11-23**, versión `a34b55da-c932-45dc-8732-40fddc72f517`, Lecta **v0.2.16** (commit `a6939c3`): **verificación de correo obligatoria** (`auth.ts`: `requireEmailVerification`, `emailVerification` con `sendOnSignUp`, `sendOnSignIn` y `autoSignInAfterVerification`, correo por Resend). El registro con contraseña ya no abre sesión: abre el enlace del correo; entrar con contraseña sin verificar reenvía el enlace y responde 403 `EMAIL_NOT_VERIFIED` (`/k/login` pide confirmarlo desde el celular); el enlace mágico verifica al usarlo. Afecta a 3 cuentas reales con contraseña sin verificar (1 activa en 30 días al 2026-11-23); las otras ~50 sin verificar son de prueba y quedan para una limpieza aparte. Con autorización de Luis se marcaron `emailVerified = true` en `lecta` las tres cuentas fijas del smoke (`smoke-auth-a@example.com`, `smoke-auth-b@example.com`, `sync-smoke-canonical@example.com`), que no reciben correo; `pnpm smoke:auth` en local ya no sirve con registro temporal: necesita `SMOKE_AUTH_A/B_*` de cuentas verificadas. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (4103 pruebas). En caliente: `/api/health` → 200 y `deploy-smoke.yml` a mano (run 45123052156) en verde. Un correo ajeno registrado con contraseña no se queda con la cuenta: cuando el dueño entra por enlace mágico sobre una cuenta sin verificar, Better Auth 1.7.6 (`revokeUnprovenAccountAccess`, en `/magic-link/verify`) borra todas sus cuentas vinculadas (la contraseña incluida) y sus sesiones antes de marcarla verificada. Efecto colateral: quien se registró con contraseña y entra por enlace sin haber confirmado pierde esa contraseña y tiene que restablecerla.
- Deploy anterior: **2026-11-22** (tercero del día), versión `b9759e0f-4e7f-4097-a846-880af5149782` + secret `TURNSTILE_SECRET_KEY` subido después (nueva versión del worker), Lecta **v0.2.16** (commit `05a5d8e`): **Turnstile en el registro y el enlace mágico**. Widget «Lecta acceso» creado por API (dominio `lectal.app`, modo managed, sitekey `0x4AAAAAAGOToz5mtXBEj3Wn` en `TurnstileBox.tsx`; en localhost usa la clave de prueba `1x00000000000000000000AA`). Con el secret, el plugin `captcha` de Better Auth (`auth.ts`, `CAPTCHA_ENDPOINTS`, `allowedHostnames: ["lectal.app"]`) exige `x-captcha-response` en `sign-up/email` y `sign-in/magic-link`; sin el secret no exige nada (dev). Fuera: `sign-in/email` (portal Kindle sin JS; lo cubre `AUTH_LIMITER`) y `request-password-reset` (solo escribe a cuentas existentes). CSP de `_headers`: `challenges.cloudflare.com` en `script-src` y `frame-src` (con `'self'` para la vista previa del Kindle). El secret **no** va en `secrets.required`: así el deploy del cliente pudo ir antes que la exigencia. **Smoke**: `smoke-auth` entra con dos cuentas fijas de prod (`smoke-auth-a@example.com`, `smoke-auth-b@example.com`, free, creadas el 2026-11-22; contraseñas solo en los secrets de GitHub `SMOKE_AUTH_A/B_EMAIL/_PASSWORD`); sin esas vars sigue creando cuentas temporales (dev). Verificado antes: `pnpm gate` (4100 pruebas). En caliente: `vite preview` local con la CSP real pinta el widget y emite token sin errores de consola; en workers.dev `sign-up/email` y `sign-in/magic-link` sin token → 400 `MISSING_RESPONSE`, con token falso → 403 `VERIFICATION_FAILED`, `sign-in/email` → 401 normal, `/api/health` → 200; `deploy-smoke.yml` a mano (run 45117280898) en verde con las cuentas fijas. El 2026-11-23 Luis pidió el enlace por correo en `lectal.app` con el widget real y entró sin problema (el navegador del panel se queda en el desafío de Cloudflare de la zona y no sirve para esta prueba).
- Deploy anterior: **2026-11-22** (segundo del día), versión `9bfe8b75-045f-4d7c-b39d-50254bbf13b8`, Lecta **v0.2.16** (commit `e67723d`): `ownerUser` (`admin.ts`) exige `emailVerified` además del correo de `LECTA_OWNER_EMAIL`; antes, registrar ese correo con contraseña antes que el dueño abría `/api/admin/*` y `/api/error-reports`. La cuenta del dueño en `lecta` ya estaba verificada. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (282 archivos / 4092 pruebas). En caliente (workers.dev): `/api/health` y `get-session` → 200, `/api/positions` → 401, `/api/error-reports` y `/api/admin/access` sin sesión → 404. Sin prueba con la sesión del dueño. Turnstile vino en el deploy siguiente.
- Deploy anterior: **2026-11-22**, versión `daae5eed-e1d5-4e07-86cb-673c5e223110`, Lecta **v0.2.16** (commit `889012c`): **freno durable del acceso**. El limitador de Better Auth guarda contadores en memoria y la instancia vive una petición (`createScopedAuth`), así que nunca limitaba nada. Ahora el binding `AUTH_LIMITER` (Workers Rate Limiting, `ratelimits` en `wrangler.jsonc`, 10/60 s por `cf-connecting-ip`) frena los POST de `/api/auth/*` salvo `sign-out` (clave `auth:<ip>`) y `POST /k/login` (`klogin:<ip>`), con 429 `RATE_LIMITED` + `Retry-After: 60`; sin binding, sin IP o con el binding caído deja pasar (`src/worker/auth-rate-limit.ts`). `POST /k/login` responde 403 a formularios de otro sitio (`Sec-Fetch-Site: cross-site` u `Origin` de otro host; sin cabeceras pasa, por el Kindle). Sin migraciones ni secrets. Verificado antes: `pnpm gate`. En caliente (workers.dev): `/api/health` → 200, `/api/positions` → 401, `/` → 301, `/k/login` con `Origin` ajeno → 403, `get-session` → 200; el contador es eventualmente consistente: con 42 `sign-in/email` seguidos el primer 429 llegó en el intento 20 y desde el 25 casi todos. Pendiente del mismo informe: Turnstile en el registro; `requireEmailVerification` dejaría fuera a 52 de 53 cuentas (sin verificar al 2026-11-22).
- Deploy anterior: **2026-11-21** (segundo del día), versión `26b862c9-7c35-42aa-8d85-a4fdebc1b9c0`, Lecta **v0.2.16** (commit `aa287a5`): el guardia de reinicio (`lockResetMarker`, `reset-guard.ts`) hace `SELECT … FOR UPDATE` primero y solo inserta la fila del marcador si falta — una ida menos a la base por escritura de sync (antes `INSERT … ON CONFLICT DO NOTHING` + `SELECT FOR UPDATE` siempre; `ON CONFLICT DO UPDATE` descartado porque escribiría la fila en cada petición). Sin migraciones. Verificado antes: `pnpm gate` en verde. En caliente (workers.dev): `/api/health` y `/sw.js` → 200, `/api/positions` y `PUT /api/vocab` sin sesión → 401, `/` → 301.
- Deploy anterior: **2026-11-21**, versión `86515acd-049b-4d1c-ab7c-bd0882df5b67`, Lecta **v0.2.16** (commits `f51b57b`–`b7c88f4`): **consumo de CockroachDB**. Better Auth con `advanced.database.validateSchema: false` (`auth.ts`): la instancia vive una petición y su validación de esquema (introspección del catálogo + `system.comments`, 0,4–1,2 s) corría en cada una; era la sentencia más cara del cluster. Sin esa validación, la base caída al leer la sesión llega como `APIError` 500 `FAILED_TO_GET_SESSION` y `isSessionInfraError` la cuenta como infraestructura (503, no 401). Además, ya aplicado fuera del deploy: borradas de `lecta` las copias dormidas del catálogo (`scripts/drop-dormant-prod-catalog.mjs`). Sin migraciones. Verificado antes: `pnpm gate` (281 archivos / 4080 pruebas, JS 4.93 kB de margen). En caliente (workers.dev; `lectal.app` responde desafío de Cloudflare a `curl`): `/api/health`, `/sw.js` y `/api/lexicon/lookup?form=casa` → 200, `/api/positions` sin sesión y con cookie falsa → 401, `/` → 301 a `lectal.app`. Pendiente: confirmar en las estadísticas de sentencias que la consulta `attnotnull` deja de aparecer.
- Deploy anterior: **2026-11-19** (tercero del día), versión `ab91b19a-b85d-4635-b5c2-a74c4d8031be`, Lecta **v0.2.16** (merge `3d7f361` de `claude/brave-wing-60b9f2`): **e2e de CI en verde** (32/32; tres pruebas o arnés desactualizados: comunidad espera el `PUT /share`, `vite preview` sin CORS para el SW offline, Recorrido 8 espera Piper VITS es_MX; `smoke-journeys` sin service worker; `reader-position:290` anotado en `docs/flaky-tests.md`) y **fix del lector** en `words.ts`: tocar la mitad derecha de la última letra abre la palabra. Sin migraciones. Verificado antes: `pnpm gate` (281 archivos / 4080 pruebas, JS 4.93 kB de margen). En caliente: `/` → `assets/index-BlX28LkV.js` (igual al build local), `/api/health` y `/sw.js` → 200, `/api/positions` → 401.
- Deploy anterior: **2026-11-19** (segundo del día), versión `fb122264-7420-48d1-9489-c74e09c4cb2e`, Lecta **v0.2.16** (commit `882fef9`): aviso de privacidad con responsable (Luis Alberto Santos Gaona, persona física) y `contacto@lectal.app` (domicilio de notificaciones aún pendiente); términos con edad mínima 13 (menores con tutor, solo adultos pagan Lecta+), cancelación/reembolsos de Lecta+ y canal de avisos de derechos de autor. `smoke:auth` espera 402 `LECTA_PLUS_REQUIRED` en libros y Kindle con cuentas free. Sin migraciones. Verificado antes: `pnpm gate` (281 archivos / 4077 pruebas). En caliente: `/` → `assets/index-CAjhozzO.js` (igual al build local), `/api/health` y `/sw.js` → 200, `/api/positions` → 401, «Santos Gaona» en `assets/LegalNotice-DOw4cGTd.js`. `contacto@lectal.app` depende de Cloudflare Email Routing (lo configura Luis).
- Deploy anterior: **2026-11-19**, versión `5aedfa71-89dc-4d42-8574-92c392324314`, Lecta **v0.2.16** (commit `6ec14e1`): el cron del resumen semanal no envía a quien tenga la semana en 0 (`isEmptyDigest`, `weekly-digest.ts`; también cubre la lectura fallida de la base). El envío a demanda desde Cuenta no cambia. Antes, el mismo día: `RESEND_FROM_EMAIL` fijado a `Lecta <hola@lectal.app>` (dominio verificado en Resend; magic link y digest llegan a Gmail con DKIM `d=lectal.app` y SPF por `rsend.lectal.app` en pass) y DMARC publicado con Cloudflare DMARC Management (`p=none`, `rua` a `dmarc-reports.cloudflare.net`). Sin migraciones. Verificado antes: `pnpm gate` (281 archivos / 4077 pruebas, JS 4.92 kB de margen). En caliente (tras ~20 s): `/` → `assets/index-C1DuxdVX.js`, `/api/health` y `/sw.js` → 200, `/api/positions` → 401.
- Deploy anterior: **2026-11-18**, versión `dac99848-5508-45e0-aafa-9f4d8147cb19`, Lecta **v0.2.16** (commits `7137efb`–`c5ef627`, `main` empujado a `origin` el mismo día): **pack de diccionario v7 en producción** (ejemplos de uso por lema; aviso legal y `/lexicon/README.md` enlazan v7, con prueba que exige que la atribución coincida con `DICTIONARY_PACKS`), **utilidad de la preparación por lema** (la frecuencia del capítulo y del libro suman las formas de cada lema; una lectura frecuente no acredita al homógrafo raro y las formas sin ficha resuelven por raíz «-mente»/base clítica, igual que `predictSection`), **retirada de `saveVocabEntry`** (sin consumidores; fijaba `language:"es"`) y los cambios de planes de la otra sesión (**cortesía de IA, prueba de 7 días, reempaquetado Gratis vs Lecta+**). Sin migraciones nuevas. Verificado antes: `pnpm gate` (280 archivos / 4075 pruebas, JS 210.08/215 kB — 4.92 kB de margen). En caliente (tras ~20 s): `/` → `assets/index-C1DuxdVX.js` (igual al build local), `/api/health` → 200, `/sw.js` → 200, `/dict/dict-es-v7.bin` → 200 con el SHA-256 del archivo local, `/dict/dict-en-v7.bin` y `/lexicon/README.md` → 200. Sin `smoke:auth`/`smoke:sync` ni prueba en dispositivo.
- Deploy anterior: **2026-11-17**, versión `7b376502-3741-4643-af1d-eab901663cdb`, Lecta **v0.2.16** (commit `1bb15ad`): **Diccionario e-ink sin recarga (Kindle)** — glosario por capítulo en el artefacto `kcache/ch` (`KINDLE_CHAPTER_CACHE_V=4` en ese deploy) acotado a `zipf≥3` + glosa≤90 chars, tarjetas `:target` ocultas fuera de `.epub-content` que se muestran sin recarga (JS ES5 `location.hash`) con fallback `?lookup=`, y guardado fire-and-forget en el Cuaderno. Incluye los bugs Kindle corregidos (modo invertido con CSS, `font` persistente al pasar página, un solo INSERT de actividad con `synced_at`, `rel=prefetch` retirado, `/k/practice` con WHERE FSRS y sin `FALLBACK_WORDS`) y los **residuales** de esta sesión: no envenenar la caché con un glosario vacío si falla la DB (se sirve sin cachear y reintenta), troceado de candidatas en lotes de 2000 (las frecuentes más allá de la posición 2000 ya no se pierden), y «Guardada» comprueba `res.ok`/`res.redirected`. Lleva además lo acumulado sin desplegar: **IPA + pronunciación offline** (packs `dict-es-v6.bin`/`dict-en-v6.bin`, migración 032 solo en `lecta_dev`) y fixes de TTS. Sin secrets nuevos. Migraciones 030/031 siguen sin aplicar en `lecta` (el código las tolera). Verificado antes: `pnpm gate` (suite completa verde, JS 209.32/215 kB — 5.68 kB de margen), kindle 224/224, `bench:kindle` sin disparo de CPU, `test:e2e:smoke` 8/8 (Journey 4 Zero-Scroll). En caliente: `/` → `assets/index-Co6W_lhB.js` (igual al build local), `/api/health` → 200 `db:connected`, `/k` → 302, `/api/positions` → 401, `/dict/dict-es-v6.bin` → 200, `/sw.js` → 200. **Sin prueba en Kindle/Android real (adb)**: tarjeta sin refresco, guardado sin redirect y cierre por hash quedan pendientes de dispositivo.
- Deploy anterior: **2026-11-17**, versión `0372590a-a55c-45ce-8f1f-b830748a947d`, Lecta **v0.2.16** (commit `e7a7284`): **Audiolibro real (TTS) F1–F4** — continuar al siguiente capítulo (`autoAdvanceChapter` default on, cruce en sitio sin `finish` que preserva el sleep timer), sleep timer visible con «fin de capítulo», velocidades hasta 2×, **MediaSession + «Escuchar en segundo plano» opt-in** (`backgroundAudio`, solo voz neural; `keepAlive` inhibe la liberación del worker, watchdog por `ctx.currentTime`, `<audio>` silencioso en bucle para la pestaña audible de Chrome Android; iOS con aviso honesto), selector de voz real (sistema por idioma + neurales) y «Continuar escuchando» desde la estantería (landing + intent `resumeAudio`), pulido del dock audio (iconos SVG, progreso, motivo de pausa, 44 px). Incluye además lo acumulado desde el 16: digest semanal por correo (opt-in/baja por token/cron), `search_tokens` con fallback LIKE, reencuentro pasivo, «Hoy» en Journey, trial ampliado a 6 clásicos, familia léxica validada contra el pack, refactor B7 del lector y overhaul UX editorial. Fix: `utterance.voice` en try/catch (el TypeError de `speech-*.js` era el mock e2e, no producción). **Sin secrets nuevos. Migraciones 030 y 031 NO aplicadas en `lecta`** (el código las tolera: búsqueda degrada a LIKE y digest va en try/catch); pendientes de autorización expresa. Verificado antes: `pnpm gate` (276 archivos / 3949 pruebas, JS 209.32/215 kB — 5.68 kB de margen) + `test:e2e:smoke` 8/8. En caliente: `/` → `assets/index-DT6n3Ddk.js` (igual al build local), `/api/health` → 200 `db:connected`, `/sw.js` → 200, `/api/positions` → 401, `/api/catalog` → 61, `/api/catalog/search?q=dickens` → 200 con `pg-98` (fallback LIKE), `/k` → 302, `POST /api/digest/weekly` sin sesión → 401, chunk `speech-DtACpuJt.js` → 200. **Sin prueba con cuenta real ni en Android real** (el background TTS queda pendiente de adb). Nota: el digest solo entrega al dueño mientras `RESEND_FROM_EMAIL` sea el sandbox `onboarding@resend.dev`, y el opt-in no persiste hasta aplicar la 031.
- Deploy anterior: **2026-11-16** (séptimo del día), versión `9bbcefba-3d69-4e5a-b551-ef36e226bdcd`, Lecta **v0.2.16** (commit `87f10d2`): portada opcional que elige el usuario en «Series y películas» (JPEG ≤ 400 kB en su IndexedDB; sin imagen, portada tipográfica). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (273 archivos / 3905 pruebas). En caliente: `/` → `assets/index-BPt-QAy8.js` (igual al build local), `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `/api/screen/search` → 503, `/api/catalog/marianela/epub?v=2` → 200, chunk `SubtitleShelf` con «Imagen (opcional)». Sin prueba con cuenta ni imagen real en el navegador.
- Deploy anterior: **2026-11-16** (sexto del día), versión `6fef7ded-0941-4dfa-be9c-9f94996a8631`, Lecta **v0.2.16** (commit `0d5d2ea`): **«Series y películas» con subtítulos propios** (`SubtitleShelf`; ver §«Catálogo Gutenberg y zona Series y películas»): el usuario trae un .srt/.vtt/.ass y el navegador arma la guía de palabras sin red; sin OMDb/SubDL/Trakt/R2; `/api/screen/*` sigue en 503. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (273 archivos / 3901 pruebas, JS 8.00 kB de margen). En caliente (tras ~30 s de propagación): `/` → `assets/index-D_qcp74U.js` (igual al build local), `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `/api/screen/search` y `/discover` → 503, `/api/catalog/marianela/epub?v=2` → 200, chunk `SubtitleShelf-DsatNQ7P.js` → 200 con «Preparar vocabulario». Sin prueba con cuenta real ni con archivo de subtítulos real en el navegador. Quedan commits `4c94a3f`–`6117bf0` (retiro de cuatro libros, test de Shelf) ya incluidos en este deploy.
- Deploy anterior: **2026-11-16** (quinto del día), versión `953995ff-81d7-4817-9659-065126890972`, Lecta **v0.2.16** (commits `7d08204` + `c1f267a`): auditoría de derechos (`docs/auditoria/derechos-2026-11-16.md`) — **retirados del catálogo** `sab`, `verdad-sospechosa`, `dona-perfecta`, `obras-becquer`, `pride-prejudice`, `happy-prince-tales`, `treasure-island` y `amistad-funesta` (introducciones, notas o ilustraciones de autores muertos después de 1924): fuera de la curación, de `catalog/index.json` (65 libros) y sus cuatro objetos R2 borrados. Términos: enlace a `dict-en-v5.bin` y crédito a Kitten TTS (Apache 2.0). Verificado antes: `pnpm gate` (270 archivos / 3879 pruebas; `Shelf.test.ts` «reserva el encabezado Explora» falló una vez con carga y pasa sola). En caliente: `/` → `assets/index-W_V5IwF5.js` (igual al build local), `/api/health` → 200, `/api/catalog` → 65, los ocho y `celestina` → 404 en EPUB y portada, `marianela` → 200, `/dict/dict-en-v5.bin` → 200. Después, sin deploy (solo R2 + commit `4c94a3f`): **retirados también** `facundo`, `novelas-teatro-cervantes`, `navidad-montanas` y `clavo` (dudosos revisados; `catalog/index.json` → 61 libros, sus objetos R2 borrados, los cuatro → 404). `dama-camelias` y `divina-comedia` se quedan (traducciones anónimas de 1912 y 1921). Pendiente: procedencia de los sonidos del gato.
- Deploy anterior: **2026-11-16** (cuarto del día), versión `7f71ac8d-e565-4b93-971b-b64eb79d8bc4`, Lecta **v0.2.16** (commit `1577835`): **catálogo sin la marca Project Gutenberg** (R4/M4c). Antes del deploy se subieron a R2 los 74 EPUB limpios (`catalog/v2/<id>.epub`, 153 MB, `scripts/catalog-debrand.mjs`) y `catalog/index.json` = índice de producción con `epubBytes`/`epubSha256` de los limpios (74/74 con sha). Las claves viejas `catalog/<id>.epub` (con marca) siguen en R2 sin leerse. Verificado antes: `pnpm gate` (270 archivos / 3879 pruebas); los 74 abren con `openEpub` y pierden solo la sección de la licencia. En caliente: `/` → `assets/index-CK4EZVWH.js` (igual al build local), `/api/health` → 200, `/api/catalog` → 74 libros con sha, `marianela`/`alice-wonderland`/`quijote` por `/api/catalog/<id>/epub?v=2` → mismo SHA-256 que el local y 0 menciones de la marca, portada → 200. **`celestina` retirada** el mismo día: #1619 es un etext «COPYRIGHTED» (© 1998 R. S. Rudder). Salió de `catalog-curation.json` y de `catalog/index.json` (73 libros) y se borraron `catalog/v2/celestina.epub`, `catalog/celestina.{epub,vocab.json,cover.jpg}` (→ 404); la copia local sigue en `catalog-seed/`. Quedan copias en dispositivos de quien la obtuvo. Pendiente: las seis entradas de M5.
- Deploy anterior: **2026-11-16** (tercero del día), versión `0e5f42d7-e22c-4358-aaaa-1cfb1e2228e9`, Lecta **v0.2.16** (commit `784fed3`): mitigaciones M0, M2, M6 y M13 de `docs/designs/2026-11-15-explora-derechos.md` — «Series y películas» apagada (`screenZoneGate` → 503 en `/api/screen/*` sin `SCREEN_ENABLED=1`; pestaña y crédito a Trakt ocultos; obras de pantalla borradas del dispositivo), descargas `pg-` de gutenberg.org apagadas sin `CATALOG_PG_FETCH=1`, EPUB del catálogo sin subida a la sync de pago y `gutenberg-index.mjs --load` con `--gate-ok`. Sin migraciones ni secrets (las llaves OMDb/SubDL/Trakt siguen como secrets, sin uso). Verificado antes: `pnpm gate` (269 archivos / 3872 pruebas, JS 7.80 kB de margen). En caliente: `/` → `assets/index-D-8wcx8P.js` (igual al build local), `/api/health` y `/sw.js` → 200, `/api/positions` → 401, `/api/screen/search`, `/discover`, `/poster` y `POST /guide` → 503, `/api/catalog/pg-1342/epub` → 404, `/api/catalog/quijote/epub` → 200; `/api/catalog/pg-1342/cover` → 200 porque ya estaba en R2 (pendiente M5/M9). Sin prueba con cuenta.
- Deploy anterior: **2026-11-16** (segundo del día), versión `d29aca96-d2a6-4736-8dbe-3ec061def0c5`, Lecta **v0.2.16** (merge `11c0d36`, commits `295c8a9` + `efaeffa`): **fuga del portal Kindle cerrada** — `kcache/ch|res/<hash>/` es compartido por hash y se leía antes de comprobar propiedad, y los hashes de Comunidad son públicos (`GET /api/books/community`): una cuenta con Kindle podía leer capítulos de libros ajenos. Ahora `kindleUserOwnsBook` (`kindle/routes.ts`) corre antes de la caché en `/k/read/:hash`, su ruta de recursos y `/k/preview/page`; solo acepta sha256, exige fila `paper_only = false` con objeto EPUB (las guías adjuntadas desde Comunidad no dan propiedad, tampoco en `firstKindleBookHash`) y el portal ya no lee `catalog/<id>.epub`. Incluye `docs/designs/2026-11-15-explora-derechos.md` (riesgos de copyright de Explora; M0, M6 y demás mitigaciones **sin hacer**). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (269 archivos / 3858 pruebas; un primer intento falló en `Shelf.test.ts`, que pasa sola). En caliente: `/` → `assets/index-BDALyvae.js` (igual al build local), `/api/health` → 200, `/sw.js` → 200, `/api/positions` → 401, `/k/read/quijote` sin sesión → 302 a `/k/login`. Sin prueba con cuenta Kindle real.
- Deploy anterior: **2026-11-16**, versión `984cfe07-caaa-4059-a166-f36387a78829`, Lecta **v0.2.16** (commits `e0b67c1`–`2510026`): **Explora v3 completo** (F0–F5: Explora/DiscoverRail lazy con precarga idle, pestañas que montan en primera visita con contadores accesibles, buscador único vivo→riel + Enter→Gutenberg sin debounce, filtros de Comunidad compactos, orden por afinidad; JS inicial 207.14/215 kB) + **fix de idioma**: `detectBookLanguage` ya no re-juzga «es» con la heurística (el front matter en inglés de Gutenberg volteaba libros en español a «en») y «Obtener» impone el idioma del índice RDF del catálogo. Verificado antes: `pnpm gate` (269 archivos / 3854 pruebas) + `test:e2e:smoke` 8/8. En caliente: `/api/health` → 200, `/` → `assets/index-BDALyvae.js`.
- Deploy anterior: **2026-11-15** (séptimo del día), versión `0ddbfcbd-1dbc-473d-acb9-74571b772f48`, Lecta **v0.2.16** (commits `5356475`–`ecaba0c`): plan de pulido UX completo — portadas Gutenberg bajo demanda con R2 (`/api/catalog/pg-<n>/cover`), un solo buscador en «Libros gratuitos» con vista previa y «Abrir», pósters de pantalla cacheados en R2 (`screen/posters/<imdbId>.jpg`), rediseño de «Series y películas» (tarjetas, `ScreenPrepareSheet`, «Otro episodio», «Quitar» con confirmación, `imdbId` persistido) y **rieles de descubrimiento Trakt + respaldo curado** (`/api/screen/discover`, `/api/screen/related`, `screen-discover/v1/*` en R2). **Fix incluido**: OMDb devuelve `Response:"True"` con mayúscula y el detalle de serie/episodios siempre daba 404 (`omdbOk()`). **Secret nuevo**: `TRACKT_API_KEY` (subido antes del deploy; sin él los rieles sirven la lista curada de 27 títulos verificados contra OMDb). Verificado antes: `pnpm gate` (269 archivos / 3833 pruebas, JS 210.41/215 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-CK38eusc.js` (igual al build local), `/api/screen/discover` y `/api/screen/related` sin sesión → 401, `/api/catalog/search?q=pride` → 200 con títulos reales. **Pendiente**: revisión manual de los rieles y la hoja en `pnpm preview:local`/producción; riesgo de política Trakt (prohíbe promover piratería) queda bajo observación; licencia OMDb CC BY-NC ya aceptada por Luis para la prueba.
- Deploy anterior: **2026-11-15** (sexto del día), versión `fad49ab8-8dd9-4067-aafa-11349f47f29d`, Lecta **v0.2.16** (commits `44f1d3c` + `547612a`): plan «Catálogo Gutenberg ampliado y zona Series y películas» completo (G1–G3, P1–P5; detalle en la sección propia de este archivo). Rutas nuevas `/api/catalog/search` + EPUB `pg-` y `/api/screen/*` (OMDb+SubDL, guías en R2 `screen-guides/v1/`). **Secrets nuevos**: `OMDB_API_KEY`, `SUBDL_API_KEY` (subidos antes del deploy). **Migración 029 aplicada en `lecta`** (la tabla ya existía vacía con `schema_locked`; se desbloqueó, migró y re-bloqueó). Verificado antes: `pnpm gate` (268 archivos / 3788 pruebas, JS 210.10/215 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-C5vFLFaH.js` (igual al build local), `/sw.js` → 200, `/api/screen/search` y `/api/screen/poster` sin sesión → 401, `/api/catalog/search?q=dickens` → 200 `{"books":[]}` (tabla vacía: falta `--build`/`--load` cuando gutenberg.org reviva). **Pendiente**: gutenberg.org sigue 403 → índice en 0 filas; búsqueda lenta p50 ~926 ms (FULL SCAN, evaluar `search_tokens`); licencia OMDb CC BY-NC revisada por Luis y aceptada.
- Deploy anterior: **2026-11-15** (quinto del día), versión `c831885b-d948-4a9c-88bb-2cb7c4cd01de`, Lecta **v0.2.16** (commit `0dcaa9b`): «Probar con un clásico» sin cuenta (ver sección propia), apertura en el capítulo I con numerales entre guiones (`isLikelyChapterLabel`, «Capítulos»/«Chapters» como preliminares) y **fin del parpadeo bienvenida ↔ estantería sin sesión**: better-auth 1.7 pone `isPending: true` en cada refetch por foco cuando no hay sesión; `App` ahora trata «pendiente» solo hasta el primer veredicto (`sessionSettled`). Verificado antes: `pnpm gate` (3660 pruebas, JS 208.85/215 kB). En caliente: `/` → `assets/index-DJ5DQV2o.js`, `/api/health` → 200, `/api/catalog/alice-wonderland/epub` → 200; en Chromium sin sesión `?probar=alice-wonderland` abre en «Alice was beginning to get very tired…», al cerrar la bienvenida muestra «Crea tu cuenta gratis para seguir leyendo «Alice's…»» y se mantiene 14 s con eventos de foco forzados.
- Deploy anterior: **2026-11-15** (cuarto del día), versión `65fcabee-3722-470c-b3fe-3e55116e5d2d`, Lecta **v0.2.16** (commit `83cfe38`): bloque de confianza en la landing (nota del creador con texto aprobado por Luis, repaso con FSRS y privacidad alineada con `LegalNotice`; sin cifras de uso: 41 cuentas y 84 palabras al 2026-11-15). Solo cambió `/inicio/index.html`. En caliente: SHA-256 del `/inicio/` servido = build local, `/api/health` → 200.
- Deploy anterior: **2026-11-15** (tercero del día), versión `350f0b41-d25b-49de-8a3d-416483ee100b`, Lecta **v0.2.16** (commit `33e1e19`): franja «Tus libros, o más de 70 clásicos gratis» en la landing (estante tipográfico con títulos de `/api/catalog`, aviso de DRM, FAQ al día) y contraste AA de los lomos. Solo cambió `/inicio/index.html`. En caliente: el `/inicio/` servido tiene el mismo SHA-256 que el build local, `/api/health` → 200, workers.dev `/inicio/` → 301.
- Deploy anterior: **2026-11-15** (segundo del día), versión `69c1f22f-30c5-48fa-9e78-17d8b5a497dc`, Lecta **v0.2.16** (commit `2887f3d`): **`lectal.app` como dominio canónico** (Custom Domain creado por el deploy) y 301 de las páginas de workers.dev (ver «URL» arriba). Verificado antes: `pnpm test` (3653 pruebas), build y `wrangler deploy --dry-run`. En caliente: en `lectal.app` `/`, `/inicio/`, rutas SPA, `/sw.js`, assets y `/api/health` → 200 (con CSP y `no-store` en `/`), `/api/positions` → 401, `/k` → 302; en workers.dev `/`, `/inicio/` y `/reader/x?y=1` → 301 a `lectal.app` con ruta y query, `/sw.js`, assets y `/api/health` → 200, webhook de Stripe con firma falsa → 400 (sigue atendido ahí). Landing en Chromium sobre `lectal.app`: beacon a `/api/landing-events` escribió su fila en `lecta` (borrada). Único error de consola: la zona `lectal.app` inyecta el beacon de Cloudflare Web Analytics y la CSP lo bloquea.
- Deploy anterior: **2026-11-15**, versión `60d3aad5-c726-4c10-810a-69a37cf799fa`, Lecta **v0.2.16** (commit `9a7c99a`): landing con el dominio `lectal.app` en canonical/OG y CTAs relativos, quick wins de conversión (título, «Ver cómo funciona», Lecta+ sin «muy pronto») y el embudo `POST /api/landing-events` + `signup` en `starter-coat` (ver «Embudo de la landing»). Migración 028 aplicada en `lecta` después del deploy (un evento real de prueba escribió su fila y se borró). Verificado antes: typecheck, `pnpm test` (3646 pruebas), build y `check:size` (6.57 kB de margen); `pnpm lint` solo falla en `.agents/skills/` (sin seguimiento). En caliente: `/api/health` → 200, `/inicio/` con el título nuevo y `data-cta-id`, `landing.js` con `api/landing-events`, `POST /api/landing-events` → 204, `/api/positions` → 401. `lectal.app` aún no está conectado al Worker.
- Deploy anterior: **2026-11-14** (quinto del día), versión `cb56ae47-df5e-40b2-9acd-c5daf7dced29`, Lecta **v0.2.16** (commit `b2eed27`): el cierre del repaso (`ReviewDone`) ya no dice «Vuelve en ahora.»; `nextReviewNote` dice cuántas vencidas quedan (`reviewWords.length`), «La próxima vuelve en un momento.» por debajo de 1 min, el intervalo real o «Nada pendiente por ahora.». Prueba nueva `ReviewDone.test.ts`. Verificado antes: `pnpm gate` (3628 pruebas, JS 208.35/215 kB, CSS 23.15/55 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-KzUDAIaN.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, «vuelve en un momento» en el chunk de Vocabulary. Sin prueba con cuenta. Nota: `git push`/`fetch` fallaron con «Could not resolve host» dentro del sandbox aunque `curl` resolvía; fuera del sandbox funcionan.
- Deploy anterior: **2026-11-14** (cuarto del día), versión `8221fbd3-802d-4947-b824-ead089a3e70b`, Lecta **v0.2.16** (commit `7319728`, sobre `f035be2`: incluye el P1 de aprendizaje del tercero): arreglos hallados al probar el repaso del Cuaderno con una cuenta real en `vite preview` — la sesión empieza arriba (en móvil heredaba el desplazamiento de la portada y el gato quedaba bajo la barra sticky), el gato reinicia frase y racha al empezar cada sesión (`resetCat`/`setCombo(0)` en `Vocabulary.tsx`) y la ✕ de `.choice-option.is-wrong::after` va en posición absoluta (en flex heredaba el tachado). Verificado antes: `pnpm gate` (3624 pruebas, JS 208.35/215 kB, CSS 23.15/55 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BtUx5VXo.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `scrollTo({top:0})` en el chunk de Vocabulary y la ✕ absoluta en el CSS servido. Pendiente previo: `ReviewDone` dice «Vuelve en ahora.» cuando quedan vencidas. Para probar en local con cuenta: `LECTA_KEEP_DEV_VARS=1 pnpm exec vite build` y **reiniciar** `vite preview`; en el navegador del panel hubo que forzar `fetch(…, {cache:"reload"})` de los assets y desregistrar el SW porque había cacheado como `immutable` el HTML servido para los assets nuevos.
- Deploy anterior: **2026-11-14** (tercero del día), versión `b3ca2d4e-c693-4984-9044-b4922cf66f8c`, Lecta **v0.2.16** (commit `ed13672`, rama `fix/aprendizaje-p1` fusionada en `main` por fast-forward): P1 de la revisión Goldfish (§10 de `docs/estrategia-aprendizaje-2026-10-24.md`). Reto de cierre solo con reencuentros y filas de la hoja mostradas; `consolidateEpisodicWord` no revive lápidas, resuelve por lema y no da de alta palabras solo preparadas ni declaradas; reconsultar una palabra con `reps > 0` = Again sin XP una vez al día (`recordLookupLapse`); modal de cierre con «palabras leídas» reales (sin cobertura ni «asimiladas»); taller IA = Good solo si tocaba; atajos de la ficha sin modificadores y «Ya la sé» no actúa sobre guardadas; la hoja usa las señales de θ de la ficha (fuera `updateLanguageTheta`); `bookFrequenciesOf` en la preparación (lector y papel); Kindle: acierto con opciones = `hard`, `request_retention` 0,9; fuera código sin consumidor; sonda `senales-aprendizaje` en `audit-investigacion`. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (3623 pruebas, JS 208.35/215 kB) + `audit:cuaderno` (solo C12 PARCIAL, previo). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BSAP_wkX.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `/k` → 302, «Palabras leídas» y «Repaso del capítulo hecho» en `assets/Reader-Crj9k3Ug.js`. Pendiente: reencuentro sin consulta (requiere `ReviewKind` nuevo en el contrato de sync). Sin prueba en la app real con cuenta.
- Deploy anterior: **2026-11-14** (segundo del día), versión `6ab4a7fa-21de-4f42-b2b8-242db354aa54`, Lecta **v0.2.16** (commit `8224489`, rama `fix/aprendizaje-senales-p0` fusionada en `main` por fast-forward): P0 de la revisión Goldfish de la estrategia de aprendizaje (`docs/revision-egm/2026-11-14-estrategia/`, §10 de `docs/estrategia-aprendizaje-2026-10-24.md`). Reto de cierre y micro-cloze califican por `errorCount`/`usedHint` (`episodicRating`: error o pista = Again, primer intento = Hard; palabra nueva solo se codifica y vence mañana; no vencida acertada no se adelanta); fallo en minijuego del Cuaderno = Again también tras el rescate (`missedRef`); exposición pasiva por página leída y solo al avanzar, como métrica (`recordPassiveExposure` no crea filas ni cambia estado, sin θ; «familiar» ya no cuenta como conocida ni aprendida); señal de consulta con idioma del libro, zipf medido (`zipfForForm`) y una por palabra al día; frecuencia del capítulo por tokens (`countFormTokens`; `bookFrequencies` sigue pendiente); `hard` cuenta como acierto en cliente, `admin-insights` y SQL de admin. Sin migraciones ni secrets. Verificado antes: `pnpm gate` (3627 pruebas, JS 208.30/215 kB, CSS 23.15/55 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BaAl-Zoj.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `zipfFor` en `assets/Reader-ClZsjgne.js` y la regla `hard,good,easy,correct` en el `index-` servido. Sin prueba en la app real con cuenta.
- Deploy anterior: **2026-11-14**, versión `47e3b0c8-dd5b-492c-ab35-64fe1a849ea2`, Lecta **v0.2.16** (commit `59e3063`, en `main`): repaso del Cuaderno según `docs/designs/2026-11-13-cuaderno-repaso.md` (revisión Goldfish en `docs/revision-egm/2026-11-13-cuaderno/`). «Terminar por hoy» en la cabecera (sticky con `data-session`, califica la respuesta pendiente vía `exitSession`; en ≥64rem el riel lateral ya no se oculta en sesión); corrección en `.nb-answer-foot` (único `role="status"`) bajo las opciones, foco con `preventScroll` y `.nb-continue` sticky; opciones respondidas sin la opacidad de `button:disabled`, wash sobre `--paper-raised` y prueba de contraste en `tokens.test.ts`; gato de 72 px con `data-reacting`, `resultPose`/`resetCat` en `usePracticeCompanion`, una pista de IA por reto (`hintUsed`) y `catTap`; la racha ya no se suma dos veces (`grade` solo reacciona en autocalificación y «Escribir»); teclas 1–9 en `choose`/`sense`/`context` (`.nb-keys-hint--kbd`). Sin migraciones ni secrets. Verificado antes: `pnpm gate` (3621 pruebas, JS 208.19/215 kB, CSS 23.15/55 kB) + `pnpm audit:cuaderno` (C12 sigue PARCIAL, previo). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BooBi6Wd.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `0.2.16` en `assets/DiagnosticsModal-DyzsDqz6.js`, `nb-answer-foot`/`nb-continue`/`lecta-pop` en el CSS servido. Sin prueba en la app real con cuenta (solo maqueta con el CSS compilado a 1440×800 y 390×750). Nota: `pnpm gate` no corre las afirmaciones de `audit-cuaderno`; correr `pnpm audit:cuaderno` aparte.
- Deploy anterior: **2026-11-13**, versión `07d1e741-e7b0-403c-a9dc-402f9273bf21`, Lecta **v0.2.15** (commit `5407cc1`, rama `feat/bloque3-hojas` fusionada en `main` por fast-forward): cierre del diseño `docs/designs/2026-11-12-planes-y-landing.md`. Bloque 3.4–3.7: repisas con filete y gato sobre el filete (shelf.css), doble filete en `.sheet` y microbrote `data-sprout` al guardar (components.css + WordPanel), «Tu Kindle» en pizarra noche con tokens reasignados y `--eink-*` (app.css), sol bermellón del bibliotecario en Journey y side-tabs a filetes de 1 px (game.css); las seis hojas sin hex, prendas del gato en tokens `--wear-*`/`--prop-*`. Bloque 4: título de la barra del lector por `bookDisplayName` (`readerTopBarTitle`) y fuera las ramas D1 / `BOOKS_BUCKET` / `MODELS_BUCKET` del worker (el grep del diseño da 0). Sin secrets nuevos. **La 027 se aplicó en `lecta` después de este deploy** (2026-11-14, ver «Planes Gratis / Lecta+»): el muro de pago queda activo para las cuentas posteriores al corte. Verificado antes: `pnpm gate` (3605 pruebas, JS 208.19/215 kB, CSS 23.14/55 kB) + `pnpm vitest run --coverage` (79.88 % líneas). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-CVrSMIAa.js` (igual al build local), `/sw.js` → 200, `/api/positions` y `/api/account/state` → 401, `/k` → 302, `/kindle` → 200, webhook con firma falsa → 400, `word-sprout`/`3px double`/`--eink-paper` en `assets/index-Dk9hHSQa.css`, `journey-sanctuary-sun` en `assets/game-CylRhx1Z.css` → 200.
- Deploy anterior: **2026-11-12**, versión `f35c8a68-c187-4af6-821a-bec6dcb337b6`, Lecta **v0.2.15** (commit `9062c11`, rama `feat/planes-lecta-plus` fusionada en `main` por fast-forward): planes Bloques 1–2 (cuenta obligatoria, puente `?gato=`, `lecta_user_plan`, Stripe sin SDK, gating Lecta+, Carné de Lector) y Bloque 3.1–3.3 (tokens de pizarra/superficies, notebook.css y reader.css sin hex). Secrets nuevos subidos por Luis antes del deploy: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY_ID`, `STRIPE_PRICE_YEARLY_ID` (Lecta+ $59 MXN/mes y $499 MXN/año, recurrentes; webhook a `/api/billing/webhook` con los 4 eventos de `HANDLED`; sin Stripe Tax). **Migración 027 NO aplicada en `lecta`**: con la tabla ausente `getUserPlan` cae a `founder_lifetime` (degradado), así que nadie ve el muro de pago hasta migrar (después del corte 2026-11-13T00:00Z y con autorización). Verificado antes: `pnpm gate` (3603 pruebas, JS 208.21/215 kB, CSS 23.25/55 kB). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BPshJFQ4.js` (igual al build local), `/sw.js` → 200, `/api/positions` y `/api/account/state` → 401, `POST /api/billing/checkout` sin sesión → 401, `POST /api/billing/webhook` con firma falsa → 400 «Firma no válida».
- Deploy anterior: **2026-11-11** (cuarto del día), versión `3c1b2d11-fc76-4b48-b89b-f35a22ef8e9f`, Lecta **v0.2.15** (commit `8f0a4fa`): sin la barra «Copiar / Seleccionar todo» de Android al seleccionar. No hay API web para ocultarla conservando los tiradores nativos (probado por adb: reaplicar la selección por código quita barra y tiradores), así que en táctil el lector reaplica la selección nativa una vez por rango y `ReaderSelectionBar` pinta tiradores propios (`.selection-handle`, gotas bermellón con zona de 44 px que ajustan el extremo a límites de palabra) y suma «Copiar» al mini menú. Los listeners de scroll en captura (barra y `ReaderContent`) ignoran el scroll de la propia fila del menú, que antes lo cerraba al deslizarla. Verificado antes: `pnpm gate` (3459 pruebas, 201.97/215 kB) + e2e Chromium 13/13 + flujo real por adb (menú sin barra del sistema, arrastre de ambos tiradores, «Copiar»). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-CGMqVVYQ.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `selection-handle` y `selection-copy` en `assets/Reader-O-vojrX1.js`.
- Deploy anterior: **2026-11-11** (tercero del día), versión `f14ba15c-4359-4878-9d0c-36abe5040cc8`, Lecta **v0.2.15** (commit `1948335`): en táctil la presión larga ya no abre la ficha: selecciona la palabra (la selección nativa del sistema si llega en 300 ms, si no por código) y abre un mini menú con «Significado» primero + Tinta/tonos/Reflexión/Postal/Preguntar; ampliar con los tiradores pasa a modo pasaje. Se quitó el `preventDefault` de `onContextMenu`, que en Android suprimía la selección nativa y sus tiradores (probado por adb en el móvil de Luis, Brave/Chrome 157). El menú táctil baja 44 px bajo la selección, va en una fila deslizable y los puntos de tono ya no heredan `min-height`/fondo de `.selection-menu button`. Verificado antes: `pnpm gate` (3459 pruebas, 201.98/215 kB) + e2e Chromium 13/13 + flujo real por adb (presión → menú, arrastre de tirador → pasaje, Significado → ficha, Tinta → subrayado). En caliente: `/api/health` → 200 `db:connected`, `/` → `assets/index-BU4nl_Qv.js` (igual al build local), `/sw.js` → 200, `/api/positions` → 401, `selection-define` en `assets/Reader-Cc2rwi-V.js`. Para probar en Android por adb: `adb forward tcp:9222 localabstract:chrome_devtools_remote` + `chromium.connectOverCDP`, `adb reverse tcp:5188 tcp:5188` para el preview local y `adb exec-out screencap` (las capturas por CDP no dibujan los tiradores nativos). Ojo: tras un rebuild hay que reiniciar `vite preview` (si no, sirve HTML para los assets nuevos y el navegador los cachea como `immutable`).
- Deploy anterior: **2026-11-11** (segundo del día), versión `c82a7984-ebd7-4b82-8803-b4f2e1988817`, Lecta **v0.2.15** (commit `e1bbe97`): flaquezas de lectura (`docs/plan-lectura-flaquezas.md`). Conectores («sin embargo») sin subrayado; repaso de capítulo con enunciado que no nombra la respuesta y opciones de palabras reales del cuaderno (`lib/episodic-cloze.ts`, sin variantes por sufijo, sin formas del mismo lema ni nombres propios; sin opciones → ordenar letras); en táctil la presión larga deja viva la selección nativa y extenderla cierra la ficha y abre la barra de pasajes (`classifySelection` en `tap-intent-guard.ts`); Tinta desde la ficha subraya la oración (`sentenceRangeForHit`); `foldContainer` separa solo entre bloques; acciones de pasaje siempre visibles en la ficha. Sin migraciones. Verificado antes: `pnpm gate` (3454 pruebas, 201.98/215 kB) + e2e Chromium 13/13 (nuevo `e2e/reader-quote.spec.ts`). En caliente: `/api/health` → 200 `db:connected`, `/` → 200 sirviendo `assets/index-CnorN3nh.js` (igual al build local), `/sw.js` → 200, `/api/positions` sin sesión → 401, `close-card-then-bar` y «Acciones de pasaje» en `assets/Reader-BtULbUAn.js`, CSS sin `data-connector`. Pendiente: verificar en Android real que los tiradores nativos se pueden arrastrar (`onContextMenu` con `preventDefault`). Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-11-11**, versión `a3c4d7ee-4890-4860-a2d4-ec210860dc96`, Lecta **v0.2.15**, commit `98d160b` (ya en `main`): landing de marketing en **`/inicio/`**. `landingPage()` (`vite.config.ts`) copia `marketing/landing/` (HTML, `landing.js`, fuentes, imágenes web) a `dist/client/inicio/`; no entra al bundle ni al precaché, y `public/sw.js` deja pasar `/inicio` a la red. El JS va en archivo aparte porque la CSP (`script-src 'self'`) bloquea scripts en línea. Sin cambios en la app ni migraciones. Verificado antes: `pnpm typecheck` + `pnpm lint` (0 warnings) + `pnpm test` (3417 pruebas) + build + `check:size`. En caliente: `/api/health` → 200 `db:connected`, `/` → 200, `/inicio` → 307 a `/inicio/` → 200, `landing.js`, fuentes e imágenes → 200, `/sw.js` con la exclusión; Chromium a 1280 y 390 px contra producción con la CSP real: 0 errores, ficha + guardar + elegir gato funcionan y los botones llevan `?gato=<pelaje>`. La página promete cosas que la app aún no hace (ver «Pendiente en la app» en `PRODUCT.md`).
- Deploy anterior: **2026-11-10** (segundo del día), versión `1a033619-08b6-4bdf-b178-885c8bfc1564`, Lecta **v0.2.15**: retiro total de la cápsula de palabra (`.word-capsule`): la presión larga (con «Significado») y los modos de estrategia abren siempre la Tarjeta Única; el toque solo alterna barras. Fuera `compactMode`, `capsuleHost`, `longPressSelection`, `.reader-floating-capsule-slot`, ~212 líneas de CSS, `syllables.ts` y las 5 pruebas de la cápsula; ancla `H4-jol` reajustada. Verificado antes de subir: `pnpm typecheck` + `pnpm lint` (0 warnings) + `pnpm test` (3417 pruebas, 239 archivos) + arnés 14/14 en verde. En caliente: `/api/health` → 200 `db:connected`, `/` → 200 sirviendo `assets/index-B_XJuiFM.js`, `/sw.js` → 200.
- Deploy anterior: **2026-11-10**, versión `10c6a6ba-64ea-4644-abbc-3be54dcacb38`, Lecta **v0.2.15**: cuaderno fases 2–5 del plan v2 (`Vocabulary.tsx` partido, repasos vencidos primero, Reto del Escritor acredita FSRS una vez por palabra, taller IA a la vista), pack `dict-en-v5` con stubs y limpieza del catálogo, consejo diario local sin IA + aviso de retrocesos (`POST /api/lexicon/tip` eliminado, `src/shared/tip.ts` fuera), contraste del gato en OLED/noche y `prefers-reduced-motion` real, tokens fantasma retirados e `ink-faint` legible. Sin migraciones nuevas (la 026 ya estaba aplicada). Los deploys del 08→10 no quedaron registrados aquí. Verificado en caliente: `/api/health` → 200 `db:connected`, `/` → 200, `/api/lexicon/lookup?form=casa&lang=es` → acepción, `/dict/dict-en-v5.bin` → 200, `/sw.js` → 200. CI del commit: static/unit/build verdes; e2e rojo en CI por falta de postgres local en el job (ajeno al cambio, viene fallando desde el 07). Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-11-07**, versión `7c3cc5cf-6c00-4e66-b4e6-be84606c9b78`, Lecta **v0.2.15**: mejoras de rendimiento (lazy calibration-bank, memoización de componentes hoja, caché TTL en findEntries y /api/lexicon/sample), DX (husky + lint-staged + prettier), accesibilidad (contraste, aria-label, axe en 4 vistas), bundle (margen recuperado a 15.4 kB), Hyperdrive aislado (auth uncached + catalog cached con 2 bindings), cobertura worker 75/72 + reset-guard tests. `pnpm gate` verde (3327 pruebas). Verificado en caliente: `/api/health` → 200, `/api/lexicon/lookup` (casa) → acepción, `/` → 200.
- Deploy anterior: **2026-11-03** (segundo del día), versión
  `990381ad-f87b-43df-8bfb-0ae762979aed`, Lecta **v0.2.15**: diccionario local
  descargable es/en + catálogo inglés cargado en `lecta` (detalle en
  §«Diccionario local descargable»). Al abrir un libro el paquete de su
  idioma se instala solo en segundo plano; `school` resuelve
  «Escuela, instituto, colegio.» sin red ni IA. `pnpm gate` completo en verde
  (3 294 pruebas, bundle 208.77/215 kB — 97.1%). En caliente:
  `/api/health` → 200, `/dict/dict-en-v1.bin` y `dict-es-v1.bin` → 200 con
  `Cache-Control: immutable` (regla única), SHA-256 del `.bin` descargado =
  el de `DICTIONARY_PACKS`, `school`/`schools`/`run` → acepciones en español
  por la API, `casa` → «Edificio donde vive una persona o familia.».
  Instalación real en Puppeteer contra dev: `en` ~3 s, `es` ~23 s en idle.
  Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-11-03**, versión `cbc17829-30ee-4d52-bd3b-a025024ebd3b`,
  Lecta **v0.2.15**: ficha de palabra con significado primero y explicación
  al tocar (detalle en §«Ficha de palabra (WordPanel)»). Al abrir ya no se
  lanza la IA: se muestra el significado del diccionario con la frase del
  libro como cita y «¿Qué significa aquí?» revela el matiz; sin definición
  local una sola llamada (variante completa del endpoint, caché `f:`) trae
  el significado — jamás se persiste en el catálogo remoto. Dedupe de
  textos repetidos, tono en renglón propio, sin `catTip` ni rellenos en el
  panel, caché de sesión `passage_meaning:v2`. Sin migraciones nuevas (las
  24 ya estaban aplicadas en `lecta`). Verificado: `pnpm gate` completo en
  verde (3 287 pruebas, bundle 208.46/215 kB), `e2e/word-card` 5/5.
  En caliente: `/api/health` → 200, `/` → 200 sirviendo
  `assets/index-ZR-MV6AG.js`, `/api/positions` sin sesión → 401, `0.2.15`
  en `assets/DiagnosticsModal-BBkmSbDn.js`, `passage_meaning:v2` y
  «Qué significa aquí» en `assets/Reader-9ulDFyGZ.js`. Sin
  `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-11-01**, versión `a83cde26-aaa5-474e-a1b7-6ae7bc662cad`,
  Lecta **v0.2.15**: plan Kindle K0–K9 completo (detalle en §«Portal Kindle
  (/k)»). Nuevo: preferencias de lectura por cuenta (`lecta_kindle_prefs`,
  migración 020 aplicada a `lecta` el mismo día), `/k/ajustes`, 4 tipografías
  auto-hospedadas en `/fonts`, caché de capítulos/recursos en R2 (`kcache/`,
  versión 2), calibración por viewport real (`lecta_k_vp`), TOC nav/NCX con
  enlaces internos reescritos, portada `/k` con «Seguir leyendo» y repaso del
  día, `/k/preview` + `/k/preview/page` (vista previa real) y panel «Tu
  Kindle» en Cuenta. Verificado en caliente: `/api/health` 200, `/k`→302
  `/kindle` sin sesión, `/k/ajustes`→login, `/k/preview`→`/kindle`,
  `/k/preview/page`→401, `/api/kindle/prefs`→401 sin sesión,
  `/fonts/literata-400-latin.woff2` 200; migración 020 aplicada solo en
  `lecta` (única pendiente), `lecta_kindle_prefs` creada con 0 filas.
  `pnpm gate` completo en verde antes del deploy (3069 pruebas, bundle
  206.06/215 kB).
- Deploy anterior: **2026-10-31** (segundo del día), versión
  `f96bc958-e699-4068-8aa0-f286a0df4317`, Lecta **v0.2.15**: el service worker
  dejaba la app vieja tras un deploy por tres causas — la navegación abortaba
  el fetch a los 3500 ms y servía el `index.html` cacheado sin avisar en redes
  lentas; el install/activate pedía `/sw-manifest.json` y el SW viejo activo lo
  interceptaba sirviendo el manifiesto del deploy anterior (la versión del
  precaché quedaba atrás para siempre); y el `cache.addAll` de ~86 archivos
  abortaba todo el install ante un solo 404. Ahora la navegación sirve el
  caché a los 3,5 s SIN cortar el fetch y avisa `LECTA_NAV_STALE` cuando la
  copia fresca llega (el cliente recarga sólo en los primeros 45 s de sesión);
  `/sw-manifest.json` y `/manifest.webmanifest` van siempre a red; el manifiesto
  se pide con `?v=<ts>` para romper el match del SW viejo; y el precaché tolera
  fallos por archivo. Incluye además los cambios locales sin commit del árbol
  (App.tsx, sync-state, account-fetch, retirada de useWordInspector/dom-pipeline).
  Verificado: `pnpm test` 3 015 en verde, typecheck+lint+build limpios, arnés
  Node sobre el `sw.js` real 10/10 en navegación y 8/8 en install/activate.
  En caliente: `/api/health` → 200, `/` → 200 con etag nuevo y `no-store`,
  `sw.js` sirviendo `LECTA_NAV_STALE`/`manifestRequest` con
  `SW_VERSION = bfdff50ab2` = `sw-manifest.json`, HTML apuntando a
  `assets/index-CB48vEmC.js`. Sin `smoke:auth`/`smoke:sync`: no toca auth ni
  el contrato de sync.
- Deploy anterior: **2026-10-31**, versión
  `a2bb2686-b7b4-4738-8316-59da56efe83f`, Lecta **v0.2.15**: tarjeta de palabra
  legible y sin bucle de renders. `--text-primary` no existía en ningún CSS, así
  que `var(--text-primary, #f5f2eb)` caía al crema del tema noche sobre
  `--surface-elevated` blanco: la ficha se veía **vacía** en papel/blanco
  (1.12:1 medido). Ahora es indirección de `--ink` (`--text-secondary` de
  `--ink-soft`) y el CTA y los chips usan `--on-accent`: 16.81:1 en papel,
  13.28:1 en noche. `setReaderContext` del compañero ignora escrituras
  idénticas (`sameReaderContext`), que era el «Maximum update depth exceeded»
  a ~24 renders/s del lector (73 errores en 3 s en dev, 1 221 en prod).
  Cerrar la ficha con un toque libera también la capa de historial
  (`onCloseSelection`): antes `overlayReleaseRef` quedaba vivo y
  `selectionchange` ignoraba las selecciones siguientes hasta recargar. La
  selección de UNA palabra sustituye la ficha abierta (el guard de
  `overlayReleaseRef` solo suspende ya la barra de pasajes). Pruebas de
  regresión en `CompanionProvider.test.ts` y `tokens.test.ts`. `docs/plan-8-fases.md`
  §16 deja la **Fase 9 propuesta** (cabecera de la ficha, zona neutral con
  umbral en `extractWordAtPoint`, resalte y anclaje, acciones de pasaje dentro de
  la ficha, un solo camino de cierre, 64 tokens fantasma), sin ejecutar. Sin
  migraciones ni secrets nuevos. Verificado en caliente: `pnpm gate` en verde
  (3 004 pruebas, 205.60/215 kB gzip), `/api/health` → 200, `/` → 200 sirviendo
  `assets/index-BtVzGWYg.js`, `0.2.15` en `assets/DiagnosticsModal-DfM64b4G.js`,
  `/api/positions` sin sesión → 401, `/k` → 200, y una prueba en Chromium
  móvil (412×915) contra producción: 0 «Maximum update depth», ficha de
  «perenne» con `color rgb(31,29,26)` sobre `rgb(255,255,255)`, 7 errores de
  consola restantes (todos `Executing inline event handler violates … 'script-src
  'self' 'wasm-unsafe-eval''`, ajenos a este cambio; antes eran 1 221 mezclados
  con el bucle). `artifacts/ux-word-card/` guarda el antes y el después. Sin
  `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-30** (primero del día), versión
  `1734aa72-ef94-4353-9dad-768c61fde554`, Lecta **v0.2.14**: Tarjeta Única de
  Palabra sin píldora intermedia (la consulta —presión larga o selección de 1 palabra más «Significado»; el toque
  solo alterna barras— abre `WordPanel` con ★ guardar en el cuaderno en 1 toque — antes el camino
  era píldora → «Ficha» → tarjeta y la píldora no tenía acción de guardado;
  guarda `overlayReleaseRef` en el `selectionchange` para que ningún menú se
  monte sobre una ficha u hoja abierta — cierra el caso de dos modales para la
  misma palabra; cada toque registra `word_consulted` como espera la
  consolidación episódica del Track 10; `ReaderSelectionBar` queda solo como
  barra de pasajes para selecciones de más de 1 palabra; CSS `.reader__word-pill*`
  retirado; ancla H4-jol del registro de auditoría actualizada a
  `Reader.tsx:4644`). Sin migraciones ni secrets nuevos. Verificado en caliente:
  `pnpm gate` en verde (3001 pruebas, 205.51/215 kB gzip), `/api/health` → 200,
  `/` → 200 sirviendo `assets/index-CJdUukn_.js`, `0.2.14` en
  `assets/DiagnosticsModal-DkuXhQHo.js`, `/api/positions` sin sesión → 401,
  `/k` → 200. Sin `smoke:auth`/`smoke:sync`: no toca auth ni endpoints de sync.
- Deploy anterior: **2026-10-29** (noveno del día), versión
  `77d3a5bd-e3e6-40ca-bb54-3f7db631daa3`, Lecta **v0.2.13**: Unificación Psicométrica
  Rasch, Contrato de Sync y Helper Global `isReviewDueWord` (migración CockroachDB **019**
  `019_positions_anchor_offset.sql` aplicada con cerrojo temporal en dev y prod;
  preservación de `anchor` y `anchor_offset = 0` en persistencia Kindle y resolución
  de página por texto antes de ratio; escala Rasch $\beta = 4.0 - \text{zipf}$ neutra en 0;
  incorporación de `'practice'` a `REVIEW_KINDS` y normalización de fuente `'preparation'`
  con peso 2 en `knowledgeArbSql`; catálogo híbrido L2 con `findEntriesForForms` en libros
  en inglés; timer multimedia al inicio de estabilización de ancla; tokenización Unicode
  original para locuciones en `findEpisodicHighlightRange`; y helper global `isReviewDueWord`
  exigiendo primera exposición para unificar contadores e insignias en App, Reader,
  ReadingActivity y Shelf). Verificado en caliente: `pnpm gate` en verde (3003 pruebas,
  205.52/215 kB gzip), `/api/health` → 200, `/` → 200 sirviendo `assets/index-DfS_cwbW.js`,
  `0.2.13` en `assets/DiagnosticsModal-RsYfDp1B.js`, `/api/positions` sin sesión → 401,
  `/k` → 200. Sin `smoke:auth`/`smoke:sync`: no toca auth ni endpoints de sync.
- Deploy anterior: **2026-10-29** (octavo del día), versión
  `4eb34332-589b-424e-8c2c-57e732b46e57`, Lecta **v0.2.12**: Auditoría Kindle & E-ink
  (límite de descompresión 10 MB contra zip bombs en `readZipEntryBytes`, sanitización
  iterativa anti-XSS en `sanitizeKindleHtml` con bloqueo de meta/base/link/template/audio/video
  y atributos `on*` pegados, paginación con suelo físico de línea `minLineFloorPerBlock`
  contra acumulación de diálogos cortos, estimación Rasch MAP con Newton-Raphson amortiguado
  e inferencia de $\beta$ desde Zipf, overlay `.inline-lookup-card` flotante con backdrop
  en `layout-paged` para preservar Zero-Scroll, botón de cierre táctil $\ge 44\text{ px}$,
  mitigación de ghosting `#einkRefreshOverlay` cada 12 páginas, gestos táctiles de swipe
  horizontal con cerrojo anti-click fantasma de 500 ms, hidratación R2 protegida en `/k`
  con $\le 1$ EPUB y $\le 15\text{ MB}$, persistencia de contexto episódico en `/vocab/add`
  y renderizado de cita episódica con orden determinista en `/practice`). Sin migraciones
  ni secrets nuevos. Verificado en caliente: `pnpm gate` en verde (2964 pruebas, 204.97/215 kB
  gzip), `/api/health` → 200, `/` → 200 sirviendo `assets/index-avTkuHqQ.js`, `0.2.12` en
  `assets/DiagnosticsModal-C2Hmlqr0.js`, `/api/positions` sin sesión → 401, `/k` → 200.
  Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-29** (séptimo del día), versión
  `a982618f-04f0-4e9e-94e6-5156394231e4`, Lecta **v0.2.11**: Recalibración del motor
  de paginación Kindle y soporte de márgenes (presupuestos sm: 1150/950, md: 900/750,
  lg: 680/540, xl: 500/390; penalización de salto de bloque de 22 caracteres y 32 en
  modo paragraphs; multiplicadores de margen sm ×1.05, md ×1.0, lg ×0.90; cookie de
  preferencia `lecta_k_margin` con max-age de 1 año; selector táctil Estrecho / Normal /
  Amplio en menú [ Modo / Aa ]; clases de contenedor `.margin-sm`, `.margin-md`,
  `.margin-lg`; max-height de `calc(100vh - 82px)` en `.epub-content` y preservación
  completa del parámetro `margin` en navegación y zonas táctiles). Sin migraciones ni
  secrets nuevos. Verificado en caliente: `pnpm gate` en verde (2950 pruebas, 204.98/215 kB
  gzip), `/api/health` → 200, `/` → 200 sirviendo `assets/index-Cr5KSmUs.js`, `0.2.11` en
  `assets/DiagnosticsModal-_44jBwjA.js`, `/api/positions` sin sesión → 401, `/k` → 200.
  Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-29** (sexto del día), versión
  `31e91433-9422-4fbd-b527-64e468853496`, Lecta **v0.2.10**: Kindle Zero-Scroll &
  Pure Paging (filtro Zipf < 4.0 en antesala con salto sin fricción, erradicación de
  `.cat-notes-box` y de consultas léxicas por página en lectura regular, presupuestos
  dinámicos sm/md/lg/xl con penalización de 45 chars por salto de bloque, layout CSS
  100vh paged, nodos inertes `<span class="w">`, pulsación sostenida de 450 ms con
  fallback por selección nativa, modo `[ 🔍 Consultar ]`, zonas táctiles laterales
  25%/75% y barra inferior compacta de una línea). Sin migraciones ni secrets nuevos.
  Verificado en caliente: `pnpm gate` en verde (2943 pruebas, 204.98/215 kB gzip),
  `/api/health` → 200, `/` → 200 sirviendo `assets/index-Big_LEgH.js`, `0.2.10` en
  `assets/DiagnosticsModal-DcrEfHD_.js`, `/api/positions` sin sesión → 401, `/k` sirviendo
  `body.layout-paged`. Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-29** (quinto del día), versión
  `459f1541-b018-43c1-867c-e3a552e4bb54`, Lecta **v0.2.8** (redeploy del mismo
  árbol, pedido expresamente; assets idénticos: `assets/index-mHYOojkW.js` con
  sha256 `f156971ab508872c4a33d81af4f7f07293d2fafdb97974de66217ffd5d4c00ad`
  local y servido, `0.2.8` en `assets/DiagnosticsModal-CXdvC3uH.js`,
  `/api/health` → 200, `/api/positions` sin sesión → 401). Sigue el arreglo
  del cierre con «atrás» del navegador.
- Deploy anterior: **2026-10-29** (cuarto del día), versión
  `a6671c49-f2c2-4f96-864a-051b3e7ab743`, Lecta **v0.2.8**: el cierre con
  «atrás» del navegador guarda la posición real (ver «Posición del lector»:
  `closeReader` en el callback del historial, `saveLatest()`, `closedRef`,
  limpieza del hook sólo por `bookHash` y `history.scrollRestoration` manual).
  Sin migraciones ni secrets. Verificado en caliente: `pnpm gate` en verde
  (2919 pruebas, 204.88/215 kB gzip), `/api/health` → 200, `/` → 200 sirviendo
  `assets/index-mHYOojkW.js`, `0.2.8` en `assets/DiagnosticsModal-CXdvC3uH.js`,
  `/api/positions` sin sesión → 401 y una prueba en Chromium contra producción:
  leer a 229 px dentro de P05, salir con `goBack()` y reabrir desde la
  estantería → la fila conserva `anchor: "P05"`, `anchorOffset 0.5511`,
  `scrollTop 1174` y la deriva es **0 px**. Sin `smoke:auth`/`smoke:sync`: no
  toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-29** (tercero del día), versión
  `9f23f970-02f8-4277-8bf1-149e50c6121c`, Lecta **v0.2.7**: la posición real del
  lector (ver «Posición del lector»: `anchorOffset` + `keepAnchorStable`) y el
  service worker que ya no recarga la primera visita. Sin migraciones ni secrets
  nuevos. Verificado en caliente: `pnpm gate` en verde (2913 pruebas,
  204.82/215 kB gzip), `/api/health` → 200, `/` → 200 sirviendo
  `assets/index-B69sEL3k.js` (sha256 local idéntico al servido), `0.2.7` en
  `assets/DiagnosticsModal-C0shL8RD.js`, `/api/positions` sin sesión → 401,
  `POST /api/client-errors` → 204 con `origin`/`referer`/`user-agent` de
  navegador (fila borrada después, `name = 'deploy-check'`), `sw-manifest.json`
  lista el `index-` nuevo y una prueba en Chromium contra producción reabrió el
  libro con deriva **0 px** (`anchorOffset` 0.5511 → mismo párrafo, mismos 229 px
  dentro). Sin `smoke:auth`/`smoke:sync`: no toca auth ni el contrato de sync.
- Deploy anterior: **2026-10-29** (segundo del día), versión
  `1d2227f1-e37f-4d6d-8706-095d2e16dc32`, Lecta **v0.2.6**: sourcemaps de
  producción (`sourcemap: "hidden"` + `sourcemapVault()`, ver «Verificación»);
  los mapas se guardan en `artifacts/sourcemaps/` y no viajan al worker (92
  assets leídos, ningún `.map`, ningún asset nuevo — el bundle sigue en
  `assets/index-CMW2Mu5g.js`). Sin migraciones ni secrets nuevos. Verificado en
  caliente: `/api/health` → 200, `/` → 200, `POST /api/client-errors` → 204
  (ojo: con `curl` pelado Cloudflare responde **403**; hay que mandar
  `origin`/`referer`/`user-agent` de navegador) y la fila resultante en `lecta`
  se desminificó con `pnpm symbols --db` a `src/client/lib/history.ts:19:6
  (stack)`. Fila de verificación borrada después (`code = 'deploy-smoke'`).
- Deploy anterior: **2026-10-29**, versión
  `dcf599cd-5635-45bc-b8a9-88512c250a1c`, Lecta **v0.2.6**: observabilidad de
  errores (tabla `lecta_error_signatures`, `GET /api/error-reports`, bloque
  «Salud de la aplicación (servidor)» en Diagnóstico y digest por Resend desde
  el cron de las 05:00), más migraciones **017** y **018** aplicadas en `lecta`
  antes del worker. Secret nuevo `LECTA_OWNER_EMAIL` (`wrangler secret put`).
  Verificado en caliente: `pnpm gate` en verde (2892 pruebas, 204.17/215 kB
  gzip), `/api/health` → 200, `/` → 200 sirviendo `assets/index-CMW2Mu5g.js`,
  `Salud de la aplicación` en `assets/DiagnosticsModal-D7_pysK_.js`, `POST
  /api/client-errors` → 204 y la fila aparece con `sample_frames` y `version`,
  `GET /api/error-reports` sin sesión → 404. Fila de verificación borrada
  después (`code = 'deploy-check'`). Sin `smoke:auth`/`smoke:sync`: no toca auth
  ni el contrato de sync.
- Deploy anterior: **2026-10-28** (segundo del día), versión
  `6e984244-6664-4d5c-9623-178c97f530c1`, Lecta **v0.2.3**: notificaciones
  locales de hábito (`periodicsync`/`notificationclick` en `public/sw.js` y
  `localNotificationScheduler`), overlay «Reanudar sesión de lectura»
  (`ResumeSessionOverlay` con recuento del pasaje), récord mensual en el
  recorrido, `tap-intent-guard`, `tts-landing` y modo compacto de
  `/api/ai/explain-in-passage` (clave de caché lemma+pasaje normalizado y
  `dictionary`/`contextualNuance` en la respuesta). Sin migraciones.
  Verificado en caliente: `pnpm gate` en verde (2795 pruebas, 201.27/215 kB
  gzip), `/api/health` → 200, `/` → 200 sirviendo
  `assets/index-BULye57G.js`, `/api/positions` sin sesión → 401, `0.2.3` en
  `assets/DiagnosticsModal-BGE1LbgF.js`, `Reanudar sesión de lectura` en
  `assets/index-BULye57G.js` y `periodicsync`/`notificationclick`/
  `lecta-habit-reminder` en `sw.js`. Sin `smoke:auth`/`smoke:sync`: no toca
  auth ni el contrato de sync.
- Deploy anterior: **2026-10-28**, versión
  `f602a71f-fc61-44f4-b6c9-93a3ee1290a1`, Lecta **v0.2.2**: el Cuaderno enseña
  antes de examinar (ver «Regla del Cuaderno»). Incluye la migración **016**
  aplicada en `lecta` antes del worker (desbloquear `lecta_user_words` → `ALTER`
  → volver a bloquear; 0,8 s y 1,3 s, sin jobs en cola). Verificado en caliente:
  `pnpm gate` en verde (2720 pruebas, 180.11/215 kB gzip), `/api/health` → 200,
  `/` → 200 sirviendo `assets/index-BUAHLtMJ.js`, `/api/positions` sin sesión →
  401, `0.2.2` en `assets/DiagnosticsModal-UfzSsviw.js`, y las frases nuevas
  (`Seguir leyendo`, `Pasar por ahora`, `Los modos libres usan palabras que ya
  viste`) en `assets/Vocabulary-U4tEJWaQ.js`. `smoke:sync` contra producción
  pasó completo; además se probó `/api/vocab` a mano: PUT con `presentedAt` →
  200, PUT sin el campo no borra el sello y el pull lo devuelve como número.
  Cuentas temporales creadas: `sync-smoke-1793158594248@example.com` y
  `vocab-sonda-1793158618958@example.com` (esta segunda solo con una palabra
  tombada).
- La versión visible sale de `src/shared/app-version.ts` (`APP_VERSION`) y la usan
  `DiagnosticsModal.tsx` (UI y reporte copiado) y su prueba: al subir de versión
  hay que tocar ese archivo, `package.json` y `mcp/package.json` (más el
  `user-agent` `lecta-mcp/<versión>` de `mcp/src/api.ts`).
- **Hyperdrive: dos bindings.** `lecta-db` (id `0b4288d9…`) tiene el cache
  **desactivado** (auth, sesiones, permisos, lecturas post-escritura); `lecta-db-cached`
  (id `7d2a49ff…`) tiene el cache **activado** (max_age 60s) para lecturas
  stale-tolerantes del catálogo compartido (`/api/lexicon/*`). El código elige
  el binding vía `getConnectionString(env, cached)` / `withClient(env, run, cached)`:
  por defecto (uncached) para auth y sync de usuario; `cached=true` solo en las
  rutas del catálogo. No rutear auth ni sync de usuario por el binding cached.
- Workers Logs activo (`observability.logs.enabled` en `wrangler.jsonc`): los
  eventos estructurados (`client_error` y compañía) se consultan en el dashboard
  con retención de días, no como histórico.
- **Embudo de la landing** (`src/worker/landing-events.ts`, migración **028**
  `lecta_landing_daily`, una fila por día/evento/fuente con `hits`):
  `POST /api/landing-events` sin sesión, allowlist de eventos, siempre 204 y
  tolera la tabla ausente. `signup` solo lo escribe el worker en
  `PUT /api/account/starter-coat` cuando el pelaje se escribe por primera vez
  y el cliente manda `src` (guardado de `?src=` en `lecta:src`). Retención 90
  días en el cron. Lectura: `pnpm landing:stats [--days 14] [--json]`.
  028 aplicada en `lecta_dev` y en `lecta` (2026-11-15; en prod tras el deploy
  `60d3aad5`, sin jobs en cola; un `POST` real escribió su fila y se borró).
- **Retención por cohorte**: `pnpm retention:stats [--weeks 12] [--json]`
  (`scripts/retention-stats.mjs`, solo lectura, nunca imprime correos). Cohortes por semana
  de alta con activadas, D1, S1 (días 1–7) y D8–30, más activas en 7/30 días por plan.
  Actividad = posición, palabra (`updated_at > 0`: la de la demo llega en 0), repaso,
  intervalo o anotación; `lecta_user_activity` sola se queda corta. Excluye `@smoke.test`,
  `@example.com` y `smoke%`. Una cohorte demasiado joven para un hito sale «—». El plan es el
  de la fila: una cuenta en prueba inversa cuenta como `free`.
- `POST /api/client-errors` recibe errores del navegador **sin sesión**:
  allowlist `name`/`code`/`route`/`version`, `frames` (máx. 3, limpiados a
  `archivo.js:línea:columna`) y, opcional, `message`; tope de 30/min y 300/hora
  por IP **por isolate** (es un freno a los logs, no seguridad) y rechazo
  silencioso con 204. La ruta se sanea (`/k/ABCD` → `/k/*`) y se normaliza a
  `:id` antes de calcular la huella. Interruptores en Diagnóstico:
  `shareClientErrors` e `includeErrorMessage` (este último apagado por defecto).
- **Observabilidad de errores** (`docs/observabilidad-errores.md`): el reporte
  aceptado suma a `lecta_error_signatures` (una fila por `(bucket_day, signature)`,
  `hits` por UPSERT) dentro de `waitUntil`, y sus errores se tragan — el 204 nunca
  depende de la base. `signature` = SHA-256 truncado de
  `name|code|ruta_normalizada|frame0` (`fingerprint` en
  `src/worker/error-signatures.ts`). La fila guarda `sample_frames` (3 frames),
  `last_message` (solo con el flag) y `version`. `GET /api/error-reports?days=N`
  (máx. 30 días, 100 filas) responde **404** si falta `LECTA_OWNER_EMAIL` o la
  sesión no es la del dueño; lo pinta «Salud de la aplicación (servidor)» en
  Diagnóstico. El cron de las 05:00 purga lo anterior a 30 días y manda el digest
  por Resend cuando una firma cruza `ERROR_DIGEST_MIN_HITS = 5`.
- Secrets en el worker: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `DEEPSEEK_API_KEY`,
  `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `AI_GATEWAY_KEY`, `AI_GATEWAY_URL`,
  `LECTA_OWNER_EMAIL` (opcional: abre el agregado de errores y recibe el digest),
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY_ID`,
  `STRIPE_PRICE_YEARLY_ID` (cobro de Lecta+), `TURNSTILE_SECRET_KEY` (opcional: enciende
  el captcha del registro y el enlace mágico; fuera de `secrets.required` a propósito).
  `secrets.required` en `wrangler.jsonc` controla cuáles llegan al `env` en dev
  — si una var no está ahí, el worker no la ve (bug ya corregido con Resend).
- AI Gateway `lecta` (`gateway.ai.cloudflare.com/v1/<account>/lecta/deepseek`):
  sin auth propia (cada request lleva `DEEPSEEK_API_KEY`), `byok_only` para no
  tocar facturación unificada, cache apagado y rate limit solo como tope de
  emergencia. El `cfut_` de `AI_GATEWAY_KEY` quedó huérfano de un gateway que no
  existe y hoy es decorativo — si se activa `authentication` en el gateway hay
  que generar un token nuevo desde el dashboard. `AI_GATEWAY_URL` vacío cae a
  `api.deepseek.com` directo.
- `RESEND_FROM_EMAIL` = `Lecta <hola@lectal.app>` (2026-11-19; `lectal.app`
  verificado en Resend, rebote por `rsend.lectal.app`, DMARC `p=none`). El
  dominio no recibe correo (sin MX en la raíz). El fallback del código sigue
  siendo `onboarding@resend.dev`, que solo entrega al dueño de la cuenta.
- `BETTER_AUTH_URL` no se fija en prod: el código cae al origen de la petición.

## Planes Gratis / Lecta+ (Stripe)

Diseño: `docs/designs/2026-11-12-planes-y-landing.md`.

- **Plan por cuenta**: tabla `lecta_user_plan` (migración 027). Sin fila =
  `free`; cuentas anteriores a 2026-11-13T00:00Z = `founder_lifetime`.
  `lecta_plus` vence en `plan_expires_at` + 3 días de gracia. La 027 está
  aplicada en `lecta_dev` (2026-11-12) y en `lecta` (2026-11-14 03:2x UTC,
  tras el corte y después del deploy `07d1e741`): 34 filas `founder_lifetime`
  = las 34 cuentas anteriores al corte; las 2 posteriores quedan `free` (sin
  fila). Tablas nuevas de CockroachDB nacen con `schema_locked=true` y el
  `CREATE INDEX` de la misma migración choca con el cerrojo: en ambas bases
  hubo que desbloquear `user_books`, correr `db:migrate`, desbloquear
  `lecta_user_plan` al primer fallo, re-correr (idempotente) y volver a
  bloquear `user_books`, `lecta_user_plan` y `lecta_stripe_events`.
- **Worker**: `plan-store.ts` (lectura/escritura; `loadUserPlan` es la única
  puerta), `plan-middleware.ts` (`requireLectaPlus` por ruta, nunca con
  `app.use`; `requireKindlePlan` en `/k/*` y `/kindle/priming/action`),
  `billing.ts` (`/api/billing/{checkout,portal,webhook}`) y `stripe.ts`
  (API REST sin SDK, `Stripe-Version: 2025-03-31.basil`; cancelación al
  borrar la cuenta en `beforeDelete`).
- **Rutas con gating** (402 `{ code: "LECTA_PLUS_REQUIRED" }`): las 9 de IA en
  contexto, `/api/lexicon/items(/answer)`, binarios propios (`PUT/POST
  /api/books(/:hash)`, `GET /api/books/:hash`, `PUT/GET
  /api/user/books/:bookId/file`), `/api/kindle/prefs` y vincular Kindle.
  Libres: `enrich*`, listas, catálogo y `PUT /api/user/books/:bookId/meta`.
- **Monetización Lecta+ (2026-11-25, `docs/designs/2026-11-25-monetizacion-lecta-plus.md`, fases A–D)**: la cortesía de IA free (3/día) se reinicia a **medianoche de CDMX** (UTC−6 fijo, `courtesyBucketHour`), no a las 00:00 UTC. Plus tiene tope diario invisible (`PLAN_LIMITS`: 300 Plus, 150 prueba; scope `ai-daily`, `ai-daily.ts`; 429 sin hablar de planes). Embudo en servidor: eventos `app:*` por `/api/landing-events` (lista cerrada `PLAN_FEATURES` en `shared/plan.ts`; `checkout-start`/`checkout-complete` solo los escribe el worker, y `complete` solo en `checkout.session.completed`); `retention:stats` separa `trial`/`free`/`plus_paid`/`founder_lifetime`. Fin de prueba: aviso a 3/2/1 días (`TrialWarningNote`, `trial-notice.ts`) y `TrialEndSheet` (lazy, `/api/account/trial-summary`, `trialEndedAt` en `/api/account/state`). Alta rechaza dominios desechables (400 `DISPOSABLE_EMAIL`, `email-normalize.ts`). Migración **034** (`lecta_user_plan.stripe_event_created`, aplicada en `lecta_dev` y en `lecta` el 2026-11-25 con autorización de Luis): `upsertPlanFromStripe` ignora eventos de Stripe más viejos que el aplicado (con savepoint: sin la columna escribe como antes). Pendiente: «segunda alta sin prueba» (necesita columna), fases E–F del plan.
- **F16 plan de estudio (2026-11-25)**: `GET /api/study-plan` (`src/worker/study-plan.ts`, `requireLectaPlus` por ruta, sin IA ni migración) lee vencidas de `lecta_user_words`, actividad y última posición (tolera tablas ausentes) y delega el cálculo puro a `src/shared/study-plan.ts` (tope 25 repasos/día, el resto se arrastra; sin hábito de ≥3 sesiones `habit: "default"`; siguiente capítulo = `sectionIndex + 1` de la última posición, sin cobertura). Cliente: `StudyPlanCard` (chunk lazy en «Tu recorrido»); en free 402 → titular + `PlanNote feature="study-plan"`. Pendiente: programar la notificación local con `calculateHabitWindow(habitSamples)`.
- **F17 predicción de fluidez (2026-11-25)**: `GET /api/fluency-forecast?lang=` (`src/worker/fluency-forecast.ts`, `requireLectaPlus` por ruta, `no-store`, sin IA ni migración; tolera tabla ausente) toma de `lecta_user_words` las palabras con estabilidad FSRS ≥ 21 días (corte «asentada» de `fsrsStage`; antes `reps > 0`, que contaba un repaso fallado; fecha = `saved_at`) y delega a `src/shared/fluency-forecast.ts`: cobertura por lemas con una curva aproximada (95 % ≈ 4 500 lemas; es un modelo, no una medición del libro), ritmo = media de cubetas semanales de las últimas 8 semanas, intervalo con la mitad alta/baja de las semanas. Sin ≥30 palabras, ≥8 en 4 semanas y 2 semanas activas → `no-data` (nunca una fecha); más de 5 años → `far`, `null` = «más de 5 años». Cliente: `FluencyForecastCard` (lazy, dentro de cada tarjeta de idioma de «Tu recorrido»); en free 402 → `PlanNote feature="fluency"` y el nivel actual sigue como antes. Prerrequisito H8 cubierto por `useReviewSession.test.ts` (fallo + rescate = Again).
- **F15 coach semanal (2026-11-25)**: `GET /api/coach/weekly` (`src/worker/coach.ts`, `requireLectaPlus` por ruta, sin migración) pide a la IA (`COACH_PROMPT_VERSION`, `ai.ts`) un párrafo con cifras agregadas de 7 días (días leídos, minutos, palabras nuevas, repasos, vencidas, título del libro actual; nunca texto de libros). Caché R2 `coach/v1/<userId>/<semana ISO>.json`; 1 generación por usuario y semana en `lecta_ai_quota` scope `coach` (bucket `AAAASS`, tolera tabla ausente) más `guardDailyAi`; IA caída o inválida → texto determinista sin guardar y cuota devuelta; cuota gastada sin caché → 429. El prefijo `coach/v1/<userId>/` se purga en `beforeDelete` y en el reinicio de cuenta. El cron del digest añade «Tu coach» solo desde caché (`readCachedCoach`), nunca genera. Cliente: `CoachCard` (lazy en «Tu recorrido»); free 402 → `PlanNote feature="coach"`.
- **Fase G (2026-11-25, correcciones tras revisión de A–E)**: el coach del digest lee la semana anterior y su cuota semanal usa `weekBucket` = hora epoch del lunes (la limpieza de 30 días ya no la borra); el tope diario de IA tiene mensaje propio («Vuelve mañana») y `consumeRateUnitsAt` devuelve el `bucketHour` para el reintegro; eventos `app:*` solo aceptan `source` de `PLAN_SOURCES` (si no, `unknown`) y `app:paywall:<feature>` dice de qué nota viene. Alta rechaza con 400 `ACCOUNT_EXISTS` un correo cuyo alias normalizado ya tiene cuenta (`aliasAccountExists`, recorre la tabla `user`; sin migración) y corta desechables antes de enviar el enlace mágico. Checkout manda `subscription_data[trial_end]` si faltan >48 h de prueba (pagar antes no pierde días); los eventos `subscription.*` hacen GET de la suscripción; `upsertPlanFromStripe` devuelve boolean y `checkout-complete` no cuenta eventos descartados. `trialEndedAt` solo para cuentas sin suscripción/cliente de Stripe y dentro de 30 días. Cliente: `TrialWarningNote` se arma con el primer `sectionIndex` en `ready` y se suprime con otros avisos; `TrialEndSheet` con dos botones (anual/mensual), foco en el título y claves de `localStorage` por userId; «Tu recorrido» en free muestra una sola nota agrupada.
- **F19 + línea de prueba (2026-11-25)**: migración **035** `lecta_plan_events` (user_id, day, event, hits; FK CASCADE) aplicada en `lecta_dev` y aplicada también en `lecta` el 2026-11-25 con autorización de Luis (cola de esquema vacía, tabla nueva ya con `schema_locked=true`, registrada; sin la tabla el worker tolera 42P01 y solo cuenta lo anónimo). Eventos `app:*` con cookie de sesión escriben también por cuenta (`recordPlanEvent`, `ops.ts`), retención 180 días en el cron, `retention:stats` suma cohortes de fin de prueba/muro/checkout y `LegalNotice` lo declara. `TrialStatusLine` (lazy, estantería) dice «Estás probando Lecta+ hasta el {fecha}» en prueba activa a más de 3 días (a ≤3 días lo cubre `TrialWarningNote`).
- **Cortesía de IA (2026-11-24: 3 al día UTC; antes 5 al mes)**: en `free`, `explain-in-passage`,
  `page-recap` y `translate` dan **3 usos al día UTC** (`FREE_AI_COURTESY_LIMIT`,
  `courtesyBucketHour` = inicio del día, `free-courtesy.ts`, contador en `lecta_ai_quota` scope
  `free-courtesy`; **sin migración**). Se descuenta en el handler solo tras fallar la caché y se
  devuelve si la IA falla; agotada o sin tabla → 402 `LECTA_PLUS_REQUIRED`
  (fail-closed). `/api/account/state` suma `freeAiRemaining` (null = sin tope) y
  `trialEndsAt`. `success_url` `/?carne=gracias`, `cancel_url` `/?carne=cancelado`.
- **Prueba inversa (2026-11-24, `docs/designs/2026-11-24-prueba-inversa-y-cortesia-diaria.md`)**:
  sin migración. `getUserPlan` une `"user"` con `lecta_user_plan` en una consulta; si el plan
  efectivo de la fila es `free` y `now < max(createdAt, REVERSE_TRIAL_START = 2026-11-25Z) + 14
  días` (`reverseTrialEndsAt`, `src/shared/plan.ts`), devuelve `lecta_plus` con `trialEndsAt`. Sin
  gracia. El checkout ya no manda `trial_period_days` y no responde 409 durante la prueba;
  `cancelBillingForDeletion` trata `trialEndsAt` como fila free (suscripción vencida no se cancela).
  Cliente: `planFromAccountState` baja a `free` una prueba vencida (caché sin red),
  `pollPlanUntilPlus` no se detiene en la prueba y el Carné muestra «Prueba de Lecta+ · quedan N
  días» con el botón de pago. Los EPUB subidos a R2 durante la prueba se quedan (402 al terminar).
  `loadUserPlan` descarta un acierto de caché cuya prueba ya venció (no espera los 30 s). El reintegro
  de cortesía usa el mismo instante que el consumo (`guardAiCourtesy`, `ai-routes.ts`), así que no
  cruza la medianoche UTC. `/api/ai/enrich` sigue libre pero no persiste
  en el catálogo si trae `context`. `loadUserPlan` cachea 30 s **solo planes
  positivos** (invalida en `beforeDelete`, `setStarterCoat`, webhook). Modos
  locales del Cuaderno (cloze/scramble/syntax/match) y premios del gato
  (no-pelaje) libres en free; sin pista IA en free. Caché L2 en R2 de IA
  **pospuesta** (riesgo de envenenamiento y derechos). Pendiente: campo del
  worker para distinguir «prueba activa» de suscriptor.
- **Pruebas del worker**: mockean `loadUserPlan` de `./plan-store`
  (fundador por defecto); con `getSession` en `Once`, el middleware se lo
  come: usar `mockResolvedValue`.
- **Rollout de Stripe**: antes del deploy, `wrangler secret put` de
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY_ID` y
  `STRIPE_PRICE_YEARLY_ID` (están en `secrets.required`) y las mismas
  entradas en `.dev.vars`. El endpoint del webhook se crea en Stripe con
  `api_version=2025-03-31.basil`; pruebas locales con
  `stripe listen --latest --forward-to localhost:<port>/api/billing/webhook`.

## Probar con un clásico (sin cuenta)

- Única excepción a la cuenta obligatoria: `/?probar=<id>` (allowlist en
  `src/client/lib/trial.ts`: `marianela`, `lazarillo`, `nino-bola`,
  `alice-wonderland`, `christmas-carol`, `call-of-the-wild`) abre ese
  clásico en el lector sin sesión. `App.tsx` lleva `trial`
  (`loading` → `reading` → `ended`): mientras no sea `ended` no se muestra
  `Welcome` ni la estantería (solo «Abriendo…» y el lector). El libro se
  importa con `getCatalogBook` **después** de `sessionDbReady` (la base ya es
  la que dictó la sesión, no la optimista de `lastUserId`), así que cae en
  la base anónima `lecta`. Al cerrar el libro (flecha, «atrás») `trial` pasa
  a `ended` y `Welcome` muestra «Crea tu cuenta gratis para seguir leyendo
  «…»». Lo guardado pasa a la cuenta por `migrateAnonymousToUser` al
  registrarse en el mismo navegador. Con sesión, `?probar=` solo añade el
  libro a la estantería.
- Sin sesión la ficha usa el diccionario local y la IA muestra «Inicia
  sesión…» (`canExplain`). Botones en la landing: `data-cta-try`, eventos
  `cta:try-es` / `cta:try-en`.

## Cuentas y correo

- Magic link (10 min), correo+contraseña, "olvidé contraseña" y borrado de
  cuenta con verificación por correo. El enlace de borrado **exige la misma
  sesión** que lo pidió (Better Auth valida token contra sesión activa).
- `beforeDelete` purga paginando `books/<userId>/` y `user-books/<userId>/`
  de R2 y borra `user_books` y `kindle_link_codes` (también los códigos
  expirados). `lecta_user_words`, `lecta_rate_log` y `lecta_ai_quota` caen por
  `ON DELETE CASCADE`.
- IndexedDB separado por cuenta (`lecta` anónimo, `lecta:u:<id>` por usuario);
  al entrar sesión migra lo anónimo a la cuenta.
- **Cuentas de prueba en prod**: `pnpm smoke:auth` sin `SMOKE_AUTH_A/B_*` crea parejas
  `a-<ts>@smoke.test` / `b-<ts>@smoke.test` sin verificar. El 2026-11-24 se borraron de `lecta`
  las 47 sin verificar con `@smoke.test` o `@example.com` (con autorización de Luis): todas las
  tablas con `user_id`/`userId` en una transacción, luego `"user"`, y en R2 el único EPUB y su
  portada (`books/OEd5gD…`, `covers/OEd5gD…`). Quedan 2 sin verificar a propósito: un
  fundador real (id `JCkHNe…`) y la cuenta de respaldo de Luis (id `RwVOX7…`). Al contar usuarios
  reales, excluir `@smoke.test`, además de `@example.com` y `smoke%`.

## Datos

- Bases separadas: **prod usa `lecta`** (vía Hyperdrive) y **dev usa `lecta_dev`**.
  `.env` apunta `DATABASE_URL` a `lecta_dev` y define
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — sin esa var, el
  binding de Hyperdrive en dev túnelaba a la base de producción.
  `pnpm dev` debe reiniciarse tras cambiar `.env` (las vars se leen al arrancar).
- `lecta_dev` arrancó con esquema + auth + seed, sin usuarios: en dev hay que
  registrarse de nuevo (el correo es el mismo dominio, es solo otra base).
- `lecta` (prod) tiene aplicadas **001–015** (015 aplicada el 2026-10-24 y
  014 el 2026-10-23). Los índices de sync existen todos, pero dos se crearon con
  las columnas estrictamente necesarias y no como los escribe la migración: ver
  la nota de PK completa arriba. Las seis tablas de sync vuelven a estar con
  `schema_locked=true`.
- **017_book_covers.sql y 018_error_signatures.sql** aplicadas en `lecta_dev` y
  en `lecta` el 2026-10-29 (ambas bases en 18 migraciones). Las dos pedían
  `user_books` sin bloquear: se desbloqueó, se migró con
  `pnpm db:migrate --remote` y se volvió a bloquear en el mismo minuto, sin jobs
  en cola. En prod la tabla `lecta_error_signatures` nace vacía; con ella
  ausente el worker igual responde 204 (el error de escritura se traga), así que
  migración y deploy pueden ir en cualquier orden.
- **014_ai_quota.sql** aplicada en `lecta_dev` y `lecta` (2026-10-23, 14
  migraciones en cada una): `lecta_ai_quota` es la tabla del UPSERT atómico de
  cuota de IA (PK `user_id, scope, bucket_hour`, FK a `user` con CASCADE). El
  worker desplegado el 2026-10-24 ya la usa.
- **015_server_synced_at.sql** aplicada en `lecta` (2026-10-24, tabla por tabla)
  y en `lecta_dev` (2026-10-24, 15 migraciones en cada una): añade `synced_at
  BIGINT` con reloj de servidor a las seis tablas de sync y los índices
  `(user_id, synced_at)`. Es el cursor del pull incremental, así que **migración
  y deploy van juntos**: con 015 aplicada pero worker viejo, el pull por
  `updated_at` sigue funcionando; al revés, el pull fallaría.
  - `pnpm db:migrate` **se queda corto con 015**: cada DDL dispara un job
    `SCHEMA CHANGE GC` y CockroachDB serializa los cambios de esquema, así que
    el `statement_timeout` de 120 s tumba la migración a mitad. Aplícala
    sentencia por sentencia (desbloquear las seis tablas → 6 `ALTER` → 6
    `CREATE INDEX` → registrar en `lecta_schema_migrations` → volver a
    bloquear). Cada `ALTER ... ADD COLUMN` tardó entre 0 y 200 s.
  - Ojo al verificar: `SHOW COLUMNS` puede no ver la columna recién añadida
    mientras el job de esquema no finaliza; `SHOW JOBS` manda.
- `defaultdb` pertenece a otro proyecto (POS): no tocar sus tablas.
- EPUBs de prueba con copyright están en `.gitignore` (`/src/*.epub`,
  `/fixtures/*.epub` salvo `minimal.epub`).
- Acepciones del catálogo: `lexicon_senses.source` distingue
  `wiktionary` (carga masiva del Wikcionario en español vía kaikki.org
  con `node --env-file=.env scripts/lexicon-wiktionary.mjs`, lee
  `data/lexicon/es-wiktionary.jsonl.gz` — ver docs/licencias-lexico.md),
  `ai` (enriquecimiento DeepSeek) y NULL (semilla/carga original).
- **El catálogo léxico vive solo en `lecta_dev`** y es compartido: el
  worker lo consulta por nombre calificado (`CATALOG = "lecta_dev."`
  en src/worker/lexicon.ts) desde la misma conexión del cluster —
  incluye `lexicon_entries/forms/senses/sources/items`. No duplicar
  estas tablas en `lecta` (cuesta RUs y diverge). Las copias dormidas
  (`lexicon_*` y `gutenberg_books`, ~1,05 M filas) se borraron de `lecta`
  el 2026-11-21 con `scripts/drop-dormant-prod-catalog.mjs`; desde
  entonces `gutenberg-index.mjs --remote` y los `sync-*-prod.mjs` ya no
  tienen tabla destino (el índice se carga en `lecta_dev`). Ojo: las pruebas
  destructivas sobre esas tablas en dev pegan a prod.
- `lecta_user_words.sense_entry_id` guarda ids del catálogo de
  `lecta_dev`; filas viejas en prod pueden tener ids del catálogo
  local viejo (ya no referenciables) — el backfill los ignora y cae a
  la primera acepción disponible.
- Palabras del Cuaderno sin `meaning`: `backfillWordMeanings`
  (src/client/lib/word-meanings.ts) las completa desde el catálogo al
  abrir Vocabulary — el enriquecimiento escribe en el catálogo, no en
  la palabra guardada, así que este paso es el que las actualiza.

## Reglas Zero-Friction y Kitten TTS (Sincronizado con .agents/rules)

1. **Inteligencia Invisible (1-Toque)**: Ninguna función psicométrica (Theta, FSRS, análisis sintáctico) debe mostrar jerga técnica ni bloquear la lectura con modales previos.
2. **Lectura en 0 Segundos**: Tocar un libro en `Shelf.tsx` abre directamente `Reader.tsx`. Prohibido interceptar con `Calibration.tsx`, `BookStart.tsx` o `SectionPreview.tsx` a pantalla completa.
3. **Un Solo Dock Inferior**: En `Reader.tsx` jamás deben coexistir dos barras flotantes inferiores. El Dock único muta suavemente entre Modo Lectura y Modo Audio/TTS.
4. **Kitten TTS Opcional y 100% Funcional**:
   - Por defecto, el TTS usa voces naturales inmediatas (`ttsSpeech.ts`, 0 MB).
   - `kittenTtsEngine.ts` y `kitten-tts.worker.ts` SE MANTIENEN como opción descargable ("Voz Neural HD Offline") almacenada en IndexedDB/CacheStorage tras consentimiento del usuario.
   - Prohibido incluir archivos `.onnx` pesados en el bundle principal del Worker de Cloudflare (< 25 MiB).
   - Implementar pre-síntesis (lookahead buffer de la oración N+1) en `kitten-tts.worker.ts` para eliminar silencios entre frases.
5. **Verificación Continua**: Después de cada cambio en componentes o librerías, ejecuta `pnpm test` (`bun test`) y verifica que no existan regresiones de tipos con TypeScript.
6. **Identidad Visible Limpia**: Nunca renderizar hashes, IDs o nombres de archivo técnicos como texto visible en cliente ni en Kindle; pasar siempre por `bookDisplayName` (en cliente) o fallbacks limpios en servidor (`isHashLikeIdentifier` / `humanizeFilename`).
7. **Kindle Zero-Scroll & Pure Paging**:
   - En modo paginado (`layout=paged`, por defecto), 1 página renderizada equivale exactamente a 1 pantalla física del Kindle (≤ 650 px) sin desplazamiento vertical (`scrollHeight <= clientHeight`).
   - Prohibido el scroll vertical en modo paginado en `/k/read`.
   - Prohibida la inyección de notas léxicas al pie de cada página (`.cat-notes-box`); el análisis léxico ocurre exclusivamente en la antesala al inicio del capítulo con filtro estricto Zipf < 4.0.
   - Prohibido envolver palabras en etiquetas `<a>` en el cuerpo del capítulo en `/k/read`; se representan como `<span class="w" data-w="...">` inertes, con interacción léxica vía pulsación larga (450 ms), selección nativa o interruptor `[ 🔍 Consultar ]`, delegando toques simples en zonas táctiles laterales (25% retroceso / 75% avance).
   - La estantería y «Seguir leyendo» nunca fijan `page=` al reanudar: el lector restaura por `anchor`/`ratio` guardados.
   - Ninguna lectura GET inserta una fila de actividad con duración fabricada: solo eventos puntuales veraces (`started_at = ended_at`); la bitácora es append-only por `id`.
   - Sin emoji ni pictogramas en las vistas e-ink (el navegador experimental los dibuja mal o en cajas): texto plano, con el vocabulario de Lecta.
   - Los recursos de léxico y datos no se leen con `node:fs` ni módulos Node en rutas del worker (rompen el bundle de Cloudflare): la frecuencia Zipf vive en `lecta_lexicon` y se consulta por SQL.
   - Las preferencias de lectura del Kindle tienen una única fuente de verdad: `src/shared/kindle-prefs.ts` (valores, normalización y etiquetas). `/k/ajustes`, la API y el panel del celular deben consumirla, nunca duplicar listas.
   - La vista previa del Kindle en el celular (`KindleAppearancePanel`) es una maqueta local instantánea que solo consume `src/shared/kindle-prefs.ts` (valores, etiquetas y mapas: prohibido duplicarlos) y ofrece «Ver con mi libro», que abre el render real del servidor (`/k/preview` + `/k/preview/page`) con los ajustes actuales aún sin guardar.
   - Los cambios en sanitize, paginación o estructura del artefacto cacheado exigen subir `KINDLE_CHAPTER_CACHE_V` (las entradas viejas caducan solas por versión; no hay purga manual).

## Auditoría de la estrategia de aprendizaje

- `node scripts/audit-investigacion.mjs [--online]` audita
  `docs/estrategia-aprendizaje-2026-10-24.md` contra el código real y escribe
  `docs/auditoria/reporte.*`. Corre también en `pnpm test`.
- Cada afirmación de `docs/auditoria/claims.json` puede llevar `auditVerdict`
  (`SOSTENIDA` / `MATIZADA` / `REFUTADA`). Si una refutada deja de fallar, el
  arnés la marca `VERDICT_STALE` y el reporte falla: hay que revisar el
  veredicto, no silenciarlo.
- La comprobación `reachable` exige que la función citada se use en producción
  fuera de su archivo (no cuentan pruebas, comentarios ni reexportaciones). Toda
  afirmación que cite una función debe llevar una.
- θ vive en una sola escala (`betaFromZipf` = 4 − zipf, neutra en 0) y en una
  sola llave (`lecta:user_language_profile:v1`). La llave vieja
  `lecta:user_theta:*` solo se migra restando 3; no volver a escribirla.
- **Nivel único (2026-11-29)**: el nivel visible y la preparación salen del umbral zipf
  de la evidencia (`estimateProfile` sobre `lecta_user_knowledge`, por cuenta y
  sincronizado): `levelThetaOf(umbral)` = 4 − umbral y `defaultLevelTheta(lang)` (nativo
  2.0 → θ 2, segunda lengua 3.0 → θ 1) en `coverage.ts`. Lo usan la hoja de preparación
  (sin `userTheta`), Explora (`getBookAffinityBadge`; «segunda lengua» por la materna),
  Cuenta (`inputsForCoverage`), Camino (`levelThetaByLang`) y la pantalla del ajuste
  rápido (sus respuestas como evidencia). `vocabLevelOf` corta en θ 1.75 y 0.75. θ en
  `lecta:user_language_profile:v1` se sigue escribiendo (CAT y señales; lo exigen las
  sondas de la auditoría) pero ya no lo lee ninguna pantalla: no volver a leerlo para
  mostrar o decidir nivel. Pendiente opcional: sustituir la rejilla de `estimateProfile`
  por el MAP Rasch del Kindle movido a `src/shared/`.
- El cierre de capítulo debe pasar por `completeChapterTo`
  (`useReaderNavigation.ts`) en scroll y en páginas, y consolidar la tarjeta con
  `consolidateEpisodicWord` (`reviews.ts`). Un ejercicio resuelto = un repaso.
- `pnpm audit:cuaderno [--online]` audita el Cuaderno y la sesión de repaso
  contra el código y escribe `docs/auditoria/cuaderno/evidencia.*`. Corre también
  en `pnpm test` (`scripts/audit-cuaderno.test.mjs`). Las afirmaciones `corregido`
  vigilan que el arreglo siga en pie: si desaparecen, el reporte sale 1.
- Regla del Cuaderno (2026-10-28): la sesión de repaso **y los modos libres**
  salen de `reviewQueue` (`learn.ts`) — vencidas que ya pasaron por la ficha o por
  un repaso real. Nunca se examina una palabra con `reps === 0` sin exposición, no
  hay respaldo con palabras no vencidas y el modo se elige con `isEligible` (sin
  oración no hay `choose`). El botón principal del héroe es «Repasar» cuando hay
  vencidas (decisión de 2026-11-10: repasar primero) y «Aprender» queda como
  segundo botón; sin vencidas «Aprender» es el principal; si no hay nada que practicar, los modos libres quedan apagados y se
  explica por qué.
- Las afirmaciones de `audit-cuaderno` usan la comprobación `presente` (busca el
  patrón en todo el archivo y reporta dónde): mover código no rompe el arnés. Las
  líneas absolutas (`anchor`) quedan solo para probar el mecanismo; se cambiaron
  el 2026-10-28 después de que tres ediciones seguidas de `Vocabulary.tsx` dejaran
  el registro en PARCIAL sin que el arreglo hubiera cambiado.
- `lecta_user_words.presented_at` (migración **016**, aplicada en `lecta_dev` y en
  `lecta`) es el sello de primera exposición que viaja con la palabra.
  **Migración y worker van juntos**: el worker nuevo escribe y lee la columna; con
  la columna y el worker viejo no se rompe nada. Ya desplegado en v0.2.2.

## Deuda de complejidad (2026-11)

- **`Reader.tsx` (2026-11-23: 4 110 → 3 713 líneas)**. R1 y R2 ya existían con otros nombres:
  hooks `useReaderTts`, `useReaderSelection`, `useReaderAnchoring` y ~55 `useReader*` menores;
  subcomponentes `ReaderDockHost`, `ReaderSelectionBar`, `ReaderOverlays`, `ReaderChapterHeader`
  (no crear `ReaderTtsDock`/`ReaderSelectionOverlay`: duplicarían). Hechas esta sesión:
  F1 `useReaderSelectionMenu` (efecto `selectionchange`), F2 `useReaderKnowledge`
  (análisis, predicción y evidencia), F3 `useReaderVocabRefresh` (efecto `vocabVersion`).
  F5 `useReaderNoticeActions` (aceptar/descartar avisos de calibración y ayuda), F6
  `reader/ReaderReturnBars` (avisos «Volver…»). e2e `smoke-journeys` + `reader-position` 7/7 tras F6.
  **F4 descartada por ahora** (`loadBook`, ~280 líneas): asigna 15 refs y llama a 19 setters; la regla
  `react-hooks/immutability` impide asignar `ref.current` desde un hook, así que saldría con una
  interfaz de ~50 parámetros o `eslint-disable`. Solo se reabre con un rediseño (p. ej. reducir
  los refs a un único objeto de estado del libro). Meta realista de R3: ~1 200–1 500 líneas.
- **Cada extracción mueve la línea de `applyPreviewKnownSignal(currentLang, beta)`**:
  actualizar `"line"` en `docs/auditoria/claims.json` (ancla `code-anchor` sobre `Reader.tsx`)
  en el mismo commit, con un grep de esa expresión.
- **Regla `react-hooks/immutability`**: un hook no puede asignar `ref.current` de sus
  argumentos; las escrituras a refs del lector van en un callback que define `Reader.tsx`
  (ver `onWordsLoaded` de `useReaderVocabRefresh`). No pasar `bun fmt` a `Reader.tsx`:
  reformatea el archivo entero.
- **`app.ts` worker (3 731 → 220 líneas, 2026-11-23)**: es el compositor; monta sub-apps Hono
  en el mismo punto donde estaban los bloques (el orden de rutas y de `app.use` no cambió):
  `account.ts`, `ops.ts`, `vocab-sync.ts`, `user-books.ts`, `lexicon-routes.ts`, `ai-routes.ts`, `books.ts`.
  Módulos de apoyo: `background.ts` (`runInBackground`), `catalog-ids.ts`, `book-store.ts`
  (cuota, registro y borrado de `user_books`, `HASH_PATTERN`), `ai-cache.ts`, `ai-units.ts`.
  `app.ts` reexporta lo que importan las pruebas (`computeAiCacheKey`, `getCachedAiText`, `setCachedAiText`, `clearExplainPassageCache`, `ExplainInPassageResponse`, `consumeRateUnits`).
  Las rutas con `requireLectaPlus` lo siguen declarando por ruta, nunca con `app.use`.
- Cada fase se valida con tests unitarios del hook extraído y, para R2/R3, con
  `e2e/smoke-journeys.spec.ts` y `e2e/reader-position.spec.ts`.
- **No mezclar con cambios funcionales**: una fase = un commit aislado.
- **Estructura del Cuaderno tras partir `Vocabulary.tsx`** (sin cambios funcionales;
  `Vocabulary.tsx` es el compositor: monta los hooks, decide qué vista pintar y
  guarda lo pequeño que cruza vistas — pestaña, citas, avisos de deshacer, taller):
  - `src/client/lib/notebook-model.ts` — modelo puro (tipos, `wordStage`/`stateOf`/
    `matchesFilter`, `isEligible`, búsqueda, constantes). Sin React; con pruebas propias.
  - Hooks en `src/client/hooks/`: `useNotebookData` (carga y estado de palabras,
    conocimiento, exposición, «Usar IA»), `useHerbarioView` (filtros, ámbito, listas
    derivadas, nombres de libros), `useLearnSession` (ficha de Aprender),
    `useReviewSession` (cola, calificación FSRS, modos, pistas, rescate, cierre) y
    `usePracticeCompanion` (pose, frase y racha del gato).
  - Componentes en `src/client/components/notebook/`: `NotebookHero`, `FreeModes`,
    `HerbarioPanel`, `WordRow`, `LearnSessionView`, `PracticeCard`, `ReviewDone`,
    `QuotesPanel`. Reciben el objeto del hook (`view`, `session`, `review`) y no leen
    estado por su cuenta.
  - `audit-cuaderno` busca en el grupo `@notebook` (Vocabulary.tsx + estos módulos):
    mover código entre ellos no rompe las afirmaciones. `Vocabulary.tsx` reexporta
    `findEpisodicHighlightRange`, `renderHighlightedContext`, `safeStability` y
    `getStabilitySegments` porque las pruebas los importan por esa vía histórica.

## Rediseño UX editorial (fases F0–F8, 2026-11)

Rediseño de Tu recorrido, Cuaderno, Biblioteca, Explora, Tú y Tu Kindle para
reducir scroll, unificar controles y aprovechar el ancho en escritorio. Las
decisiones de producto las tomó Luis; esto documenta las invariantes técnicas.

- **Tokens compartidos** (`styles/tokens.css`): `--chip-active-*` (chips/filtros
  activos translúcidos, nunca naranja sólido — el sólido queda reservado al CTA
  principal), `--action-tint-*`, `--toggle-*`, `--select-*`. Borde punteado solo
  en zonas de adición/carga (p. ej. «+ Añadir libro»); avisos y estados
  pendientes usan borde sólido con tinte.
- **Filas de ajuste** (`styles/app.css`): `.setting-row` con variantes
  `--toggle`, `--select`, `--stack`. Título + descripción viven en el mismo
  bloque izquierdo (`.setting-hint` para el texto explicativo) y el control va a
  la derecha centrado; el divisor va debajo de toda la fila, nunca entre título
  y descripción.
- **Breakpoint de escritorio: `64rem`.** El mini-reproductor «Continuar leyendo»
  es un ítem compacto del riel lateral (`AppNav.tsx`) en ≥64rem; la píldora
  flotante solo existe en móvil.
- **Tu recorrido en Bento** (`Journey.tsx` + `game.css`): a ≥64rem el contenedor
  crece a ~72rem en 2 columnas (compañero + rango a la izquierda, Sendero de
  Tinta ocupando la derecha en altura). **El orden del DOM no cambia**: móvil y
  lectores de pantalla siguen viendo una sola columna lógica. El Sendero usa
  trazo fino (`stroke-dasharray` ~2px) y etiquetas de hasta 2 líneas sin
  truncar. El mapa de tinta de 28 días usa celdas compactas.
- **Cuaderno**: los cofres pendientes van en una fila de tarjetas compactas
  tintadas (`GamePanel.tsx`). La barra del Herbario es una sola (`.nb-tools` en
  `notebook.css`) con «Ritmo de repaso» dentro de «Más filtros».
- **Explora**: una sola etiqueta de mood por libro (`tags.slice(0, 1)`) + la
  píldora de afinidad; los selectores de estrategia llevan `aria-pressed`.
- **Tú** (`Account.tsx`): todo el contenido en tarjetas `.account-card`
  uniformes (cuenta/sesión, sincronización, nivel, IA+diccionario,
  lectura+vocabulario, compañero, Kindle). IA y diccionario viven en UNA sola
  tarjeta — no volver a duplicar sus controles en «Avanzado». Privacidad,
  diagnóstico, respaldo y resync van dentro del `<details>` «Avanzado».
- **Tu Kindle es vista previa local** (`KindleAppearancePanel.tsx`): ya no hay
  iframe ni 7 selects; renderiza `KINDLE_PREVIEW_SAMPLE` al instante con los
  mapas compartidos de `src/shared/kindle-prefs.ts` (familia, tamaño,
  interlineado, margen, alineación, enfoque clean/paragraphs/anchors,
  disposición paged/scroll). Ese módulo es la fuente única de opciones,
  etiquetas y normalización tanto para el cliente como para el worker
  (`worker/kindle/routes.ts` sigue sirviendo `/k/preview` para el e-reader).
  Guardar sigue siendo `PUT /api/kindle/prefs`.
- **Temas: jamás colores fijos** en componentes compartidos. `game.css` llevaba
  fondos/tintas hardcodeados que rompían el tema `papel`; siempre `var(--ink)`,
  `var(--ink-soft)`, `var(--paper-raised)`, `var(--vermilion)`. Al tocar estilos
  hay que capturar `papel` y `noche`.
- **`ReadingActivity.tsx` importa `../styles/notebook.css` directamente**: se
  renderiza también desde Journey y antes dependía de que `Vocabulary.tsx`
  cargara la hoja. Si un componente se usa en dos vistas, su CSS viaja con él.
- Verificación de cierre: `pnpm gate` completo (232 archivos, 3 302 pruebas,
  lint 0 warnings, build + `check:size` con ~4,5 kB gzip de margen) y capturas
  1440/390 px en `noche` y `papel`.

### Fase G (2026-11): densidad móvil y estilos rápidos

- **`useMediaQuery(query)`** (`src/client/hooks/useMediaQuery.ts`): media query
  reactiva con `useSyncExternalStore`; sin `matchMedia` (jsdom) regresa `false`
  — los componentes tratan `false` como móvil.
- **`JourneyFold`** (`components/JourneyFold.tsx`): sección plegable del
  recorrido. En móvil arranca cerrada; a ≥64rem va siempre abierta y el
  summary ignora el clic (chevron oculto). Plegadas: «Tu análisis»,
  «Récords personales» y «Tu horizonte de palabras». La grilla de 2 columnas
  del análisis vive en `.journey-insights .journey-fold-body` (los bloques ya
  no son hijos directos del `section`).
- **Mini-reproductor móvil**: pastilla compacta anclada a la derecha
  (`.mini-reader-bar`, `left:auto; right:var(--s-3)`); el título va en
  `.visually-hidden` para lector de pantalla y el botón es «Continuar» con
  `aria-label` completo. En escritorio sigue siendo el ítem del riel.
- **Explora**: una sola píldora visible por libro — la de **afinidad**
  (`.book-affinity-pill`); la categoría/mood solo vive en los chips de
  filtro superiores. `CommunityShelf` mantiene sus `discover-tag-pill`
  propias («Guía de papel», género): no son el mismo control.
- **Presets Kindle**: `KINDLE_PRESETS` y `matchKindlePreset` en
  `src/shared/kindle-prefs.ts` («Clásico» = `DEFAULT_KINDLE_PREFS`,
  «Alta legibilidad», «Dislexia», «Ágil»). En el panel son chips
  `aria-pressed`; una mezcla manual muestra «Personalizado». Al servidor
  (`PUT /api/kindle/prefs`) viajan las prefs resueltas, nunca el id.


## Catálogo Gutenberg y zona «Series y películas»

- **Apagado por derechos (2026-11-16, `docs/designs/2026-11-15-explora-derechos.md`)**:
  la zona de pantalla está apagada — el worker responde 503 en toda
  `/api/screen/*` salvo `SCREEN_ENABLED=1` (`screenZoneGate`), el cliente
  oculta la pestaña y el crédito a Trakt con `SCREEN_ZONE_ENABLED = false`
  (`src/client/lib/screen-zone.ts`) y borra del dispositivo las obras de
  pantalla guardadas. Los EPUB y portadas `pg-` solo se bajan de
  gutenberg.org con `CATALOG_PG_FETCH=1` (apagado: un miss → 404). Los EPUB
  del catálogo nunca suben a la sync de pago (`selectBook(..., { catalog: true })`).
  `gutenberg-index.mjs --load` exige `--gate-ok` (compuerta §4 del documento).
- **«Series y películas» con subtítulos propios** (2026-11-16): la pestaña
  vuelve como `SubtitleShelf` (`SUBTITLE_ZONE_ENABLED`, `screen-zone.ts`). El
  usuario trae un .srt/.vtt/.ass; el navegador lo normaliza
  (`src/shared/subtitle-parse.ts`), saca formas/nombres propios/claves de
  frases (`subtitleToForms`, `detectMultiwordPhrases`) en
  `src/client/lib/subtitle-works.ts` y `installSubtitleWork` (`App.tsx`) la
  fusiona en la guía de papel de la obra (`mergeChapterIntoGuide`). Sin red:
  nada de OMDb/SubDL/Trakt/R2; sin `imdbId` ni póster; identidad
  `lecta-subs:v1:<tipo>:<título normalizado>:<idioma>`. El archivo nunca sale
  del dispositivo. La portada es opcional y la elige el usuario (imagen
  → `coverToJpegBlob`, ≤ 400 kB, solo en su IndexedDB); sin imagen, portada
  tipográfica. Nunca pósters de terceros. `SCREEN_ZONE_ENABLED` (false) sigue apagando el worker
  `/api/screen/*` y purga del dispositivo las obras viejas con `imdbId`.
  `ScreenShelf`/`ScreenPrepareSheet` y `screen-discover` quedan sin uso
  (código dormido, no se borra).
- **EPUB sin la marca Project Gutenberg** (R4/M4c): el worker sirve los EPUB
  del catálogo desde `catalog/v2/<id>.epub` y limpia los `pg-` al bajarlos
  (`debrandGutenbergEpub`, `src/shared/gutenberg-debrand.ts`). Para el
  curado: seed → `node scripts/catalog-debrand.mjs` (escribe
  `catalog-seed/v2/` y actualiza `index.json`; sale 1 si queda la marca,
  lista aparte las menciones literarias de «Gutenberg») → subir `v2/*.epub`
  a `catalog/v2/` y luego `index.json`, **antes** de desplegar un worker que
  lea `catalog/v2/`. El cliente pide `/api/catalog/<id>/epub?v=2`.
  Las llaves `OMDB_API_KEY`/`SUBDL_API_KEY`/`TRACKT_API_KEY` siguen como
  secrets hasta que Luis decida borrarlas.

- **Gutenberg**: tabla `gutenberg_books` (migración 029, índice
  `(language, downloads DESC)`). Rutas del worker en `src/worker/catalog.ts`:
  `GET /api/catalog/search` (q ≤80, caché de isolate) y el EPUB `pg-<id>`
  bajo demanda (sesión → índice → cuota 20/h → fetch a gutenberg.org con UA
  propio, máx 25 MB, valida `PK` → R2 `catalog/pg-<id>.epub`). Importador:
  `node scripts/gutenberg-index.mjs --build` (volcado RDF oficial) y
  `--load` (upsert por lotes; `lecta_dev` por defecto con
  `DATABASE_URL_DEV`, `--remote` para `lecta` solo con autorización). La búsqueda del cliente
  vive en `src/client/lib/gutenberg.ts` y `GutenbergSearch.tsx` es chunk
  lazy bajo el riel curado de «Libros gratuitos».
- **Pantalla**: rutas `/api/screen/*` en `src/worker/screen.ts` y
  `src/worker/screen-discover.ts` (OMDb + SubDL + Trakt; llaves
  `OMDB_API_KEY`/`SUBDL_API_KEY`/`TRACKT_API_KEY` en `.dev.vars`, nunca en
  el repo; sin `TRACKT_API_KEY` los rieles sirven la lista curada de
  `screen-curated.ts`). Guías en R2 `screen-guides/v1/<type>-<imdbId>[-sNN eNN]-<lang>.json`;
  pósters en `screen/posters/<imdbId>.jpg` (inmutable, ahorra cuota OMDb);
  descubrimiento en `screen-discover/v1/rails.json` (fresca 12 h, sirve la
  vencida si Trakt cae) y `related-<type>-<imdbId>.json` (14 días, cuota
  `screen-related` 30/h). Rutas: `/api/screen/discover`,
  `/api/screen/related?imdbId=&type=`, `/api/screen/poster`. **OMDb
  devuelve `Response: "True"` con mayúscula** — `omdbOk()` compara sin
  caso; los fixtures deben usar el valor real. Portadas Gutenberg:
  `/api/catalog/pg-<n>/cover` → R2 `catalog/pg-<n>.cover.jpg`.
  Sondas reales: `node scripts/screen-probe.mjs --env-file=.env`,
  `node scripts/trakt-probe.mjs --env-file=.env` y
  `node scripts/screen-curated-check.mjs --env-file=.env` (verifica los
  27 imdbId curados contra OMDb); todas imprimen solo estados HTTP y
  nombres de campo, llaves redactadas. La política de Trakt exige el
  crédito visible en Cuenta → «Acerca de y Diagnóstico» (ya está).
- **Regla «solo palabras»**: de los subtítulos jamás se guarda ni devuelve
  diálogo, citas, marcas de tiempo ni orden narrativo. La guía
  (`src/shared/screen-guide.ts`) solo lleva formas normalizadas,
  `capitalOnly` y claves del banco `CORE_FOREIGN_IDIOMS` (compartido en
  `src/shared/foreign-idioms.ts`). El cliente las funde en
  `paperGuide:v1:<screenWorkHash>` y las frases por capítulo en
  `screenPhrases:v1:<hash>`; ambas claves mueren con `deleteStoredBook`.
  Los rieles de descubrimiento solo llevan `imdbId`/`type`/`title`/`year`/
  `hasPoster` — metadatos públicos, nunca contenido de obras.
- **Obras de pantalla**: `StoredBook`/`ShelfItem` llevan `mediaKind:
  "movie" | "tv"`, `imdbId`, `paperOnly` y Blob vacío (sin EPUB ni sync).
  Viven fuera de la estantería (`shelfBooks` las excluye), en «Tus
  títulos» de la pestaña «Series y películas» de Explora (tarjetas con
  póster → `ScreenPrepareSheet`, «Otro episodio», «Quitar» con
  confirmación) y en el filtro «Origen» del Cuaderno (`wordOrigin` en
  `notebook-model.ts`).
- **Explora (v3, 2026-11-16)**: `ExploreShelf` y `DiscoverRail` son chunks lazy
  precargados en idle (mismo patrón que `CompanionPanel`); el contexto compartido
  vive en `src/client/components/explore-context.ts` para que `CommunityShelf`
  no arrastre el chunk padre. Comunidad monta al abrir (pestaña por defecto) y
  reporta su conteo por el puente (`onLoaded`); catálogo y pantalla montan en su
  primera visita y quedan montados ocultos (`opened` por pestaña), con
  `tabIndex={0}` en los paneles y contadores accesibles («Comunidad, 12 guías»).
  «Libros gratuitos» tiene un solo campo: `freeQuery` filtra el riel curado en
  vivo y `catalogQuery` (Enter o la fila «Buscar en todos los clásicos» de
  `GutenbergSearch`, que en modo controlado no usa debounce) busca en Gutenberg;
  `pendingQuery` oculta resultados viejos mientras hay texto sin enviar.
  Comunidad pliega el idioma en `details.discover-more-filters`, deja los géneros
  en una línea con scroll (`.shelf-community-filters`) y ordena por afinidad con
  `compareBookCoverages` — las sin medir conservan el orden del servidor al final
  y la medición sigue siendo solo de lo visible (`attempted*Ref`, sin bucles).
- **Búsqueda Gutenberg**: migración 030 (2026-11-17) añade `search_tokens STRING[]`
  con índice invertido (`idx_gutenberg_books_search_tokens`) y el worker usa
  `search_tokens @> $terms` en vez de `LIKE '%…%'` (sin full scan; pierde
  coincidencia por prefijo). Aplicada en `lecta_dev` y en `lecta` el
  2026-11-17 (28 052 filas con backfill completo en ambas, tokens dedupados,
  cerrojos restaurados; el `ADD COLUMN` de prod necesitó
  `LECTA_MIGRATE_TIMEOUT_MS=600000`). Pendiente solo re-cargar el índice con
  `--load --gate-ok --remote` cuando gutenberg.org reviva. El script ya
  escribe `search_tokens` (dedup) en el UPSERT.

## Buscar en el código: Graphicle o grep

Esta sección manda sobre el bloque «Graphicle» de abajo, que lo genera la herramienta.

- **Graphicle**: `recall_project` para el porqué de algo; `get_neighbors` cuando ya tienes el nombre
  exacto. Las preguntas abiertas a `query_graph` traen mucho ruido.
- **`grep` y lectura**: CSS, props, estado, refs y todos los usos de un nombre.
- **Para «qué usa X»** o antes de renombrar o borrar X: `get_neighbors` y después `grep -rn "X" src`.
  El grafo no registra las funciones pasadas como prop (`onBack={closeReader}` en `App.tsx` no salía).
  Reporta ambos resultados.
- **Errores visuales**: medir en el navegador antes de proponer la causa.
- Comprueba en el archivo toda línea que cite Graphicle: dio un rango erróneo para `Reader()`.

<!-- graphicle:start (added by graphicle setup; graphicle disconnect removes it) -->
## Graphicle
Use the `graphicle` MCP server for where or how something works, for questions across files or history, and before changing unfamiliar code: `recall_project` or `query_graph` with the question, then `get_node` and `get_neighbors` for one symbol; answers cite file and lines. For an exact identifier you already know, grep is enough.
Without the server, run `graphicle context "<question>"` in a terminal.
<!-- graphicle:end -->
