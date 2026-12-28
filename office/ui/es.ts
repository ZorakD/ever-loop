/**
 * Traducciones de menús, pasos en vivo de los agentes y etiquetas del frontend
 * al español (unificando todo en "jornada" y manteniendo spanglish natural como
 * Brief, Preview, B-roll, Reel, Thumbnail, Showrunner, Pipeline, Skills, Log,
 * Takeaway y Sync).
 */

const LABELS: Record<string, string> = {
  "Start something": "Iniciar jornada",
  Read: "Guiones y archivos",
  "Raise, wrap up or stop": "Subir tope, cerrar o parar",
  Builds: "Builds",
  Research: "Canales",
  "Team and settings": "Equipo y ajustes",
  "Automatic sessions": "Jornadas automáticas",
  "More tools": "Herramientas del estudio",

  "Message the team": "Escribirle al equipo",
  "Continue a session": "Retomar jornada anterior",
  "Research your topic": "Trabajar en el canal activo",
  "Explore new ideas": "Explorar nuevas ideas",
  "The brief": "El brief",
  "The full log": "El log completo",
  "Stop the session": "Parar la jornada",
  "Start a new build": "Empezar un nuevo build",
  "Preview it in the browser": "Ver preview en el navegador",
  "Ideas found so far": "Ideas encontradas",
  Experiments: "Experimentos",
  "Report on the whole topic": "Reporte completo del canal",
  "The team's notes": "Memoria y notas del equipo",
  "Change the direction": "Fijar instrucción para el Showrunner",
  "Switch topic": "Cambiar de canal",
  "Create a topic": "Crear nuevo canal",
  "Rules for the team": "Reglas del equipo",
  "Set up or update the team": "Crear o actualizar el equipo",
  "Spending per session": "Gastos por jornada",
  "Check that everything works": "Verificar que todo funcione",
  "Plan for automatic sessions": "Plan de jornadas automáticas",
  "Turn on automatic sessions": "Activar jornadas automáticas",
  "Pause this topic": "Pausar este canal",
  "Resume this topic": "Reanudar este canal",
  "Overview of team and sessions": "Resumen de equipo y jornadas",
  "Read the team's instructions": "Leer instrucciones del equipo",
  "Agents in your account": "Agentes en tu cuenta",
  "Sign-in to Anthropic": "Conexión con Anthropic",
  "Where things are stored": "Dónde se guarda todo",
  "Copy everything to this computer": "Sincronizar memoria a este PC",
  "Try an experiment offline": "Probar experimento offline",
  "GPU options and prices": "Opciones y precios de GPU",
  "Write the record format file": "Generar esquema de registros",
};

export function t(label: string): string {
  return LABELS[label] ?? label;
}

export const ROLE_NAME_ES: Record<string, string> = {
  manager: "Showrunner",
  researcher: "Investigador",
  designer: "Guionista",
  developer: "Desarrollador",
  tester: "Director Creativo",
};

export function roleNameEs(role: string): string {
  return ROLE_NAME_ES[role] ?? role;
}

/** Traduce nombres visibles del equipo ("Manager", "Designer", "Tester", "Session", etc.) sin alterar los IDs internos del 3D. */
export function personNameEs(name: string): string {
  if (name === "You") return "Tú";
  if (name === "Session") return "Sistema";
  const m = /^(Manager|Researcher|Designer|Developer|Tester)(\s+\d+)?$/i.exec(name.trim());
  if (!m) return name;
  const base = ROLE_NAME_ES[m[1]!.toLowerCase()] ?? m[1]!;
  return `${base}${m[2] ?? ""}`;
}

/** Limpia rutas internas del contenedor Linux para mostrarlas amigables al creador. */
export function cleanMemoryPath(raw: string): string {
  return raw
    .trim()
    .replace(/^\/?mnt\/memory\/[^/]+\//, "")
    .replace(/^\/?workspace\/results\//, "entregas/")
    .replace(/^\/?workspace\/reviews\//, "auditoría/")
    .replace(/^\/?workspace\//, "")
    .replace(/^\/+/, "");
}

/** Convierte los pasos internos en inglés de `activity.ts` a español natural y sin ruido de consola Linux. */
export function stepTextEs(step: string): string {
  const s = step.trim();
  if (!s) return "";
  if (s === "stopped the team") return "Detuviste la jornada";
  if (s === "waits for a running job") return "Esperando tarea en curso";
  if (s.startsWith("waits for your approval: ")) return `Espera tu aprobación: ${stepTextEs(s.slice(25))}`;
  if (s.startsWith("problem on the platform: ")) return `Problema en la plataforma: ${s.slice(25)}`;
  if (s.startsWith("reads ")) return `Leyendo ${cleanMemoryPath(s.slice(6))}`;
  if (s.startsWith("writes ")) return `Escribiendo ${cleanMemoryPath(s.slice(7))}`;
  if (s.startsWith("edits ")) return `Editando ${cleanMemoryPath(s.slice(6))}`;
  if (s.startsWith("searches files for ")) return `Buscando en archivos: ${s.slice(19)}`;
  if (s.startsWith("searches the web: ")) return `Buscando en la web: ${s.slice(18)}`;
  if (s.startsWith("opens ")) return `Consultando ${s.slice(6)}`;
  if (s.startsWith("uses ")) return `Usando ${s.slice(5)}`;
  if (s.startsWith("runs: ")) {
    const cmd = s.slice(6).trim();
    if (/\bgit\s+(push|commit)\b/.test(cmd)) return "Publicando entregas en tu repositorio privado";
    if (/\bgit\s+(status|diff|pull|clone)\b/.test(cmd)) return "Revisando repositorio privado de entregas";
    if (/^date\b/.test(cmd)) return "Preparando bitácora de la jornada";
    if (/^(ls|find)\b.*memory/.test(cmd)) return "Revisando archivos en memoria";
    if (/^(cp|mv)\b.*results/.test(cmd)) return "Copiando archivos listos para entrega";
    if (/^(cat|head|tail)\b/.test(cmd)) {
      const m = /\/(?:mnt\/memory\/[^/\s]+|workspace)\/([^\s|>;"]+)/.exec(cmd);
      if (m) return `Leyendo ${cleanMemoryPath(m[1]!)}`;
      return "Revisando documento de trabajo";
    }
    return "Ejecutando tarea interna en el estudio";
  }
  return s;
}

export interface LinkedDoc {
  path: string;
  label: string;
  kind: "Premisa" | "Guion" | "Kit" | "Investigación" | "Brief" | "Biblia" | "Ideas" | "Archivo";
}

/** Detecta documentos de memoria mencionados dentro de un mensaje para abrirlos en 1 clic. */
export function extractMemoryDocs(text: string): LinkedDoc[] {
  const seen = new Set<string>();
  const out: LinkedDoc[] = [];
  const regex = /(?:\/mnt\/memory\/[a-z0-9_-]+|\/?workspace\/results(?:\/channels\/[a-z0-9_-]+)?|channels\/[a-z0-9_-]+)?(\/(?:premises|scripts|kits|research|ideas|journal|state|creator)\/[a-z0-9._-]+\.(?:md|json)|\/(?:biblia|strategy|published|decisions|direction)\.md)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const memPath = match[1]!;
    if (seen.has(memPath)) continue;
    seen.add(memPath);
    const base = memPath.split("/").pop() ?? memPath;
    const cleanName = base.replace(/\.(md|json)$/i, "").replaceAll("-", " ");
    let kind: LinkedDoc["kind"] = "Archivo";
    if (memPath.startsWith("/premises/")) kind = "Premisa";
    else if (memPath.startsWith("/scripts/")) kind = "Guion";
    else if (memPath.startsWith("/kits/")) kind = "Kit";
    else if (memPath.startsWith("/research/")) kind = "Investigación";
    else if (memPath.startsWith("/journal/")) kind = "Brief";
    else if (memPath.startsWith("/ideas/")) kind = "Ideas";
    else if (memPath === "/biblia.md" || memPath === "/strategy.md" || memPath.startsWith("/creator/")) kind = "Biblia";
    out.push({
      path: memPath,
      kind,
      label: `${kind}: ${cleanName}`,
    });
  }
  return out;
}

const PHONETIC_FIXES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:sora|zora|zorak|sorac)\s*(?:d|de)\b/gi, "ZorakD"],
  [/\bhoy\s+ga\s+esto\b/gi, "Oiga esto"],
  [/\b(?:bi\s*rol|birol|b[\s-]+rol)\b/gi, "B-roll"],
  [/\b(?:ei\s*rol|a[\s-]+rol)\b/gi, "A-roll"],
  [/\b(?:tumbneil|tamneil|tumneil|tombneil|zumbneil)\b/gi, "Thumbnail"],
  [/\b(?:show\s+runner|chouraner|chou\s+raner)\b/gi, "Showrunner"],
  [/\b(?:bader|baader)\s+(?:mainjof|meinhof|mainhof)\b/gi, "Baader-Meinhof"],
  [/\bplot\s+tuist\b/gi, "plot twist"],
  [/\bdip\s+daiv\b/gi, "deep dive"],
];

/** Normaliza errores fonéticos obvios del reconocimiento de voz (es-CO + spanglish) sin alterar el resto de la frase. */
export function normalizeVoiceTranscript(raw: string): string {
  let out = raw.replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of PHONETIC_FIXES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
