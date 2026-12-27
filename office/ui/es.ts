/**
 * Traducciones de menús y etiquetas del frontend de la oficina al español
 * (permitiendo spanglish natural como Brief, Preview, Builds, Log, etc.).
 */

const LABELS: Record<string, string> = {
  "Start something": "Iniciar jornada",
  Read: "Guiones y archivos",
  "Raise, wrap up or stop": "Subir tope, cerrar o parar",
  Builds: "Builds",
  Research: "Canales e ideas",
  "Team and settings": "Equipo y ajustes",
  "Automatic sessions": "Jornadas automáticas",
  "More tools": "Más herramientas",

  "Message the team": "Escribirle al equipo",
  "Continue a session": "Retomar turno anterior",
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
  "Change the direction": "Cambiar la dirección",
  "Switch topic": "Cambiar de canal",
  "Create a topic": "Crear nuevo canal / tema",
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
  "Copy everything to this computer": "Sincronizar todo a este PC",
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
  developer: "Developer",
  tester: "Director Creativo",
};

export function roleNameEs(role: string): string {
  return ROLE_NAME_ES[role] ?? role;
}

/** Traduce nombres visibles del equipo ("Manager", "Designer", "Tester", "Researcher 2", etc.) sin alterar los IDs internos del 3D. */
export function personNameEs(name: string): string {
  if (name === "You") return "Tú";
  const m = /^(Manager|Researcher|Designer|Developer|Tester)(\s+\d+)?$/i.exec(name.trim());
  if (!m) return name;
  const base = ROLE_NAME_ES[m[1]!.toLowerCase()] ?? m[1]!;
  return `${base}${m[2] ?? ""}`;
}
