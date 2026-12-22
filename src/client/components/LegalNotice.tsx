import { useState } from "react";
import Dialog from "./Dialog";

export interface LegalNoticeProps {
  initialTab?: "privacy" | "terms";
  onClose: () => void;
}

export default function LegalNotice({
  initialTab = "privacy",
  onClose,
}: LegalNoticeProps) {
  const [tab, setTab] = useState<"privacy" | "terms">(initialTab);

  return (
    <Dialog label="Información Legal" onClose={onClose}>
      <div className="sheet-head">
        <strong className="sheet-title">
          {tab === "privacy" ? "Aviso de Privacidad" : "Términos de Uso"}
        </strong>
        <button
          type="button"
          className="btn--quiet"
          onClick={onClose}
          aria-label="Cerrar"
          data-autofocus
        >
          Cerrar
        </button>
      </div>

      <div className="auth-tabs" role="tablist" style={{ marginTop: "var(--s-2)" }}>
        <button
          type="button"
          role="tab"
          className="auth-tab-btn"
          aria-selected={tab === "privacy"}
          onClick={() => setTab("privacy")}
        >
          Privacidad
        </button>
        <button
          type="button"
          role="tab"
          className="auth-tab-btn"
          aria-selected={tab === "terms"}
          onClick={() => setTab("terms")}
        >
          Términos
        </button>
      </div>

      <div
        className="legal-content"
        style={{
          padding: "var(--s-4) 0",
          maxHeight: "65vh",
          overflowY: "auto",
          fontSize: "var(--fs-sm)",
          lineHeight: "1.6",
        }}
      >
        {tab === "privacy" ? (
          <article>
            <h3 className="eyebrow" style={{ marginBottom: "var(--s-2)" }}>
              Privacidad y control de tus datos
            </h3>
            <p>
              En Lecta consideramos que la lectura es un acto íntimo. Nuestra arquitectura
              es <strong>local primero (local-first)</strong>: tus libros, anotaciones,
              posiciones de lectura y cuaderno de vocabulario se almacenan directamente en la
              base de datos local de tu navegador (IndexedDB).
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Sincronización opcional</h4>
            <p>
              Si decides registrarte con una cuenta, los datos de lectura se sincronizan con
              nuestros servidores para permitirte continuar en otros dispositivos. Puedes
              descargar una copia completa de tus datos en formato JSON o eliminar tu cuenta
              en cualquier momento desde los ajustes de perfil.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Correo de regreso</h4>
            <p>
              Si tienes cuenta y llevas una semana sin leer, te enviamos un solo correo con el libro que
              dejaste y las palabras de tu Cuaderno que toca repasar; como máximo uno cada 30 días. Usamos
              tu correo y tu actividad de lectura solo para eso. Cada correo trae un enlace para no volver a
              recibirlo.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Consultas de Inteligencia Artificial</h4>
            <p>
              La inteligencia artificial viene apagada. Lecta te pregunta la primera vez que haga falta y no
              envía nada hasta que aceptes. Puedes apagarla cuando quieras en Tú.
            </p>
            <p>
              Con ella encendida se envía solo el texto necesario: palabras y su frase, el fragmento o párrafo
              que pides explicar, resumir o traducir, las oraciones que escribes para practicar y, para tu nota
              semanal, cifras de lectura y el título del libro. Nunca se envían el libro completo, tu nombre, tu
              correo ni tus credenciales.
            </p>
            <p>
              Lo procesa Cloudflare (Workers AI) con un modelo de DeepSeek. Si ese servicio falla, la petición va
              a DeepSeek, empresa con sede en China, que aplica su propia política de datos.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Sin rastreadores ni anuncios</h4>
            <p>
              Lecta no contiene rastreadores de publicidad de terceros, píxeles de seguimiento ni comercializa
              con la actividad de los lectores.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>
              Responsable del tratamiento y cumplimiento LFPDPPP
            </h4>
            <p>
              En cumplimiento con la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP), se informa la identidad y domicilio del Responsable del Tratamiento:
            </p>
            <p style={{ background: "var(--paper-sunken)", padding: "var(--s-2)", borderRadius: "var(--radius-sm)" }}>
              Responsable: Luis Alberto Santos Gaona (persona física), que opera Lecta (lectal.app). Correo de
              contacto para datos personales y derechos ARCO:{" "}
              <a href="mailto:contacto@lectal.app">contacto@lectal.app</a>. Las notificaciones formales se reciben
              en ese mismo correo mientras se publica en este aviso el domicilio para oír y recibir notificaciones.
            </p>
            <p>
              Con tu sesión iniciada registramos, por cuenta y como simples contadores por día, qué avisos de Lecta+ viste (por ejemplo, un límite o el fin de la prueba), para medir cuáles ayudan. También contamos cuántos capítulos terminas y cuántas veces escuchas un libro más de un minuto, sin anotar cuáles, para saber si Lecta te ayuda a leer. Se conservan 180 días y se borran con tu cuenta.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Derechos ARCO y procedimiento de revocación</h4>
            <p>
              Conforme a la LFPDPPP, tienes derecho a ejercer tus derechos de Acceso, Rectificación, Cancelación y Oposición (derechos ARCO), así como revocar en cualquier momento el consentimiento otorgado para el tratamiento de tus datos personales.
            </p>
            <p>
              Puedes ejercer estos derechos enviando una solicitud a contacto@lectal.app o directamente desde los controles de la aplicación mediante la descarga íntegra de tu respaldo en formato JSON y el borrado irreversible de tu cuenta (el cual ejecuta una purga en cascada de tus palabras, posiciones y archivos en la nube). Las solicitudes dirigidas al Responsable serán atendidas en los términos y plazos fijados por la LFPDPPP.
            </p>
          </article>
        ) : (
          <article>
            <h3 className="eyebrow" style={{ marginBottom: "var(--s-2)" }}>
              Términos de servicio y licencias
            </h3>
            <p>
              Lecta es una plataforma diseñada para el fomento de la lectura profunda, el estudio de vocabulario
              y la concentración.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Propiedad de tus lecturas</h4>
            <p>
              Tú conservas la titularidad y los derechos sobre cualquier archivo EPUB que cargues en tu
              estantería. Eres responsable de contar con los derechos o autorizaciones pertinentes para los libros
              que decidas almacenar o sincronizar. Lo mismo aplica a los archivos de subtítulos y a las imágenes que traigas para preparar el vocabulario de una serie o película: se procesan en tu dispositivo, no se suben a ningún servidor y solo guardamos una lista de palabras, nunca el diálogo.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>
              Datos léxicos, licencias abiertas y cumplimiento ODbL 1.0
            </h4>
            <p>
              Lecta incluye datos léxicos derivados para lematización y análisis de vocabulario. En estricto cumplimiento con las licencias de las fuentes originales:
            </p>
            <ul style={{ paddingLeft: "var(--s-4)", display: "flex", flexDirection: "column", gap: "var(--s-2)" }}>
              <li>
                <strong>Tabla derivada forma → lema (ODbL 1.0):</strong> Contiene información de «Lemmatization lists» de Michal Měchura, disponible bajo la Open Database License (ODbL) 1.0. La tabla derivada <code>forma → lema</code> está licenciada bajo ODbL 1.0. En cumplimiento de las cláusulas §4.3 y §4.6 de la licencia, la base de datos derivada está disponible para su libre descarga pública en <a href="/lexicon/forms-es.tsv.gz" download>forms-es.tsv.gz</a> (665 732 pares, español) y <a href="/lexicon/forms-en.tsv.gz" download>forms-en.tsv.gz</a> (139 070 pares, inglés), junto con su procedencia, licencia y suma de verificación en <a href="/lexicon/README.md">/lexicon/README.md</a>.
              </li>
              <li>
                <strong>Frecuencias zipf (CC BY-SA 4.0):</strong> Derivadas de <em>wordfreq</em> de Robyn Speer (CC BY-SA 4.0; incluye corpus Google Books Ngrams, Wikipedia, ParaCrawl, OpenSubtitles y listas SUBTLEX de Marc Brysbaert et al.). Las tablas derivadas <a href="/lexicon/lemmas-freq-es.tsv.gz" download>lemmas-freq-es.tsv.gz</a> y <a href="/lexicon/lemmas-freq-en.tsv.gz" download>lemmas-freq-en.tsv.gz</a> se publican bajo CC BY-SA 4.0.
              </li>
              <li>
                <strong>Acepciones, definiciones y pronunciación IPA (CC BY-SA 4.0 + GFDL):</strong> Las definiciones estructuradas y la pronunciación IPA provienen del Wikcionario en español vía <a href="https://kaikki.org" target="_blank" rel="noopener noreferrer">kaikki.org</a> bajo licencias libres CC BY-SA 4.0 y GFDL — incluidas las palabras en inglés con glosas en español que usa el diccionario local descargable. La pronunciación se publica solo para lemas frecuentes (zipf ≥ 3), normalizada (sin barras ni corchetes). La tabla derivada <a href="/lexicon/senses-es.csv.gz" download>senses-es.csv.gz</a> (184 915 acepciones) y los paquetes de lectura <a href="/dict/dict-es-v7.bin" download>dict-es-v7.bin</a> (español) y <a href="/dict/dict-en-v7.bin" download>dict-en-v7.bin</a> (inglés→español) se publican bajo CC BY-SA 4.0 + GFDL.
              </li>
              <li>
                <strong>Componentes adicionales:</strong> Simplemma (MIT, © Adrien Barbaresi), FreeLing (LGPLLR), spaCy lookups-data (MIT), UniMorph (CC BY-SA 3.0) y Wikinflection (CC BY 4.0).
              </li>
              <li>
                <strong>Voz neuronal descargable:</strong> modelo Kitten TTS nano 0.8 de KittenML, bajo licencia{" "}
                <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener noreferrer">Apache 2.0</a>, sin modificaciones.
              </li>
            </ul>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Edad mínima</h4>
            <p>
              Lecta es para personas de 13 años o más. Si tienes menos de 18 años, necesitas el consentimiento de tu
              madre, padre o tutor para crear una cuenta, y solo una persona adulta puede contratar Lecta+.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Lecta+: cobro, cancelación y reembolsos</h4>
            <p>
              Lecta+ es una suscripción mensual o anual que se cobra por adelantado a través de Stripe y se renueva
              sola al final de cada periodo. Puedes cancelarla cuando quieras desde «Tú» → «Administrar suscripción»;
              conservas Lecta+ hasta el final del periodo ya pagado y no se vuelve a cobrar. Los cobros ya realizados
              no se reembolsan, salvo en los casos que exija la Ley Federal de Protección al Consumidor. Las cuentas
              nuevas tienen 14 días de prueba de Lecta+ sin tarjeta: al terminar vuelven a Gratis sin ningún cargo.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Avisos de derechos de autor</h4>
            <p>
              Si crees que algún contenido compartido en Lecta (por ejemplo, una guía de la comunidad) infringe tus
              derechos, escribe a <a href="mailto:contacto@lectal.app">contacto@lectal.app</a> indicando la obra, el
              contenido y un medio de contacto. Revisaremos el aviso y, si procede, retiraremos el contenido.
            </p>
            <h4 style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Disponibilidad del servicio</h4>
            <p>
              El servicio se ofrece tal como está. Dado el diseño local-first, tus datos permanecen disponibles en
              este dispositivo aun sin conexión a Internet. Se recomienda descargar respaldos periódicos mediante la
              herramienta de exportación.
            </p>
          </article>
        )}
      </div>
    </Dialog>
  );
}
