// Predicción de fluidez (Lecta+, F17), dentro de la tarjeta de cada idioma de
// «Tu recorrido». Chunk lazy: pide /api/fluency-forecast (sin IA). En free
// (402) no pinta nada (Journey da una sola nota de Lecta+); el nivel actual
// lo pinta Journey como siempre. Sin sesión u otro fallo, nada.
import { useEffect, useState } from "react";
import type { FluencyForecast } from "../../shared/fluency-forecast";
import { accountFetch } from "../lib/account-fetch";

type State =
  | { kind: "loading" }
  | { kind: "forecast"; forecast: FluencyForecast }
  | { kind: "none" };

function monthYear(ms: number): string {
  return new Date(ms).toLocaleDateString("es", { month: "long", year: "numeric" });
}

// Ritmo orientativo cuando llega una respuesta heredada sin `nextMilestone`.
function legacyPaceHint(forecast: Extract<FluencyForecast, { weeklyRate: number }>): string {
  const remaining = Math.max(0, forecast.targetWords - forecast.consolidated);
  const needed = Math.ceil(remaining / 104);
  return needed > forecast.weeklyRate
    ? `con unas ${needed} palabras consolidadas por semana avanzarías mucho más rápido hacia el siguiente tramo.`
    : "sigue sumando palabras cada semana y el siguiente tramo se acerca.";
}

function Body({ forecast }: { forecast: FluencyForecast }) {
  if (forecast.status === "no-data") return <p className="meta">{forecast.note}</p>;
  const count = forecast.consolidated;
  const wordLabel = count === 1 ? "palabra consolidada" : "palabras consolidadas";
  const rate = Math.max(1, Math.round(forecast.weeklyRate));

  if (forecast.status === "reached") {
    return (
      <>
        <p>
          Llevas {count.toLocaleString("es")} {wordLabel} en tu Herbario: ya cuentas con una base amplia para leer con soltura.
        </p>
        <p className="meta">
          {forecast.note}: unas {rate} palabras consolidadas por semana.
        </p>
      </>
    );
  }

  const milestone = forecast.nextMilestone;
  if (milestone) {
    const horizon =
      milestone.weeks !== null && milestone.weeks <= 4
        ? `está a unas ${milestone.weeks} ${milestone.weeks === 1 ? "semana" : "semanas"}`
        : milestone.at !== null
          ? `llegaría hacia ${monthYear(milestone.at)}`
          : "sigue acercándose con cada sesión";
    return (
      <>
        <p>
          Llevas {count.toLocaleString("es")} {wordLabel} en tu Herbario. Tu siguiente peldaño (
          {milestone.targetConsolidated.toLocaleString("es")} palabras: {milestone.label}) {horizon}.
        </p>
        <p className="meta">
          {forecast.note}: unas {rate} palabras consolidadas por semana · te faltan{" "}
          {milestone.remaining.toLocaleString("es")} para este tramo.
        </p>
      </>
    );
  }

  return (
    <>
      <p>
        Llevas {count.toLocaleString("es")} {wordLabel} en tu Herbario.{" "}
        {forecast.status === "far"
          ? `Para acercar el siguiente tramo, ${legacyPaceHint(forecast)}`
          : `Tu siguiente tramo llegaría hacia ${monthYear(forecast.at as number)}.`}
      </p>
      <p className="meta">
        {forecast.note}: unas {rate} palabras consolidadas por semana.
      </p>
    </>
  );
}

export default function FluencyForecastCard({ lang }: { lang: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let alive = true;
    accountFetch(`/api/fluency-forecast?lang=${encodeURIComponent(lang)}`)
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) return setState({ kind: "none" });
        const body = (await res.json()) as { forecast: FluencyForecast };
        setState({ kind: "forecast", forecast: body.forecast });
      })
      .catch(() => alive && setState({ kind: "none" }));
    return () => {
      alive = false;
    };
  }, [lang]);

  if (state.kind === "loading" || state.kind === "none") return null;

  return (
    <div className="journey-fluency-forecast" data-testid="fluency-forecast">
      <h4 className="journey-insight-title">Horizonte de vocabulario</h4>
      <Body forecast={state.forecast} />
    </div>
  );
}
