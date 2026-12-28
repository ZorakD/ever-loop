import { ChevronDown, ChevronRight, Cpu, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { Role, SkillOption, TeamConfigView, TeamMemberConfig } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, nameOf, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { roleNameEs } from "./es.ts";
import { Confirm } from "./forms.tsx";
import { playClick } from "./sound.ts";

const ROLE_DESC: Record<Role, string> = {
  manager: "Coordina el banco compartido, fechas, cadencia y estrategia.",
  researcher: "Verifica datos, fuentes reales y panorama competitivo.",
  designer: "Desarrolla premisas con 3 caminos, 3 ganchos, thumbnails y escaleta.",
  developer: "Programa y ejecuta código (solo para builds técnicos).",
  tester: "Audita voz auténtica, estilo visual, retención e independencia editorial.",
};

function shortPrice(inP: number, outP: number): string {
  const fmt = (n: number) => (n < 1 ? `$${n.toFixed(2)}` : `$${n}`);
  return `${fmt(inP)} / ${fmt(outP)} por 1M tokens`;
}

export function TeamConfig() {
  const { state, act, busy } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const cfg = useLoaded(() => readList("team", { topic }), `team ${topic}`);
  const [openRole, setOpenRole] = useState<Role | null>(null);

  return (
    <div className="team-config">
      <p className="note">
        Ajusta el <b>modelo</b> (con su precio real), el <b>esfuerzo</b> y los <b>skills</b> de cada agente en <b>{nameOf(topic)}</b>. Haz clic en cualquier rol para desplegarlo.
      </p>

      <Loaded from={cfg}>
        {(data) => (
          <>
            <div className="member-cards">
              {data.members
                .filter((m) => m.role !== "developer")
                .map((m) => (
                <MemberCard
                  key={m.role}
                  topic={topic}
                  data={data}
                  member={m}
                  open={openRole === m.role}
                  onToggle={() => (playClick(), setOpenRole(openRole === m.role ? null : m.role))}
                  onSaved={cfg.again}
                />
              ))}
            </div>
            <button type="button" className="wide" disabled={busy} onClick={() => void act({ action: "update-team", topic }, "stay")}>
              <RefreshCw size={15} aria-hidden />
              Subir cambios al equipo en Anthropic (gratis, $0)
            </button>
          </>
        )}
      </Loaded>
    </div>
  );
}

/** Caja compacta embebida en la ficha del personaje en 3D para cambiar su modelo, esfuerzo y skills con confirmación. */
export function RoleSettingsBox({ role }: { role: Role }) {
  const { state, act, busy } = useOffice();
  const topic = state.topic?.name;
  const cfg = useLoaded(() => readList("team", { topic: topic ?? "oiga-esto" }), `team ${topic ?? "oiga-esto"} ${role}`);
  const [open, setOpen] = useState(false);

  if (!topic) return null;

  return (
    <Loaded from={cfg}>
      {(data) => {
        const member = data.members.find((m) => m.role === role);
        if (!member) return null;
        return (
          <div className="inline-role-config">
            <MemberCard
              topic={topic}
              data={data}
              member={member}
              open={open}
              compactTitle
              onToggle={() => (playClick(), setOpen((v) => !v))}
              onSaved={cfg.again}
            />
            {open && (
              <button type="button" className="wide" disabled={busy} onClick={() => void act({ action: "update-team", topic }, "stay")}>
                <RefreshCw size={14} aria-hidden />
                Subir cambios a Anthropic (gratis, $0)
              </button>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

function MemberCard({
  topic,
  data,
  member,
  open,
  compactTitle,
  onToggle,
  onSaved,
}: {
  topic: string;
  data: TeamConfigView;
  member: TeamMemberConfig;
  open: boolean;
  compactTitle?: boolean;
  onToggle(): void;
  onSaved(): void;
}) {
  const { act, busy } = useOffice();
  const [model, setModel] = useState(member.model);
  const [effort, setEffort] = useState(member.effort);
  const [skills, setSkills] = useState<string[]>(member.skills);
  const [showOtherGroups, setShowOtherGroups] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setModel(member.model);
    setEffort(member.effort);
    setSkills(member.skills);
    setConfirming(false);
  }, [member.model, member.effort, member.skills.join(",")]);

  const currentModel = data.models.find((m) => m.id === model);
  const currentEffort = data.efforts.find((e) => e.id === effort);
  const dirty =
    model !== member.model ||
    effort !== member.effort ||
    skills.length !== member.skills.length ||
    skills.some((s) => !member.skills.includes(s));

  const toggleSkill = (id: string) => {
    playClick();
    setSkills((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const save = async () => {
    if (await act({ action: "update-member", topic, role: member.role, model: model as never, effort: effort as never, skills }, "stay")) {
      setConfirming(false);
      onSaved();
    }
  };

  const grouped = new Map<string, { label: string; items: SkillOption[] }>();
  for (const s of data.skills) {
    if (s.problem) continue;
    const entry = grouped.get(s.groupLabel) ?? { label: s.groupLabel, items: [] };
    entry.items.push(s);
    grouped.set(s.groupLabel, entry);
  }
  const primaryGroups = ["Escritura y contenido", "Investigación y análisis"];
  const allGroups = [...grouped.values()];
  const visibleGroups = showOtherGroups ? allGroups : allGroups.filter((g) => primaryGroups.includes(g.label) || g.items.some((s) => skills.includes(s.id)));

  return (
    <section className="studio-card member-card" data-open={open}>
      <button type="button" className="member-head" onClick={onToggle}>
        <span>
          {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
          <span>
            <b>
              {compactTitle ? (
                <>
                  <Cpu size={13} aria-hidden style={{ marginRight: 5, verticalAlign: "-2px" }} />
                  Modelo, esfuerzo y skills
                </>
              ) : (
                roleNameEs(member.role)
              )}
            </b>
            <small>{compactTitle ? `Ajustes en ${nameOf(topic)}` : ROLE_DESC[member.role]}</small>
          </span>
        </span>
        <span className="member-summary">
          <em>{currentModel?.title ?? model}</em>
          <small>
            {currentEffort?.title ?? effort} · {skills.length} skill{skills.length === 1 ? "" : "s"}
          </small>
        </span>
      </button>

      {open && (
        <div className="member-body">
          <div className="field">
            <label htmlFor={`model-${member.role}-${compactTitle ? "inline" : "list"}`}>Modelo de IA</label>
            <select id={`model-${member.role}-${compactTitle ? "inline" : "list"}`} value={model} onChange={(e) => (setModel(e.target.value), setConfirming(false))}>
              {data.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} — {shortPrice(m.inputPerMTok, m.outputPerMTok)}
                </option>
              ))}
            </select>
            {currentModel?.note && <small className="hint">{currentModel.note}</small>}
          </div>

          <div className="field">
            <label htmlFor={`effort-${member.role}-${compactTitle ? "inline" : "list"}`}>Nivel de esfuerzo (pensamiento)</label>
            <select id={`effort-${member.role}-${compactTitle ? "inline" : "list"}`} value={effort} onChange={(e) => (setEffort(e.target.value), setConfirming(false))}>
              {data.efforts.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} — {e.about}
                </option>
              ))}
            </select>
          </div>

          <div className="skills-picker">
            <div className="skills-head">
              <b>
                <Sparkles size={14} aria-hidden />
                Skills activos ({skills.length})
              </b>
              <button type="button" onClick={() => setShowOtherGroups((v) => !v)}>
                {showOtherGroups ? "Ver solo contenido" : "Ver todos los 25 skills"}
              </button>
            </div>
            {visibleGroups.map((g) => (
              <div key={g.label} className="skill-group">
                <h5>{g.label}</h5>
                <div className="skill-list">
                  {g.items.map((s) => {
                    const checked = skills.includes(s.id);
                    return (
                      <label key={s.id} className="skill-row" data-on={checked}>
                        <input type="checkbox" checked={checked} onChange={() => (toggleSkill(s.id), setConfirming(false))} />
                        <span>
                          <b>{s.title}</b>
                          <small>{s.what}</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {confirming ? (
            <Confirm
              question={`¿Aplicar ${currentModel?.title ?? model} (esfuerzo ${currentEffort?.title ?? effort}) y ${skills.length} skill${skills.length === 1 ? "" : "s"} para ${roleNameEs(member.role)} en ${nameOf(topic)}?`}
              yes="Sí, aplicar cambios"
              no="Cancelar"
              onNo={() => setConfirming(false)}
              onYes={() => void save()}
            />
          ) : (
            <div className="buttons">
              <button type="button" className="primary" disabled={busy || !dirty} onClick={() => setConfirming(true)}>
                {busy ? "Aplicando..." : dirty ? "Aplicar cambios" : "Sin cambios"}
              </button>
              {dirty && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setModel(member.model);
                    setEffort(member.effort);
                    setSkills(member.skills);
                  }}
                >
                  Deshacer
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
