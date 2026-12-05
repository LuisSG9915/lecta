# App móvil nativa (Android e iOS)

**Propuesta del 2026-12-04.** Decidido por Luis el mismo día: se empieza **solo con Android**,
con una arquitectura y unos contratos que iOS pueda implementar después; la app debe cubrir
todas las funciones de la web; y se prefiere cuidar la arquitectura (opción A, assets
empaquetados). Las decisiones que siguen abiertas están al final.

## Por qué Capacitor y no React Native ni nativo

Luis ofreció React Native o nativo si hacía falta. Medido el 2026-12-04, el cliente tiene
**~133 000 líneas de TS** (`src/client` + `src/shared`, sin pruebas), **~27 000 de CSS** y
**115 archivos** que usan el DOM (`document`, `getSelection`, `createRange`,
`IntersectionObserver`…). El lector es HTML por naturaleza: XHTML del EPUB, paginación por CSS
(`pagination.ts`), tiradores de selección, subrayados y Kitten en un Web Worker con WASM.

- **React Native** seguiría necesitando un WebView para el lector. Añadiría un segundo sistema de
  UI sin quitar el primero, y la estantería, el Cuaderno, el Camino y la cuenta se reescribirían.
- **Nativo** (Kotlin y Swift) es reescribir la app entera dos veces y mantener tres clientes.
- **Capacitor** reutiliza el cliente tal cual y deja lo nativo en plugins pequeños con contrato
  común. Es la opción que cumple «todas las funciones» desde el primer día.

## Objetivo

Publicar Lecta en Google Play y en la App Store con un envoltorio nativo sobre la app web
actual (Capacitor). El motivo principal es el **«No molestar» nativo durante el Retiro**. El
segundo es la **voz en segundo plano**, que la web no puede garantizar: en iOS se corta al
bloquear la pantalla (`IS_IOS`, `ttsSpeech.ts`), y en Android depende del truco del `<audio>`
silencioso (ver «Audio en segundo plano» en `AGENTS.md`).

Sin reescribir la app: el React y el worker se reutilizan, con los cambios puntuales que se
listan abajo (base de URL, sesión, CORS, superficie de pago y, si hay IAP, una migración). El
portal Kindle (`/k`) no cambia.

## Qué se puede hacer en cada plataforma

### Android: «No molestar» completo

- Las apps con `targetSdk` 35 o superior (Android 15) **ya no pueden cambiar el estado global
  de «No molestar»**. `setInterruptionFilter` y `setNotificationPolicy` solo crean o actualizan
  una regla implícita. Play exige un `targetSdk` reciente, así que el diseño usa
  **`AutomaticZenRule`** y ninguna otra API. La regla aparece en «Modos» del sistema con nombre
  propio («Lectura con Lecta»). El usuario decide ahí qué deja pasar (llamadas de favoritos,
  alarmas). El sistema combina las reglas con «gana la más restrictiva».
- Permiso: `ACCESS_NOTIFICATION_POLICY` en el manifiesto. El usuario lo concede una sola vez en
  Ajustes (`Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS`). Antes de cada Retiro se
  comprueba con `isNotificationPolicyAccessGranted()`. Sin permiso, el Retiro funciona igual que
  hoy y ofrece concederlo, sin bloquear la lectura (regla Zero-Friction 1).
- Flujo: al empezar el Retiro, `addAutomaticZenRule` (si no existe) y
  `setAutomaticZenRuleState(id, Condition STATE_TRUE)`. Al terminar o cancelar, `STATE_FALSE`.
- **Seguridad ante cierre forzado.** Si el sistema mata la app a mitad del Retiro, la regla se
  queda activa y el usuario sigue en silencio sin saber por qué. Hay tres defensas:
  1. Al activarla, se programa su apagado con `AlarmManager`/`WorkManager` para la hora de fin
     del Retiro, con un tope duro (por ejemplo 3 h) para los Retiros sin duración.
  2. Al abrir la app, si la regla está activa y no hay Retiro en curso, se apaga.
  3. La regla nunca usa «hasta que se apague manualmente» sin una de las dos anteriores.

### iOS: no hay API para activar «No molestar»

Apple no ofrece ninguna API pública para activar un Focus. Lo posible es:

- **Focus Filter** (`SetFocusFilterIntent`, iOS 16). Funciona al revés que en Android: cuando
  el usuario activa su Focus «Lectura», Lecta reacciona (por ejemplo, sugiere el Retiro o
  esconde avisos). No activa el Focus.
- **App Intent «Empezar Retiro» y una automatización guiada de Atajos.** Lecta explica cómo crear,
  una sola vez, la automatización «Al abrir Lecta → Activar Focus Lectura». La configura el
  usuario: la app no puede instalarla.
- **`INFocusStatusCenter`** (con permiso) para saber si hay un Focus activo y no repetir el
  consejo.
- **Screen Time** (`FamilyControls`/`ManagedSettings`): permite bloquear otras apps durante el
  Retiro (como Opal), pero necesita un entitlement que Apple aprueba a mano. **Queda fuera de la
  v1.**

**Conclusión honesta:** el motivo original, «No molestar» nativo, solo funciona completo en
Android. En iOS el valor depende del audio en segundo plano (sin verificar, ver «Audio») y de
estar en la tienda. Esa compensación es la decisión 1.

## Arquitectura: dónde vive el HTML

| | A. Assets empaquetados (recomendada) | B. URL remota (`server.url = https://lectal.app`) |
|---|---|---|
| Origen del WebView | `https://localhost` (Android) / `capacitor://localhost` (iOS) | `https://lectal.app` |
| Rutas relativas | **Se rompen**: `fetch("/api/…")`, `/models/…` (`kittenModel.ts`), `/tts/…`, `/dict/…` y `/api/catalog/…/epub` resuelven al servidor local de assets, no al worker. Al 2026-12-04 hay **114 rutas** de ese tipo en **37 archivos** de `src/client` (sin pruebas). `accountFetch` (`account-fetch.ts`) solo centraliza una parte. Hace falta un `apiUrl()` y que la cabecera *bearer* se añada en ese mismo punto. | Sin cambios. |
| Service worker | Hay que apagar `registerServiceWorker` (`main.tsx`) con `isNativeShell()`: Android WebView sí soporta SW y registraría `sw.js` en `https://localhost`, con su caché y las recargas `LECTA_NAV_STALE` dentro de la app. | Se queda como en la web. |
| Sesión | Cookies de terceros bloqueadas en WKWebView. Hace falta el plugin `bearer` de Better Auth, `capacitor://localhost` en `trustedOrigins` y CORS en `/api/*` (el worker hoy no tiene CORS). | Sin cambios: cookies propias. |
| Turnstile | **Se rompe**: el sitekey y `allowedHostnames` están atados a `lectal.app`, y `turnstileSiteKey()` (`TurnstileBox.tsx`) devuelve la clave de prueba en `localhost`, cuyo token el servidor rechaza. El alta y el enlace mágico darían 400/403 en producción. Hace falta otra prueba de humanidad en la app (Play Integrity / App Attest) o un dominio verificable. | Sin cambios. |
| Sin conexión | Garantizado: los assets van dentro de la app. El service worker no se usa (en iOS ni siquiera registra sin `WKAppBoundDomains`). | Depende del SW. Android WebView lo soporta; iOS exige `WKAppBoundDomains` y hay que comprobar cómo convive con el puente de Capacitor. |
| Desfase de versiones | **Riesgo serio**: Lecta despliega varias veces al día, y un paquete de hace meses habla con el worker de hoy. Hace falta una política de compatibilidad de la API o un mínimo de versión (`APP_VERSION` en una cabecera y un 426 «actualiza la app»), o bien **Live Updates** (bajar el paquete web nuevo sin pasar por la tienda; Apple lo permite si no cambia el propósito de la app). | No hay desfase: cada deploy llega a la app. |
| Revisión de tienda | Menos riesgo de la guía 4.2 («solo una web envuelta»). | La documentación de Capacitor dice que `server.url` **no es para producción**. Apple puede rechazar una app que no sea autocontenida. |

**Decidido: A.** Cuesta más que B (base de URL en 37 archivos, sesión *bearer*, CORS y
Turnstile), pero B va contra la documentación de Capacitor y pone en riesgo la aprobación en iOS.
Live Updates sigue abierto (decisión 2).

## Reglas de arquitectura (Android ahora, iOS después)

Regla general: **solo se eligen mecanismos que también sirvan en iOS.** Un atajo exclusivo de
Android no se convierte en la arquitectura.

- **Un puerto `Platform`** en `src/client/platform/`, con dos implementaciones: `web` (el
  comportamiento actual) y `native` (llamadas a plugins de Capacitor). Capacidades: modo de
  concentración, audio en segundo plano, enlaces entrantes, almacenamiento seguro de la sesión,
  base de URL, versión del cliente y si se puede mostrar una compra. No hay terceras
  implementaciones especulativas.
- **Detección sin engordar la web.** El puente nativo inyecta `window.Capacitor` antes de cargar
  la página, así que `isNativeShell()` lee `globalThis.Capacitor?.isNativePlatform?.()` sin
  importar `@capacitor/core`. La implementación `native` se carga con `import()` dinámico detrás
  de esa comprobación. **El JS inicial de la web no puede crecer** (`check:size`: 188,26 de
  205 kB al 2026-12-04).
- **Plugins locales, contrato en TS.** Cada capacidad es un plugin con su interfaz en TS
  (`registerPlugin<…>`), pensada para que Swift la implemente igual más adelante. En Kotlin, la
  clase puente solo traduce llamadas, y la lógica vive en una clase de dominio con pruebas JVM
  (por ejemplo, el ciclo de vida de la `AutomaticZenRule` y su apagado de seguridad). **No se
  crean stubs de Swift ni plugins de iOS vacíos ahora.**
- **Sesión:** *bearer* de Better Auth guardado en almacenamiento del sistema (Keystore en
  Android, Keychain en iOS) es el **único camino en las dos plataformas**. Nada de cookies en la
  app, nunca en `localStorage`. `trustedOrigins` y CORS con lista cerrada de orígenes de la app.
- **Base de URL:** `apiUrl()` en un solo módulo, y la cabecera *bearer* se añade en ese mismo
  punto. Una regla de ESLint (`no-restricted-syntax`) rechaza fuera de ese módulo los `fetch` y
  los literales que empiezan por `/api/`, `/models/`, `/dict/` o `/tts/`. Como lint tiene tope de
  0 warnings, la regla se vigila sola. Los paquetes de diccionario y el modelo Kitten siguen
  remotos (apuntan a `lectal.app`): son demasiado grandes para empaquetarlos.
- **Mínimo de versión, obligatorio** se decida lo que se decida sobre Live Updates: el
  envoltorio nativo tiene versiones propias. El cliente manda `x-lecta-client: android/<versión>`
  y el worker responde 426 «actualiza la app» por debajo del mínimo. Si se adoptan Live Updates,
  el paquete va firmado y su hash se verifica antes de usarlo, porque ese canal ejecuta código.
- **Turnstile:** sigue abierto para las dos plataformas. La opción común es la atestación nativa
  (Play Integrity en Android, App Attest en iOS), verificada por el worker fuera del plugin
  `captcha` de Better Auth (decisión 6). El spike puede probar un `server.hostname` propio solo
  para ver si Turnstile pasa, no como camino de sesión.
- **Endurecimiento del WebView:** depuración remota solo en builds de depuración, sin tráfico en
  claro (`network_security_config`), navegación limitada a `lectal.app`, R8 en release y firma
  con Play App Signing. El keystore de subida nunca entra al repo.
- **CI:** un trabajo nuevo de Android (`assembleDebug` + pruebas JVM de los plugins), separado de
  los cuatro de `ci.yml`.

## Pagos

Lecta+ vende **funciones** (IA, sincronización, Kindle), no contenido comprado antes. Por eso
**no aplica la excepción de «reader apps»** (3.1.3(a)), que además solo permite un enlace para
gestionar la cuenta, no para vender.

**Ninguna fuente consultada confirma reglas propias de México** en ninguna de las dos tiendas.
Todo lo que sigue se marca **verificar** antes de decidir.

### iOS

- Fuera de EE. UU., una app no puede enlazar ni dirigir a un pago externo sin entitlement. Según
  una fuente secundaria, el entitlement de enlace externo cubre UE, Japón y Brasil, no México
  (**verificar** en App Store Connect).
- La regla 3.1.3(b) («servicios multiplataforma») deja usar en la app lo comprado en la web, *si
  también se ofrece como compra dentro de la app*. Hay hilos del foro de Apple que discuten si
  una app gratis sin ningún mecanismo de compra puede apoyarse en ella. Son relatos de
  desarrolladores, no postura oficial. **Supuesto de la v1: en iOS hace falta IAP.**

### Android

- Fuera de los mercados con «billing choice» (UE/EEE, Reino Unido, EE. UU., Australia y Japón
  según el blog y la ayuda de Google; México no aparece, **verificar**), Play exige su sistema de
  cobro para bienes digitales y prohíbe dirigir a pagos externos.
- **Decidido por Luis (2026-12-04): Android v1 cobra Lecta+ con Google Play Billing.** Quien ya
  paga en la web (Stripe) lo tiene en la app sin volver a pagar. La prueba inversa de 14 días
  sigue igual, porque la concede el servidor.

### Play Billing en Android v1

- **Plugin `Billing`** en el puerto `Platform`, con contrato común para Play Billing y, más
  adelante, StoreKit: `products()`, `purchase(productId)`, `restore()`, `manage()` (abre la
  gestión de suscripciones de la tienda). Play Billing Library vigente en Kotlin; la clase de
  dominio lleva pruebas JVM.
- **Productos** en Play Console: Lecta+ mensual y anual, precio en MXN equivalente a Stripe
  ($59 / $499, **verificar** puntos de precio con IVA). **Sin oferta de prueba de la tienda**: la
  prueba inversa del servidor ya da Lecta+, y una oferta la duplicaría.
- **Vínculo compra–cuenta:** `obfuscatedAccountId` = hash del `userId` de Lecta en cada compra.
  El servidor rechaza un token cuya cuenta no coincida con la sesión.
- **Verificación en el servidor, nunca en el cliente:** la app manda el `purchaseToken` a una
  ruta nueva (`POST /api/billing/play/verify`). El worker lo consulta en la Google Play Developer
  API (`purchases.subscriptionsv2`) con una cuenta de servicio (secret nuevo), escribe el plan y
  **reconoce la compra** (`acknowledge`) antes de 3 días, o Google la reembolsa sola.
- **Cambios de estado:** Real-time Developer Notifications por Pub/Sub con push a una ruta del
  worker que verifica el JWT de Pub/Sub. Cada aviso se reconsulta en la API (renovación,
  cancelación, periodo de gracia, retención de cuenta, revocación) con el mismo guardia de orden
  que `stripe_event_created`.
- **Proveedor:** integración directa (decisión 4), sin SDK de terceros, con el mismo estilo de
  `billing.ts`/`stripe.ts`.
- **Pruebas:** licencias de prueba en Play Console y la pista de prueba cerrada (la misma de los
  12 testers).

### Superficie de código que cambia dentro de la app

Todo lo que muestra precio, botón de pago o invitación a comprar tiene que ramificar con un
`isNativeShell()`: en la app, el botón abre la compra de Play y nunca Stripe ni un enlace a la
web. Llamadas que usan `PlanNote`, `TrialEndSheet`,
`TrialWarningNote`, `TrialStatusLine` o `CarneSheet` (al 2026-12-04):

`App.tsx`, `Account.tsx`, `CarneSheet.tsx`, `TrialEndSheet.tsx`, `TrialWarningNote.tsx`,
`TrialStatusLine.tsx`, `Shelf.tsx`, `Journey.tsx`, `GamePanel.tsx`, `CompanionCloset.tsx`,
`SectionPreview.tsx`, `AttachBookSheet.tsx`, `WordPanel.tsx`, `ResumeSessionOverlay.tsx`,
`reader/ReaderOverlays.tsx`, `reader/ReaderNotices.tsx`, `notebook/FreeModes.tsx`,
`notebook/PracticeCard.tsx`.

Llaman a `/api/billing/checkout` o `/portal`: `ReaderCard.tsx` y `TrialEndSheet.tsx`. También
cambian los textos con precio («$59 MXN», «ahorras $209 al año», `ReaderCard.tsx`): en la app,
el precio sale de `products()` de la tienda, nunca de una cifra fija. Una prueba debe fallar si
aparece un `href`/`fetch` a `billing/checkout` o `billing/portal` con `isNativeShell()`
verdadero.

### Cambios en el servidor (Android v1 y, después, iOS)

- **Migración nueva (038).** `lecta_user_plan` tiene forma de Stripe. Hacen falta columnas
  `store` (`stripe`/`app_store`/`play`) y `store_original_transaction_id`. Se aplica con el
  procedimiento de `AGENTS.md`: desbloquear `schema_locked`, `db:migrate`, volver a bloquear,
  mirar `SHOW JOBS` antes, primero en `lecta_dev` y en `lecta` solo con autorización.
- **Entrada de eventos:** RevenueCat (un webhook para ambas tiendas) o directo (App Store Server
  Notifications v2 y Google RTDN por Pub/Sub). Ambas escriben con `upsertPlanFromStripe`
  generalizado y el mismo guardia de orden de eventos (`stripe_event_created`).
- **Doble suscripción** (Stripe y tienda a la vez): gana el vencimiento más lejano, y la app avisa
  para que el usuario cancele una. Ninguna de las dos se cancela sola.
- **Borrado de cuenta:** `cancelBillingForDeletion` no puede cancelar una suscripción de App
  Store o Play desde el servidor. El flujo de borrado debe decir cómo cancelarla en Ajustes de la
  tienda (Apple también lo pide).
- **Prueba inversa contra oferta de la tienda:** la prueba de 14 días del servidor ya da Lecta+.
  Una oferta introductoria de la tienda la duplicaría. Propuesta: sin oferta introductoria en la
  tienda.
- **Comisión:** 15 % en el Small Business Program de Apple. Google anunció en 2026 un 10 % de
  servicio en suscripciones, con detalles por mercado pendientes (**verificar** ambas cifras para
  México). Los precios de tienda en MXN incluyen IVA y la tienda lo entera. Si la comisión se
  calcula sobre el precio sin IVA, $59 MXN al mes dejan unos 59 / 1,16 × 0,85 ≈ **$43 MXN**, no
  $50 (**verificar** el manejo del IVA en cada tienda).

## Sesión y enlaces del correo

Problema de las dos arquitecturas: el enlace mágico y el de verificación abren el **navegador**,
así que la sesión se queda en Safari/Chrome y no en la app.

- **Universal Links (iOS) y App Links (Android)** sobre las rutas de verificación de
  `/api/auth/*` y `/?abrir=`.
- Archivos `apple-app-site-association` (sin extensión, `application/json`) y
  `assetlinks.json` bajo `/.well-known/`. Cómo servirlos está **por comprobar**:
  - `/.well-known/*` no está en los negativos de `run_worker_first` (`wrangler.jsonc`), así que
    pasa primero por el worker y luego cae a `env.ASSETS`. Como con `!/tts/*`, para que una regla
    de `public/_headers` aplique hay que añadir `!/.well-known/*`, o bien servir los dos archivos
    desde el worker con `Content-Type` explícito.
  - Comprobar que Vite y la subida de assets de Wrangler no se saltan un directorio que empieza
    con punto.
  - Comprobar que el fallback SPA no devuelve `index.html` si el archivo falta.
  - `isProbePath` no lo toca. En workers.dev la ruta sin extensión recibe 301 a `lectal.app`,
    que es el dominio que Apple y Google consultan.
- Con A: la app recibe el enlace, llama ella misma a la verificación y guarda el token *bearer*.
- **Sign in with Apple no hace falta:** Lecta solo usa correo y contraseña o enlace mágico, sin
  inicio de sesión social (guía 4.8).
- **El borrado de cuenta dentro de la app** (exigido por Apple) ya existe.

## Audio en segundo plano (spike, sin garantía)

- **iOS:** Kitten corre como WASM en un worker, movido por JS y Web Audio dentro de WKWebView.
  **No está establecido** que WebKit lo mantenga vivo con la pantalla bloqueada aunque la app
  declare `UIBackgroundModes: audio` y active `AVAudioSession` con categoría `playback`. El spike
  mide si una sesión de voz neural sigue 5 minutos bloqueada. Respaldo si falla:
  `AVSpeechSynthesizer` nativo para la voz del sistema en segundo plano. La neural quedaría solo
  en primer plano. Si el spike sale bien, `IS_IOS` (`ttsSpeech.ts`), que hoy deshabilita
  «Escuchar en segundo plano», necesita una excepción para `isNativeShell()`.
- **Android:** con la Activity en segundo plano, el WebView puede pausar timers. Hace falta un
  servicio en primer plano de tipo `mediaPlayback`, el permiso `FOREGROUND_SERVICE_MEDIA_PLAYBACK`
  (Android 14) y su declaración en Play Console. Se mide igual que en el Z Flip5 (ver «Audio en
  segundo plano» en `AGENTS.md`), comparando el RTF de Kitten con la app oculta.

## Requisitos de las tiendas

- **Google Play:** cuota única de $25 USD. Una **cuenta personal** creada después del
  2023-11-13 necesita una **prueba cerrada con al menos 12 testers durante 14 días seguidos**
  antes de pedir acceso a producción. Las cuentas de organización están exentas según fuentes
  secundarias (**verificar**). Declaraciones de permisos (`ACCESS_NOTIFICATION_POLICY`, servicio
  en primer plano) y ficha de seguridad de datos coherente con `LegalNotice`.
- **App Store:** $99 USD al año. Etiquetas de privacidad, revisión de 3.1.1 (IAP), 4.2 (función
  mínima) y 5.1.1(v) (borrado de cuenta). El entitlement de Screen Time no se pide en la v1.

## Fases

1. **Spike Android (1–2 días, en rama propia):** Capacitor con assets empaquetados en el Z Flip5.
   Comprueba la sesión *bearer*, Turnstile (y si pasa con un `server.hostname` propio),
   `AutomaticZenRule` con apagado programado y audio con servicio en primer plano. Sale con un sí
   o un no por punto.
2. **Android v1:** puerto `Platform`, `apiUrl()` con su regla de lint, sesión *bearer*, Retiro
   con «No molestar», App Links, CORS/`trustedOrigins`, mínimo de versión, Play Billing con la migración
   038 y sus rutas del worker, y la prueba cerrada de 14 días.
3. **Spike iOS:** audio con pantalla bloqueada (decide si vale la pena), Universal Links y
   sesión.
4. **iOS v1:** StoreKit sobre el mismo plugin `Billing` y la misma migración 038, Focus Filter,
   App Intent y guía de Atajos.
5. **Después:** Screen Time en iOS.

## Decisiones para Luis

1. ~~¿iOS entra al plan?~~ **Decidido:** Android primero, contratos listos para iOS.
2. **Live Updates** (paquete web firmado, servido desde R2) o solo publicaciones en la tienda con
   mínimo de versión. La arquitectura A ya está decidida.
3. ~~Solo consumo o Play Billing~~ **Decidido:** Play Billing en Android v1. Los eventos `app:*`
   de la app llevan su propio `source` en `PLAN_SOURCES` para que `retention:stats` separe la
   conversión en la tienda de la web.
4. ~~Proveedor de IAP~~ **Decidido (2026-12-04):** integración directa con Google Play, sin
   RevenueCat. StoreKit se integrará también directo cuando llegue iOS.
5. **Cuentas de desarrollador.** Luis figura como persona física. Una cuenta de organización en
   Play pide número D-U-N-S de una persona moral, así que el camino realista es la cuenta
   personal con la prueba de 12 testers durante 14 días. En la App Store, una cuenta individual
   muestra su nombre legal como vendedor.
6. **Turnstile en la app:** atestación nativa (Play Integrity / App Attest, igual en las dos
   plataformas, con una verificación propia en el worker) o la alternativa que salga del spike.

## Fuentes

- Android 15, cambios de comportamiento («No molestar» y reglas implícitas):
  https://developer.android.com/about/versions/15/behavior-changes-15
- `AutomaticZenRule`: https://developer.android.com/reference/android/app/AutomaticZenRule
- App Review Guidelines (3.1.1, 3.1.3): https://developer.apple.com/app-store/review/guidelines/
- Foros de Apple sobre 3.1.3(b), relatos de desarrolladores y no postura oficial:
  https://developer.apple.com/forums/thread/828238 ·
  https://developer.apple.com/forums/thread/825551
- Entitlement de enlace externo por país (fuente secundaria):
  https://newly.app/how-to/app-store-external-purchase-link
- Billing choice de Google Play: https://support.google.com/googleplay/android-developer/answer/16497028 ·
  https://android-developers.googleblog.com/2026/06/play-expanded-billing.html
- Prueba cerrada de 12 testers: https://support.google.com/googleplay/android-developer/answer/14151465
- Capacitor, `server.url` no es para producción: https://capacitorjs.com/docs/config ·
  https://capawesome.io/blog/the-right-way-to-update-your-capacitor-app-remotely/ (proveedor)
- Better Auth en Capacitor (`bearer`, `trustedOrigins`; fuente secundaria):
  https://capgo.app/blog/how-to-use-better-auth-in-capacitor-apps/
- Service workers en WKWebView y `WKAppBoundDomains`: https://developer.apple.com/forums/thread/781744

## Resultado del spike (2026-12-05)

Rama `feat/android-spike`, un commit por punto. Dispositivo: Z Flip5 (SM-F731B), Android 17,
WebView 158.0.8127.92, APK **debug** con assets empaquetados (`webDir: dist/client`, origen
`https://localhost`). Capacitor **8** (la 9.1 exige `compileSdk` 37 y el SDK local llega a 36).
Capturas y trazas en `artifacts/android-spike/` (carpeta ignorada por git). Sondas reproducibles en
`scripts/android-spike/`.

**No se hizo deploy, ni migración, ni secrets.** Todo lo que toca la API se probó contra un
`vite preview` local (base `lecta_dev`) con `adb reverse tcp:5188`, no contra `lectal.app`: el
worker de producción aún no tiene CORS ni `bearer()`.

| # | Punto | Resultado | Evidencia |
|---|---|---|---|
| 1 | Arranque con assets empaquetados | **Sí**, con una excepción | Bienvenida, estantería, importar EPUB (`scroll.epub`), abrir y leer: ok. `p1-shelf.png`, `p1-reader.png`. **Voz del sistema: NO.** El WebView de Android no trae `speechSynthesis` (`typeof speechSynthesis === "undefined"`), así que `isTtsSupported()` es falso y el controlador no arranca. |
| 2 | Sesión bearer, CORS, `trustedOrigins` | **Sí, solo `sign-in/email`** (contra worker local; el enlace mágico abre Chrome, no la app, no hay App Links, y en producción alta y enlace mágico exigen captcha: hoy solo entra quien ya tiene cuenta verificada con contraseña) | `POST /api/auth/sign-in/email` desde `https://localhost` devuelve `set-auth-token`; el token se guarda cifrado (AES-GCM, clave en Android Keystore; `shared_prefs/lecta_session.xml` solo tiene texto cifrado) y tras `force-stop` la sesión sigue (`document.cookie` vacío, `localStorage` sin token). Preflight: `https://localhost` → 204 con `authorization, x-lecta-user-id, x-lecta-reset, x-captcha-response, x-lecta-client`; `https://evil.com` → sin `access-control-allow-origin`. Pruebas: 2 en `app.test.ts`. |
| 3 | Turnstile | **No con la clave real en `https://localhost`; sí con `server.hostname = "lectal.app"`** | `localhost` + sitekey real → error `110200` (dominio no permitido) en 0,7 s; sitekey de prueba → token de 21 caracteres que el servidor rechaza. Con `server.hostname: "lectal.app"` + sitekey real → **token de 858 caracteres en 3,4 s**. No se verificó el token contra `siteverify` (no hay secret). |
| 4 | «No molestar» | **Sí**, con límites | `AutomaticZenRule` «Lectura con Lecta» (`ZenRule … STATE_TRUE`, `zen_mode=1`), sin tocar el filtro global. Permiso `ACCESS_NOTIFICATION_POLICY` concedido por ti en Ajustes. Sin permiso: `{"state":"no-permission"}`, nada se activa. **Matar el proceso a mitad** (`kill -9`, app en Inicio): la alarma de seguridad apagó la regla a las 00:17:16 con plazo 00:16:15 (ventana de ~2 min). **`force-stop`**: Android borra las alarmas y la regla **se queda activa** (zen=1); `cleanup()` al abrir la apaga (`cleaned:true`, zen=0). 10 pruebas JVM de `FocusRuleController`. |
| 5 | Voz neural en segundo plano | **Sí el servicio; la velocidad, no** | `PlaybackService` (`foregroundServiceType=mediaPlayback`; arrancado por CDP, **no** conectado a `useReaderTts`): `isForeground=true`, tipo `0x2`. Con la app en Inicio 100 s, el renderer pasa a `foreground-boost` (no a `background`) y la sesión de medios sigue. Kitten (libro en inglés): RTF mediano **1,28 en primer plano y 1,22 en segundo**, ~1,8 frases/10 s en segundo plano. **No degrada en segundo plano, pero RTF >1 supera `NEURAL_SLOW_RTF` (1,0): la app se pasaría sola a la voz del sistema** y en el Chrome del mismo móvil `AGENTS.md` midió 4,5 frases/10 s. |

### Hallazgos que cambian la fase 2

1. **Voz del sistema nativa.** Hace falta un plugin `TextToSpeech` (Kotlin) para `speak`/`getVoices`,
   o decidir que en la app solo hay voz neural. Sin eso, `speakWord`, el repaso en audio y el
   respaldo por velocidad (`neuralSlowDemoted`) no tienen a dónde caer. El spike deja un
   `speechSynthesis` inerte en `native.ts` solo para poder medir; no es camino de v1.
2. **Rendimiento de Kitten en WebView** (RTF ~1,25 frente a ~0,3 en Chrome): causa **sin
   investigar** (frases de ~10 palabras, móvil cargando al 50 %, WebView 158 sin hilos WASM
   comprobados). Hay que repetir la medición contra Chrome en el mismo momento antes de
   comprometer la voz neural en la v1. Si el WebView no alcanza, el respaldo es el plugin del punto 1.
3. **Turnstile.** Dos caminos probados solo en el cliente: (a) `server.hostname = "lectal.app"`
   pasa el widget, pero Capacitor intercepta **todo** `https://lectal.app/*` como asset local, así
   que la API tendría que ir a otro host (`lecta.luis-sg9915.workers.dev`, que hoy redirige solo
   páginas), el origen de la app pasaría a ser `https://lectal.app` y `trustedOrigins`/CORS lo
   tendrían que admitir, y suplanta el dominio de producción dentro del WebView. (b) **Play
   Integrity**: la app pide un token con `IntegrityManager.requestIntegrityToken(nonce)` (Google Play
   Services, `cloudProjectNumber` de un proyecto de Google Cloud con la API activada) y lo manda en
   una cabecera; el worker lo manda a `playintegrity.googleapis.com/…:decodeIntegrityToken` con una
   cuenta de servicio (secret nuevo) y comprueba `appIntegrity`, `deviceIntegrity` y el nonce. Sustituye
   al plugin `captcha` de Better Auth solo para el cliente nativo. No se implementó.
4. **Rutas relativas que no pasan por `fetch`.** El envoltorio de `window.fetch` del spike cubre
   `fetch`/`accountFetch`, pero las portadas son `<img src="/api/catalog/…/cover">` y devuelven
   el `index.html` del asset loader (200, no imagen). `apiUrl()` explícito de la fase 2 tiene que
   cubrir también `src`, `href` y `Worker`/`importScripts`.
5. **`customFetchImpl` en `authClient`.** `better-auth` captura `fetch` al crear el cliente, antes de
   que `native.ts` cargue. Se resolvió con `fetchOptions.customFetchImpl: (...a) => window.fetch(...a)`.
6. **`/models/*`, `/tts/*` y `/dict/*` sin CORS** (y `authorization`/`x-lecta-client` fuerzan preflight que los assets no atienden: fuera de `/api/` no mandar cabeceras propias). Remotos desde `https://localhost` fallarían. El spike los
   empaquetó en los assets del APK solo para medir. Fase 2: CORS también en `/models/*` y cabecera
   en `_headers` para `/tts/*`, o empaquetarlos.
7. **Alarma de seguridad.** `setAndAllowWhileIdle` deja hasta 1 h de margen; `setWindow(…, 60 s)`
   quedó en ~2 min reales **con `kill -9` y sin Doze**; en Doze puede diferirse más (sin medir). Tras
   `force-stop` o reinicio la alarma se pierde: segunda defensa, `LectaConditionService.onConnected`
   reconcilia el plazo (apaga si venció, reagenda si no; con pruebas JVM, **sin probar en el teléfono**),
   y el Retiro debe llamar `cleanup()` en cada apertura.
8. **Plugin `Focus` aún no conectado** al Retiro de `Reader.tsx`; el spike lo llama por CDP.
9. **Registro de plugins en debug**: Capacitor escribe en logcat el resultado de `SecureSession.get`
   (el token). Poner `loggingBehavior: "none"` en `capacitor.config.ts` de release.
10. **JS inicial: 188,26 → 188,57 kB** (+0,31 kB, margen 16,43 kB; `hasOpenOverlay` de `history.ts` sacó ese módulo a un chunk compartido de arranque). Por la regla de «no crecer» queda
    pendiente recuperar ~0,12 kB en la fase 2 (el coste es la comprobación nativa de `main.tsx` y
    `customFetchImpl`).
11. **Android 17 / `targetSdk` 36**: el spike compila con `compileSdk`/`targetSdk` 36 (≥ 35 exigido para
    `AutomaticZenRule`). Un `targetSdk` 37 exigirá platform 37 en el SDK.
12. **Notificación del servicio.** No se pidió `POST_NOTIFICATIONS` en ejecución; el servicio corre
    igual pero la notificación puede quedar oculta en Android 13+. La v1 debe pedir el permiso.

### Revisión con Opus (2026-12-05)

Aplicado: `bearer({ requireSignature: true })`; `set-auth-token` solo para peticiones de la app
(`isNativeAppRequest`: origen de `APP_ORIGINS` + `x-lecta-client: android/…`), porque `bearer()` lo añade
a toda respuesta que fija cookie y la web no debe poder leerlo desde JS; borrado del token en sign-out,
delete-user y 401; wrapper de `fetch` que conserva `body`/`signal` de un `Request`; `createRule()` sin
excepciones al puente; `SessionStore` limpia un cifrado corrupto. **`bearer()` cambia el modelo de sesión
de la web (cabecera extra en respuestas, aunque ya filtrada): tenerlo presente al autorizar el deploy.**
Para la fase 2, sin aplicar: `trustedOrigins`/CORS con `https://localhost` en producción no identifica a
Lecta (limitarlo por variable de entorno; la identidad de la app es Play Integrity); `cors` va después del
`bodyLimit` de `/api/ai/*` (el 413 sale sin ACAO); `startForegroundService` desde segundo plano y `stop()` con
el servicio muerto lanzan excepciones en Android 12+; `installNative` sin timeout; reformateo ajeno.

### Sin probar

- Controles de bloqueo de pantalla y pantalla bloqueada (exige tu PIN; `AGENTS.md` ya dice que la
  neural aguantó ~90 s en Inicio y que bloquear quedó sin repetir).
- Reinicio del teléfono con la regla activa.
- Release firmado, R8, App Links, Play Integrity real, Play Billing.
- Que el audio **se oiga**: el spike midió síntesis y reproducción por `AudioContext`, no escucha humana.
- El token de Turnstile contra `siteverify`, y todo contra `lectal.app` real (CORS/bearer sin deploy).
- Importar un libro de la cuenta (R2) y el sync completo; solo se probaron sesión, estantería, EPUB local y lectura.

### Lo que necesito de ti para la fase 2

1. **Cuenta de Play Console** (personal, $25 USD) y decisión de la prueba cerrada de 12 testers × 14 días.
2. **Cuenta de servicio de Google** (Play Developer API + Play Integrity) y su secret en el worker
   (`wrangler secret put`, tuyo), más el proyecto de Google Cloud con Play Integrity activado.
3. **Autorización de deploy** del worker con CORS + `bearer()` + `APP_ORIGINS` (hoy solo en la rama).
4. **Decisión de Turnstile** en la app: Play Integrity (recomendada, común a iOS con App Attest) o
   `server.hostname` propio (descartada aquí por suplantar el dominio).
5. **Decisión de Live Updates** (sigue abierta, decisión 2) o solo tienda + mínimo de versión.
6. **Voz**: ¿plugin `TextToSpeech` nativo o solo voz neural en la app? Depende de repetir la medición
   de Kitten (hallazgo 2).
7. **Autorización de la migración 038** en `lecta_dev` y, después, en `lecta`.

## Barrido de usabilidad del envoltorio (2026-12-05, Opus)

Luis reportó: sin pantalla completa y «atrás» cierra la app desde el lector. Barrido de solo lectura
con Opus sobre toda la app.

**Corregido y probado en el Z Flip5** (commits de la rama):
- **Atrás** (`@capacitor/app`, `installBackButton` en `native.ts`): sin listener, Capacitor cerraba la
  actividad en **todas** las pantallas aunque `lib/history.ts` tuviera capas abiertas. Ahora una capa
  (`history.state.lecta`) hace `history.back()` y su `popstate` la cierra; en la raíz la app pasa a segundo
  plano (`minimizeApp`, la voz y la posición siguen vivas). Medido: lector → atrás → estantería → atrás →
  launcher con el proceso vivo.
- **Edge-to-edge**: `viewport-fit=cover` **solo en el `index.html` empaquetado en la app** (`scripts/cap-sync.mjs`, `pnpm cap:sync`: en la web cambiaría `env(safe-area-inset-*)` en iOS y Chrome edge-to-edge, y inyectarla en ejecución no sirve porque SystemBars la lee al cargar; medido: 0 px inyectada tarde, top 31 px / bottom 15 px con la meta empaquetada), clase `native-shell` en `<html>`, padding superior
  en `body` y `.reader-bar`, y un velo bajo la barra de estado para que el texto no se mezcle con sus iconos.
  En la web las variables no existen y las reglas `.native-shell` no actúan.
- **Pantalla completa**: `BridgeWebChromeClient` cancelaba `requestFullscreen` al instante. `native.ts` lo
  puentea a `SystemBars.hide()/show()` (barras transitorias), con `document.fullscreenElement` y
  `fullscreenchange` coherentes, así que el control del lector y el Retiro funcionan sin tocar código web.
  Medido: `fullscreenElement` verdadero y barras ocultas.
- **Color de los iconos de las barras** sigue al tema de la app (luminancia del fondo), no al modo del sistema.

**Pendiente (orden de la revisión):**
1. *Bloqueante.* Registro y enlace mágico fallan: `localhost` usa la sitekey de prueba y el servidor la rechaza
   (hallazgo 3 del spike); solo entra quien tiene contraseña.
2. *Alta.* Correos abren el navegador, no la app (sin App Links ni `appUrlOpen`); retorno del pago de Stripe
   sin `resume` que refresque el plan, y **Play prohíbe cobrar fuera de Play Billing** (bloquea publicar).
3. *Alta.* Voz del sistema muda (stub inerte, sin `SpeechSynthesisUtterance`): plugin `TextToSpeech`.
4. *Alta.* `<img src="/api/…">` (portadas de Explora) y `sendBeacon` no pasan por el wrapper de `fetch`: `apiUrl()`.
5. ~~Descargas y Web Share~~ **resuelto** (sección siguiente).
6. *Alta.* «Ver con mi libro» del Kindle abre `localhost/k/preview` dentro del WebView: URL absoluta + `@capacitor/browser`.
7. *Media.* Wake lock (la pantalla se apaga en el Retiro), recordatorios de hábito (`serviceWorker.ready` no
   resuelve), maleta sin conexión (supone SW), filtro MIME de `.srt`, ActionMode del sistema sobre los tiradores
   propios, `100vh` → `100dvh`, `env(safe-area-inset-bottom)` sin respaldo para WebView < 140, bordes laterales
   en horizontal, pantalla externa y modo Flex del Flip, splash con el color del papel, doble «atrás» con aviso.

### Descargas y Compartir (2026-12-05)

`src/client/platform/files.ts` (cargado solo en nativo, sin tocar código web): el WebView no implementa
`navigator.share` y `<a download>` sobre un blob no hace nada. `installFiles()` define `navigator.canShare/share`
y envuelve `HTMLAnchorElement.click` (y el clic del usuario en `a[download]`): escribe el archivo en la
caché de la app (`@capacitor/filesystem`, `share/<sello>/<nombre>`, sin permisos de almacenamiento), abre la
hoja de compartir del sistema (`@capacitor/share`: «Guardar en Drive/Archivos», WhatsApp, Gmail…) y borra la
carpeta después. Cancelar = `AbortError`, como la API web. Debería cubrir respaldo y CSV (`export.ts`), «Exportar .md», postales, ex libris y retrato del gato, que usan esos dos
caminos (**no verificado con los botones reales, solo con el mismo patrón**). Probado en el Z Flip5: un CSV y una imagen
por `navigator.share({files})` abren la hoja con nombre y miniatura correctos, `canShare` es verdadero y cerrar la
hoja da `AbortError`. Tras la revisión: solo se interceptan `blob:` y `data:` (nunca `/api/…`), la carpeta de
caché no se borra al compartir (la app destino lee la URI después) sino al compartir de nuevo si tiene más de 10 min,
y un fallo distinto de cancelar avisa con `alert` en vez de callar. **Sin probar:** guardar de verdad en Drive,
archivos grandes (base64 en memoria, ~3-4 copias: pendiente escribir por trozos o poner tope) y los botones reales.

### Portadas y retorno de Stripe (2026-12-05)

- **`<img src="/api/…">` y `sendBeacon`** (`src/client/platform/assets.ts`, solo nativo): el WebView resolvía esas
  rutas contra el servidor local de assets y devolvía el `index.html`. Se parchean el setter `HTMLImageElement.src`
  y `setAttribute("src")`: las rutas `/api/…` se piden por el `fetch` envuelto (con el bearer, así también valen
  las portadas de libros propios) y se pintan como blob, con caché por ruta; un fallo dispara `error`. `sendBeacon`
  a `/api/…` pasa a `fetch` con `keepalive`. **Probado en el Z Flip5:** en Explora las 12 imágenes pasaron a `blob:`
  y ninguna conserva `/api/` en el atributo. **Sin cubrir:** `srcset`, `background-image` en CSS y `<source>`;
  tampoco comprobé una portada de libro propio (necesita sesión con libros en R2).
- **Ciclo de vida** (`installLifecycle`): el WebView no emite `pagehide` ni `visibilitychange` en segundo plano. En
  `pause` se simula `pagehide` (guarda posición y sincroniza lo pendiente); en `resume` se simula `online`, que
  hace que App ejecute `runFullSync` (consulta `/api/account/state` y publica el plan; amortiguado a una por minuto)
  y se repite una vez a los 65 s por si el webhook de Stripe tarda. Sin importar `idb`/`account-plan` desde nativo:
  hacerlo movió módulos al arranque (+1,6 kB de JS inicial, medido). **Medido en el Z Flip5:** Inicio y volver
  dispara `GET /api/account/state` al instante y otro a los ~65 s. **No probado con un pago real.**
- **Pendiente de política:** el checkout de Stripe sigue siendo `location.assign` y en el WebView abre el
  navegador; el `success_url` vuelve al navegador, no a la app (necesita App Links, hallazgo 4 del barrido). Google
  Play prohíbe cobrar suscripciones digitales fuera de Play Billing: **bloquea publicar** hasta tener Play Billing
  (fase 2) o esconder el cobro en nativo.

### Calor (2026-12-05, Opus + medición)

Luis sintió el móvil caliente al leer mucho rato. Medido en el Z Flip5 con la estantería quieta (`top`):
**renderer 63–72 %, proceso de la app 69–80 %, SurfaceFlinger ~40 %**. Desactivar todas las animaciones CSS bajó
el renderer a 4,5 %; la causa son las animaciones infinitas del gato (respiración, cola, parpadeo, paseo) sobre
hijos de SVG, que este WebView no compone en la GPU. Con el arreglo (`html.native-shell`, `game.css`): **app 4,7 %,
renderer 3,6 %, SF 3,3 %** en reposo. En el lector el renderer ya estaba en ~3,5 % (no hay animaciones activas).
Además, el WebView nunca pasaba a `hidden` (los temporizadores del lector, latidos de la voz y wake lock seguían
con la app en segundo plano): `installLifecycle` ahora simula `document.hidden`/`visibilityState` y despacha
`visibilitychange` en `pause`/`resume` (medido: `hidden=true` en Inicio, `false` al volver).
**Sin medir / sospechas de Opus que quedan:** voz neural con RTF > 1 (CPU al máximo toda la sesión, y sin
`speechSynthesis` nativo no hay respaldo audible), `backdrop-filter` del dock del lector y del gato mini,
`--grain` (feTurbulence) del `body` al desplazar, instalación del diccionario en el hilo principal (ahora que
CORS la deja pasar: 4,8 MB, 126 905 lemas), wake lock durante toda la lectura (diseño de la web), y los dos
`runFullSync` por `resume`. La medición del LMR-LX9 (Huawei, el móvil de Luis) queda pendiente: no estaba conectado.

### Pendiente de probar, revisado (2026-12-05)

Probado: CORS de `/dict` (SHA-256 `516f010b…` igual al de `DICTIONARY_PACKS`), `/tts` (3 276 800 bytes) y
`/models` (24 369 971 bytes) desde el origen de la app; el botón real «Descargar mis datos (JSON)» de Tú abre la
hoja de compartir con `lecta-respaldo-2026-12-05.json`; insets en Herbario y Tú.
Sigue sin probar: Retiro con «No molestar» (`Focus` no está conectado a `Reader.tsx`), `AudioService` conectado
a `useReaderTts`, reinicio con la regla activa, guardar de verdad en Drive, archivos grandes, pantalla bloqueada,
lector en modo páginas con `padding-top`, Dialog/Sheet a pantalla completa, modo Flex y pantalla externa del
Flip, giro a horizontal, portada de libro propio en R2, pago real de Stripe, y todo en el LMR-LX9.
