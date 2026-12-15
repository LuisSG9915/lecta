# Plan v2: distribución, superficies y hábito

Propuesta del **2026-12-14**. Sustituye el orden de trabajo de
`docs/designs/2026-11-26-direccion-creativa-elevacion.md` (E1–E18) para lo que viene;
sus reglas inquebrantables (§2) siguen vigentes y se heredan tal cual.

## 1. Punto de partida

E1–E18 ya están construidas (commits `c496796`, `d165ee7`, `3586f8c`, del 2026-11-27) y
desplegadas desde la v0.2.16. Eso incluye la monetización completa: correo del Día 15
(`trial-end-email.ts`), oferta de 72 h (`STRIPE_COUPON_TRIAL_END_ID`), aviso `past_due`,
pase anual (`mode: "payment"` en `billing.ts`), postales, Exlibris, `/nivel`, audio
nocturno, el filtro «Lecturas de 10 min» de `DiscoverRail.tsx` y artículos por URL con
`share_target` (`public/manifest.webmanifest`, `src/client/lib/share-target.ts`). También
está la continuidad `?probar=` → cuenta (`RESUME_TRIAL_BOOK_KEY` en `App.tsx`).

Folio Editorial (`463ac16` y siguientes) y «Tu gato» en Tú (`0607224`) están en producción
desde el deploy `7cddf905` (2026-12-14) o alguno inmediatamente anterior sin anotar. La
línea base de V0 cubre sobre todo lo que los usuarios vieron antes de esos cambios.

Conclusión: **no falta construir módulos, falta que llegue gente, que los vea y que formen un hábito.**
Este plan no añade monetización: mide la que ya existe.

Cuatro problemas a resolver. El primero lo mostró V0 (`docs/metricas/2026-12-linea-base.md`):

0. **Tráfico.** 12 visitas a la landing en 30 días, 6 cuentas reales en total y ninguna
   alta desde el 2026-11-23. Sin visitas, mejorar el embudo no cambia nada medible.
1. **Visibilidad.** Funciones valiosas existen pero no están a un toque. Por ejemplo,
   `?probar=` está en la landing como sección secundaria (líneas 471–476 de
   `marketing/landing/index.html`); el hero, la barra de navegación, el CTA fijo y el
   cierre piden «Crear mi cuenta gratis».
2. **Hábito.** No hay una unidad diaria. Lecta ofrece opciones y métricas, pero no dice
   «hoy, esto, 10 minutos».
3. **Medición.** `retention:stats` mide cohortes por alta (D1, S1, D8–30), pero no
   sesiones cerradas por semana ni el tiempo hasta guardar la primera palabra. Sin eso
   no se puede juzgar ni el hábito ni la monetización ya desplegada.

## 2. Métrica norte

**Lectores activos semanales con al menos una sesión cerrada.** Una sesión cerrada es
cualquiera de estas en el mismo día:

- un capítulo terminado (`completeChapterTo`), o
- ≥ 10 minutos de lectura o escucha (`lecta_user_activity`), o
- un repaso terminado con ≥ 1 palabra (`lecta_user_reviews`).

Métricas de apoyo:

- **TTFW** (tiempo hasta la primera palabra guardada desde el alta): meta < 60 s
  en la mediana de la cohorte.
- **D1 y D7** por cohorte (ya existen en `retention:stats`).
- **% de sesiones con audio.**
- **Capítulos terminados por semana** por lector activo.

No son métricas norte: tiempo en la app ni número de funciones usadas.

### Cómo se decide mientras no haya volumen

Con 6 cuentas, una persona mueve cualquier tasa entre 17 y 50 puntos. Hasta tener unas
**50 altas al mes** (orden de magnitud, no umbral estadístico):

- las fases salen por **criterios cualitativos**: tareas observadas, test de 5 segundos y
  comprobaciones en dispositivo;
- una **sesión observada** es una persona ajena al proyecto que intenta una tarea
  concreta sin ayuda; se anota dónde duda y qué dice. Cinco por ronda bastan para ver los
  tropiezos repetidos;
- las métricas de arriba se registran, pero no aprueban ni descartan una fase.

Al superar ese volumen se fija una línea base nueva y vuelven las metas numéricas.

## 3. Fases

Una fase = un commit atómico, con `pnpm gate` en verde (§2 del plan anterior). Las
fases marcadas **[Decisión]** no se ejecutan hasta que Luis apruebe la fila de §5.

### V0. Línea base (sin código) — hecha el 2026-12-14

- **Qué:** correr `pnpm retention:stats --weeks 8` y `pnpm landing:stats --days 30`
  (solo lectura) y guardar el resultado en `docs/metricas/2026-12-linea-base.md`, con
  conversión prueba → pago de las cohortes que ya vieron E9/E10 (pruebas vencidas
  desde el 2026-12-08).
- **Salida:** documento con D1, S1, D8–30, conversión prueba → pago y clics `cta:try-*`
  frente a `cta:*` de cuenta. Sin esa tabla, ninguna fase posterior tiene contra qué
  compararse.

### D1. Escuchar a los lectores que ya existen (sin código)

- **Qué:** Luis conversa 15–20 min con las personas reales que aceptan (hay 6 cuentas;
  alguna puede ser suya). Preguntas: cómo llegaron, qué leían, cuándo dejaron de abrir
  Lecta y cómo se la explicarían a un amigo.
- **Salida:** `docs/investigacion/2026-12-conversaciones.md`, sin nombres ni correos, con
  al menos 3 conversaciones (o la nota de que no se consiguieron), las frases textuales
  con que describen Lecta y una hipótesis de a quién buscar primero. Alimenta las
  Decisiones #2 y #7.

### D2. Que se pueda encontrar y enlazar — archivos desplegados el 2026-12-14

Falta: Search Console y la vista previa en WhatsApp (los hace Luis).

- **Hallazgo (2026-12-14):** `lectal.app/robots.txt` y `/sitemap.xml` responden 200 con
  el HTML de la app (fallback SPA): no existen. La raíz `/` es la app; la landing vive en
  `/inicio/`. `/inicio/` y `/nivel/` sí tienen título, `canonical` y `og:image`, y
  respondieron 200 a peticiones con el user-agent de WhatsApp, Facebook y Twitter.
- **Qué:**
  - publicar `robots.txt` y un `sitemap.xml` con `/inicio/` y `/nivel/`;
  - dar de alta `lectal.app` en Google Search Console y enviar el sitemap (lo hace Luis).
  - La landing (pie) y `/nivel/` ya se enlazan entre sí; no hay que tocarlo.
- **No hacer:** páginas en masa por libro. Se evalúan si Search Console muestra búsquedas.
- **Salida:** ambos archivos se sirven con su tipo correcto, Search Console confirma
  `/inicio/` y `/nivel/` como indexables, y un enlace pegado en WhatsApp muestra título
  e imagen.

### D3. Semana suave en comunidades [Decisión #7, #8]

Retoma «Lanzamiento gradual» de `docs/checklist-pre-lanzamiento.md`. Va **después de V2**,
para no gastar las primeras visitas en una landing que pide cuenta antes de enseñar nada,
y con V1 desplegada, para que esas altas queden medidas.

- **Qué:** un canal a la vez, una semana cada uno. Luis publica en persona, dice que es el
  creador y respeta las normas de autopromoción de cada comunidad. Dos ganchos:
  - `/nivel/`: «¿puedo leer este libro en inglés?», útil sin cuenta;
  - `/inicio/`: leer ya un clásico y consultar las palabras difíciles.
- **Medición:** cada publicación lleva su `?utm_source=<canal>`. `pnpm landing:stats` ya separa
  por fuente. Los enlaces van a `/inicio/?utm_source=…` o `/nivel/?utm_source=…`, que registran la visita.
  Esas páginas lo pasan a la app como `src`; la app no registra visitas: un enlace directo a
  `/?probar=…&src=…` solo se vería si termina en alta.
- **Registro:** `docs/metricas/distribucion.md`, una fila por publicación: fecha, canal,
  gancho, visitas, altas y comentarios útiles.
- **Salida:** 3 canales probados y uno elegido para insistir 4 semanas, o la conclusión
  escrita de que ninguno trajo visitas y por qué. Referencia: pasar de 12 a ≥ 200 visitas
  al mes.
- **No hacer:** anuncios de pago ni prensa hasta que desconocidos completen la tarea de V2.

### V1. Métricas de sesión en `retention:stats` — desplegada el 2026-12-14 (`8463d6c8`)

- **Hueco de datos:** el servidor no sabe cuándo se termina un capítulo
  (`completeChapterTo` corre en el cliente y `lecta_user_positions` guarda solo la última
  posición) ni si un intervalo fue lectura o escucha (`lecta_user_activity` no tiene
  columna de modo). Por eso V1 añade dos eventos por cuenta a `lecta_plan_events` (035,
  ya en producción), en la lista cerrada de `src/worker/landing-events.ts`:
  - `app:chapter-closed`, al salir del tramo del capítulo (`chapterClosedBy`): pasar de
    sección, avance de la voz (`advanceOrEnd`, que no usa `completeChapterTo`), última
    página o colofón. Una vez por capítulo y apertura; portada e índice no cuentan;
  - `app:listen-session`, al sumar 1 min con la voz en marcha, pausas excluidas.
  Sin migración: la tabla ya cuenta `hits` por día y evento.
- **Qué:** extender `scripts/retention-stats.mjs` (solo lectura, sin PII) con:
  - sesiones cerradas por semana por cuenta, según la definición de §2, desde
    `app:chapter-closed`, `lecta_user_activity` (minutos) y `lecta_user_reviews`;
  - TTFW por cohorte: `min(lecta_user_words.saved_at) − user.createdAt`, con piso en 0
    (las palabras migradas desde la base anónima pueden ser anteriores al alta);
  - % de días con `app:listen-session` sobre los días con sesión cerrada.
- Los eventos solo cuentan desde su deploy: la primera semana completa con ellos es la
  línea base real de la métrica norte.
- **Salida:** el reporte imprime las cuatro métricas de §2 por cohorte y una prueba en
  `scripts/` fija el cálculo con filas sintéticas.
- **Límites conocidos:** un libro con todos los capítulos en una sola sección (Alma vasca)
  cuenta uno al final; saltar al final y pulsar «Siguiente» cuenta; el Kindle no emite
  eventos; lo leído sin red o sin sesión no suma capítulo; el día es UTC y cambia a las
  18:00 de Ciudad de México.

### V2. Landing: probar primero, cuenta después [Decisión #1, #2] — desplegada el 2026-12-15 (`a266b385`)

Hecha con las opciones recomendadas de las decisiones #1 y #2, por confirmar. Falta la
salida: test de 5 segundos y sesiones observadas.

- **Qué:** en `marketing/landing/index.html` invertir la jerarquía de CTA:
  - hero y CTA fijo → «Leer *Marianela* ahora» (`/?probar=marianela`, o el libro de la
    Decisión #1), con un enlace secundario al clásico en inglés;
  - «Crear cuenta gratis» queda como botón secundario en hero, barra y cierre;
  - el titular promete comprensión y hábito (Decisión #2), no arquitectura (gato,
    FSRS, IA, Kindle quedan más abajo).
  - Audio **no** va en el hero (ver V4).
- **No tocar:** la app, el flujo de cuenta ni el diseño de planes. `?probar=` ya cubre
  la lectura sin cuenta.
- **Salida:** test de 5 segundos con 5 personas: al menos 4 dicen qué es Lecta y qué harían
  primero. En sesión observada, al menos 4 de 5 llegan a leer el primer párrafo sin ayuda.
  Se registran `cta:try-*` y `signup`, sin meta.

### V3. Cuenta al guardar la primera palabra — desplegada el 2026-12-15 (`9fc20b39`)

- **Qué:** en modo `trial` (sin sesión), al guardar la primera palabra se guarda en
  local como hoy y además aparece una hoja no bloqueante: «Crea tu cuenta para no
  perder esta palabra». Cerrarla deja seguir leyendo; no vuelve a salir en la misma
  sesión. Al cerrar el libro, el aviso actual de `Welcome` sigue igual.
- **Eventos (anónimos, `lecta_landing_daily`):** `app:trial-word-saved`,
  `app:trial-signup-prompt`, `app:trial-signup-prompt-cta`.
- **Salida:** ninguna lectura queda interrumpida (prueba: la hoja no roba el foco del lector
  ni bloquea el dock). En sesión observada, al menos 4 de 5 entienden que la palabra ya se
  guardó y para qué sirve la cuenta, y quien la crea encuentra su palabra y su libro.

### V4. Auditoría de superficies + «Escuchar» en la tarjeta — programada el 2026-12-15, sin desplegar

- **Hecho:** tabla en `docs/auditoria/superficies-2026-12.md`; «Escuchar» y «Repasar» a un
  toque desde la estantería. **Falta:** sonido en un iPhone y en el Z Flip5, `share_target`
  con la PWA instalada y la sesión observada.

- **Qué (auditoría, sin código):** tabla en `docs/auditoria/superficies-2026-12.md` con
  las funciones de mayor valor y los toques que hoy cuestan desde la estantería y desde
  el lector: leer sin cuenta, escuchar, pegar texto / compartir, guardar palabra,
  repaso del día. Meta: ≤ 1 toque cada una.
- **Qué (código):** las dos peores de la tabla. «Escuchar» en la tarjeta del libro de
  la estantería es candidata segura:
  - abre el lector y arranca el TTS con lo que el dispositivo aguante: voz del sistema
    por defecto; neural solo si el modelo ya está descargado y no está degradada
    (`neuralSlowDemoted`);
  - no promete segundo plano donde no aplica (`IS_IOS`, voz del sistema).
- **Verificar `share_target`** con la PWA instalada en el Z Flip5 (compartir un
  enlace HTTPS desde otra app abre `ArticleImportSheet`; hoy el texto sin enlace se ignora). Sin código nuevo si funciona.
- **Salida:** tabla publicada; las dos funciones elegidas a ≤ 1 toque. En sesión
  observada, al menos 4 de 5 encuentran «Escuchar» sin ayuda; suena en un iPhone y en el
  Z Flip5.

### V5. Sesión de hoy [Decisión #3]

- **Qué:** una tarjeta en Biblioteca, arriba, con una sola acción principal:
  «Hoy: 10 min · seguir *X*» y, si hay vencidas, «+ repaso de N palabras» (N ≤ 3).
  Un anillo que se cierra con la sesión cerrada de §2.
  - Reutiliza lo que ya hay: última posición, `reviewQueue` (`learn.ts`), minutos de
    `reading-activity`, «Escuchar» de V4.
  - Es **gratis**. No depende de `GET /api/study-plan` (Lecta+): el plan de estudio
    sigue como extra de pago.
  - Sin culpa: si ayer no se cerró, no se dice. Sin cifras de racha en la tarjeta.
  - Lazy, dentro del presupuesto de `check:size`.
- **Salida:** 5 personas la usan 7 días. Al menos 4 explican qué cierra el anillo sin que
  se les diga, y al menos 3 lo cierran 3 días o más. Se les pregunta qué las hizo volver o
  no. Los anillos cerrados por semana se registran con V1, sin meta.

### V6. Un solo sistema de recompensa en primera capa [Decisión #4]

- **Qué:** poda de UI, no de código. En la primera capa (Biblioteca, lector, cabecera
  de Camino) solo quedan el anillo de V5 y el gato. Tinta, sellos, rango, cofres y
  Exlibris pasan a un cajón «Más» dentro de Camino. Nada se borra ni se pierde:
  los datos y las pantallas siguen.
- **Salida:** prueba de UI que fija qué indicadores aparecen en cada capa; en
  sesión observada, nadie pregunta qué significa un marcador de la primera capa y quien ya
  usaba Lecta encuentra sus sellos en «Más».

### V7. Navegación comprensible [Decisión #5]

- **Qué:** test de 5 segundos (5–8 personas fuera del proyecto) sobre
  `Biblioteca · Herbario · Camino · Tú` frente a `Biblioteca · Palabras · Camino · Tú`.
  Cambiar la etiqueta en `AppNav.tsx` solo si gana la alternativa. Las 5 pestañas de
  Camino se pliegan a 3 visibles + «Más».
- **No hacer:** quitar un destino. Pasar a 3 destinos solo con evidencia de V1 y del test.
- **Salida:** resultado del test escrito en el documento de la fase; si cambia la
  etiqueta, los literales de las pruebas se actualizan en el mismo commit.

### V8. Contenido de 10 minutos [Decisión #6]

- **Qué:** ampliar el contenido del filtro «Lecturas de 10 min» (`DiscoverRail.tsx`) con relatos y textos breves de dominio
  público. Cada título pasa la misma auditoría de derechos que
  `docs/auditoria/derechos-2026-11-16.md` (sin introducciones, notas ni ilustraciones
  de autores muertos después de 1924) y el mismo flujo de limpieza
  (`scripts/catalog-debrand.mjs`, `catalog/v2/`).
- **Salida:** ≥ 15 textos nuevos de < 10 min por idioma; en sesión
  observada, al menos 3 de 5 terminan uno de una sentada.

### V9. Descubrimiento de la consulta (condicional)

- **Qué:** solo si en las sesiones de V2 o V3 al menos 2 de 5 no descubren cómo
  consultar una palabra (con volumen: mediana de TTFW > 3 min). Pista animada la primera
  vez que el lector abre un libro («Mantén pulsada una palabra para ver su
  significado»), una sola vez por cuenta. El doble toque como alternativa se evalúa
  aparte: choca con pasar página y con la selección nativa de iOS, y necesita prueba
  en dispositivo antes de diseñarlo.
- **Salida:** repetida la tarea con 5 personas nuevas, al menos 4 consultan una palabra sin
  ayuda.

## 4. Orden y paralelismo

```
V0 (hecha) ─┬─► D1 ─► V2 ─┐
            ├─► D2        ├─► D3 ─► V3 ─► V4 ─► V5 ─► V6
            └─► V1 ───────┘
V7, V8: cuando haya hueco          V9: si la consulta no se descubre
```

- **D1, D2 y V1 pueden empezar ya** y en paralelo.
- D1 va antes de V2: la promesa del hero debe salir de cómo lo dicen los lectores.
- D3 es el punto de control. Si ningún canal trae visitas, se revisan mensaje y público
  antes de construir V5 y V6.
- V4 antes de V5: la sesión de hoy reutiliza «Escuchar».
- D3 no termina en una semana: el canal elegido sigue mientras se construyen V3–V6.

**Monetización:** sin trabajo nuevo. E9–E12 no se han mostrado aún a nadie.
Revisarlas cuando al menos 30 pruebas hayan vencido; solo entonces decidir si la oferta de 72 h o el correo del Día 15 se
ajustan, se mantienen o se apagan.

## 5. Decisiones que requiere Luis

| # | Desbloquea | Decisión | Opciones (recomendación marcada) |
|---|---|---|---|
| 1 | V2 | Libro del CTA principal de la landing | **(Recomendada) *Marianela* (es) con enlace secundario a *Alice* (en)** / Solo inglés / Elegir por idioma del navegador |
| 2 | V2 | Promesa del hero | **(Recomendada) «Lee libros de verdad sin soltar el hilo»** (no nombra el gesto: V9 puede cambiarlo) / «10 minutos al día que te hacen entender más» / Otra |
| 3 | V5 | Duración por defecto de la sesión de hoy | **(Recomendada) 10 min, ajustable en Tú** / 5 min / 15 min |
| 4 | V6 | Qué queda en primera capa además del anillo | **(Recomendada) Solo el gato** / Gato + tinta |
| 5 | V7 | Etiqueta del destino de palabras | **(Recomendada) Decidir con el test de 5 s** / Mantener «Herbario» sin test |
| 6 | V8 | Idioma prioritario del contenido de 10 min | **(Recomendada) Inglés primero** / Español primero / Ambos a la par |
| 7 | D3 | A quién buscar primero | **(Recomendada) Hispanohablantes que quieren leer en inglés** (`/nivel/` les habla directo); confirmar con D1 / Lectores de clásicos en español / Anglohablantes que aprenden español |
| 8 | D3 | Primer canal | **(Recomendada) Una comunidad de Reddit o Facebook donde Luis ya participe** / Video corto (TikTok, Reels) / Grupos de WhatsApp y conocidos |

## 6. Qué queda fuera de este plan

- Fetch de URLs y extractor de artículos: ya existen (E18); no se amplían.
- Series y películas, código dormido de pantalla: no se toca ni se limpia.
- Kindle: se mantiene estable, no se promociona al público general.
- Nuevas tablas o migraciones: ninguna prevista. Si una fase la necesitara, se detiene
  y se pide autorización.
