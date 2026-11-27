import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import ExerciseFormModal from "../../components/exercises/ExerciseFormModal";
import { supabase } from "../../lib/supabase";
import { updateWorkout } from "../../services/supabaseWorkoutService";
import { describeDurationPlan, formatDuration, getDurationPlan, totalDurationSeconds, type DurationGroup } from "../../utils/durationPlan";

const DAYS = [
  { value: 1, label: "Lundi" },
  { value: 2, label: "Mardi" },
  { value: 3, label: "Mercredi" },
  { value: 4, label: "Jeudi" },
  { value: 5, label: "Vendredi" },
  { value: 6, label: "Samedi" },
  { value: 7, label: "Dimanche" },
];

type WorkoutRecord = {
  id: string;
  name: string;
  day_of_week: number;
  description?: string | null;
};

type ExerciseSummary = {
  id: string;
  name: string;
};

type WorkoutExerciseRow = {
  id: string | number;
  exercise_id: string | number;
  order?: number | null;
  order_index?: number | null;
  sets: number | string;
  reps: number | string;
  weight: number | string;
  volume_multiplier?: number;
  rest_seconds?: number | string;
  duration_plan?: DurationGroup[] | null;
  exercise?: ExerciseSummary | null;
  exerciseId?: string | number;
};

type SavedWorkoutExercise = {
  id: string | number;
  exercise_id: string | number;
  weight: number | string;
};

function NumericDraftInput({
  value,
  min,
  max,
  onValueChange,
  className,
  ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  onValueChange: (value: number) => void;
  className: string;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);

  function commitDraft() {
    focused.current = false;
    const parsed = draft === "" ? min : Number(draft);
    const normalized = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : min;
    setDraft(String(normalized));
    onValueChange(normalized);
  }

  return <input
    type="text"
    inputMode="numeric"
    pattern="[0-9]*"
    value={focused.current ? draft : String(value)}
    onFocus={() => { focused.current = true; setDraft(String(value)); }}
    onChange={(event) => {
      const next = event.currentTarget.value;
      if (!/^\d*$/.test(next)) return;
      setDraft(next);
      if (next !== "") {
        const parsed = Number(next);
        if (parsed >= min && parsed <= max) onValueChange(parsed);
      }
    }}
    onBlur={commitDraft}
    className={className}
    aria-label={ariaLabel}
  />;
}

export default function WorkoutEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [workout, setWorkout] = useState<WorkoutRecord | null>(null);
  const [exercises, setExercises] = useState<WorkoutExerciseRow[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;

    setLoading(true);
    setErrorMessage(null);

    try {
      const [workoutResult, exerciseResult] = await Promise.all([
        supabase.from("workouts").select("*").eq("id", id).single(),
        supabase.from("workout_exercises").select("*").eq("workout_id", id),
      ]);

      if (workoutResult.error) throw workoutResult.error;
      if (exerciseResult.error) throw exerciseResult.error;

      setWorkout(workoutResult.data as WorkoutRecord);

      const sortedData = ([...(exerciseResult.data ?? [])] as WorkoutExerciseRow[]).sort(
        (a, b) =>
          Number(a.order ?? a.order_index ?? 0) -
          Number(b.order ?? b.order_index ?? 0),
      );

      const full = await Promise.all(
        sortedData.map(async (item) => {
          const { data: rawExercise, error } = await supabase
            .from("exercises")
            .select("*")
            .eq("id", item.exercise_id ?? item.exerciseId)
            .single();

          if (error) throw error;
          const exercise = rawExercise as ExerciseSummary | null;
          return { ...item, exercise, duration_plan: getDurationPlan(item.duration_plan, item.reps, Number(item.sets)) };
        }),
      );

      setExercises(full);
    } catch (error) {
      console.error("Erreur chargement séance :", error);
      setErrorMessage("Impossible de charger cette séance. Réessaie quand la connexion sera rétablie.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // This route effect owns the loading and error state for its remote reads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function deleteExercise(workoutExerciseId: string | number) {
    const confirmed = window.confirm("Retirer cet exercice de la séance ?");
    if (!confirmed) return;

    setErrorMessage(null);
    const { error: deleteError } = await supabase
      .from("workout_exercises")
      .delete()
      .eq("id", workoutExerciseId);

    if (deleteError) {
      setErrorMessage("Impossible de retirer cet exercice. Vérifie ta connexion puis réessaie.");
      return;
    }

    const remaining = exercises.filter((item) => item.id !== workoutExerciseId);
    const results = await Promise.all(
      remaining.map((item, position) =>
        supabase
          .from("workout_exercises")
          .update({ order: position, order_index: position })
          .eq("id", item.id),
      ),
    );

    if (results.some((result) => result.error)) {
      setErrorMessage("L’exercice a été retiré, mais son nouvel ordre n’a pas pu être enregistré.");
    }

    await load();
  }

  function updateExercise(exerciseId: string | number, field: "sets" | "reps" | "weight" | "volume_multiplier" | "rest_seconds" | "duration_plan", value: string | number | DurationGroup[] | null) {
    setExercises((previous) =>
      previous.map((item) =>
        item.id === exerciseId ? { ...item, [field]: value } : item,
      ),
    );
  }

  function toggleDurationMode(item: WorkoutExerciseRow, enabled: boolean) {
    const currentPlan = getDurationPlan(item.duration_plan, item.reps, Number(item.sets));
    const nextPlan = enabled
      ? currentPlan.length ? currentPlan : [{ name: "Bloc 1", repetitions: Math.max(1, Number(item.sets) || 1), stages: [{ name: "Effort", durationSeconds: 60 }] }]
      : null;
    updateExercise(item.id, "duration_plan", nextPlan);
    if (enabled && currentPlan.length === 0) updateExercise(item.id, "rest_seconds", 0);
    if (!enabled && !item.duration_plan?.length && getDurationPlan(null, item.reps, Number(item.sets)).length > 0) {
      updateExercise(item.id, "reps", "10–12");
    }
  }

  function updateDurationGroup(item: WorkoutExerciseRow, groupIndex: number, patch: Partial<DurationGroup>) {
    const plan = (item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets))).map((group, index) => index === groupIndex ? { ...group, ...patch } : group);
    updateExercise(item.id, "duration_plan", plan);
  }

  function updateDurationStage(item: WorkoutExerciseRow, groupIndex: number, stageIndex: number, patch: { name?: string; durationSeconds?: number }) {
    const plan = (item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets))).map((group, index) => index === groupIndex
      ? { ...group, stages: group.stages.map((stage, currentIndex) => currentIndex === stageIndex ? { ...stage, ...patch } : stage) }
      : group);
    updateExercise(item.id, "duration_plan", plan);
  }

  function addDurationGroup(item: WorkoutExerciseRow) {
    const plan = item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets));
    updateExercise(item.id, "duration_plan", [...plan, { name: `Bloc ${plan.length + 1}`, repetitions: 1, stages: [{ name: "Phase", durationSeconds: 60 }] }]);
  }

  function addDurationStage(item: WorkoutExerciseRow, groupIndex: number) {
    const plan = (item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets))).map((group, index) => index === groupIndex
      ? { ...group, stages: [...group.stages, { name: "Nouvelle phase", durationSeconds: 60 }] }
      : group);
    updateExercise(item.id, "duration_plan", plan);
  }

  function removeDurationGroup(item: WorkoutExerciseRow, groupIndex: number) {
    const plan = (item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets))).filter((_, index) => index !== groupIndex);
    updateExercise(item.id, "duration_plan", plan.length ? plan : [{ name: "Bloc 1", repetitions: 1, stages: [{ name: "Effort", durationSeconds: 60 }] }]);
  }

  function removeDurationStage(item: WorkoutExerciseRow, groupIndex: number, stageIndex: number) {
    const plan = (item.duration_plan ?? getDurationPlan(item.duration_plan, item.reps, Number(item.sets))).map((group, index) => index === groupIndex
      ? { ...group, stages: group.stages.filter((_, currentIndex) => currentIndex !== stageIndex) }
      : group).filter((group) => group.stages.length > 0);
    updateExercise(item.id, "duration_plan", plan.length ? plan : [{ name: "Bloc 1", repetitions: 1, stages: [{ name: "Effort", durationSeconds: 60 }] }]);
  }

  function moveExercise(index: number, direction: number) {
    setExercises((previous) => {
      const next = [...previous];
      const target = index + direction;
      if (target < 0 || target >= next.length) return previous;

      [next[index], next[target]] = [next[target], next[index]];
      return next.map((exercise, position) => ({
        ...exercise,
        order: position,
        order_index: position,
      }));
    });
  }

  async function save() {
    if (!id || !workout) return;
    if (!workout.name?.trim()) {
      setErrorMessage("Donne un nom à ta séance avant de l’enregistrer.");
      return;
    }
    if (exercises.some((item) => {
      const durationPlan = getDurationPlan(item.duration_plan, item.reps, Number(item.sets));
      const durationMode = durationPlan.length > 0;
      if (durationMode) return durationPlan.length === 0 || durationPlan.some((group) => group.repetitions < 1 || !group.name.trim() || group.stages.length === 0 || group.stages.some((stage) => !stage.name.trim() || stage.durationSeconds < 1));
      return Number(item.sets) < 1 || !String(item.reps ?? "").trim() || Number(item.weight) < 0;
    })) {
      setErrorMessage("Vérifie les séries, les répétitions, les charges et les durées de chaque phase.");
      return;
    }

    setSaving(true);
    setErrorMessage(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const currentUserId = session?.user.id;
      if (!currentUserId) throw new Error("Reconnecte-toi pour enregistrer cette séance.");

      await updateWorkout(id, {
        name: workout.name.trim(),
        day_of_week: Number(workout.day_of_week),
        description: workout.description ?? "",
      });

      const { data: savedExercises, error: readError } = await supabase
        .from("workout_exercises")
        .select("id, exercise_id, weight")
        .eq("workout_id", id);

      if (readError) throw readError;
      const savedRows = (savedExercises ?? []) as SavedWorkoutExercise[];
      const savedById = new Map<string | number, SavedWorkoutExercise>(
        savedRows.map((item) => [item.id, item]),
      );

      await Promise.all(
        exercises.map(async (item, position) => {
          const old = savedById.get(item.id);
          const { error } = await supabase
            .from("workout_exercises")
            .update({
              sets: Number(item.sets),
              reps: String(item.reps).trim(),
              duration_plan: getDurationPlan(item.duration_plan, item.reps, Number(item.sets)).length ? getDurationPlan(item.duration_plan, item.reps, Number(item.sets)) : null,
              rest_seconds: Math.max(0, Number(item.rest_seconds ?? 90)),
              weight: getDurationPlan(item.duration_plan, item.reps, Number(item.sets)).length ? 0 : Number(item.weight),
              volume_multiplier: getDurationPlan(item.duration_plan, item.reps, Number(item.sets)).length ? 1 : Number(item.volume_multiplier) === 2 ? 2 : 1,
              order: position,
              order_index: position,
            })
            .eq("id", item.id);

          if (error) throw error;

          if (old && Number(old.weight) !== Number(item.weight)) {
            const { error: historyError } = await supabase
              .from("weight_history")
              .insert({
                user_id: currentUserId,
                exercise_id: old.exercise_id,
                old_weight: old.weight,
                new_weight: Number(item.weight),
                date: new Date().toISOString(),
              });

            if (historyError) throw historyError;
          }
        }),
      );
      navigate(-1);
    } catch (error: unknown) {
      console.error("Erreur sauvegarde séance :", error);
      setErrorMessage(
        error instanceof Error
          ? `Enregistrement interrompu : ${error.message}`
          : "La séance n’a pas pu être enregistrée. Réessaie quand la connexion sera rétablie.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="text-neutral-400">Chargement de la séance…</div>;
  if (!workout) return <div role="alert" className="text-red-400">{errorMessage ?? "Séance introuvable."}</div>;

  return (
    <div>
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="page-back-control mb-5 rounded-2xl bg-neutral-800 px-5 py-3 font-semibold"
      >
        ← Retour
      </button>

      <p className="session-kicker">Programme hebdomadaire</p>
      <h1>Modifier la séance</h1>

      <section className="mt-6 rounded-3xl bg-neutral-900 p-5">
        <label className="mb-4 block">
          <span className="mb-2 block text-sm font-semibold text-neutral-400">Nom de la séance</span>
          <input
            value={workout.name ?? ""}
            onChange={(event) => setWorkout((previous) => previous ? { ...previous, name: event.target.value } : previous)}
            className="w-full rounded-xl bg-neutral-800 p-3"
            placeholder="Ex. Haut du corps"
          />
        </label>

        <label className="mb-4 block">
          <span className="mb-2 block text-sm font-semibold text-neutral-400">Jour de référence</span>
          <select
            value={workout.day_of_week ?? 1}
            onChange={(event) => setWorkout((previous) => previous ? { ...previous, day_of_week: Number(event.target.value) } : previous)}
            className="w-full rounded-xl bg-neutral-800 p-3"
          >
            {DAYS.map((day) => <option key={day.value} value={day.value}>{day.label}</option>)}
          </select>
        </label>

        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-neutral-400">Description</span>
          <textarea
            value={workout.description ?? ""}
            onChange={(event) => setWorkout((previous) => previous ? { ...previous, description: event.target.value } : previous)}
            className="min-h-24 w-full rounded-xl bg-neutral-800 p-3"
            placeholder="Quelques notes pour cette séance"
          />
        </label>
      </section>

      <button
        type="button"
        onClick={() => setShowAdd(true)}
        className="mt-5 w-full rounded-2xl bg-white py-4 font-semibold"
      >
        + Ajouter un exercice
      </button>

      <div className="mt-6 space-y-4">
        {exercises.map((item, index) => {
          const inferredPlan = getDurationPlan(item.duration_plan, item.reps, Number(item.sets));
          const durationMode = inferredPlan.length > 0;
          const durationPlan = inferredPlan;
          return <section key={item.id} className="rounded-3xl bg-neutral-900 p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-neutral-500">EXERCICE {String(index + 1).padStart(2, "0")}</p>
                <h2 className="mt-1 text-lg font-bold">{item.exercise?.name ?? "Exercice"}</h2>
              </div>
              <div className="flex gap-2">
                <button type="button" aria-label={`Monter ${item.exercise?.name}`} onClick={() => moveExercise(index, -1)} className="rounded-xl bg-neutral-800 px-3 py-2">↑</button>
                <button type="button" aria-label={`Descendre ${item.exercise?.name}`} onClick={() => moveExercise(index, 1)} className="rounded-xl bg-neutral-800 px-3 py-2">↓</button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-neutral-800 p-1">
              <button type="button" aria-pressed={!durationMode} onClick={() => toggleDurationMode(item, false)} className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${!durationMode ? "bg-neutral-600 text-white" : "text-neutral-400"}`}>Répétitions</button>
              <button type="button" aria-pressed={durationMode} onClick={() => toggleDurationMode(item, true)} className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${durationMode ? "bg-neutral-600 text-white" : "text-neutral-400"}`}>Durée & intervalles</button>
            </div>

            {durationMode ? <div className="mt-4 space-y-3">
              <p className="text-sm text-neutral-400">Construis tes blocs dans l’ordre. Un bloc peut contenir plusieurs phases et se répéter, idéal pour un échauffement, un fractionné ou une récupération.</p>
              {durationPlan.map((group, groupIndex) => <section key={`${item.id}-block-${groupIndex}`} className="rounded-2xl border border-neutral-700/70 bg-neutral-800/60 p-4">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end">
                  <label>
                    <span className="mb-2 block text-xs font-semibold text-neutral-400">Nom du bloc</span>
                    <input value={group.name} onChange={(event) => updateDurationGroup(item, groupIndex, { name: event.target.value })} className="w-full rounded-xl bg-neutral-800 p-3" placeholder="Fractionné" />
                  </label>
                  <label>
                    <span className="mb-2 block text-xs font-semibold text-neutral-400">Répéter</span>
                    <NumericDraftInput value={group.repetitions} min={1} max={30} onValueChange={(repetitions) => updateDurationGroup(item, groupIndex, { repetitions })} className="w-full rounded-xl bg-neutral-800 p-3" ariaLabel={`Nombre de répétitions du bloc ${group.name}`} />
                  </label>
                  <button type="button" onClick={() => removeDurationGroup(item, groupIndex)} disabled={durationPlan.length <= 1} className="rounded-xl px-3 py-3 text-sm font-semibold text-red-300 disabled:opacity-35">Retirer le bloc</button>
                </div>
                <div className="mt-3 space-y-2">
                  {group.stages.map((stage, stageIndex) => <div key={`${item.id}-${groupIndex}-${stageIndex}`} className="grid gap-2 rounded-xl bg-neutral-800 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(180px,220px)_auto] sm:items-end">
                    <label>
                      <span className="mb-2 block text-xs font-semibold text-neutral-400">Phase {stageIndex + 1}</span>
                      <input value={stage.name} onChange={(event) => updateDurationStage(item, groupIndex, stageIndex, { name: event.target.value })} className="w-full rounded-lg bg-neutral-900 p-3" placeholder="Effort rapide" />
                    </label>
                    <fieldset className="min-w-0">
                      <legend className="mb-2 text-xs font-semibold text-neutral-400">Durée</legend>
                      <div className="grid grid-cols-2 gap-2">
                        <label>
                          <span className="mb-1 block text-[11px] text-neutral-500">Minutes</span>
                          <NumericDraftInput value={Math.floor(stage.durationSeconds / 60)} min={0} max={1439} onValueChange={(minutes) => updateDurationStage(item, groupIndex, stageIndex, { durationSeconds: minutes * 60 + stage.durationSeconds % 60 })} className="w-full rounded-lg bg-neutral-900 p-3" ariaLabel={`Minutes pour ${stage.name || `phase ${stageIndex + 1}`}`} />
                        </label>
                        <label>
                          <span className="mb-1 block text-[11px] text-neutral-500">Secondes</span>
                          <NumericDraftInput value={stage.durationSeconds % 60} min={0} max={59} onValueChange={(seconds) => updateDurationStage(item, groupIndex, stageIndex, { durationSeconds: Math.floor(stage.durationSeconds / 60) * 60 + seconds })} className="w-full rounded-lg bg-neutral-900 p-3" ariaLabel={`Secondes pour ${stage.name || `phase ${stageIndex + 1}`}`} />
                        </label>
                      </div>
                    </fieldset>
                    <button type="button" onClick={() => removeDurationStage(item, groupIndex, stageIndex)} disabled={group.stages.length <= 1} className="rounded-lg px-3 py-3 text-sm text-red-300 disabled:opacity-35">Retirer</button>
                  </div>)}
                </div>
                <button type="button" onClick={() => addDurationStage(item, groupIndex)} className="mt-3 rounded-xl px-3 py-2 text-sm font-semibold text-[var(--accent)]">+ Ajouter une phase</button>
              </section>)}
              <button type="button" onClick={() => addDurationGroup(item)} className="w-full rounded-xl border border-dashed border-neutral-600 px-3 py-3 text-sm font-semibold text-[var(--accent)]">+ Ajouter un bloc</button>
              <p className="text-xs text-neutral-400">Durée totale programmée : {formatDuration(totalDurationSeconds(durationPlan))}<span className="block">{describeDurationPlan(durationPlan)}</span></p>
            </div> : <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label>
                <span className="mb-2 block text-xs font-semibold text-neutral-400">Séries</span>
                <input type="number" min="1" value={item.sets} onChange={(event) => updateExercise(item.id, "sets", event.target.value)} className="w-full rounded-xl bg-neutral-800 p-3" />
              </label>
              <label>
                <span className="mb-2 block text-xs font-semibold text-neutral-400">Répétitions cibles</span>
                <input value={item.reps} onChange={(event) => updateExercise(item.id, "reps", event.target.value)} className="w-full rounded-xl bg-neutral-800 p-3" placeholder="10–12" />
              </label>
              <label>
                <span className="mb-2 block text-xs font-semibold text-neutral-400">Charge de départ (kg)</span>
                <input type="number" min="0" step="0.5" value={item.weight} onChange={(event) => updateExercise(item.id, "weight", event.target.value)} className="w-full rounded-xl bg-neutral-800 p-3" />
              </label>
            </div>}
            <label className="mt-3 block">
              <span className="mb-2 block text-xs font-semibold text-neutral-400">Temps de repos après une série ou un tour</span>
              <select value={item.rest_seconds ?? 90} onChange={(event) => updateExercise(item.id, "rest_seconds", Number(event.target.value))} className="w-full rounded-xl bg-neutral-800 p-3">
                {[0, 30, 45, 60, 90, 120, 150, 180, 240].map((seconds) => <option key={seconds} value={seconds}>{seconds === 0 ? "Aucun repos automatique" : formatDuration(seconds)}</option>)}
              </select>
            </label>
            {!durationMode && <label className="mt-3 flex items-center gap-3 rounded-xl bg-neutral-800 p-3">
              <input type="checkbox" checked={Number(item.volume_multiplier ?? 1) === 2} onChange={(event) => updateExercise(item.id, "volume_multiplier", event.target.checked ? 2 : 1)} />
              <span className="text-sm">Compter les deux haltères ou les deux côtés (volume ×2)</span>
            </label>}

            <button type="button" onClick={() => void deleteExercise(item.id)} className="mt-4 text-sm font-semibold text-red-400">
              Retirer l’exercice
            </button>
          </section>;
        })}
      </div>

      {errorMessage && <p role="alert" className="mt-4 text-sm text-red-400">{errorMessage}</p>}

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        className="mt-7 w-full rounded-2xl bg-white py-4 font-semibold disabled:opacity-55"
      >
        {saving ? "Enregistrement…" : "Enregistrer les modifications"}
      </button>

      {showAdd && (
        <ExerciseFormModal
          mode="create"
          workoutId={id}
          order={exercises.length}
          onClose={() => setShowAdd(false)}
          onCreated={() => void load()}
        />
      )}
    </div>
  );
}
