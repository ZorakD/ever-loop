import { Check, Compass, Play, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { OfficeState } from "../server/types.ts";
import { nameOf } from "./bits.tsx";
import { useOffice, type View } from "./context.ts";
import { playClick } from "./sound.ts";

export type CostKind = "free" | "prep" | "micro" | "cloud";

export interface ElementHelp {
  title: string;
  costLabel: string;
  costKind: CostKind;
  summary: string;
  tip?: string;
}

export interface HelpLensProps {
  active: boolean;
  onToggle(): void;
  view: View | null;
  atIdeas: boolean;
  atBoard: boolean;
  atRetro: boolean;
  outside: boolean;
  state: OfficeState;
  onOpenGuide(): void;
}

/** Explica en 2 frases sencillas en qué pantalla estás y qué estás haciendo en este instante. */
export function describeCurrentContext(opts: {
  view: View | null;
  atIdeas: boolean;
  atBoard: boolean;
  atRetro: boolean;
  outside: boolean;
  state: OfficeState;
}): { where: string; doing: string } {
  const { view, atIdeas, atBoard, atRetro, outside, state } = opts;
  const channel = nameOf(state.topic?.name ?? "oiga-esto");
  const running = Boolean(state.session?.running);

  // Si hay un post-it individual abierto encima del corcho
  if (typeof document !== "undefined" && document.querySelector(".postit-modal")) {
    return {
      where: "Ficha rápida de un Post-it",
      doing:
        "Estás viendo una idea por dentro. Aquí puedes elegir su canal (Oiga esto / ZorakD), marcar si es Principal o Secundaria, dictarle contexto gratis con tu voz o pedirle a los agentes que armen sus 3 caminos.",
    };
  }

  if (atIdeas) {
    const inSuggestions = typeof document !== "undefined" && Boolean(document.querySelector(".suggestions-box"));
    if (inSuggestions) {
      return {
        where: "Casilla separada de Sugerencias del equipo",
        doing:
          "Aquí el Investigador y el Showrunner te proponen ideas nuevas basadas en tu Biblia personal y tus temas actuales. Nada de aquí entra a tus post-its hasta que tú le des a Guardar.",
      };
    }
    return {
      where: "Muro 3D de Post-its",
      doing:
        "Estás organizando tus prioridades visuales: Misiones Principales (doradas), Secundarias para después (azules) y Semillas en reposo. Arrastrar, ordenar y dictar notas es 100% gratis ($0).",
    };
  }

  if (atBoard) {
    return {
      where: `Tablero 3D del estudio (${channel})`,
      doing:
        "Estás mirando de cerca los anuncios y entregas que dejó tu equipo en la pared (como los 3 caminos narrativos o borradores). Leer todo aquí es gratis ($0).",
    };
  }

  if (atRetro) {
    return {
      where: "Rincón gamer CRT del estudio",
      doing: "Estás viendo de cerca la sala retro donde descansan los agentes entre jornadas. Da clic afuera o pulsa Espacio para volver a la vista completa.",
    };
  }

  if (view) {
    switch (view.at) {
      case "start":
      case "start-on":
        if (view.at === "start-on" && view.preset === "psychologist-batch") {
          return {
            where: "Preparando Modo Psicólogo (semillas)",
            doing:
              "Todavía NO se ha cobrado nada. Estás a punto de pedirle solo al Showrunner que revise tus semillas más crudas y te deje preguntas agudas para encontrar el ángulo.",
          };
        }
        if (view.at === "start-on" && view.preset === "profile-bank") {
          return {
            where: "Preparando Perfilado del Banco de Ideas",
            doing:
              "Todavía NO se ha cobrado nada. Si inicias abajo, el Showrunner organizará categorías, canales sugeridos y conexiones entre tus semillas.",
          };
        }
        if (view.at === "start-on" && view.preset === "publish-kit") {
          return {
            where: "Preparando Kit de publicación + Portada",
            doing:
              "Todavía NO se ha cobrado nada. Al confirmar abajo, el equipo generará 3 ideas de Thumbnail/Portada, títulos, capítulos desde 00:00, descripción y captions listos para copiar.",
          };
        }
        return {
          where: `Preparando jornada en ${channel}`,
          doing:
            "Todavía NO ha arrancado ningún modelo ni se ha gastado saldo. Aquí eliges qué quieres que trabajen (3 caminos, preguntas o guion), dictas contexto opcional y fijas el tope máximo antes de arrancar.",
        };
      case "continue":
      case "continue-one":
        return {
          where: "Retomar una jornada anterior",
          doing:
            "Estás eligiendo continuar una sesión pasada para darle correcciones o pedir el siguiente paso conservando todo lo que el equipo ya tenía en mente.",
        };
      case "screen":
        return {
          where: "Pantalla virtual del computador de un agente",
          doing:
            "Estás espiando los archivos, búsquedas web y comandos que ese agente abrió durante la jornada. Explorar su computador es 100% gratis ($0).",
        };
      case "person":
        return {
          where: "Ficha de integrante del equipo",
          doing:
            "Estás viendo el rol, modelo de IA y actividad reciente de este agente. Puedes abrir su pantalla o ajustar sus reglas sin costo ($0).",
        };
      case "idea-bank":
        return {
          where: "Banco de ideas (Vista de lista)",
          doing:
            "Estás viendo todas tus ideas agrupadas por categoría o editando la ficha detallada (fechas, 7 pilares y notas de voz) de una pieza. Todo cambio local aquí cuesta $0.",
        };
      case "pipeline":
        return {
          where: "Pipeline y Calendario de Contenidos",
          doing:
            "Aquí programas los 4 hitos de cada video (Guion, Grabación, Edición y Publicación), sincronizados gratis con tu Google Calendar aislado y las alertas 5pm/7am de tu Pixel.",
        };
      case "creator-bible":
        return {
          where: "Tu Biblia Personal Viva",
          doing:
            "Aquí vive tu contexto biográfico privado (historia, hobbies, pádel, Ori, viajes y forma de hablar) para que el equipo conecte tus guiones con tu vida real.",
        };
      case "read":
      case "notes":
      case "page":
      case "message":
      case "updates":
        return {
          where: "Lectura de entregas, guiones y mensajes",
          doing: "Estás leyendo documentos o conversaciones que tu equipo ya produjo. Consultar y copiar tus textos es 100% gratis ($0).",
        };
      case "costs":
        return {
          where: "Gastos y límites de seguridad",
          doing: "Estás revisando cuánto has invertido hoy y este mes, y los topes automáticos que protegen tu saldo.",
        };
      case "team":
      case "team-config":
      case "rules":
      case "rules-of":
        return {
          where: "Configuración del equipo y reglas",
          doing: "Aquí ajustas qué modelo usa cada agente y sus reglas editoriales privadas. Guardar reglas y actualizar el equipo cuesta $0.",
        };
      default:
        return {
          where: `Panel abierto en ${channel}`,
          doing: "Apunta a cualquier botón con el inspector de ayuda para ver qué hace antes de presionarlo.",
        };
    }
  }

  if (outside) {
    return {
      where: "Vista exterior del edificio EverLoop",
      doing: "Estás viendo los dos pisos de tu estudio desde la calle (Piso 1: Oiga esto · Piso 2: ZorakD). Haz clic en cualquier piso para entrar.",
    };
  }

  return {
    where: `Estudio 3D · Piso ${channel}`,
    doing: running
      ? "Tu equipo está trabajando en vivo en este momento. Puedes espiar sus computadores o responderles en la barra inferior."
      : "Tu equipo está descansando ($0 de gasto). Mira tus Misiones arriba a la derecha para seguir el próximo paso o entra al Muro de Post-its a la izquierda.",
  };
}

function norm(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

/** Busca el elemento interactivo más cercano bajo el puntero y devuelve su explicación clara en español + costo. */
export function inspectTargetAt(rawTarget: EventTarget | null): { el: HTMLElement; help: ElementHelp } | null {
  if (!(rawTarget instanceof HTMLElement)) return null;
  if (rawTarget.closest("[data-help-lens-ui]")) return null;

  const el =
    rawTarget.closest<HTMLElement>(
      "button, a, select, textarea, input, summary, [role='tab'], .postit-card, .suggestion-card, .poe-item, .preset-brief-card, .money, canvas",
    ) ?? rawTarget;

  if (el.closest("[data-help-lens-ui]")) return null;

  // Caso especial: pasando por el lienzo 3D de la oficina
  if (el.tagName.toLowerCase() === "canvas") {
    const active3dTag = document.querySelector<HTMLElement>(".labels .tag[data-thing]");
    const tagText = norm(active3dTag?.textContent).replace(/^✦\s*/, "");
    if (tagText) {
      return {
        el: active3dTag ?? el,
        help: explain3dTag(tagText),
      };
    }
    return {
      el,
      help: {
        title: "Escena 3D de tu estudio",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Arrastra con clic izquierdo para rotar la cámara 360°, usa la rueda del mouse para acercar/alejar, o haz clic sobre escritorios, el Muro de Post-its, el Tablero del fondo, la estantería u Ori. Si tienes un panel abierto, un clic simple en el piso o fondo lo cierra.",
      },
    };
  }

  const label = norm(el.getAttribute("aria-label")) || norm(el.textContent) || norm(el.getAttribute("placeholder")) || norm(el.getAttribute("title"));
  const low = label.toLowerCase();
  const titleAttr = norm(el.getAttribute("title"));
  const cls = typeof el.className === "string" ? el.className : "";

  // 1. Micrófonos de dictado por voz en cualquier parte
  if (cls.includes("mic-") || /dictar|hablar|micr[oó]fono|responder por voz|dar contexto/i.test(`${low} ${titleAttr}`)) {
    if (/dar contexto|responder por voz/i.test(low) && cls.includes("poe-cta")) {
      return {
        el,
        help: {
          title: label || "Dar contexto por voz",
          costLabel: "Gratis · $0",
          costKind: "free",
          summary:
            "Abre la ficha de esta misión para que cuentes con tu voz (en 20–40 segundos) qué pasó realmente, qué quieres enfocar o respondas las preguntas pendientes antes de gastar créditos en los agentes.",
        },
      };
    }
    if (cls.includes("mic-") || /^hablar$/i.test(low) || /dictar/i.test(titleAttr)) {
      return {
        el,
        help: {
          title: "Dictado por voz con oído fonético",
          costLabel: "Gratis · $0",
          costKind: "free",
          summary:
            "Usa el micrófono para transcribir lo que digas en español o spanglish sin gastar saldo. Corrige automáticamente términos como ZorakD, B-roll, Thumbnail o Showrunner, y los agentes saben interpretar errores fonéticos del dictado.",
        },
      };
    }
  }

  // 2. Botones que SÍ arrancan modelos en la nube (Submit dentro de StartOn / Continue / Raise)
  if (el.closest(".panel") && el.getAttribute("type") === "submit" && el.closest("form")) {
    if (/preparar preguntas|modo psic[oó]logo/i.test(low)) {
      return {
        el,
        help: {
          title: label || "Correr Modo Psicólogo",
          costLabel: "Corre el modelo · ~$0.08–$0.20",
          costKind: "cloud",
          summary:
            "¡Este botón sí inicia la sesión en Anthropic! Despierta únicamente al Showrunner (sin prender a los demás agentes para ahorrar) para que analice tus semillas dudosas y te deje preguntas agudas que destraben el enfoque.",
          tip: "Respeta siempre el tope máximo que marcaste justo arriba.",
        },
      };
    }
    if (/perfilar mi banco/i.test(low)) {
      return {
        el,
        help: {
          title: label,
          costLabel: "Corre el modelo · ~$0.15–$0.35",
          costKind: "cloud",
          summary:
            "Inicia una sesión corta solo con el Showrunner para clasificar tus semillas crudas, sugerir si van para Oiga esto o ZorakD y detectar conexiones entre ideas. Al terminar te deja una propuesta para aplicar en 1 clic.",
        },
      };
    }
    if (/kit de publicaci[oó]n|portada/i.test(low)) {
      return {
        el,
        help: {
          title: label,
          costLabel: "Corre el modelo · ~$0.15–$0.35",
          costKind: "cloud",
          summary:
            "Arranca al Director Creativo y al Showrunner para entregarte el paquete final listo para copiar: 3 propuestas de Thumbnail/Portada, títulos con gancho, capítulos desde 00:00, descripción y textos separados por red.",
        },
      };
    }
    if (/iniciar jornada|escribir guion|retomar|continuar|subir tope/i.test(low)) {
      return {
        el,
        help: {
          title: label,
          costLabel: "Corre los agentes · ~$0.25–$0.80",
          costKind: "cloud",
          summary:
            "¡Con este botón arranca de verdad el equipo en la nube de Anthropic! Los agentes leen tu Biblia personal y el contexto de la idea, investigan fuentes reales y te entregan el resultado en el Tablero (puedes cerrar el navegador mientras trabajan).",
          tip: "Nunca superará el tope de seguridad en dólares que dejaste seleccionado arriba.",
        },
      };
    }
  }

  // 3. Selector de modo dentro de StartOn (3 caminos vs Modo psicólogo individual)
  if (/proponer los 3 caminos/i.test(low)) {
    return {
      el,
      help: {
        title: "Modo normal: Proponer los 3 caminos (Fase 1)",
        costLabel: "Al iniciar abajo: ~$0.30–$0.80",
        costKind: "prep",
        summary:
          "Selecciona esta ruta cuando ya tienes clara la anécdota o tema base. El Investigador buscará datos curiosos reales y el equipo te propondrá 3 ángulos narrativos distintos para que elijas tu favorito antes de redactar el guion.",
      },
    };
  }
  if (/hazme preguntas primero|modo psic[oó]logo.*semilla/i.test(low)) {
    return {
      el,
      help: {
        title: "Modo psicólogo individual (destrabar idea)",
        costLabel: "Al iniciar abajo: ~$0.05–$0.15",
        costKind: "prep",
        summary:
          "Selecciona esta ruta cuando la semilla todavía está borrosa en tu cabeza. En lugar de inventar caminos a ciegas, solo entra el Showrunner a hacerte 3–5 preguntas tipo psicólogo para sacar qué quieres contar realmente.",
      },
    };
  }

  // 4. Botones de Tope de gasto ($0.50, $1, $2, $5, Otro)
  if (/^\$\d+(\.\d+)?$/.test(low) || (low === "otro" && el.closest(".spend, .panel"))) {
    return {
      el,
      help: {
        title: `Tope máximo de seguridad (${label})`,
        costLabel: "Freno de seguridad · $0 elegirlo",
        costKind: "free",
        summary:
          "Fija el techo máximo que permites gastar en esta jornada. Ojo: no te cobran este monto fijo; si eliges $2 pero los agentes terminan la tarea usando $0.32, solo se gastan esos $0.32.",
      },
    };
  }

  // 5. Auto-empujón, Dar empujón y Sugerir 4 ideas nuevas (Micro-IA directa)
  if (/sugerir \d+ ideas/i.test(low) || cls.includes("sug-generate-btn")) {
    return {
      el,
      help: {
        title: label || "Sugerir ideas nuevas",
        costLabel: "Micro-consulta IA · ~$0.01",
        costKind: "micro",
        summary:
          "Pide en ~3 segundos un lote de 4 ideas frescas al Investigador y al Showrunner, cruzando tu Biblia personal con los temas que ya tienes en tu banco (sin repetir ideas actuales ni descartadas).",
      },
    };
  }
  if (cls.includes("corner-nudge-btn") || /semillas al d[ií]a/i.test(low)) {
    const isPending = el.getAttribute("data-pending") === "true";
    return {
      el,
      help: isPending
        ? {
            title: "Cola de Dar empujón (Semillas pendientes)",
            costLabel: "Micro-paso Haiku · ~$0.0003 por idea",
            costKind: "micro",
            summary:
              "Analiza en lote todas las ideas nuevas o semillas pendientes de tu banco usando Haiku 5.5: respeta lo que ya hayas escrito y le suma 2 líneas cortas (💡 un ángulo concreto + ❓ una pregunta disparadora) más sugerencia de canal.",
            tip: "También se ejecuta solo automáticamente cada vez que inicies o retomes cualquier jornada.",
          }
        : {
            title: "Cola de empujón al día (0 pendientes)",
            costLabel: "Gratis · $0",
            costKind: "free",
            summary:
              "Aparece en gris tranquilo porque todas tus ideas actuales ya recibieron su empujón inicial. En cuanto agregues una idea nueva (en el PC o desde el celular), se pondrá amarillo mostrando cuántas hay pendientes.",
          },
    };
  }
  if (/dar empuj[oó]n|empujar semillas|empuj[oó]n r[aá]pido/i.test(low)) {
    return {
      el,
      help: {
        title: label || "Dar empujón rápido",
        costLabel: "Micro-paso Haiku · ~$0.0003 por idea",
        costKind: "micro",
        summary:
          "Analiza las ideas pendientes en tu cola y en pocos segundos les suma 2 líneas cortas (💡 un ángulo atractivo + ❓ una pregunta disparadora) conservando intacta cualquier nota que ya tuvieras.",
      },
    };
  }
  if (/auto-empuj[oó]n/i.test(low)) {
    return {
      el,
      help: {
        title: "Interruptor de Auto-empujón",
        costLabel: "Cambiar switch: $0 (cada idea nueva ~$0.0003)",
        costKind: "free",
        summary:
          "Cuando está en ON, cada vez que agregues una semilla nueva sin nota (aquí o al sincronizar del celular), EverLoop le pone automáticamente 2 líneas de ángulo inicial + 1 pregunta con Haiku 5.5. Si lo pones en OFF, quedan en blanco.",
      },
    };
  }

  // 6. Modo psicólogo y Perfilar banco (botones que abren el panel de preparación)
  if (/modo psic[oó]logo/i.test(low)) {
    return {
      el,
      help: {
        title: "Preparar Modo Psicólogo",
        costLabel: "Abrir panel: $0 · Correrlo: ~$0.08–$0.20",
        costKind: "prep",
        summary:
          "Abre la ventana para confirmar una ronda rápida de preguntas con el Showrunner. Te sirve para semillas que aún no sabes cómo enfocar: te hace preguntas puntuales (que también viajan a tu celular) para aclarar la historia antes de hacer caminos o guion.",
      },
    };
  }
  if (/perfilar banco/i.test(low)) {
    return {
      el,
      help: {
        title: "Perfilar banco de ideas",
        costLabel: "Abrir panel: $0 · Correrlo: ~$0.15–$0.35",
        costKind: "prep",
        summary:
          "Abre la preparación para que el Showrunner revise varias semillas crudas de una vez, sugiera a qué canal va cada una (Oiga esto vs. ZorakD) y encuentre sinergias.",
      },
    };
  }

  // 7. Acciones de fases en Misiones o Post-its (Pedir 3 caminos, Pasar a Guion, Escaleta, Kit)
  if (/pedir 3 caminos/i.test(low)) {
    return {
      el,
      help: {
        title: "Fase 1: Pedir los 3 caminos narrativos",
        costLabel: "Abrir panel: $0 · Fase 1: ~$0.30–$0.80",
        costKind: "prep",
        summary:
          "Te lleva al panel de confirmación para arrancar la Fase 1 de esta idea: el Investigador busca datos reales y el equipo te propone 3 enfoques distintos en el Tablero antes de escribir el guion completo.",
      },
    };
  }
  if (/pasar a guion/i.test(low)) {
    return {
      el,
      help: {
        title: "Fase 2: Elegir camino y escribir Guion",
        costLabel: "Abrir panel: $0 · Fase 2: ~$0.35–$0.80",
        costKind: "prep",
        summary:
          "Abre el panel para decirle al equipo cuál de los 3 caminos te gustó más y pedirle al Guionista el borrador completo en tu voz, con 3 ganchos iniciales y sugerencias de foto para la portada.",
      },
    };
  }
  if (/armar escaleta/i.test(low)) {
    return {
      el,
      help: {
        title: "Fase 3: Armar Escaleta técnica A/V",
        costLabel: "Abrir panel: $0 · Fase 3: ~$0.20–$0.45",
        costKind: "prep",
        summary:
          "Abre el panel para convertir tu guion aprobado en una tabla práctica a 2 columnas (Audio/VO + qué mostrar en cámara y lista de B-roll) lista para salir a grabar.",
      },
    };
  }
  if (/ya grab[eé]|edici[oó]n final/i.test(low)) {
    return {
      el,
      help: {
        title: "Marcar como grabada y pasar a Edición",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Actualiza localmente tu pieza indicando que ya grabaste los clips/voz y la deja lista en el Paso 5 para cuando quieras generar el Kit de publicación + Portada.",
      },
    };
  }
  if (/generar kit/i.test(low)) {
    return {
      el,
      help: {
        title: "Fase 4: Generar Kit de publicación + Portada",
        costLabel: "Abrir panel: $0 · Kit: ~$0.15–$0.35",
        costKind: "prep",
        summary:
          "Abre el panel para pedir el empaque final copiable: 3 recomendaciones claras de Thumbnail/Portada, opciones de título, timestamps/capítulos desde 00:00, descripción y textos para IG, TikTok o YouTube.",
      },
    };
  }

  // 8. Barra inferior (Iniciar jornada / Retomar jornada anterior / Conversación)
  if (/^iniciar jornada$/i.test(low)) {
    return {
      el,
      help: {
        title: "Iniciar jornada",
        costLabel: "Abrir panel: $0 (tú eliges el tope adentro)",
        costKind: "prep",
        summary:
          "Abre el panel derecho para preparar una sesión de trabajo en el canal activo. Al darle clic aquí todavía NO arranca ningún agente ni se gasta dinero.",
      },
    };
  }
  if (/retomar jornada/i.test(low)) {
    return {
      el,
      help: {
        title: "Retomar jornada anterior",
        costLabel: "Abrir panel: $0 · Continuar: ~$0.15–$0.50",
        costKind: "prep",
        summary:
          "Te permite reabrir una sesión recién terminada para pedir un ajuste o responder algo que el Showrunner te preguntó, aprovechando el contexto que ya tenían cargado.",
      },
    };
  }
  if (/^conversaci[oó]n$/i.test(low) || cls.includes("latest")) {
    return {
      el,
      help: {
        title: "Conversación del equipo",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Abre el historial limpio tipo lectura de todo lo que el Showrunner y los agentes te dijeron en la jornada, con accesos en 1 clic a los archivos que entregaron.",
      },
    };
  }

  // 9. Selector de canal Oiga esto / ZorakD
  if (el.closest(".channel-switch") || /^oiga esto$/i.test(low) || /^zorakd$/i.test(low)) {
    if (el.closest(".postit-modal-channels, .sug-channel-toggles, .channel-pills, .pinboard-channel-pills")) {
      return {
        el,
        help: {
          title: `Etiqueta o filtro de canal (${label})`,
          costLabel: "Gratis · $0",
          costKind: "free",
          summary:
            "Filtra o asigna si esta idea va para Oiga esto (Reels/TikTok verticales de 45–90s), para ZorakD (YouTube largo horizontal) o para ambos canales.",
        },
      };
    }
    return {
      el,
      help: {
        title: `Cambiar piso del estudio a ${label}`,
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Mueve el elevador entre el piso 1 (Oiga esto · videos cortos verticales, tu prioridad actual) y el piso 2 (ZorakD · ensayos y crónicas largas para YouTube). Tu banco de ideas es compartido entre ambos.",
      },
    };
  }

  // 10. Agentes en barra izquierda
  if (el.closest(".team")) {
    if (/showrunner/i.test(low)) {
      return {
        el,
        help: {
          title: "🎬 Showrunner (Director editorial)",
          costLabel: "Ver ficha: Gratis · $0",
          costKind: "free",
          summary:
            "Coordina todo tu estudio: lee tu Biblia personal y tus notas de voz, dirige el Modo psicólogo y revisa que ningún guion salga genérico. Clic para ver su actividad o reglas (clic de nuevo para cerrar).",
        },
      };
    }
    if (/investigador/i.test(low)) {
      return {
        el,
        help: {
          title: "🔍 Investigador",
          costLabel: "Ver ficha: Gratis · $0",
          costKind: "free",
          summary:
            "Busca estudios, datos reales verificados, contexto cultural y mecanismos técnicos en la web para sustentar tus videos sin inventar datos falsos.",
        },
      };
    }
    if (/guionista/i.test(low)) {
      return {
        el,
        help: {
          title: "📖 Guionista",
          costLabel: "Ver ficha: Gratis · $0",
          costKind: "free",
          summary:
            "Aterriza los 3 caminos, los ganchos, el guion hablado en tu tono natural colombiano y la escaleta A/V aplicando los 7 pilares de retención.",
        },
      };
    }
    if (/director creativo/i.test(low)) {
      return {
        el,
        help: {
          title: "👁️ Director Creativo",
          costLabel: "Ver ficha: Gratis · $0",
          costKind: "free",
          summary:
            "Revisa el ritmo visual, qué grabar en cámara/B-roll, audita que el inicio enganche y diseña tus recomendaciones de Thumbnail/Portada y el Kit de publicación.",
        },
      };
    }
  }

  // 11. Menú lateral izquierdo y caja de gastos
  if (/muro de ideas/i.test(low)) {
    return {
      el,
      help: {
        title: "Muro de ideas (Atajo: tecla 1)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Acerca la cámara al Muro 3D de Post-its para arrastrar tus Misiones Principales, Secundarias y Semillas, o abrir la casilla separada de Sugerencias del equipo.",
      },
    };
  }
  if (/pipeline y calendario/i.test(low)) {
    return {
      el,
      help: {
        title: "Pipeline y calendario (Atajo: tecla 2)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Abre tu calendario mensual y los 4 hitos de fecha por video (Guion, Grabación, Edición y Publicación), conectados gratis con tu Google Calendar secundario y con tu celular.",
      },
    };
  }
  if (/guiones y archivos/i.test(low)) {
    return {
      el,
      help: {
        title: "Guiones y archivos (Atajo: tecla 3)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Aquí encuentras todos los textos entregados por los agentes: los 3 caminos (/premises), guiones y escaletas (/scripts), kits de publicación (/kits) y tu Biblia Personal Viva.",
      },
    };
  }
  if (/^canales$/i.test(low)) {
    return {
      el,
      help: {
        title: "Canales (Atajo: tecla 4)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Muestra tus canales (Oiga esto y ZorakD), te deja fijar instrucciones permanentes para el Showrunner o revisar tu Banco de ideas en vista clásica.",
      },
    };
  }
  if (/equipo y ajustes/i.test(low)) {
    return {
      el,
      help: {
        title: "Equipo y ajustes (Atajo: tecla 5)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Configuración general: qué modelo usa cada agente, tus reglas privadas, llaves/tokens, respaldo en tu bóveda privada de GitHub y conexión con Google Calendar.",
      },
    };
  }
  if (el.closest(".money") || /gastos y l[ií]mites/i.test(low)) {
    return {
      el,
      help: {
        title: "Monitor de gastos y límites",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Muestra en tiempo real cuánto has gastado hoy y este mes frente a tus límites diarios ($10) y mensuales ($50). Haz clic para ver el desglose exacto sesión por sesión.",
      },
    };
  }

  // 12. Rastreador de misiones a la derecha (PoE Tracker)
  if (cls.includes("poe-glyph-btn") || /hacer secundaria|hacer principal/i.test(low)) {
    return {
      el,
      help: {
        title: "Cambiar prioridad (Principal ◆ vs. Secundaria ◇)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Alterna el color fijo de esta misión entre Principal (dorada ◆, puedes tener varias a la vez) y Secundaria (azul ◇, para después), sin desordenar tu lista.",
      },
    };
  }
  if (/subir 1\.ª/i.test(low)) {
    return {
      el,
      help: {
        title: "Subir al primer puesto de la lista",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Pone esta misión arriba del todo en tu rastreador sin cambiarle su color dorado o azul.",
      },
    };
  }
  if (el.closest(".poe-item")) {
    const tier = el.closest<HTMLElement>(".poe-item")?.dataset.tier;
    if (tier === "tertiary") {
      return {
        el,
        help: {
          title: "Misión Terciaria del estudio (verde •)",
          costLabel: "Gratis · $0",
          costKind: "free",
          summary:
            "Recordatorio suave de mantenimiento general (como poner fechas en tu calendario o nutrir semillas crudas en ratos libres). Haz clic para desplegar su acceso directo.",
        },
      };
    }
    return {
      el,
      help: {
        title: tier === "main" ? "Misión Principal (dorada ◆)" : "Misión Secundaria (azul ◇)",
        costLabel: "Desplegar guía: Gratis · $0",
        costKind: "free",
        summary:
          tier === "main"
            ? "Es una de tus Misiones Principales elegidas por ti. Siempre conserva su color dorado. Haz clic para ver en qué paso de los 5 va, dictarle contexto gratis o lanzar su siguiente fase."
            : "Es una Misión Secundaria para trabajar después. Si le haces cambios, sube automáticamente de primera en la lista para que la tengas a mano, pero conserva su color azul.",
      },
    };
  }

  // 13. Pestañas y controles del Muro de Post-its y Casilla de Sugerencias
  if (/sugerencias del equipo/i.test(low)) {
    return {
      el,
      help: {
        title: "Casilla separada: Sugerencias del equipo",
        costLabel: "Abrir casilla: Gratis · $0",
        costKind: "free",
        summary:
          "Abre un buzón aparte donde el Investigador y el Showrunner te sugieren ideas nuevas conectadas con tu Biblia personal y tus temas actuales, sin invadir tus post-its.",
      },
    };
  }
  if (/mis post-its|mi banco de ideas/i.test(low)) {
    return {
      el,
      help: {
        title: "Tus ideas y post-its reales",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Vuelve a tu tablero propio con tus Misiones Principales, Secundarias y Semillas.",
      },
    };
  }
  if (/sync celular|sincronizar celular/i.test(low)) {
    return {
      el,
      help: {
        title: "Sincronizar con la app de tu celular",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Trae al instante ideas nuevas, notas de voz de contexto, recuerdos para tu Biblia o cambios de fecha que guardaste en tu Google Pixel, y le envía la agenda actualizada al teléfono.",
      },
    };
  }
  if (/guardar en semillas/i.test(low)) {
    return {
      el,
      help: {
        title: "Guardar sugerencia en tus Semillas",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Saca esta idea sugerida de la casilla de sugerencias y la guarda en tu columna real de Semillas (ya con su enfoque y pregunta disparadora listos).",
      },
    };
  }
  if (/pasar a en foco/i.test(low)) {
    return {
      el,
      help: {
        title: "Pasar sugerencia a misión activa",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Convierte esta sugerencia directamente en una misión activa en tu tablero para trabajarla pronto.",
      },
    };
  }
  if (cls.includes("postit-card")) {
    return {
      el,
      help: {
        title: "Tarjeta Post-it",
        costLabel: "Mover o abrir: Gratis · $0",
        costKind: "free",
        summary:
          "Haz clic para abrir su ficha limpia (dar contexto por voz o pedir caminos), o arrástrala con el mouse arriba/abajo para cambiar su orden o moverla entre Principales (doradas), Secundarias (azules) y Semillas.",
      },
    };
  }

  // 14. Esquina superior derecha (Edificio y calle / Estética / Alejar)
  if (/edificio y calle|entrar al estudio/i.test(low)) {
    return {
      el,
      help: {
        title: "Alternar vista exterior e interior",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Sale a la calle para ver el edificio completo con sus dos pisos (Oiga esto y ZorakD) o vuelve a entrar a la oficina.",
      },
    };
  }
  if (/est[eé]tica/i.test(low)) {
    return {
      el,
      help: {
        title: "Apariencia y estética del estudio",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Personaliza visualmente el edificio, la calle, el estilo de los personajes y si el Tablero del fondo se ve como Split-Flap mecánico o pantalla.",
      },
    };
  }
  if (/alejar|mostrar toda la oficina|centrar edificio/i.test(low)) {
    return {
      el,
      help: {
        title: "Volver a la cámara completa (Atajo: Espacio)",
        costLabel: "Gratis · $0",
        costKind: "free",
        summary:
          "Aleja suavemente la cámara para volver a ver toda tu oficina 3D completa.",
      },
    };
  }

  // 15. Fallback inteligente para cualquier otro botón, campo o control
  const tag = el.tagName.toLowerCase();
  if (tag === "textarea" || (tag === "input" && (el as HTMLInputElement).type === "text")) {
    return {
      el,
      help: {
        title: label ? `Campo de texto: ${label.slice(0, 52)}` : "Campo de escritura o dictado",
        costLabel: "Escribir es Gratis · $0",
        costKind: "free",
        summary:
          "Puedes escribir con teclado o usar el botón de micrófono de al lado para hablar con naturalidad. Nada de lo que escribas aquí gasta créditos por sí solo.",
      },
    };
  }

  return {
    el,
    help: {
      title: (label || titleAttr || "Control de interfaz").slice(0, 68),
      costLabel: "Acción local · Gratis ($0)",
      costKind: "free",
      summary:
        titleAttr && titleAttr.toLowerCase() !== low
          ? `${titleAttr}. Es una acción local de navegación u organización y no consume créditos de IA.`
          : "Botón de navegación u organización local dentro de tu estudio. Presionarlo no inicia sesiones pagas ni gasta créditos.",
    },
  };
}

function explain3dTag(tagText: string): ElementHelp {
  const low = tagText.toLowerCase();
  if (/pantalla de|cerrar pantalla de/i.test(low)) {
    return {
      title: `Escritorio 3D · ${tagText}`,
      costLabel: "Gratis · $0",
      costKind: "free",
      summary:
        "Abre (o cierra si vuelves a darle clic) el computador virtual de ese agente para ver qué páginas consultó, qué archivos escribió y su terminal.",
    };
  }
  if (/post-its/i.test(low)) {
    return {
      title: "Muro 3D de Post-its",
      costLabel: "Gratis · $0",
      costKind: "free",
      summary:
        "Acerca la cámara al corcho de ideas para arrastrar tus Misiones Principales (doradas), Secundarias (azules), Semillas y ver la casilla separada de Sugerencias.",
    };
  }
  if (/tablero/i.test(low)) {
    return {
      title: "Tablero 3D del estudio",
      costLabel: "Gratis · $0",
      costKind: "free",
      summary:
        "Acerca la cámara al tablero de la pared del fondo para leer los anuncios del Showrunner y abrir los 3 caminos o guiones entregados. Otro clic lo aleja.",
    };
  }
  if (/memoria y notas/i.test(low)) {
    return {
      title: "Estantería · Memoria y notas del equipo",
      costLabel: "Gratis · $0",
      costKind: "free",
      summary:
        "Abre la biblioteca completa de archivos que tus agentes guardan entre jornadas (tu Biblia personal, premisas, guiones, escaletas y kits).",
    };
  }
  if (/gastos y l[ií]mites/i.test(low)) {
    return {
      title: "Caja fuerte · Gastos y límites",
      costLabel: "Gratis · $0",
      costKind: "free",
      summary: "Abre el resumen detallado de tus gastos diarios y mensuales en Anthropic y tus topes de protección.",
    };
  }
  if (/ori|tipi|rascador|stand/i.test(low)) {
    return {
      title: `${tagText} (tu gato del estudio)`,
      costLabel: "Gratis · $0 🐾",
      costKind: "free",
      summary: "Haz clic para consentir a Ori o llamarlo a su tipi, rascador o stand de pared mientras trabajas.",
    };
  }
  if (/crt|gamer/i.test(low)) {
    return {
      title: "Rincón gamer CRT",
      costLabel: "Gratis · $0",
      costKind: "free",
      summary: "Acerca la cámara a la sala retro donde los agentes juegan o leen cuando están descansando.",
    };
  }
  return {
    title: tagText,
    costLabel: "Gratis · $0",
    costKind: "free",
    summary: "Objeto interactivo 3D de tu estudio. Haz clic para abrirlo (y clic de nuevo o clic afuera para cerrarlo) sin gastar saldo.",
  };
}

export function HelpLens({ active, onToggle, view, atIdeas, atBoard, atRetro, outside, state, onOpenGuide }: HelpLensProps) {
  const { act, busy } = useOffice();
  const [hovered, setHovered] = useState<{ el: HTMLElement; help: ElementHelp; rect: DOMRect } | null>(null);
  const [pinned, setPinned] = useState<{ el: HTMLElement; help: ElementHelp; rect: DOMRect } | null>(null);
  const [nudging, setNudging] = useState(false);
  const bypassClick = useRef(false);
  const topic = state.topic?.name ?? "oiga-esto";
  const pendingNudges = state.questStats?.pendingNudges ?? 0;

  const runPendingNudges = async () => {
    if (nudging || pendingNudges <= 0) return;
    playClick();
    setNudging(true);
    try {
      const ok = await act({ action: "nudge-idea", topic }, "stay");
      if (ok && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("everloop:studio-changed"));
      }
    } finally {
      setNudging(false);
    }
  };

  useEffect(() => {
    if (!active) {
      setHovered(null);
      setPinned(null);
      return;
    }

    const updateFromPoint = (target: EventTarget | null): { el: HTMLElement; help: ElementHelp; rect: DOMRect } | null => {
      const found = inspectTargetAt(target);
      if (!found) return null;
      return { ...found, rect: found.el.getBoundingClientRect() };
    };

    const onMove = (e: PointerEvent) => {
      if (pinned) return;
      const next = updateFromPoint(e.target);
      setHovered(next);
    };

    const onBlockPointer = (e: MouseEvent | PointerEvent) => {
      if (bypassClick.current) return;
      const t = e.target;
      if (t instanceof HTMLElement && t.closest("[data-help-lens-ui]")) return;
      // Bloquea cualquier acción real mientras el inspector de Ayuda está encendido (0 riesgo de gastar saldo o cerrar cosas)
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "click") {
        playClick();
        const picked = updateFromPoint(t);
        setPinned(picked);
        setHovered(picked);
      }
    };

    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerdown", onBlockPointer, true);
    window.addEventListener("mousedown", onBlockPointer, true);
    window.addEventListener("click", onBlockPointer, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerdown", onBlockPointer, true);
      window.removeEventListener("mousedown", onBlockPointer, true);
      window.removeEventListener("click", onBlockPointer, true);
    };
  }, [active, pinned]);

  // Refresca el rectángulo resaltado si el usuario hace scroll mientras inspecciona
  const current = pinned ?? hovered;
  const [, bump] = useState(0);
  useLayoutEffect(() => {
    if (!active || !current) return;
    const onScrollOrResize = () => bump((n) => n + 1);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [active, current]);

  const executePinnedButton = () => {
    if (!pinned) return;
    const targetEl = pinned.el;
    onToggle();
    setTimeout(() => {
      bypassClick.current = true;
      try {
        targetEl.click();
      } finally {
        bypassClick.current = false;
      }
    }, 30);
  };

  const ctx = describeCurrentContext({ view, atIdeas, atBoard, atRetro, outside, state });
  const liveRect = current && current.el.isConnected && current.el.tagName.toLowerCase() !== "canvas" ? current.el.getBoundingClientRect() : null;

  // Posiciona la tarjeta explicativa cerca del botón inspeccionado sin salirse jamás de la pantalla
  const cardStyle = (): CSSProperties | undefined => {
    if (!liveRect || typeof window === "undefined") return undefined;
    const cardW = 368;
    const cardH = pinned ? 236 : 196;
    const margin = 14;
    let left = liveRect.left + liveRect.width / 2 - cardW / 2;
    left = Math.max(margin, Math.min(window.innerWidth - cardW - margin, left));
    let top = liveRect.bottom + 12;
    if (top + cardH > window.innerHeight - 66) {
      top = Math.max(margin, liveRect.top - cardH - 12);
    }
    return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, right: "auto", bottom: "auto" };
  };

  return (
    <>
      {active && liveRect && liveRect.width > 0 && liveRect.height > 0 && (
        <div
          className="help-lens-ring"
          data-pinned={pinned !== null}
          aria-hidden
          style={{
            left: `${Math.round(liveRect.left - 4)}px`,
            top: `${Math.round(liveRect.top - 4)}px`,
            width: `${Math.round(liveRect.width + 8)}px`,
            height: `${Math.round(liveRect.height + 8)}px`,
          }}
        />
      )}

      {active && (
        <aside
          className="help-lens-card"
          data-help-lens-ui="true"
          data-floating={Boolean(liveRect)}
          style={cardStyle()}
          role="dialog"
          aria-label="Inspector de ayuda del estudio"
        >
          <header className="help-lens-head">
            <span className="help-lens-kicker">
              <Search size={13} aria-hidden />
              {current ? (pinned ? "Botón seleccionado en Ayuda" : "Ayuda · Inspector de botones") : "Ayuda activa (0 riesgo de clic)"}
            </span>
            <button
              type="button"
              className="plain"
              aria-label="Cerrar ayuda"
              title="Cerrar ayuda (Esc)"
              onClick={() => (playClick(), onToggle())}
            >
              <X size={15} aria-hidden />
            </button>
          </header>

          {current ? (
            <div className="help-lens-body">
              <div className="help-lens-title-row">
                <b>{current.help.title}</b>
                <span className="help-cost-pill" data-cost={current.help.costKind}>
                  {current.help.costLabel}
                </span>
              </div>
              <p>{current.help.summary}</p>
              {current.help.tip && <small className="help-lens-tip">💡 {current.help.tip}</small>}

              {pinned ? (
                <div className="help-lens-actions">
                  {pinned.el.tagName.toLowerCase() !== "canvas" && (
                    <button type="button" className="run-real" onClick={executePinnedButton}>
                      <Play size={12} aria-hidden />
                      Usar este botón ahora
                    </button>
                  )}
                  <button type="button" onClick={() => (playClick(), setPinned(null))}>
                    Seguir apuntando otros
                  </button>
                  <button type="button" onClick={() => (playClick(), onOpenGuide())}>
                    <Compass size={12} aria-hidden />
                    Guía y qué sigue
                  </button>
                </div>
              ) : (
                <small className="help-lens-hint">Haz clic sobre el botón si quieres dejar fija esta explicación.</small>
              )}
            </div>
          ) : (
            <div className="help-lens-body">
              <div className="help-context-box">
                <small>📍 Qué estás haciendo ahora</small>
                <b>{ctx.where}</b>
                <p>{ctx.doing}</p>
              </div>
              {state.quests?.[0] && (
                <div className="help-next-step-strip">
                  <small>🎯 Tu próximo paso sugerido</small>
                  <b>{state.quests[0].title}</b>
                  <span>{state.quests[0].objective}</span>
                </div>
              )}
              <p className="help-lens-prompt">
                <Sparkles size={13} aria-hidden />
                <span>
                  <b>Apunta o haz clic</b> sobre cualquier botón de la pantalla para ver qué hace y cuánto cuesta sin activarlo por error.
                </span>
              </p>
              <div className="help-lens-actions">
                <button type="button" onClick={() => (playClick(), onOpenGuide())}>
                  <Compass size={12} aria-hidden />
                  Ver preguntas frecuentes del estudio
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      <div className="help-corner-stack" data-panel-open={view !== null}>
        {state.questStats !== undefined && (
          <button
            type="button"
            className="corner-nudge-btn"
            data-pending={pendingNudges > 0}
            aria-disabled={pendingNudges === 0 && !nudging}
            disabled={!active && (busy || nudging || pendingNudges === 0)}
            title={
              pendingNudges > 0
                ? `Dar empujón rápido (~$0.0003 c/u) a tus ${pendingNudges} ideas pendientes (también corre solo al iniciar cualquier jornada)`
                : "Todas tus ideas actuales ya recibieron su empujón inicial"
            }
            onClick={() => void runPendingNudges()}
          >
            {nudging ? (
              <RefreshCw size={13} className="spin-icon" aria-hidden />
            ) : pendingNudges > 0 ? (
              <Sparkles size={13} aria-hidden />
            ) : (
              <Check size={13} aria-hidden />
            )}
            <span>
              {nudging
                ? `Analizando semillas (${pendingNudges})...`
                : pendingNudges > 0
                  ? `Dar empujón · ${pendingNudges} pendiente${pendingNudges === 1 ? "" : "s"}`
                  : "Semillas al día"}
            </span>
          </button>
        )}

        <div className="help-corner-bar" data-help-lens-ui="true">
          <button
            type="button"
            className="lens-trigger"
            data-active={active}
            aria-pressed={active}
            title={
              active
                ? "Salir de Ayuda (Esc)"
                : "Ayuda del estudio: te muestra qué estás haciendo, qué paso sigue y explica cualquier botón al apuntarlo (F1)"
            }
            onClick={() => (playClick(), onToggle())}
          >
            <Search size={15} strokeWidth={2.2} aria-hidden />
            <span>{active ? "Salir de ayuda" : "Ayuda"}</span>
          </button>
        </div>
      </div>
    </>
  );
}
