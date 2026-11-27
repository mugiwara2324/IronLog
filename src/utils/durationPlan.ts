export type DurationStage = {
  name: string;
  durationSeconds: number;
};

export type DurationGroup = {
  name: string;
  repetitions: number;
  stages: DurationStage[];
};

export type ExpandedDurationStage = DurationStage & {
  groupName: string;
  repetition: number;
  repetitions: number;
  stageIndex: number;
  stageCount: number;
};

function positiveInteger(value: unknown, fallback: number, maximum = 86_400) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(maximum, Math.round(number)) : fallback;
}

export function normalizeDurationPlan(value: unknown): DurationGroup[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((rawGroup, groupIndex) => {
    if (!rawGroup || typeof rawGroup !== "object") return [];
    const group = rawGroup as Record<string, unknown>;
    const stages = Array.isArray(group.stages)
      ? group.stages.flatMap((rawStage) => {
        if (!rawStage || typeof rawStage !== "object") return [];
        const stage = rawStage as Record<string, unknown>;
        const durationSeconds = positiveInteger(stage.durationSeconds, 0, 86_400);
        if (!durationSeconds) return [];
        return [{
          name: typeof stage.name === "string" && stage.name.trim() ? stage.name.trim() : "Phase",
          durationSeconds,
        }];
      })
      : [];

    if (stages.length === 0) return [];
    return [{
      name: typeof group.name === "string" && group.name.trim() ? group.name.trim() : `Bloc ${groupIndex + 1}`,
      repetitions: positiveInteger(group.repetitions, 1, 30),
      stages,
    }];
  });
}

function parseTargetSeconds(value: unknown): number | null {
  const text = String(value ?? "").trim().toLocaleLowerCase("fr-FR");
  const match = text.match(/(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|—|à|a|to)\s*(\d+(?:[.,]\d+)?))?\s*(minutes?|mins?|secondes?|seconds?|secs?|s)\s*$/i);
  if (!match) return null;
  const unit = match[3];
  const target = Math.max(Number(match[1].replace(",", ".")), Number(match[2]?.replace(",", ".") ?? match[1].replace(",", ".")));
  const seconds = /min|minute/i.test(unit) ? target * 60 : target;
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
}

/** Supports existing prescriptions such as `45–60s` or `5 min`. */
export function legacyDurationPlan(value: unknown, sets = 1): DurationGroup[] {
  const seconds = parseTargetSeconds(value);
  if (!seconds) return [];
  return [{
    name: "Série chronométrée",
    repetitions: positiveInteger(sets, 1, 30),
    stages: [{ name: "Maintien", durationSeconds: seconds }],
  }];
}

export function getDurationPlan(value: unknown, target?: unknown, sets = 1): DurationGroup[] {
  const explicitPlan = normalizeDurationPlan(value);
  return explicitPlan.length ? explicitPlan : legacyDurationPlan(target, sets);
}

export function expandDurationPlan(groups: DurationGroup[]): ExpandedDurationStage[] {
  return groups.flatMap((group) => Array.from({ length: group.repetitions }, (_, index) =>
    group.stages.map((stage, stageIndex) => ({
      ...stage,
      groupName: group.name,
      repetition: index + 1,
      repetitions: group.repetitions,
      stageIndex,
      stageCount: group.stages.length,
    })),
  ).flat());
}

export function totalDurationSeconds(groups: DurationGroup[]) {
  return groups.reduce((total, group) => total + group.repetitions * group.stages.reduce((subtotal, stage) => subtotal + stage.durationSeconds, 0), 0);
}

export function formatDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const rest = safeSeconds % 60;
  if (hours) return `${hours} h ${minutes.toString().padStart(2, "0")} min`;
  if (minutes && rest === 0) return `${minutes} min`;
  if (minutes) return `${minutes}:${rest.toString().padStart(2, "0")}`;
  return `${rest} s`;
}

export function describeDurationPlan(groups: DurationGroup[]) {
  return groups.map((group) => {
    const phases = group.stages.map((stage) => `${stage.name} ${formatDuration(stage.durationSeconds)}`).join(" + ");
    return `${group.name}${group.repetitions > 1 ? ` × ${group.repetitions}` : ""} · ${phases}`;
  }).join(" · ");
}
