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
  `check:size` tiene un tope de **205 kB** gzip (avisa al 90 %, es decir a
  partir de 184.5 kB — el aviso sale siempre y hay que fijarse en el margen que imprime, no en
  su presencia). **Mide el grafo estático real** (los `import "./x.js"` de cada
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
- `pnpm smoke:auth` corre contra un server vivo y **escribe** en él (un EPUB en R2 y vocab).
  Apúntalo a dev, o a producción con `SMOKE_URL=<url>` una sola vez por deploy. Necesita dos cuentas verificadas en
  `SMOKE_AUTH_A_EMAIL`/`_PASSWORD` y `SMOKE_AUTH_B_EMAIL`/`_PASSWORD`: el registro no abre sesión sin
  confirmar el correo. `deploy-smoke.yml` las toma de los secrets de GitHub.
- `pnpm smoke:sync` (`scripts/smoke-sync.mjs`) verifica el contrato de sync de
  punta a punta: usa la cuenta canónica (`SMOKE_SYNC_EMAIL`) y comprueba que el pull incremental
  devuelve `syncedAt`, que el cursor no repite filas y que una fila escrita con
  `updatedAt` atrasado **sí** aparece por sello de servidor. También escribe: apúntalo a dev, o a producción solo con la cuenta canónica, que debe estar verificada. Fuera de local
  exige `SMOKE_SYNC_PASSWORD`.
- `pnpm db:setup` / `pnpm db:auth` aplican esquema y tablas de Better Auth (usan `DATABASE_URL`, que en `.env` es producción, y no comprueban la base: para dev, pásala desde el entorno).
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

- **Un paquete por idioma** (`public/dict/dict-<lang>-v<N>.bin`, TSV+gzip):
  hoy `v7`: `es` 5,0 MB y `en` 789 kB (inglés con
  glosas en español — el Wikcionario en español documenta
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
- Historial completo de deploys: `docs/historial-deploys.md` (versión, commit, verificación y pendientes de cada uno).
  Al desplegar, el registro nuevo reemplaza al «Último deploy» de arriba y el anterior pasa al principio de ese archivo;
  si deja una regla permanente, se anota en la lista siguiente o en su sección.
- **Reglas que salieron de deploys** (el porqué y las medidas, en el historial):
  - `pnpm run deploy` (`scripts/deploy.mjs`) exige `main` limpio e igual a `origin/main`, con su CI en verde, y corre el gate.
    Un cambio del cliente no llega a la app Android hasta `pnpm cap:sync` y recompilar.
  - Para comprobar producción con `curl` usa workers.dev: `lectal.app` responde con el desafío de Cloudflare.
    Tras un rebuild local hay que reiniciar `vite preview`: si no, sirve HTML por los assets nuevos y el navegador lo guarda como `immutable`.
  - Toda navegación que deba animarse llama a `addTransitionType("nav")` dentro de su `startTransition`; un `<ViewTransition>`
    sin tipo vuelve a perder toques al arrancar.
  - En un contenedor de hojas (`Dialog`, `Sheet`), una animación de `transform` con relleno `forwards` o `both` descoloca lo `position: fixed`: usa `backwards`.
  - `saveBook` arma el registro campo a campo: todo campo nuevo de `StoredBook` se añade también ahí.
  - Los diccionarios indexados por palabras del libro se crean con `formDict` (sin prototipo) y se vuelven a envolver tras
    `JSON.parse` o un spread: `entries["constructor"]` devolvía la función de Object.
  - `english-core-lexicon` se carga con `ensureEnglishLexicon()`, nunca con un import estático desde código del lector.
  - Lo que se abra desde el menú de selección llama antes a `leaveSelection()`; si no, queda un «atrás» muerto.
  - Quien reparta los nodos de texto directos de un párrafo suelta antes las rayas de diálogo (`.dash-bind`, `lib/dialogue-dash.ts`).
  - En textos visibles no se nombran Piper, Kitten ni kHz: «Descargar voz natural», «Usar la voz de mi dispositivo».
  - Una tarea que no deba cortarse por la recarga del service worker pide `holdServiceWorkerReload()`.
  - Toda subida de libros comprueba que el SHA-256 del contenido sea el identificador (`sha256Hex`): la caché `kcache/` es común a todas las cuentas.
    Por lo mismo, las rutas del Kindle comprueban `kindleUserOwnsBook` antes de leer esa caché.
  - No se vuelven a transformar etiquetas ya limpias por `sanitizeKindleHtml` sin añadir la carga a `sanitize-hostile.test.ts`.
    La CSP de `/k*` va con nonce por petición, así que los atributos `on*=` no funcionan.
  - Toda llamada a `list()` de R2 que lea metadatos pasa `include: ["customMetadata"]`.
  - `Location` de `pageMethodRedirect` es absoluta a propósito: con la ruta sola, `POST //otro.com/` era una redirección abierta.
  - Quien ya empuja su propia capa de historial pasa `closeOnBack={false}` a `Dialog` o `Sheet`.
  - Los 88 px de `padding-bottom` de `.book-content` dejan sitio a la franja de `PageEndCard`: no se reducen sin moverla.
  - `GET /api/lexicon/lookup` y `/sample` se sirven desde la Cache API (`withEdgeCache`, `src/worker/edge-cache.ts`): subir `v=` en la clave invalida todo.
    Una palabra recién enriquecida puede seguir en «no encontrada» hasta 1 min.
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
- La IA usa primero Workers AI (binding `AI`, `WORKERS_AI_MODEL` en `src/worker/ai.ts`); DeepSeek directo es el respaldo.
- AI Gateway `lecta`, para ese respaldo (`gateway.ai.cloudflare.com/v1/<account>/lecta/deepseek`):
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
  `cancelBillingForDeletion` siempre pregunta a Stripe y cancela todas las suscripciones vivas: con `past_due` el periodo sale vencido y la suscripción sigue viva.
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
  En `.env`, `DATABASE_URL` apunta a **`lecta` (producción)** y `DATABASE_URL_DEV` a `lecta_dev`; para dev, pasa
  `DATABASE_URL` desde el entorno con el valor de `DATABASE_URL_DEV`. `.env` también define
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` — sin esa var, el
  binding de Hyperdrive en dev túnelaba a la base de producción.
  `pnpm dev` debe reiniciarse tras cambiar `.env` (las vars se leen al arrancar).
- `lecta_dev` arrancó con esquema + auth + seed, sin usuarios: en dev hay que
  registrarse de nuevo (el correo es el mismo dominio, es solo otra base).
- Para saber qué migraciones tiene una base, consulta su `lecta_schema_migrations`: las notas de este archivo son de su fecha.
  En `lecta`, los índices de sync existen todos, pero dos se crearon con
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
2. **Lectura en 0 Segundos**: Tocar un libro en `Shelf.tsx` abre directamente `Reader.tsx`. Prohibido interceptar con `Calibration.tsx` o `SectionPreview.tsx` a pantalla completa.
3. **Un Solo Dock Inferior**: En `Reader.tsx` jamás deben coexistir dos barras flotantes inferiores. El Dock único muta suavemente entre Modo Lectura y Modo Audio/TTS.
4. **Kitten TTS Opcional y 100% Funcional**:
   - Por defecto, el TTS usa voces naturales inmediatas (`ttsSpeech.ts`, 0 MB).
   - `kittenTtsEngine.ts` y `kitten-tts.worker.ts` SE MANTIENEN como opción descargable ("Voz Neural HD Offline") almacenada en IndexedDB/CacheStorage tras consentimiento del usuario.
   - Prohibido incluir archivos `.onnx` pesados en el bundle principal del Worker de Cloudflare (< 25 MiB).
   - Conservar la pre-síntesis (lookahead de las oraciones N+1 y N+2, `kittenTtsEngine.ts` y `kitten-tts.worker.ts`): elimina los silencios entre frases.
5. **Verificación Continua**: Después de cada cambio en componentes o librerías, ejecuta `pnpm test` (`bun test`) y verifica que no existan regresiones de tipos con TypeScript.
6. **Identidad Visible Limpia**: Nunca renderizar hashes, IDs o nombres de archivo técnicos como texto visible en cliente ni en Kindle; pasar siempre por `bookDisplayName` (en cliente) o fallbacks limpios en servidor (`isHashLikeIdentifier` / `humanizeFilename`).
7. **Kindle Zero-Scroll & Pure Paging**:
   - En modo paginado (`layout=paged`, por defecto), 1 página renderizada equivale exactamente a 1 pantalla física del Kindle (≤ 650 px) sin desplazamiento vertical (`scrollHeight <= clientHeight`).
   - Prohibido el scroll vertical en modo paginado en `/k/read`.
   - Prohibida la inyección de notas léxicas al pie de cada página (`.cat-notes-box`); el análisis léxico ocurre exclusivamente en la antesala al inicio del capítulo con filtro estricto Zipf < 4.0.
   - Prohibido envolver palabras en etiquetas `<a>` en el cuerpo del capítulo en `/k/read`; se representan como `<span class="w" data-w="...">` inertes, con interacción léxica vía pulsación larga (450 ms), selección nativa o interruptor `Consultar`, delegando toques simples en zonas táctiles laterales (25% retroceso / 75% avance).
   - La estantería y «Seguir leyendo» nunca fijan `page=` al reanudar: el lector restaura por `anchor`/`ratio` guardados.
   - Ninguna lectura GET inserta una fila de actividad con duración fabricada: solo eventos puntuales veraces (`started_at = ended_at`); la bitácora es append-only por `id`.
   - Sin emoji ni pictogramas en las vistas e-ink (el navegador experimental los dibuja mal o en cajas): texto plano, con el vocabulario de Lecta.
   - Los recursos de léxico y datos no se leen con `node:fs` ni módulos Node en rutas del worker (rompen el bundle de Cloudflare): la frecuencia Zipf vive en la columna `zipf` de `lecta_dev.lexicon_entries` y se consulta por SQL (`CATALOG`, `src/worker/lexicon.ts`).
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

- **`Reader.tsx`**. R1 y R2 ya existían con otros nombres:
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
- **`app.ts` worker**: es el compositor; monta sub-apps Hono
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
    `usePracticeCompanion` (pose, frase y racha del gato en Aprender y en el cierre;
    el repaso no pinta gato).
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
- **Camino es una página** (`Journey.tsx`, `presentation="page"`, dentro de `app-main`): portada corta
  (Hoy, Esta semana, dos cifras, Tu semana) y filas que abren un detalle con su propia capa de «atrás»
  (`useCloseOnBack`). La hoja (`presentation="overlay"`) solo queda sobre un libro abierto. Un día con
  lectura lleva borde de acento y, si cumplió la meta diaria guardada (sin meta guardada, un minuto), relleno. Tocar «Camino» en la barra dentro
  de un detalle vuelve a la portada.
- **Cuaderno**: los cofres pendientes van en una fila de tarjetas compactas
  tintadas (`GamePanel.tsx`). La barra del Herbario es una sola (`.nb-tools` en
  `notebook.css`) con un solo botón «Filtros» (estado, idioma, libro,
  orden, ritmo de repaso y exportar).
- **Explora**: una sola etiqueta de mood por libro (`tags.slice(0, 1)`) + la
  píldora de afinidad; los selectores de estrategia llevan `aria-pressed`.
- **Tú** (`Account.tsx`): portada con nombre, correo, plan en una línea y seis filas; ningún ajuste desplegado.
  Cada fila abre un detalle con `useDetailView` (`src/client/hooks/useDetailView.ts`, el mismo que usa Camino: foco,
  desplazamiento y «atrás»). El Carné vive en el detalle `plan`: `lecta:open-carne` y `?carne=` abren ahí
  (`initialView`), y `app:carne-open` cuenta solo cuando se abre ese detalle. IA y diccionario viven en UNA sola
  vista — no volver a duplicar sus controles.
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
  propio, máx 25 MB, valida `PK` → R2 `catalog/v2/pg-<id>.epub`). Importador:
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
  nombres de campo, llaves redactadas. Si la zona se reactiva, la política de Trakt exige el
  crédito visible en Cuenta → «Acerca de y Diagnóstico» (hoy oculto: `SCREEN_ZONE_ENABLED = false`).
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
  portada opcional en `SubtitleShelf`, «Otro episodio», «Quitar» con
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
  `LECTA_MIGRATE_TIMEOUT_MS=600000`). Pendiente solo re-cargar el índice en `lecta_dev` con
  `--load --gate-ok` cuando gutenberg.org reviva (`lecta` ya no tiene la tabla: no uses `--remote`). El script ya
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
