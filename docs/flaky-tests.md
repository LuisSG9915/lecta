# Registro y Gestión de Flaky Tests en Lecta

Este documento define la política oficial del equipo de ingeniería para la detección, aislamiento y remediación de pruebas intermitentes (*flaky tests*) en la suite de pruebas automatizadas de Lecta.

---

## 1. Política de Estabilidad

> **Regla de oro:**
> *"3 retries en 2 semanas -> se aisla con fixme y se corrige"*

1. **Mitigación transitoria en CI:**
   - La suite en GitHub Actions ejecuta Vitest con `retry: 1` (`vitest.config.ts`), permitiendo mitigar fallos transitorios atribuibles a variabilidad de scheduling en runners con 2 vCPUs sin bloquear despliegues críticos.
   - En entornos locales de desarrollo, `retry` permanece en `0` para que cualquier fallo se manifieste de forma inmediata.

2. **Detección y Registro:**
   - Si una prueba pasa únicamente en el segundo intento (reintento) o falla de forma intermitente en CI/local, el desarrollador o responsable de guardia debe registrar el incidente en la tabla de seguimiento.

3. **Criterio de Aislamiento:**
   - Si una prueba acumula **3 retries o fallos en una ventana de 2 semanas**, la prueba **debe marcarse inmediatamente como aislada** usando `test.fixme(...)` o `it.fixme(...)`.
   - Se prohíbe el uso de `test.skip` sin contexto: `test.fixme` señala explícitamente una prueba rota pendiente de arreglo.
   - Toda prueba marcada con `fixme` debe enlazar a una entrada en este documento y un issue o tarea de resolución prioritaria.

4. **Remediación:**
   - Se debe identificar la causa raíz y refactorizar la prueba o el código de producción bajo prueba.
   - Una vez estabilizada (validada con `vitest run --repeat 10` sin fallos), se remueve el `.fixme` y se actualiza el estado a `Resuelto` en este registro.

---

## 2. Taxonomía de Causas Raíz

| Categoría | Manifestación Típica | Estrategia de Solución |
|---|---|---|
| **Timer** | `setTimeout`, `setInterval`, desfases con `vi.useFakeTimers()`, microtasks pendientes tras `act()`, o asunciones de reloj de pared en máquinas lentas. | Usar `vi.runAllTimers()`, `vi.advanceTimersByTime()`, o sustituir timeouts fijos por polling determinista con `waitFor(...)`. |
| **JSDOM** | Fugas de memoria del DOM emulado, APIs de navegador inexistentes o mockeadas a medias (`HTMLCanvasElement`, `matchMedia`, `IntersectionObserver`, `AudioContext`), o eventos de ventana persistentes entre tests. | Limpieza estricta en `afterEach`, mocks robustos en `setupFiles`, o delegar suites puras de backend/worker a entorno `'node'`. |
| **Race Condition** | Transacciones concurrentes en IndexedDB (`idb`), mutaciones sin esperar promesas (`missing await`), orden impredecible de eventos o reconciliación de React 19. | Encadenar promesas correctamente, sincronizar transacciones IDB y envolver actualizaciones de estado en `act(async () => ...)`. |

---

## 3. Plantilla de Registro

Al documentar un nuevo caso, añade una fila a la tabla usando la siguiente estructura:

| Campo | Descripción |
|---|---|
| **Archivo** | Ruta relativa al archivo de prueba (`src/...`) |
| **Test** | Nombre completo del bloque `describe > test` |
| **Causa Raíz** | `Timer`, `JSDOM`, o `Race Condition` (con breve explicación técnica) |
| **Estado** | `Bajo Observación`, `Aislado (fixme)`, o `Resuelto` |
| **Fecha de Detección** | Fecha ISO (YYYY-MM-DD) del primer incidente registrado |
| **Reintentos (2 sem)** | Contador de reintentos observados en las últimas 2 semanas |
| **Notas / PR** | Enlace al PR de fix, issue o detalles adicionales |

---

## 4. Tabla de Seguimiento Activa

| Archivo | Test | Causa Raíz | Estado | Fecha Detección | Reintentos (2 sem) | Notas / PR |
|---|---|---|---|---|---|---|
| *(Ejemplo / Plantilla)* | *`src/client/example.test.ts` > `caso intermitente`* | *Timer: debounce sin drenar microtasks* | *Resuelto* | *2026-10-28* | *1* | *Drenado con `vi.runAllTimers()`* |
| `e2e/reader-position.spec.ts` | `Lecta — la última posición real del lector > reabrir el libro devuelve el mismo punto` | **Race Condition** (entorno): la webServer del arnés corre con `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgresql://mock:mock@localhost:5432/mock`, así que toda ruta con base responde 500/502 y el arranque de la pestaña compite con ese tráfico; en corridas combinadas con `smoke-journeys` el tab de Chromium a veces se cierra (`page.evaluate: Target page, context or browser has been closed`) antes de montar `.reader`. | `Bajo Observación` | `2026-10-29` | `2` | La prueba reintenta la importación una vez y adjunta el estado de pantalla (`pantalla: {...}`) al mensaje de fallo. Pasa sola de forma consistente (`--repeat-each=4` → 4/4). Falta correr el e2e contra una base real o mockear `**/api/**` para quitar el ruido de raíz. |
| `e2e/reader-position.spec.ts` | `Lecta — la última posición real del lector > salir con el atrás del navegador conserva el punto de lectura` (`:290`) | **Race Condition** (defecto de la app, confirmado): al reabrir, el salto de scroll de la estantería podía llegar con el lector montado y sin texto; el guardado perezoso (400 ms) escribía el principio del capítulo antes de que se leyera la fila con el punto real. | `Resuelto` | `2026-11-19` | `4` | Runs 44442854830, 44561047678 y 49689705222, más un fallo local el 2026-12-14. `capturePosition` devuelve `null` si no hay texto montado. Guardia determinista: «un scroll con el libro aún sin texto no pisa el punto guardado». |
| `src/client/App.test.ts` | `App · aviso de conflicto de posición > atrás cierra solo la capa del aviso y deja el libro abierto` (`:372`) y `App · cuenta obligatoria > sin sesión y en línea muestra la bienvenida y no la estantería` (`:481`) | **Timer / Race Condition** (sin confirmar): las pruebas esperan con `flush()` = un solo `setTimeout(0)` dentro de `act` (y `waitWelcome`, 50 de esos). `history.back()` de jsdom despacha `popstate` en una tarea propia y, bajo carga (4 workers + build en un portátil de 8 GB), el `setTimeout(0)` puede vencer antes: aserción inmediata con `.dialog-scrim` aún montado, o `.welcome` sin pintar. Dos pruebas distintas del mismo archivo, siempre bajo `pnpm gate`. | `Bajo Observación` (mitigado 2026-11-23) | `2026-11-23` | `2` | **Mitigación:** `waitUntil` (sondeo cada 20 ms, tope ~2 s) en las dos pruebas y en `waitWelcome`; 2 gates completos y 7 corridas del archivo sin fallos. Pasar a `Resuelto` si no reaparece en 2 semanas. Corridas de `pnpm gate` durante el refactor de `app.ts`/`Reader.tsx` (logs `artifacts/test-failures/2026-11-23T07-39-37-369Z.log` y `…T07-49-22-230Z.log`); ninguna toca el cliente de esas pruebas. Pasa sola (`vitest run src/client/App.test.ts` 34/34) y en el gate siguiente. El resto de las ~60 llamadas a `flush()` del archivo siguen con la espera única: si otra prueba falla igual, aplicarle `waitUntil`. Al tercer fallo en 2 semanas: `it.fixme` y arreglo. |
| `src/client/components/ScreenShelf.test.ts` | `ScreenShelf > un episodio ya preparado ofrece «Ver palabras» por el mismo flujo` | **Race Condition** (sin confirmar en CI): la hoja calcula el hash con `crypto.subtle`, que resuelve en otro hilo; un solo `flushDeep()` puede no alcanzarlo con el runner cargado. | `Bajo Observación` | `2026-12-15` | `1` | Falló en el run 49617566124, también en el reintento. La prueba ahora sondea con `vi.waitFor`. Pasar a `Resuelto` si no reaparece en 2 semanas. |
| `src/client/components/ScreenShelf.test.ts` | `ScreenShelf > «Otro episodio» fija el idioma y preselecciona el siguiente con ✓` | **Race Condition** (confirmada): la misma que la fila anterior. Retrasar 25 ms `crypto.subtle.digest` la reproduce y solo cae esta prueba. | `Bajo Observación` | `2026-12-22` | `1` | Falló en el run 51165434877 (PR #27), también en el reintento; el mismo commit pasó en el 51165447816. Ahora sondea con `vi.waitFor`. Pasar a `Resuelto` si no reaparece en 2 semanas. |
| `e2e/reader-plates.spec.ts` | `Lecta — láminas al final del spine > en páginas, la última página no entra en láminas y ofrece el colofón` (`:55`) | **Race Condition** (defecto de la app): al entrar en la última sección, el conteo provisional de 1 página mostraba «Fin del libro» antes de medir, y la prueba lo tomaba por el final. | `Resuelto` | `2026-12-04` | `3` | Runs 47281861813, 47486578838 y 49686848864. `useReaderSectionLoader` deja el conteo en 0 hasta medir. |
| `e2e/smoke-journeys.spec.ts` | `Journey 1` y `Journey 2` (`@smoke`) en `webkit-iphone` | **Race Condition** (defecto de la app): React apaga sus eventos mientras prepara un `<ViewTransition>`, y el de `App.tsx` se activaba con cada carga diferida del arranque. En la traza del run 51299690783 el input recibió el EPUB pero su `onChange` no corrió; alargar ese hueco lo reproduce en Chrome. | `Bajo Observación` | `2026-12-05` | `4` | Runs 47534360932, 49686848864 y 51299690783 (Journey 1), y 49689705222 (Journey 2). Ahora solo se anima al navegar; lo vigila `e2e/shelf-lost-taps.spec.ts`. Un fallo local de `reader-paragraph-translation` (2026-12-23, el libro no abrió) encaja, sin traza que lo confirme. |

*(Actualmente la suite corre sin pruebas aisladas con `fixme`)*.

---

## 5. Línea Base de Estabilidad y Presupuesto de CI (Fase 1)

### Métricas de Línea Base Inicial (2026-10-28)
- **Suite Vitest:** 205 archivos de prueba, 2825 tests unitarios e integrados.
- **Tasa de Flakiness en Vitest:** **0.0%** (0 pruebas aisladas con `.fixme`).
- **Aislamiento de entornos:** `node` estricto para worker/shared/mcp y `jsdom` acotado al cliente, eliminando fugas de memoria y desbordamiento de heap.
- **Suite E2E Playwright:** 3 recorridos críticos (`e2e/smoke-journeys.spec.ts`) con hidratación determinista y mitigación de llamadas a navegadores headless.
- **Línea Base de Tiempos de CI (Presupuesto máximo: ≤ 12 minutos):**
  - Job `static` (Typecheck + Lint): ~1 min.
  - Job `unit` (Cobertura Vitest): ~3 min.
  - Job `build` (Compilación Vite + Size check): ~1.5 min.
  - Job `e2e` (Playwright con caché de navegadores): ~3–4 min.
  - **Tiempo total estimado en pared (paralelo):** ~5.5–6 minutos (50% por debajo del presupuesto máximo de 12 min).

### Política de Protección de Ramas (Branch Protection)
Para garantizar la integridad del repositorio y permitir que Dependabot opere sin riesgo:
1. Las ramas principales (`main`) deben requerir paso obligatorio (*blocking*) de los 4 jobs de CI:
   - `Static Analysis (Typecheck & Lint)`
   - `Unit & Integration Tests (Coverage)`
   - `Production Build & Size Check`
   - `End-to-End Tests (Playwright)`
2. No se permiten fusiones directas sin PR ni aprobaciones si el gate de cobertura ratchet (< 70% en worker) o el size budget (> 215 kB) resultan violados.
