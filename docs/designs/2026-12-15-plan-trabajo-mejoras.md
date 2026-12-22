# Plan de trabajo de Lecta: lectores primero

Creado el 2026-12-15 y **reescrito el 2026-12-22**. La versión anterior queda en git (`fdd8354`).
Este es el único plan vigente: decide el orden de trabajo. El detalle de las fases de producto
V5–V9 sigue en `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`.

## 1. Por qué cambia el orden

- Al 2026-12-14 había 6 cuentas reales, 12 visitas a la landing en 30 días y 0 de 2 pruebas
  convertidas en pago (`docs/metricas/2026-12-linea-base.md`). Falta gente, no funciones.
- El plan v2 ponía las conversaciones con lectores antes de la landing, y el primer canal antes de
  las dos fases siguientes. El código se desplegó el 14 y 15 de diciembre; las conversaciones y el
  canal no tienen evidencia en el repo.
- El plan original (2026-09-26) ya pedía restauración probada, alertas de costo, consentimiento
  para la IA y revisión de guías antes de abrir la beta. Se perdieron en el camino.

## 2. Reglas

1. **Código de producto congelado** hasta el punto de control del 25 de enero (§4). Se permiten:
   las tareas de la etapa 1, los errores que impidan leer, entrar o conservar datos, y los de seguridad.
2. **Un frente a la vez.** No se abre una etapa de producto con otra a medias.
3. **Se cierra con evidencia escrita**, no con una casilla. Lo que no se probó se anota como no probado.
4. **Con pocas cuentas, deciden las observaciones**, no los porcentajes. Hasta unas 50 altas al mes
   las métricas solo se registran.
5. Migraciones, secrets, deploys y escrituras en producción requieren autorización de Luis.

## 3. Etapas

| Etapa | Fechas | Responsable | Resultado |
|---|---|---|---|
| 0. Escuchar | 22 dic – 3 ene | Luis | 5 conversaciones y público elegido |
| 1. Preparar la llegada | 22 dic – 3 ene | Código, con decisiones de Luis | Datos, privacidad y cobro comprobados |
| 2. Traer lectores | 4 – 24 ene | Luis | 3 canales probados y 5 sesiones observadas |
| Punto de control | 25 ene | Luis | Seguir, corregir o parar |
| 3. Una mejora de producto | Desde el 25 ene | Código | La que pida la evidencia |

Las etapas 0 y 1 van en paralelo. Las fechas son una propuesta: dependen de las horas semanales de
Luis (decisión 1). Si se retrasan, se mueve la fecha; no se salta la etapa.

### Etapa 0. Escuchar

| # | Tarea | Se cierra cuando |
|---|---|---|
| 0.1 | 5 conversaciones de 15–20 min. Primero, las personas con cuenta que acepten; el resto, lectores que no conozcan Lecta. Preguntas: qué leen, qué hacen con una palabra desconocida, cómo llegaron, por qué dejaron de abrir Lecta y cómo la explicarían | `docs/investigacion/2026-12-conversaciones.md` tiene frases textuales, sin nombres ni correos |
| 0.2 | **Probar la promesa central** con esas 5 personas: enseñarles las palabras que Lecta sugiere para un capítulo y contar cuántas ya conocían | Hay un porcentaje por persona en el mismo documento. Meta original: al menos 60 % de las sugeridas no eran conocidas |
| 0.3 | Elegir **un** público (decisión 2) | Está escrito en `PRODUCT.md`; landing y publicaciones le hablan a él |

### Etapa 1. Preparar la llegada

Las tareas 1.1 a 1.5 se cierran antes de publicar en el primer canal.

| # | Tarea | Se cierra cuando |
|---|---|---|
| 1.1 | **Restauración.** Averiguar qué respaldos ofrece el plan de CockroachDB y restaurar en una base aparte, nunca sobre `lecta`. Definir qué pasa si se pierden los EPUB de R2 | Existe `docs/restauracion.md` con pasos, duración, pérdida máxima de datos y resultado de la prueba |
| 1.2 | **Aviso de IA. Implementado en local el 2026-12-22, sin desplegar.** Nada sale hacia la IA sin un «sí»: la pregunta aparece en el primer uso (`src/client/lib/ai-consent.ts`) y el aviso nombra a los proveedores | `LegalNotice.tsx` describe lo que hace la app: estado inicial, qué se envía, a quién y cómo apagarlo; con prueba |
| 1.3 | **Guías de Comunidad. Implementado en local el 2026-12-22, sin desplegar.** Compartir deja la guía pendiente; Luis la aprueba o retira en el panel de análisis (`src/worker/community-review.ts`). Al desplegar, las guías ya compartidas dejan de verse hasta aprobarlas | Una guía no aprobada no aparece en el listado, y `docs/retiro-de-contenido.md` dice quién retira, cómo y dónde se registra |
| 1.4 | **Compra real** de Lecta+ hecha por Luis: pagar, ver el plan activo, cancelar y ver cómo caduca | El resultado está en `docs/checklist-pre-lanzamiento.md` (I2) |
| 1.5 | **Costo.** Anotar el gasto mensual de CockroachDB separando POS de Lecta, y el de IA; fijar un tope y un aviso | Hay cifras y tope en `docs/costos.md`, y el aviso está configurado |
| 1.6 | **Deploy seguro.** `pnpm run deploy` corre `gate` y se niega a subir si el CI del commit no está en verde. Prever una salida manual para emergencias | Un intento con CI rojo se detiene |
| 1.7 | **Documentos.** Mover la bitácora de deploys de `AGENTS.md` a `docs/deploys.md`; marcar como históricos `plan.md`, `plan2.md` y `ROADMAP-LECTA.md`; poner al día el checklist de lanzamiento | `AGENTS.md` conserva solo reglas y el último deploy; ningún otro documento se declara plan vigente |

### Etapa 2. Traer lectores

Se aprovecha enero, cuando mucha gente se propone leer más o aprender inglés.

| # | Tarea | Se cierra cuando |
|---|---|---|
| 2.1 | Alta de `lectal.app` en Google Search Console, envío del sitemap y prueba del enlace de `/inicio/` en WhatsApp. Conviene hacerlo antes del 4 de enero | Search Console acepta el sitemap y WhatsApp muestra título e imagen |
| 2.2 | Tres canales, uno por semana (4, 11 y 18 de enero). Luis publica como creador y respeta las normas de cada comunidad. Enlaces: `/nivel/?utm_source=…` o `/inicio/?utm_source=…` | `docs/metricas/distribucion.md` tiene una fila por publicación: fecha, canal, mensaje, visitas, altas y comentarios |
| 2.3 | 5 sesiones observadas con personas nuevas, sin ayudarles: explicar qué es Lecta tras 5 segundos en la landing; llegar al primer párrafo; consultar una palabra; guardarla y encontrarla al crear cuenta; encontrar «Escuchar» y «Repasar» | `docs/investigacion/2027-01-sesiones-observadas.md` dice cuántas de 5 lograron cada tarea y dónde dudaron |
| 2.4 | Probar en iPhone y Z Flip5 que la voz suena, y en el Z Flip5 que se puede compartir hacia la PWA instalada | `docs/auditoria/superficies-2026-12.md` está al día |
| 2.5 | Cada lunes, `pnpm landing:stats --days 7` y `pnpm retention:stats` | La cifra semanal está en `distribucion.md` |

Los tropiezos se anotan y no se corrigen en caliente, salvo los que permite la regla 1.

## 4. Punto de control: 25 de enero

Umbrales propuestos; Luis los confirma antes del 4 de enero (decisión 5). Son para decidir el
siguiente paso, no una prueba estadística. «Vuelve» significa abrir y leer otro día dentro de los 7
siguientes al alta; quien se registre después del 17 de enero aún no cuenta.

| Lo que se vea | Qué se hace |
|---|---|
| Algún canal trae visitas (referencia: 200 al mes en total) y al menos 3 personas nuevas vuelven | Insistir 4 semanas en ese canal (hasta el 21 de febrero) y abrir la etapa 3 |
| Llegan visitas, pero casi nadie crea cuenta o vuelve | Corregir el tropiezo más repetido de las sesiones; no se construye nada nuevo |
| La mayoría de las palabras sugeridas ya eran conocidas | Mejorar la predicción antes que cualquier otra función |
| Ningún canal trae visitas | Cambiar mensaje o público y repetir una sola ronda de 3 semanas |
| La segunda ronda tampoco funciona | Parar el desarrollo y decidir si Lecta sigue como producto o como proyecto personal |

## 5. Etapa 3: una mejora, elegida por la evidencia

Se abre **una**. La siguiente espera a que 5 personas hayan usado la anterior durante 7 días.

| Si la evidencia muestra… | Se construye |
|---|---|
| Leen una vez y no vuelven | V5, «Sesión de hoy» |
| Se confunden con tinta, sellos y rangos | V6, una sola recompensa visible |
| No encuentran sus palabras o se pierden en Camino | V7, navegación |
| Abandonan porque los libros son largos | V8, lecturas de 10 minutos |
| 2 o más de 5 no descubren cómo consultar una palabra | V9, pista única al abrir el libro |

Notas de V5 que no hay que perder:

- Una tarjeta en Biblioteca con una acción principal, «Hoy: 10 min · seguir *X*», y hasta 3 palabras
  de repaso si hay vencidas. Sin culpa y sin cifras de racha.
- La duración se guarda en `dailyGoalMs` (`reading-goal.ts`; admite 1, 3, 5 y 10 min). Ese valor
  también decide qué día cuenta para la meta semanal: subirlo la vuelve más exigente.
- El anillo de «Hoy» sustituye al de meta semanal de Biblioteca; no pueden convivir dos reglas.
- El anillo sigue la duración elegida. La métrica norte no cambia, y ambas cifras se reportan aparte.
- «Dosis de hoy: 5 palabras» (`AppNav.tsx`) debe usar la misma cifra que la tarjeta.
- Carga bajo demanda, sin migración, con pruebas unitarias, de interfaz y e2e de humo.
- Se cierra si 4 de 5 personas explican qué cierra el anillo y 3 de 5 lo cierran 3 días o más.

## 6. Qué no se hace ahora

- **Google Play y App Store.** Sin cuenta de desarrollador, Play Billing ni prueba cerrada. La app
  Android se queda como está y no recibe trabajo nuevo; el canal es la web instalable.
- Funciones nuevas de cobro, hasta que hayan vencido al menos 30 pruebas.
- Trabajo nuevo en Kindle, gato o voz, salvo los errores que permite la regla 1.
- Refactor de `Reader.tsx` y limpieza del código apagado de «Series y películas».
- Anuncios de pago y prensa.
- Separar el léxico de producción de `lecta_dev` y crear un entorno de staging. Son riesgos conocidos;
  se revisan en el punto de control. Mientras tanto, ninguna prueba escribe en `lexicon_*`.

## 7. Decisiones de Luis

| # | Decisión | Antes de | Recomendación |
|---|---|---|---|
| 1 | Horas semanales disponibles | 27 dic | Repartirlas primero entre conversaciones y canales |
| 2 | Público principal | 3 ene | Hispanohablantes que quieren leer en inglés, si las conversaciones no dicen otra cosa |
| 3 | IA encendida de inicio o preguntar la primera vez | Resuelta el 22 dic | **Aprobado:** preguntar la primera vez, nombrando al proveedor |
| 4 | Guías de Comunidad: pausar las nuevas, revisar antes de publicar o limitar a dominio público | Resuelta el 22 dic | **Aprobado:** solo dominio público y revisión de cada una; consultar a un abogado antes de abrir a libros comerciales |
| 5 | Umbrales del punto de control | 3 ene | Los de §4 |
| 6 | Primer canal | 3 ene | Una comunidad donde Luis ya participe |
| 7 | Tope mensual de gasto | 3 ene | Fijarlo después de ver las cifras de 1.5 |

## 8. Verificación de cambios de código

- `pnpm gate` en verde y CI de `main` en verde después del push; el gate local no corre e2e.
- El e2e de la superficie tocada, cuando exista.
- Tras un deploy autorizado: comprobación en `lectal.app` y registro de lo que quedó sin probar.

## 9. Ya cerrado de la versión anterior

- CI de `main` en verde (`25626f1`, corrida 49695174273; E2E 50/50).
- POST a páginas responde 303 (`5f849a3`, versión `242c07ee`).
- Contraste del aviso de error de «Tu Kindle».
- Los eventos de métricas siguen contando el día en UTC.
