# Línea base (V0 del plan v2) — 2026-12-14

Fase V0 de `docs/designs/2026-12-14-plan-v2-habito-y-superficies.md`. Medido contra
`lecta` (producción) con `pnpm retention:stats --weeks 8|30` y
`pnpm landing:stats --days 30|90`, ambos de solo lectura. Excluye cuentas de prueba
(`@smoke.test`, `@example.com`, `smoke%`; 3 excluidas). Casi toda la ventana
es anterior a Folio Editorial y «Tu gato» en Tú (en producción desde `7cddf905`,
2026-12-14, o algún deploy inmediatamente anterior sin anotar).

## Retención por cohorte (30 semanas)

| semana | altas | activadas | D1 | S1 (días 1–7) | D8–30 | prueba → pago |
|---|---|---|---|---|---|---|
| 2026-09-28 | 1 | 1/1 | 0/1 | 0/1 | 1/1 | — |
| 2026-10-05 | 2 | 2/2 | 1/2 | 1/2 | 0/2 | — |
| 2026-10-19 | 1 | 1/1 | 0/1 | 0/1 | 1/1 | — |
| 2026-11-09 | 1 | 1/1 | 0/1 | 0/1 | — | 0/1 |
| 2026-11-23 | 1 | 0/1 | 0/1 | 0/1 | — | 0/1 |

- **6 cuentas reales en total** (4 `founder_lifetime`, 2 `free`).
- Activas: 2 en 7 días, 4 en 30 días (las de 7 días son ambas fundadoras).
- **Prueba → pago: 0/2.** Ninguna cuenta vio el fin de prueba, el muro ni el checkout
  (`lecta_plan_events`): E9–E12 no han tenido a quién mostrarse.
- Ninguna alta desde el 2026-11-23 (3 semanas).

## Landing (`lecta_landing_daily`, datos desde el 2026-11-15)

| fuente | vistas | demo | guarda | CTA | signup | CTA/vista | signup/vista |
|---|---|---|---|---|---|---|---|
| direct | 12 | 1 | 0 | 5 | 0 | 41.7 % | 0 % |

- Clics por CTA: `nav` 3 · `hero` 1 · `try-es` 1.
- 30 y 90 días dan lo mismo: las 12 vistas caben en el último mes.

## Señales de producto

| evento | total | trial | free | plus |
|---|---|---|---|---|
| `app:audio-review` | 14 | 1 | 0 | 13 |

Es el único evento `app:*` registrado; casi todo de cuentas Plus/fundador.

## Lectura

1. **No hay base estadística.** Con 6 cuentas y 12 visitas en un mes, ninguna tasa
   (D1, S1, conversión, CTA/vista) significa nada: un usuario mueve el número 17–50
   puntos. Las metas relativas del plan v2 («sube frente a V0») no se pueden evaluar.
2. **El cuello de botella es el tráfico, no la activación ni la monetización.** 12
   visitas en 30 días y 0 altas en 3 semanas. Optimizar landing (V2), cuenta al guardar
   (V3) o la sesión de hoy (V5) mejora un embudo por el que hoy no pasa nadie.
3. **Lo que sí se puede usar:** evidencia cualitativa. Con 4–6 personas reales, una
   conversación o una sesión observada aporta más que cualquier métrica de V1.

## Consecuencias para el plan v2

- V1 (métricas de sesión) sigue valiendo como instrumentación, pero sus cifras no
  decidirán nada hasta tener del orden de 50–100 altas por cohorte mensual.
- Hace falta una fase de **distribución** que el plan v2 no tiene (en E1–E18 era E17,
  `/nivel` SEO, ya desplegada sin tráfico medible aquí).
- Criterios de salida provisionales: cualitativos (test de 5 s, sesiones observadas) en
  lugar de porcentajes, hasta que haya volumen.
